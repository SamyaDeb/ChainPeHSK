import { describe, expect, it } from "vitest";
import { mkdtempSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingMessage } from "node:http";
import { bearerOk, ConfigError, createLogger, isSecretKey, JsonlFile, loadConfig, minSecret, redact, REDACTED, scrubText, Secret, z } from "../src/index.js";

describe("redact", () => {
  it("redacts secret-named fields at any depth but keeps token addresses, hashes and paths", () => {
    const out = redact({
      MPC_SHARE_A_PASSPHRASE: "p", privateKey: "0x11", GUARDIAN_API_TOKEN: "t", cosignerToken: "c", authorization: "Bearer x", shareB: new Uint8Array(3),
      nested: [{ mnemonic: "m", apiKey: "k", secret: 1 }],
      token: "0x036C", txHash: "0xab", sharePath: "/x/share-a.enc.json", amount: 5n, keyshare: "ks",
    }) as Record<string, unknown>;
    expect(out).toMatchObject({ MPC_SHARE_A_PASSPHRASE: REDACTED, privateKey: REDACTED, GUARDIAN_API_TOKEN: REDACTED, cosignerToken: REDACTED, authorization: REDACTED, shareB: REDACTED, keyshare: REDACTED });
    expect((out.nested as Record<string, unknown>[])[0]).toEqual({ mnemonic: REDACTED, apiKey: REDACTED, secret: REDACTED });
    expect(out).toMatchObject({ token: "0x036C", txHash: "0xab", sharePath: "/x/share-a.enc.json", amount: "5" });
  });
  it("ADR-010 A16: env-style key names by pattern (*_KEY, *_PASSPHRASE, *_TOKEN, *SECRET*), never camelCase public fields", () => {
    const names = ["GUARDIAN_HSK_WRITER_KEY", "DEPLOYER_PRIVATE_KEY", "MAINNET_SMOKE_KEY", "SELLER_KR_DATA_KEY", "FUNDER_PRIVATE_KEY", "COSIGNER_MPC_SHARE_B_PASSPHRASE", "HSP_API_TOKEN", "TURNSTILE_SECRET", "OKX_SECRET_KEY", "x-api-key", "client.secretValue"];
    for (const n of names) expect(isSecretKey(n), n).toBe(true);
    const visible = ["reservationKey", "agentKey", "authNonce", "MPC_SHARE_A_PATH", "SECRET_FILE_PATH", "MAINNET_SMOKE_KEY_FILE", "token", "paymentTxHash", "checkoutHash", "key_id", "HSP_MCP_URL"];
    for (const n of visible) expect(isSecretKey(n), n).toBe(false);
    expect(redact({ env: { GUARDIAN_HSK_WRITER_KEY: "0x" + "11".repeat(32), reservationKey: "0xab" } })).toEqual({ env: { GUARDIAN_HSK_WRITER_KEY: REDACTED, reservationKey: "0xab" } });
  });
  it("Secret never serialises; cycles and errors are safe", () => {
    const s = new Secret("hunter2hunter2");
    expect(JSON.stringify({ s })).toBe(`{"s":"${REDACTED}"}`);
    expect(String(s)).toBe(REDACTED);
    expect(s.reveal()).toBe("hunter2hunter2");
    const a: Record<string, unknown> = { x: 1 };
    a.self = a;
    expect(redact(a)).toEqual({ x: 1, self: "[Circular]" });
    expect(redact(Object.assign(new Error("boom"), { passphrase: "p" }))).toMatchObject({ message: "boom", passphrase: REDACTED });
  });
  it("isSecretKey edge cases and scrubText", () => {
    expect(isSecretKey("token")).toBe(false);
    expect(isSecretKey("COSIGNER_TOKEN")).toBe(true);
    expect(isSecretKey("shareExists")).toBe(false);
    expect(scrubText("pass=abcdefgh123 ok", ["abcdefgh123", undefined, "x"])).toBe(`pass=${REDACTED} ok`);
  });
  it("the logger writes JSON lines with secrets redacted and base fields (mock: true)", () => {
    const lines: string[] = [];
    const log = createLogger("t", { write: (l) => lines.push(l), base: { mock: true } });
    log.info("hello", { passphrase: "nope", nonce: "0x1" });
    log.child({ sessionId: "s" }).warn("w", { privateKey: "0xdead" });
    log.debug("hidden");
    const recs = lines.map((l) => JSON.parse(l));
    expect(recs).toHaveLength(2);
    expect(recs[0]).toMatchObject({ service: "t", msg: "hello", mock: true, passphrase: REDACTED, nonce: "0x1" });
    expect(recs[1]).toMatchObject({ sessionId: "s", privateKey: REDACTED });
    expect(lines.join("\n")).not.toContain("nope");
  });
});

