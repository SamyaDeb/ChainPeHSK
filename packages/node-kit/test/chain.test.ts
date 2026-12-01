/**
 * Shared tx infrastructure (ADR-007): chain-id guard, spend cap, TxSender (nonce manager, replacement, failover,
 * reorg-aware confirmations, persisted pending set) and the adaptive log indexer. LOCAL Hardhat node only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, http, parseEther, type Hex, type PublicClient } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import {
  assertSendAllowed, ChainGuardError, chainTiming, isRangeError, readCursor, scanLogs, SpendCapError, SpendLedger, TxSender, PHASE3_CAPS, SEND_ALLOWED_CHAIN_IDS,
} from "../src/index.js";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const PORT = 19510;
const PROXY_PORT = 19511;
const RPC = `http://127.0.0.1:${PORT}`;
const MNEMONIC = "test test test test test test test test test test test junk";
const keyOf = (i: number): Hex => `0x${Buffer.from(mnemonicToAccount(MNEMONIC, { addressIndex: i }).getHdKey().privateKey!).toString("hex")}`;
const addrOf = (i: number) => mnemonicToAccount(MNEMONIC, { addressIndex: i }).address;
let node: ChildProcess;
let proxy: Server;
let pub: PublicClient;
const tmp = mkdtempSync(join(tmpdir(), "chainpe-chain-"));
const rpc = (method: string, params: unknown[] = []) =>
  fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json() as Promise<{ result: unknown }>);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  node = spawn("npx", ["hardhat", "node", "--hostname", "127.0.0.1", "--port", String(PORT)], { cwd: join(ROOT, "contracts"), env: { ...process.env, HARDHAT_CHAIN_ID: "133" }, stdio: ["ignore", "pipe", "pipe"] });
  await new Promise<void>((res, rej) => {
    const t = setTimeout(() => rej(new Error("hardhat node not ready")), 60_000);
    node.stdout!.on("data", (d: Buffer) => {
      if (/Started HTTP/.test(d.toString())) {
        clearTimeout(t);
        res();
      }
    });
  });
  pub = createPublicClient({ transport: http(RPC) }) as PublicClient;
  // a lagging "load-balanced" RPC: forwards everything, but reports a stale nonce count (0)
  proxy = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      const j = JSON.parse(body) as { id: number; method: string };
      if (j.method === "eth_getTransactionCount") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ jsonrpc: "2.0", id: j.id, result: "0x0" }));
        return;
      }
      const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body });
      res.setHeader("content-type", "application/json");
      res.end(await r.text());
    });
  });
  await new Promise<void>((r) => proxy.listen(PROXY_PORT, "127.0.0.1", r));
}, 90_000);

afterAll(async () => {
  proxy?.close();
  node?.kill("SIGTERM");
  rmSync(tmp, { recursive: true, force: true });
});

describe("chain-id guard", () => {
  it("allows exactly {31337, 133, 177, 84532, 11155111} (Phase 7 unlock) and requires the RPC to agree", () => {
    expect([...SEND_ALLOWED_CHAIN_IDS].sort((a, b) => a - b)).toEqual([133, 177, 31337, 84532, 11155111].sort((a, b) => a - b));
    expect(() => assertSendAllowed(133, 133)).not.toThrow();
    expect(() => assertSendAllowed(177, 177)).not.toThrow();
    expect(() => assertSendAllowed(8453, 8453)).toThrow(ChainGuardError);
    expect(() => assertSendAllowed(1, 1)).toThrow(/allowlist/);
    expect(() => assertSendAllowed(177, 133)).toThrow(/RPC reports chainId 177/);
  });

  it("TxSender refuses to sign when the RPC is not the expected chain", async () => {
    const s = new TxSender({ key: keyOf(1), chainId: 84532, rpcUrls: [RPC] });
    await expect(s.send({ to: addrOf(2), value: 1n, label: "wrong-chain" })).rejects.toThrow(ChainGuardError);
    const m = new TxSender({ key: keyOf(1), chainId: 8453, rpcUrls: [RPC] });
    await expect(m.send({ to: addrOf(2), value: 1n, label: "another mainnet" })).rejects.toThrow(/allowlist/);
    expect(await pub.getTransactionCount({ address: addrOf(1) })).toBe(0); // nothing was sent
  });

  it("a non-loopback RPC without a spend ledger is refused at construction", () => {
    expect(() => new TxSender({ key: keyOf(1), chainId: 133, rpcUrls: ["https://testnet.hsk.xyz"] })).toThrow(/spend ledger/);
  });
});

describe("spend cap", () => {
  it("enforces per-payment, total and gas caps; idempotent per id; void frees a hold", () => {
    const l = new SpendLedger(join(tmp, "spend-a.jsonl"), { ...PHASE3_CAPS, usdcTotal: 2_500_000n, nativeTotal: { 133: 1000n } });
    expect(() => l.holdUsdc("p0", 84532, 1_000_001n, "too big")).toThrow(SpendCapError);
    l.holdUsdc("p1", 84532, 1_000_000n, "a");
    l.holdUsdc("p1", 84532, 1_000_000n, "a again"); // same id: not double counted
    l.holdUsdc("p2", 84532, 1_000_000n, "b");
    expect(() => l.holdUsdc("p3", 84532, 600_000n, "c")).toThrow(/session USDC total/);
    l.voidUsdc("p2", "cancelled");
    l.holdUsdc("p3", 84532, 600_000n, "c");
    expect(l.totals().usdc).toBe(1_600_000n);
    l.holdGas("t1", 133, 900n, "x");
    expect(() => l.holdGas("t2", 133, 200n, "y")).toThrow(/session cap/);
    l.actualGas("t1", 133, 100n, "x", "0x01");
    l.holdGas("t2", 133, 200n, "y");
    expect(l.totals().gas.get(133)).toBe(300n);
    // a second process sees the same state
    expect(new SpendLedger(l.path, l.caps).totals().usdc).toBe(1_600_000n);
  });

  it("TxSender holds worst-case gas before signing and refuses over the cap (nothing broadcast)", async () => {
    const l = new SpendLedger(join(tmp, "spend-b.jsonl"), { ...PHASE3_CAPS, nativeTotal: { 133: 10n } });
    const s = new TxSender({ key: keyOf(3), chainId: 133, rpcUrls: [RPC], spend: l });
    await expect(s.send({ to: addrOf(2), value: 1n, label: "capped" })).rejects.toThrow(SpendCapError);
    expect(await pub.getTransactionCount({ address: addrOf(3) })).toBe(0);
  });

  it("ADR-010 review #1: a re-hold of the same tx id replaces its earlier hold (a fee bump near the cap is allowed)", () => {
    const l = new SpendLedger(join(tmp, "spend-rehold.jsonl"), { ...PHASE3_CAPS, nativeTotal: { 133: 100n } });
    l.holdGas("tx-1", 133, 60n, "first");
    expect(() => l.holdGas("tx-1", 133, 90n, "bump")).not.toThrow(); // 90 ≤ 100 (not 60 + 90)
    expect(l.totals().gas.get(133)).toBe(90n);
    expect(() => l.holdGas("tx-2", 133, 20n, "other")).toThrow(SpendCapError); // 90 + 20 > 100
    expect(() => l.holdGas("tx-1", 133, 101n, "too far")).toThrow(SpendCapError);
  });

  it("records the measured cost after the receipt", async () => {
    const l = new SpendLedger(join(tmp, "spend-c.jsonl"));
    const s = new TxSender({ key: keyOf(4), chainId: 133, rpcUrls: [RPC], spend: l });
    const r = await s.send({ to: addrOf(2), value: 1n, label: "measured" });
    expect(l.totals().gas.get(133)).toBe(r.gasUsed * r.effectiveGasPrice + 1n); // + the 1 wei sent (ADR-010 / A17)
  });
});

describe("TxSender", () => {
  it("detects EIP-1559, sends, waits for N confirmations and verifies the canonical block hash", async () => {
    const s = new TxSender({ key: keyOf(5), chainId: 133, rpcUrls: [RPC], confirmations: 3, pollMs: 50 });
    const miner = setInterval(() => void rpc("evm_mine"), 150);
    try {
      const r = await s.send({ to: addrOf(2), value: parseEther("0.001"), label: "eip1559" });
      expect(r.status).toBe("success");
      const tx = await pub.getTransaction({ hash: r.txHash });
      expect(tx.type).toBe("eip1559");
      expect((await pub.getBlockNumber()) - r.blockNumber + 1n).toBeGreaterThanOrEqual(3n);
      expect((await pub.getBlock({ blockNumber: r.blockNumber })).hash).toBe(r.blockHash);
    } finally {
      clearInterval(miner);
    }
  });

  it("fails over from a dead primary RPC to the fallback", async () => {
    const s = new TxSender({ key: keyOf(6), chainId: 133, rpcUrls: ["http://127.0.0.1:1", RPC], rpcTimeoutMs: 1000 });
    const r = await s.send({ to: addrOf(2), value: 1n, label: "failover" });
    expect(r.rpcUrl).toBe(RPC);
  });

  it("recovers from 'nonce too low' on an RPC with a stale nonce count", async () => {
    const w = createWalletClient({ account: mnemonicToAccount(MNEMONIC, { addressIndex: 7 }), transport: http(RPC), chain: { id: 133, name: "l", nativeCurrency: { name: "E", symbol: "E", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } } });
    for (let i = 0; i < 2; i++) await pub.waitForTransactionReceipt({ hash: await w.sendTransaction({ to: addrOf(2), value: 1n }) });
    const s = new TxSender({ key: keyOf(7), chainId: 133, rpcUrls: [`http://127.0.0.1:${PROXY_PORT}`] });
    const r = await s.send({ to: addrOf(2), value: 1n, label: "stale-nonce" });
    expect(r.nonce).toBe(2);
    expect(r.status).toBe("success");
  });

  it("replaces a dropped tx (same nonce, bumped fee) after stuckMs (wall clock)", async () => {
    await rpc("evm_setAutomine", [false]);
    let miner: NodeJS.Timeout | undefined;
    try {
      let first: Hex | undefined;
      const s = new TxSender({ key: keyOf(8), chainId: 133, rpcUrls: [RPC], confirmations: 1, stuckMs: 1500, pollMs: 50 });
      const p = s.send({ to: addrOf(2), value: 1n, label: "dropped", onSent: (h) => (first ??= h) });
      while (!first) await sleep(20);
      await rpc("hardhat_dropTransaction", [first]);
      miner = setInterval(() => void rpc("evm_mine"), 100);
      const r = await p;
      expect(r.hashes.length).toBeGreaterThanOrEqual(2);
      expect(r.txHash).not.toBe(first);
      expect(r.nonce).toBe(0);
      const a = await pub.getTransaction({ hash: r.txHash });
      expect(a.maxFeePerGas! > 0n).toBe(true);
    } finally {
      if (miner) clearInterval(miner);
      await rpc("evm_setAutomine", [true]);
    }
  });

  it("re-sends after a reorg removed the included tx, and only returns once canonical", async () => {
    await rpc("evm_setAutomine", [false]);
    let miner: NodeJS.Timeout | undefined;
    try {
      const snap = (await rpc("evm_snapshot")).result as string;
      let first: Hex | undefined;
      const s = new TxSender({ key: keyOf(9), chainId: 133, rpcUrls: [RPC], confirmations: 3, stuckMs: 1500, pollMs: 50 });
      const p = s.send({ to: addrOf(2), value: 1n, label: "reorged", onSent: (h) => (first ??= h) });
      while (!first) await sleep(20);
      await rpc("evm_mine");
      const rc1 = await pub.getTransactionReceipt({ hash: first });
      await rpc("evm_revert", [snap]); // the block with the tx is gone (and with it the tx)
      miner = setInterval(() => void rpc("evm_mine"), 100);
      const r = await p;
      expect(r.status).toBe("success");
      expect(r.blockHash).not.toBe(rc1.blockHash);
      expect((await pub.getBlock({ blockNumber: r.blockNumber })).hash).toBe(r.blockHash);
    } finally {
      if (miner) clearInterval(miner);
      await rpc("evm_setAutomine", [true]);
    }
  });

  it("persists the pending set: a restarted sender never reuses an in-flight nonce; phantom entries are dropped", async () => {
    await rpc("evm_setAutomine", [false]);
    let miner: NodeJS.Timeout | undefined;
    const file = join(tmp, "pending-10.json");
    try {
      let first: Hex | undefined;
      const a = new TxSender({ key: keyOf(10), chainId: 133, rpcUrls: [RPC], pendingFile: file, pollMs: 50 });
      const pa = a.send({ to: addrOf(2), value: 1n, label: "in-flight", onSent: (h) => (first ??= h) });
      while (!first) await sleep(20);
      const b = new TxSender({ key: keyOf(10), chainId: 133, rpcUrls: [RPC], pendingFile: file, pollMs: 50 });
      expect(b.pendingSet().map((x) => x.nonce)).toEqual([0]);
      miner = setInterval(() => void rpc("evm_mine"), 100);
      const pb = b.send({ to: addrOf(2), value: 2n, label: "after-restart" });
      const [ra, rb] = await Promise.all([pa, pb]);
      expect([ra.nonce, rb.nonce]).toEqual([0, 1]);
    } finally {
      if (miner) clearInterval(miner);
      await rpc("evm_setAutomine", [true]);
    }
    // phantom: a persisted entry far above the chain's count whose hash nobody knows
    const { writeFileSync } = await import("node:fs");
    writeFileSync(file, JSON.stringify([{ nonce: 40, hashes: ["0x" + "ab".repeat(32)], label: "phantom", sentAt: "x" }]));
    const c = new TxSender({ key: keyOf(10), chainId: 133, rpcUrls: [RPC], pendingFile: file });
    const rc = await c.send({ to: addrOf(2), value: 3n, label: "gap-recovered" });
    expect(rc.nonce).toBe(2);
    expect(c.pendingSet()).toEqual([]);
  });

  it("ADR-010 (ADR-009 A17): the native cap counts the value sent, not just gas", async () => {
    const cap = parseEther("0.01");
    const l = new SpendLedger(join(tmp, "spend-value.jsonl"), { ...PHASE3_CAPS, nativeTotal: { 133: cap } });
    const s = new TxSender({ key: keyOf(12), chainId: 133, rpcUrls: [RPC], spend: l });
    // gas alone (~21k × ~1 gwei) is far below the cap, so only the value can trip it
    await expect(s.send({ to: addrOf(2), value: parseEther("0.02"), label: "over-cap value" })).rejects.toBeInstanceOf(SpendCapError);
    expect(l.totals().gas.get(133) ?? 0n).toBe(0n);
    const r = await s.send({ to: addrOf(2), value: parseEther("0.004"), label: "within cap" });
    expect(r.status).toBe("success");
    const spent = l.totals().gas.get(133)!;
    expect(spent).toBe(r.gasUsed * r.effectiveGasPrice + parseEther("0.004"));
    // the second 0.004 fits, a third does not (0.012 > 0.01)
    await s.send({ to: addrOf(2), value: parseEther("0.004"), label: "second" });
    await expect(s.send({ to: addrOf(2), value: parseEther("0.004"), label: "third" })).rejects.toBeInstanceOf(SpendCapError);
  });

  it("legacy fee fallback when the chain has no baseFeePerGas (detected, not assumed)", async () => {
    const s = new TxSender({ key: keyOf(11), chainId: 133, rpcUrls: [RPC] });
    const fees = await (s as unknown as { fees(p: unknown): Promise<{ type: string }> }).fees({
      getBlock: async () => ({ baseFeePerGas: null }), getGasPrice: async () => 1_000_000_000n,
    });
    expect(fees).toEqual({ type: "legacy", gasPrice: 1_100_000_000n });
    const capped = new TxSender({ key: keyOf(11), chainId: 133, rpcUrls: [RPC], maxFeePerGasCeiling: 10n });
    await expect(capped.send({ to: addrOf(2), value: 1n, label: "ceiling" })).rejects.toThrow(/ceiling/);
  });
});

describe("confirmation table", () => {
  it("has a depth per public chain; loopback forces 1; env override", () => {
    // ADR-007 D2: ≈ 10 s+ of chain time everywhere
    expect([133, 177, 84532, 11155111].map((id) => chainTiming(id).confirmations)).toEqual([5, 5, 50, 3]);
    for (const id of [133, 84532, 11155111]) expect(chainTiming(id).confirmations * chainTiming(id).blockTimeMs).toBeGreaterThanOrEqual(10_000);
    expect(chainTiming(133, { local: true }).confirmations).toBe(1);
    expect(chainTiming(133, { env: { CONFIRMATIONS_133: "6" } }).confirmations).toBe(6);
  });
});

describe("indexer", () => {
  const fake = (maxRange: bigint, head: bigint, logsAt: bigint[]) => {
    const calls: [bigint, bigint][] = [];
    return {
      calls,
      client: {
        getBlockNumber: async () => head,
        request: async ({ params }: { params: [{ fromBlock: string; toBlock: string }] }) => {
          const a = { fromBlock: BigInt(params[0].fromBlock), toBlock: BigInt(params[0].toBlock) };
          calls.push([a.fromBlock, a.toBlock]);
          if (a.toBlock - a.fromBlock + 1n > maxRange) throw new Error(`query exceeds max block range ${maxRange}`);
          return logsAt.filter((b) => b >= a.fromBlock && b <= a.toBlock).map((b) => ({ address: "0x0000000000000000000000000000000000000001", topics: [], data: "0x", blockNumber: `0x${b.toString(16)}`, blockHash: null, transactionHash: null, transactionIndex: null, logIndex: null }));
        },
      },
    };
  };

  it("halves on a range error, grows after successes, never skips a block, respects confirmations", async () => {
    const f = fake(300n, 10_000n, [5n, 999n, 1000n, 7777n, 9998n, 9999n, 10_000n]);
    const r = await scanLogs({ client: f.client as never, fromBlock: 0n, confirmations: 2, initialRange: 2000n, maxRange: 5000n });
    expect(r.logs.map((l) => l.blockNumber)).toEqual([5n, 999n, 1000n, 7777n, 9998n, 9999n]); // 10000 not yet confirmed
    expect(r.next).toBe(10_000n);
    const ok = f.calls.filter(([a, b]) => b - a + 1n <= 300n);
    let expectFrom = 0n;
    for (const [a, b] of ok) {
      expect(a).toBe(expectFrom);
      expectFrom = b + 1n;
    }
    expect(isRangeError(new Error("eth_getLogs is limited to a 10,000 range"))).toBe(true);
  });

  it("resumes from a persisted cursor", async () => {
    const cursor = join(tmp, "cursor.json");
    const f = fake(10_000n, 5000n, [10n, 4000n]);
    const r1 = await scanLogs({ client: f.client as never, fromBlock: 0n, initialRange: 1000n, cursorFile: cursor, maxChunks: 2 });
    expect(r1.logs.map((l) => l.blockNumber)).toEqual([10n]);
    expect(readCursor(cursor)).toBe(2000n);
    const r2 = await scanLogs({ client: f.client as never, fromBlock: 0n, initialRange: 1000n, cursorFile: cursor });
    expect(r2.logs.map((l) => l.blockNumber)).toEqual([4000n]);
    expect(r2.next).toBe(5001n);
  });

  it("getEventsChunked applies the indexed-argument filter (regression: viem getLogs drops raw topics)", async () => {
    const { getEventsChunked } = await import("../src/index.js");
    const abi = [{ type: "event", name: "Ping", inputs: [{ name: "who", type: "address", indexed: true }] }] as const;
    // a tiny contract: emits Ping(msg.sender) on any call (runtime: LOG2(0,0,topic0,caller))
    const topic0 = "0x" + (await import("viem")).keccak256(new TextEncoder().encode("Ping(address)")).slice(2);
    const runtime = `0x33${"7f"}${topic0.slice(2)}60006000a200`;
    const initcode = `0x${(runtime.length / 2 - 1).toString(16).padStart(2, "0")}`; // length byte
    const deploy = `0x60${initcode.slice(2)}600c60003960${initcode.slice(2)}6000f3${runtime.slice(2)}`;
    const w = (i: number) => createWalletClient({ account: mnemonicToAccount(MNEMONIC, { addressIndex: i }), transport: http(RPC), chain: { id: 133, name: "l", nativeCurrency: { name: "E", symbol: "E", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } } });
    const h = await w(12).sendTransaction({ data: deploy as Hex });
    const addr = (await pub.waitForTransactionReceipt({ hash: h })).contractAddress!;
    for (const i of [12, 13, 12]) await pub.waitForTransactionReceipt({ hash: await w(i).sendTransaction({ to: addr }) });
    const from = (await pub.getBlockNumber()) - 10n;
    const mine = await getEventsChunked(pub, { address: addr, abi, eventName: "Ping", args: { who: addrOf(13) }, fromBlock: from < 0n ? 0n : from });
    expect(mine.length).toBe(1);
    expect(String(mine[0]!.args.who).toLowerCase()).toBe(addrOf(13).toLowerCase());
    const all = await getEventsChunked(pub, { address: addr, abi, eventName: "Ping", fromBlock: from < 0n ? 0n : from });
    expect(all.length).toBe(3);
  });

  it("scans real Transfer-less blocks on the local node", async () => {
    const r = await scanLogs({ client: pub, fromBlock: 0n, initialRange: 5n });
    expect(r.next).toBe((await pub.getBlockNumber()) + 1n);
  });
});
