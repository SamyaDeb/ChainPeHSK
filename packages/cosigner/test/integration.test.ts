import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recoverTypedDataAddress, type Address, type Hex } from "viem";
import { buildCancelAuthorization, buildTransferWithAuthorization } from "@chainpe/core";
import { ensureDevPki, silentLogger } from "@chainpe/node-kit";
import { mpcSigner, guardianKeygen, CosignRefusedError, type PayerSigner } from "@chainpe/guardian";
import { loadCosignerConfig, runKeygenCeremony, startCosigner, RES_STATUS, type ReservationReader, type ReservationView, type RunningCosigner } from "../src/index.js";

const root = mkdtempSync(join(tmpdir(), "cosigner-it-"));
const pki = ensureDevPki({ caDir: join(root, "ca"), serverDir: join(root, "cos", "tls"), clientDir: join(root, "grd", "tls") });
const rogue = ensureDevPki({ caDir: join(root, "ca2"), serverDir: join(root, "x", "tls"), clientDir: join(root, "rogue", "tls") });
const env = {
  COSIGNER_DATA_DIR: join(root, "cos"),
  COSIGNER_MPC_SHARE_B_PASSPHRASE: "cosigner passphrase 0123456789",
  COSIGNER_HSK_RPC_URL: "http://127.0.0.1:1",
  COSIGNER_MANDATE_REGISTRY: "0x0000000000000000000000000000000000000001",
  COSIGNER_ALLOWED_PRINCIPALS: "0x00000000000000000000000000000000000000Aa",
  COSIGNER_PORT: "0",
  COSIGNER_PUBLIC_PORT: "0",
  COSIGNER_TLS_CERT: pki.server.cert,
  COSIGNER_TLS_KEY: pki.server.key,
  COSIGNER_TLS_CA: pki.server.ca,
  COSIGNER_GUARDIAN_CERT_SHA256: pki.clientFingerprint,
  COSIGNER_TEST_WEAK_KDF: "true",
};
const cfg = loadCosignerConfig(env);
const guardianTls = { cert: pki.client.cert, key: pki.client.key, ca: pki.client.ca, serverFingerprint: pki.serverFingerprint };
const shareA = join(root, "grd", "share-a.enc.json");
const passA = "guardian passphrase 0123456789";

let address: Address;
let reservations = new Map<string, ReservationView>();
const reader: ReservationReader = {
  async awaitConfirmed(_h, _c, _t, e) {
    return { reservationKey: (reservations.get(`${address}:${e.authNonce}`.toLowerCase()) ?? { key: `0x${"00".repeat(32)}` }).key as Hex, confirmedBlock: 1n };
  },
  async reservationOf(p, n) {
    return reservations.get(`${p}:${n}`.toLowerCase()) ?? { ...view(), key: `0x${"00".repeat(32)}` };
  },
  async authorizationOutcome() {
    return { outcome: "none" as const, now: 1_800_000_000n };
  },
};
const payTo = "0x000000000000000000000000000000000000dEaD" as Address;
const token = { address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as Address, name: "USDC", version: "2", chainId: 84532 };
function view(): ReservationView {
  return { key: `0x${"01".repeat(32)}`, status: RES_STATUS.Reserved, payTo, amount: 1_000_000n, validBefore: 2_000_000_000n, paymentChainId: 84532n, token: token.address, mandateRevoked: false, mandateValidUntil: 2_100_000_000n, principal: "0x00000000000000000000000000000000000000Aa", blockTimestamp: 1_800_000_000n };
}
const ctx = { reserveTxHash: `0x${"aa".repeat(32)}` as Hex, reservationKey: `0x${"01".repeat(32)}` as Hex };
let running: RunningCosigner;
let signer: PayerSigner;

beforeAll(async () => {
  // one-shot ceremony on its own port
  let url = "";
  const cos = runKeygenCeremony({ ...cfg, port: 0 }, { port: 0, log: silentLogger, onListening: (u) => (url = u) });
  while (!url) await new Promise((r) => setTimeout(r, 10));
  const [g, c] = await Promise.all([guardianKeygen({ url, tls: guardianTls, sharePath: shareA, passphrase: passA, weakKdf: true }), cos]);
  expect(g.address).toBe(c.address);
  address = g.address;
  running = await startCosigner(cfg, { reader, log: silentLogger });
  signer = await mpcSigner({ cosignerUrl: running.wssUrl, tls: guardianTls, sharePath: shareA, passphrase: () => passA, weakKdf: true });
}, 60_000);
afterAll(async () => {
  await signer?.close();
  await running?.close();
});

const twa = (nonce: Hex, value = 500_000n) => buildTransferWithAuthorization({ token, from: address, to: payTo, value, validBefore: 2_000_000_000n, nonce });