describe("loadConfig (fail closed, no values in errors)", () => {
  const schema = z.object({ A_SECRET: minSecret(16), PORT: z.coerce.number().int().default(1) });
  it("rejects and names the variable without echoing the value; empty strings are unset", () => {
    let err: unknown;
    try {
      loadConfig("svc", schema, { A_SECRET: "short-secret", PORT: "" });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConfigError);
    expect((err as Error).message).toContain("A_SECRET");
    expect((err as Error).message).not.toContain("short-secret");
    expect(loadConfig("svc", schema, { A_SECRET: "x".repeat(16), PORT: "" })).toEqual({ A_SECRET: "x".repeat(16), PORT: 1 });
  });
});

describe("JsonlFile", () => {
  it("round-trips, ignores a torn last line, throws on corruption elsewhere", () => {
    const f = new JsonlFile<{ n: number | bigint }>(join(mkdtempSync(join(tmpdir(), "jsonl-")), "a.jsonl"));
    f.append({ n: 1 });
    f.append({ n: 2n });
    appendFileSync(f.path, '{"n":3');
    expect(f.readAll()).toEqual([{ n: 1 }, { n: "2" }]);
    const g = new JsonlFile<unknown>(join(mkdtempSync(join(tmpdir(), "jsonl-")), "b.jsonl"));
    appendFileSync(g.path, '{"x":1}\nGARBAGE\n{"y":2}\n');
    expect(() => g.readAll()).toThrow(/corrupt record on line 2/);
  });
});

describe("bearerOk", () => {
  const req = (h?: string) => ({ headers: h ? { authorization: h } : {} }) as IncomingMessage;
  it("accepts only the exact token", () => {
    expect(bearerOk(req("Bearer abc"), "abc")).toBe(true);
    expect(bearerOk(req("Bearer abd"), "abc")).toBe(false);
    expect(bearerOk(req("abc"), "abc")).toBe(false);
    expect(bearerOk(req(), "abc")).toBe(false);
    expect(bearerOk(req("Bearer "), "")).toBe(false);
  });
});

describe("ADR-010 R5: blockAtOrBefore on a pruned public RPC", () => {
  it("never reads below the earliest available block when the target is recent", async () => {
    const { blockAtOrBefore } = await import("@chainpe/core");
    const earliest = 49_500_000n;
    const head = 63_000_000n;
    const tsOf = (b: bigint) => 1_700_000_000n + (b * 2n) / 10n; // 0.2 s blocks
    let reads = 0;
    const client = {
      getBlockNumber: async () => head,
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => {
        reads++;
        if (blockNumber < earliest) throw new Error(`pruned history unavailable: requested ${blockNumber}, earliest available ${earliest}`);
        return { timestamp: tsOf(blockNumber) };
      },
    };
    const target = tsOf(head) - 86_400n; // one day ago
    const b = await blockAtOrBefore(client as never, target);
    expect(tsOf(b)).toBeLessThanOrEqual(target);
    expect(tsOf(b + 1n)).toBeGreaterThan(target);
    expect(reads).toBeLessThan(40);
  });
});

describe("ADR-010 R6: the log scanner never uses a cached head", () => {
  it("asks for the block number with cacheTime 0", async () => {
    const { scanLogs } = await import("@chainpe/core");
    const seen: unknown[] = [];
    const client = { getBlockNumber: async (a?: unknown) => (seen.push(a), 10n), request: async () => [] };
    await scanLogs({ client: client as never, fromBlock: 0n });
    expect(seen).toEqual([{ cacheTime: 0 }]);
  });
});
