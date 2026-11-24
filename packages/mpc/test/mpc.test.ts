import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashTypedData, recoverTypedDataAddress } from "viem";
import { buildTransferWithAuthorization } from "@chainpe/core";
import {
  Channel, ChannelClosedError, channelPair, keygen2of2, sign2of2, sharePublicKey, addressFromCompressed, assembleSignature,
  saveShare, loadShare, ShareHolder,
} from "../src/index.js";

const FAST_KDF = { N: 1 << 10, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

describe("Channel (ADR-001 must-fix: bounded queues, waiter cleanup, abort on close)", () => {
  it("drops malformed, oversized and over-quota frames without throwing", () => {
    const ch = new Channel(() => undefined, { maxFrameBytes: 100, maxQueuedPerTag: 2, maxTags: 2 });
    ch.receive("not json");
    ch.receive(JSON.stringify([1, 2]));
    ch.receive(JSON.stringify({ tag: 5 }));
    ch.receive(JSON.stringify({ tag: "a", pad: "x".repeat(200) }));
    for (let i = 0; i < 5; i++) ch.receive(JSON.stringify({ tag: "a", i }));
    ch.receive(JSON.stringify({ tag: "b" }));
    ch.receive(JSON.stringify({ tag: "c" })); // third tag over maxTags
    expect(ch.stats.queuedTags).toBe(2);
    expect(ch.stats.dropped).toBe(8);
  });
  it("removes a waiter on timeout so a late frame is queued, not swallowed", async () => {
    const ch = new Channel(() => undefined);
    await expect(ch.recv("x", 20)).rejects.toThrow(/timeout/);
    expect(ch.stats.waiting).toBe(0);
    ch.receive(JSON.stringify({ tag: "x", v: 1 }));
    await expect(ch.recv<{ v: number }>("x", 20)).resolves.toMatchObject({ v: 1 });
  });
  it("close() rejects pending waiters immediately and refuses sends", async () => {
    const ch = new Channel(() => undefined);
    const p = ch.recv("y", 10_000);
    ch.close("socket closed");
    await expect(p).rejects.toBeInstanceOf(ChannelClosedError);
    expect(() => ch.send("z")).toThrow(ChannelClosedError);
  });
});

describe("2-of-2 DKLs23 keygen + sign (in-process channels)", () => {
  it("produces a low-s 65-byte signature that recovers to the MPC address; the session aborts if the peer closes", async () => {
    const [a, b] = channelPair();
    const [sa, sb] = await Promise.all([keygen2of2(a, "kg1", 0), keygen2of2(b, "kg1", 1)]);
    const addrA = addressFromCompressed(sharePublicKey(sa));
    expect(addressFromCompressed(sharePublicKey(sb))).toBe(addrA);

    const typed = buildTransferWithAuthorization({
      token: { address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", name: "USDC", version: "2", chainId: 84532 },
      from: addrA, to: "0x000000000000000000000000000000000000dEaD", value: 10003n, validBefore: 2_000_000_000n, nonce: `0x${"07".repeat(32)}`,
    });
    const digest = hashTypedData(typed);
    const d = Buffer.from(digest.slice(2), "hex");
    let finalHookRan = false;
    const [[R, S]] = await Promise.all([
      sign2of2(a, "s1", 0, sa, d),
      sign2of2(b, "s1", 1, sb, d, () => void (finalHookRan = true)),
    ]);
    expect(finalHookRan).toBe(true);
    const sig = await assembleSignature(R, S, digest, addrA);
    expect((sig.signature.length - 2) / 2).toBe(65);
    expect(await recoverTypedDataAddress({ ...typed, signature: sig.signature })).toBe(addrA);

    // abort: party B never answers; closing the channel rejects A's pending round immediately
    const [c, e] = channelPair();
    const pending = sign2of2(c, "s2", 0, sa, d);
    setTimeout(() => e.close("peer gone"), 10);
    await expect(pending).rejects.toBeInstanceOf(ChannelClosedError);
  }, 60_000);
});

describe("share store", () => {
  const meta = { party: "guardian" as const, partyId: 0 as const, address: "0x1", publicKey: "02", createdAt: "now" };
  it("round-trips, refuses overwrite, wrong passphrase, tampered metadata and weak KDF", () => {
    const dir = mkdtempSync(join(tmpdir(), "share-"));
    const file = join(dir, "a.share.enc.json");
    const share = new Uint8Array([1, 2, 3, 4]);
    saveShare(file, share, meta, "correct horse battery staple", FAST_KDF);
    expect(Array.from(loadShare(file, "correct horse battery staple", FAST_KDF).share)).toEqual([1, 2, 3, 4]);
    expect(() => saveShare(file, share, meta, "correct horse battery staple", FAST_KDF)).toThrow(/overwrite/);
    expect(() => loadShare(file, "wrong passphrase!!", FAST_KDF)).toThrow(/decryption failed/);
    expect(() => loadShare(file, "short", FAST_KDF)).toThrow(/>= 16/);
    const j = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...j, meta: { ...j.meta, address: "0x2" } }));
    expect(() => loadShare(file, "correct horse battery staple", FAST_KDF)).toThrow(/decryption failed/);
    expect(() => loadShare(file, "correct horse battery staple")).toThrow(/too-weak/); // default (strong) floor
    expect(readFileSync(file, "utf8")).not.toContain("correct horse");
  });
  it("ShareHolder zeroes the decrypted share after the idle period", async () => {
    const dir = mkdtempSync(join(tmpdir(), "share-"));
    const file = join(dir, "b.share.enc.json");
    saveShare(file, new Uint8Array([9, 9]), meta, "another long passphrase", FAST_KDF);
    const h = new ShareHolder(file, () => "another long passphrase", 30, FAST_KDF);
    let ref: Uint8Array | undefined;
    await h.use(async (s) => void (ref = s));
    expect(h.held).toBe(true);
    await new Promise((r) => setTimeout(r, 80));
    expect(h.held).toBe(false);
    expect(Array.from(ref!)).toEqual([0, 0]);
  });
});