describe("co-signer over mTLS WSS with the Guardian MPC signer", () => {
  it("keygen is one-time: a second ceremony is refused", async () => {
    await expect(runKeygenCeremony(cfg, { port: 0, log: silentLogger })).rejects.toThrow(/already exists/);
  });

  it("signs a reserved transfer; the signature recovers to the MPC address", async () => {
    const nonce = `0x${"01".repeat(31)}02` as Hex;
    reservations.set(`${address}:${nonce}`.toLowerCase(), view());
    const t = twa(nonce);
    const sig = await signer.signTransfer(t, ctx);
    expect(await recoverTypedDataAddress({ ...t, signature: sig })).toBe(address);
    expect(running.signed.size).toBe(1);
    // ADR-014 D1: one public approval record, allowlisted fields only — no session id, signature, share or cert material
    const feed = (await (await fetch(`${running.publicUrl}/v1/approvals`)).json()) as { cosigner: string; rulesetVersion: string; approvals: Record<string, unknown>[] };
    expect(feed.approvals).toHaveLength(1);
    expect(Object.keys(feed.approvals[0]!).sort()).toEqual(["at", "digest", "from", "kind", "nonce", "paymentChainId", "reservationKey", "rulesPassed", "rulesetVersion", "token"]);
    expect(feed.approvals[0]).toMatchObject({ kind: "transfer", nonce, rulesPassed: expect.any(Number) });
    expect((feed.approvals[0]!.from as string).toLowerCase()).toBe(address.toLowerCase());
    const text = JSON.stringify(feed);
    expect(text).not.toMatch(/cs-[0-9a-f]{8}|passphrase|share|BEGIN|signature/i);
    expect(text).not.toContain(sig.slice(2, 66));
  }, 30_000);

  it("refuses an unreserved session (NO_RESERVATION) — no signature, refusal published", async () => {
    const nonce = `0x${"09".repeat(32)}` as Hex;
    const err = await signer.signTransfer(twa(nonce), ctx).catch((e) => e);
    expect(err).toBeInstanceOf(CosignRefusedError);
    expect((err as CosignRefusedError).rule).toBe("NO_RESERVATION");
    const feed = (await (await fetch(`${running.publicUrl}/v1/refusals`)).json()) as { refusals: { rule: string; nonce: string }[] };
    expect(feed.refusals[0]).toMatchObject({ rule: "NO_RESERVATION", nonce });
    expect(JSON.stringify(feed)).not.toMatch(/passphrase|share/i);
  });

  it("refuses a replayed nonce and an over-amount transfer", async () => {
    const nonce = `0x${"01".repeat(31)}02` as Hex; // signed above
    expect(((await signer.signTransfer(twa(nonce), ctx).catch((e) => e)) as CosignRefusedError).rule).toBe("REPLAY");
    const n2 = `0x${"03".repeat(32)}` as Hex;
    reservations.set(`${address}:${n2}`.toLowerCase(), view());
    expect(((await signer.signTransfer(twa(n2, 2_000_000n), ctx).catch((e) => e)) as CosignRefusedError).rule).toBe("AMOUNT");
  });

  it("co-signs a cancel for a Reserved nonce exactly once", async () => {
    const nonce = `0x${"04".repeat(32)}` as Hex;
    reservations.set(`${address}:${nonce}`.toLowerCase(), view());
    const c = buildCancelAuthorization({ token, authorizer: address, nonce });
    const sig = await signer.signCancel(c, ctx);
    expect(await recoverTypedDataAddress({ ...c, signature: sig })).toBe(address);
    expect(((await signer.signCancel(c, ctx).catch((e) => e)) as CosignRefusedError).rule).toBe("REPLAY");
  }, 30_000);

  it("rejects a client certificate from another CA and an unpinned client of the same CA", async () => {
    const other = await mpcSigner({ cosignerUrl: running.wssUrl, tls: { cert: rogue.client.cert, key: rogue.client.key, ca: pki.client.ca }, sharePath: shareA, passphrase: () => passA, weakKdf: true });
    await expect(other.signTransfer(twa(`0x${"05".repeat(32)}`), ctx)).rejects.toThrow();
    await other.close();
    // same CA but not the pinned fingerprint: issue a second client cert from the dev CA
    const second = ensureDevPki({ caDir: join(root, "ca"), serverDir: join(root, "cos", "tls"), clientDir: join(root, "grd2", "tls") });
    expect(second.clientFingerprint).not.toBe(pki.clientFingerprint);
    const unpinned = await mpcSigner({ cosignerUrl: running.wssUrl, tls: { cert: second.client.cert, key: second.client.key, ca: second.client.ca }, sharePath: shareA, passphrase: () => passA, weakKdf: true });
    await expect(unpinned.signTransfer(twa(`0x${"06".repeat(32)}`), ctx)).rejects.toThrow(/403|Unexpected server response/);
    await unpinned.close();
  });

  it("the public endpoints serve health and are read-only", async () => {
    const h = (await (await fetch(`${running.publicUrl}/health`)).json()) as { status: string; address: string };
    expect(h).toMatchObject({ status: "ok", address });
    expect((await fetch(`${running.publicUrl}/v1/refusals`, { method: "POST" })).status).toBe(405);
    expect((await fetch(`${running.publicUrl}/v1/approvals`, { method: "POST" })).status).toBe(405);
    expect((await fetch(`${running.publicUrl}/v1/approvals`)).headers.get("access-control-allow-origin")).toBe("*");
  });
});
