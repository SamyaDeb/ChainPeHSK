/**
 * ADR-016 A2: the OP-stack L1 data fee is counted in TxSender's actual spend. A Hardhat node imitates Base Sepolia (chain
 * 84532) behind a proxy that adds op-geth's `l1Fee` field to every receipt — the ledger's actual cost must be
 * gasUsed × effectiveGasPrice + l1Fee, and a missing field falls back to the GasPriceOracle predeploy (unit-tested).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEther, type Hex } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { GAS_PRICE_ORACLE, opL1Fee, SpendLedger, TxSender } from "../src/index.js";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const PORT = 18_784;
const PROXY = 18_785;
const L1 = 123_456_789_000n;
let node: ChildProcess;
/** what the proxy's GasPriceOracle answers (undefined = no oracle, like a plain Hardhat node) */
let oracleFee: bigint | undefined;
let proxy: Server;

beforeAll(async () => {
  node = spawn("npx", ["hardhat", "node", "--hostname", "127.0.0.1", "--port", String(PORT)], { cwd: join(ROOT, "contracts"), env: { ...process.env, HARDHAT_CHAIN_ID: "84532" }, stdio: ["ignore", "pipe", "pipe"] });
  await new Promise<void>((res, rej) => {
    const t = setTimeout(() => rej(new Error("hardhat node not ready")), 60_000);
    node.stdout!.on("data", (d: Buffer) => {
      if (/Started HTTP/.test(d.toString())) {
        clearTimeout(t);
        res();
      }
    });
  });
  proxy = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      const j = JSON.parse(body) as { id: number; method: string; params?: { to?: string }[] };
      if (j.method === "eth_call" && String(j.params?.[0]?.to).toLowerCase() === GAS_PRICE_ORACLE.toLowerCase() && oracleFee !== undefined) {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ jsonrpc: "2.0", id: j.id, result: `0x${oracleFee.toString(16).padStart(64, "0")}` }));
        return;
      }
      const r = (await (await fetch(`http://127.0.0.1:${PORT}`, { method: "POST", headers: { "content-type": "application/json" }, body })).json()) as { result?: Record<string, unknown> | null };
      if (j.method === "eth_getTransactionReceipt" && r.result) r.result.l1Fee = `0x${L1.toString(16)}`; // op-geth's receipt field
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(r));
    });
  });
  await new Promise<void>((r) => proxy.listen(PROXY, "127.0.0.1", r));
}, 90_000);

afterAll(() => {
  proxy?.close();
  node?.kill("SIGTERM");
});

describe("OP-stack L1 data fee (ADR-016 A2)", () => {
  it("opL1Fee: receipt field (hex or bigint), else the GasPriceOracle at the receipt's block", async () => {
    const never = { readContract: async () => { throw new Error("must not be called"); } };
    expect(await opL1Fee(never as never, { l1Fee: "0x10", blockNumber: 1n })).toBe(16n);
    expect(await opL1Fee(never as never, { l1Fee: 7n, blockNumber: 1n })).toBe(7n);
    let asked: { address?: string; args?: unknown[]; blockNumber?: bigint } = {};
    const oracle = { readContract: async (a: { address: string; args: unknown[]; blockNumber: bigint }) => ((asked = a), 99n) };
    expect(await opL1Fee(oracle as never, { blockNumber: 42n }, "0xabcd")).toBe(99n);
    expect(asked).toMatchObject({ address: GAS_PRICE_ORACLE, args: ["0xabcd"], blockNumber: 42n });
    await expect(opL1Fee(oracle as never, { blockNumber: 1n })).rejects.toThrow(/no raw tx/);
  });

  it("TxSender's actual spend on an OP-stack chain = L2 gas + l1Fee", async () => {
    const acct = mnemonicToAccount("test test test test test test test test test test test junk");
    const key = `0x${Buffer.from(acct.getHdKey().privateKey!).toString("hex")}` as Hex;
    const spend = new SpendLedger(join(mkdtempSync(join(tmpdir(), "l1fee-")), "spend.jsonl"));
    const s = new TxSender({ key, chainId: 84532, rpcUrls: [`http://127.0.0.1:${PROXY}`], spend, name: "l1fee-test", confirmations: 1 });
    const r = await s.send({ to: "0x000000000000000000000000000000000000bEEF", value: parseEther("0.001"), label: "l1fee value transfer" });
    expect(r.status).toBe("success");
    expect(r.l1Fee).toBe(L1);
    const total = spend.totals().gas.get(84532)!;
    expect(total).toBe(r.gasUsed * r.effectiveGasPrice + L1 + parseEther("0.001"));
  }, 60_000);

  it("the hold includes 2× the oracle's L1 estimate: an L1 fee the session cap cannot cover refuses the send (nothing sent)", async () => {
    const acct = mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex: 1 });
    const key = `0x${Buffer.from(acct.getHdKey().privateKey!).toString("hex")}` as Hex;
    const spend = new SpendLedger(join(mkdtempSync(join(tmpdir(), "l1cap-")), "spend.jsonl"));
    oracleFee = parseEther("0.03"); // ×2 = 0.06 ETH > the 0.05 ETH Base Sepolia session cap
    try {
      const s = new TxSender({ key, chainId: 84532, rpcUrls: [`http://127.0.0.1:${PROXY}`], spend, name: "l1cap-test", confirmations: 1 });
      await expect(s.send({ to: "0x000000000000000000000000000000000000bEEF", value: 1n, label: "over the cap via L1 fee" })).rejects.toThrow(/L1 data fee/);
      expect(spend.totals().gas.get(84532) ?? 0n).toBe(0n);
    } finally {
      oracleFee = undefined;
    }
  }, 60_000);
});
