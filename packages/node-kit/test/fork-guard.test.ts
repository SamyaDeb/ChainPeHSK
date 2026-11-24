/**
 * ADR-020 D7 / Part C2: the mainnet-FORK rehearsal can never broadcast to the real chain 177. Chain 177 is sendable only
 * with CHAINPE_MAINNET_FORK=1 AND a loopback RPC AND that RPC proving (hardhat_metadata) it is a Hardhat fork of 177.
 * The send allowlist itself does not contain 177 (the Phase 7 unlock patch adds it — ops/phase7/mainnet-unlock.patch).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertMainnetForkRpc, SEND_ALLOWED_CHAIN_IDS, SpendLedger, TxSender } from "../src/index.js";

let server: Server;
let meta: unknown = { forkedNetwork: { chainId: 177, forkBlockNumber: 123 } };
let chain = "0xb1";
let PORT = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      const j = JSON.parse(b) as { id: number; method: string };
      res.setHeader("content-type", "application/json");
      const result = j.method === "eth_chainId" ? chain : j.method === "hardhat_metadata" ? meta : null;
      res.end(JSON.stringify(result === null ? { jsonrpc: "2.0", id: j.id, error: { code: -32601, message: "no" } } : { jsonrpc: "2.0", id: j.id, result }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  PORT = (server.address() as { port: number }).port;
});
afterAll(() => {
  server.close();
  delete process.env.CHAINPE_MAINNET_FORK;
});

describe("mainnet-fork guard (no broadcast to the real 177)", () => {
  it("177 is NOT in the send allowlist", () => {
    expect(SEND_ALLOWED_CHAIN_IDS.has(177)).toBe(false);
  });

  it("refuses without the flag, on a non-loopback RPC (the real mainnet RPC), a non-fork, or a fork of another chain", async () => {
    delete process.env.CHAINPE_MAINNET_FORK;
    await expect(assertMainnetForkRpc(`http://127.0.0.1:${PORT}`)).rejects.toThrow(/CHAINPE_MAINNET_FORK/);
    process.env.CHAINPE_MAINNET_FORK = "1";
    await expect(assertMainnetForkRpc("https://mainnet.hsk.xyz")).rejects.toThrow(/not loopback/);
    meta = { clientVersion: "HardhatNetwork" }; // a plain local node pretending to be 177
    await expect(assertMainnetForkRpc(`http://127.0.0.1:${PORT}`)).rejects.toThrow(/not a Hardhat fork of chain 177/);
    meta = { forkedNetwork: { chainId: 1 } };
    await expect(assertMainnetForkRpc(`http://127.0.0.1:${PORT}`)).rejects.toThrow(/not a Hardhat fork of chain 177/);
    meta = { forkedNetwork: { chainId: 177, forkBlockNumber: 123 } };
    chain = "0x85";
    await expect(assertMainnetForkRpc(`http://127.0.0.1:${PORT}`)).rejects.toThrow(/does not report chain 177/);
    chain = "0xb1";
    expect(await assertMainnetForkRpc(`http://127.0.0.1:${PORT}`)).toEqual({ forkBlockNumber: 123 });
  });

  it("a TxSender for 177 pointed at the real mainnet RPC refuses before signing, even in fork mode", async () => {
    process.env.CHAINPE_MAINNET_FORK = "1";
    // (without a spend ledger the constructor already refuses a non-loopback RPC; with one, the fork guard refuses)
    expect(() => new TxSender({ key: `0x${"5".repeat(64)}`, chainId: 177, rpcUrls: ["https://mainnet.hsk.xyz"], name: "fork-guard-test" })).toThrow(/SESSION_SPEND_FILE/);
    const spend = new SpendLedger(join(mkdtempSync(join(tmpdir(), "fg-")), "spend.jsonl"));
    const s = new TxSender({ key: `0x${"5".repeat(64)}`, chainId: 177, rpcUrls: ["https://mainnet.hsk.xyz"], name: "fork-guard-test", spend });
    await expect(s.send({ to: "0x000000000000000000000000000000000000dEaD", label: "must never be sent" })).rejects.toThrow(/not loopback|allowlist|chainId/);
    delete process.env.CHAINPE_MAINNET_FORK;
    const t = new TxSender({ key: `0x${"5".repeat(64)}`, chainId: 177, rpcUrls: [`http://127.0.0.1:${PORT}`], name: "fork-guard-test" });
    await expect(t.send({ to: "0x000000000000000000000000000000000000dEaD", label: "no flag" })).rejects.toThrow(/allowlist|CHAINPE_MAINNET_FORK/);
  }, 30_000);
});

describe("RPC rate limiting (ADR-017: the public HSK mainnet RPC answers 429 under load)", () => {
  it("TxSender rides out HTTP 429s on its RPC (retry with backoff) instead of failing the send", async () => {
    let n = 0;
    const flaky = createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => {
        const j = JSON.parse(b) as { id: number; method: string };
        if (j.method === "eth_chainId" && n++ < 2) {
          res.statusCode = 429;
          return res.end("Too Many Requests");
        }
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(j.method === "eth_chainId" ? { jsonrpc: "2.0", id: j.id, result: "0x85" } : { jsonrpc: "2.0", id: j.id, error: { code: -32601, message: "stop here" } }));
      });
    });
    await new Promise<void>((r) => flaky.listen(0, "127.0.0.1", r));
    const port = (flaky.address() as { port: number }).port;
    try {
      const s = new TxSender({ key: `0x${"6".repeat(64)}`, chainId: 133, rpcUrls: [`http://127.0.0.1:${port}`], name: "rate-limit-test" });
      // the chain-id check passes after two 429s; the send then fails later for an unrelated reason (the fake RPC stops)
      await expect(s.send({ to: "0x000000000000000000000000000000000000dEaD", label: "rate-limit probe" })).rejects.not.toThrow(/429|Too Many/);
      expect(n).toBeGreaterThanOrEqual(3);
    } finally {
      flaky.close();
    }
  }, 30_000);
});
