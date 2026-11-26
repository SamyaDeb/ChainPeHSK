/**
 * `npm run verify-export -- <file.json|file.csv> [--network rehearsal|testnet]` — re-verifies an exported audit statement
 * (DATA-FORMATS §13) row by row from PUBLIC RPCs (the network.json of that network): for each row the 5 receipt steps
 * (digest, anchor, reservation, payment tx, delivery signature) plus "the file says what the chain says" (paymentTx,
 * tokenRaw, deliveryHash, anchorTx, disputed). Read-only. Exit 1 if any row fails.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, http, type Hex, type PublicClient } from "viem";
import { RECEIPT_REGISTRY_ABI, sha256Hex } from "@chainpe/core";
import { parseExportCsv, parseExportJson, RpcPool, toReceipt, verifyReceiptRetrying, type LedgerNetwork } from "@chainpe/ledger";
import { ROOT, rehearsal, mainnet } from "./lib/profile.js";

const file = process.argv.slice(2).find((a) => /\.(json|csv)$/.test(a));
const ni = process.argv.indexOf("--network");
// ADR-021 F14: the default follows the PROFILE (under CHAINPE_NETWORK=mainnet it was "testnet": the wrong data on Dec 1)
const network = ni > 0 ? process.argv[ni + 1] : rehearsal() ? "rehearsal" : mainnet() ? "mainnet" : "testnet";

export async function verifyExportFile(path: string, net: LedgerNetwork): Promise<{ ok: boolean; rows: { receiptHash: string; ok: boolean; failed?: string; detail: string }[] }> {
  const text = readFileSync(path, "utf8");
  const rows = path.endsWith(".json") ? parseExportJson(text).rows : parseExportCsv(text);
  const hsk = createPublicClient({ transport: http(net.hsk.rpcs[0]!, { timeout: 15_000 }) }) as PublicClient;
  const pools = new Map(net.paymentChains.map((c) => [c.chainId, new RpcPool(c.chainId, c.rpcs)]));
  const ctx = {
    hskChainId: net.hsk.chainId, receiptRegistry: net.hsk.receipts, mandateRegistry: net.hsk.mandates, identityRegistry: net.hsk.identity, hsk: new RpcPool(net.hsk.chainId, net.hsk.rpcs), payment: (id: number) => pools.get(id),
    expect: { guardians: net.guardians, tokens: [...net.paymentChains.map((c) => c.token), ...(net.hsk.directToken ? [net.hsk.directToken] : [])] },
  };
  const out: { receiptHash: string; ok: boolean; failed?: string; detail: string }[] = [];
  for (const r of rows) {
    const rh = String(r.receiptHash) as Hex;
    try {
      if (!/^0x[0-9a-f]{64}$/.test(rh)) throw new Error("receiptHash is not 0x + 64 hex");
      const [raw, , disputed] = (await hsk.readContract({ address: net.hsk.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [rh] })) as unknown as readonly [Record<string, unknown>, boolean, boolean, bigint];
      const receipt = toReceipt(raw);
      const v = await verifyReceiptRetrying(ctx, { receiptHash: rh, receipt, anchorTx: String(r.anchorTx) as Hex }); // ADR-025: a 429 is not a failed row
      const diff: string[] = [];
      if (String(receipt.paymentTxHash).toLowerCase() !== String(r.paymentTx).toLowerCase()) diff.push("paymentTx");
      if (receipt.amount.toString() !== String(r.tokenRaw)) diff.push("tokenRaw");
      if (String(receipt.deliveryHash).toLowerCase() !== String(r.deliveryHash).toLowerCase()) diff.push("deliveryHash");
      if (r.disputed === "true" && !disputed) diff.push("disputed"); // a file can never claim a dispute the chain does not have
      const late = disputed && r.disputed === "false" ? " (disputed on chain AFTER this file's as-of block)" : "";
      const ok = v.ok && diff.length === 0;
      out.push({ receiptHash: rh, ok, ...(ok ? {} : { failed: v.ok ? `file fields differ: ${diff.join(", ")}` : `step ${v.failedStep}` }), detail: v.steps.map((s) => `${s.n}:${s.status}`).join(" ") + late });
    } catch (e) {
      out.push({ receiptHash: rh, ok: false, failed: "error", detail: (e as Error).message.split("\n")[0]! });
    }
  }
  return { ok: out.length > 0 && out.every((x) => x.ok), rows: out };
}

async function main(): Promise<void> {
  const dataDir = join(process.env.LEDGER_OUT_DIR || join(ROOT, "apps/web/public/data"), String(network));
  const net = JSON.parse(readFileSync(join(dataDir, "network.json"), "utf8")) as LedgerNetwork;
  // --latest: every export the ledger published in the current snapshot generation (JSON + CSV, sha256-checked)
  const files: string[] = [];
  if (process.argv.includes("--latest")) {
    const latest = JSON.parse(readFileSync(join(dataDir, "latest.json"), "utf8")) as { exports?: Record<string, { json: { file: string; sha256: string }; csv: { file: string; sha256: string } }> };
    for (const e of Object.values(latest.exports ?? {})) {
      for (const f of [e.json, e.csv]) {
        const text = readFileSync(join(dataDir, f.file), "utf8");
        if (sha256Hex(text) !== f.sha256) throw new Error(`${f.file}: sha256 does not match latest.json`);
        files.push(join(dataDir, f.file));
      }
    }
    if (!files.length) throw new Error("latest.json lists no exports");
  } else if (file) files.push(file);
  else throw new Error("usage: npm run verify-export -- <export.json|export.csv> | --latest [--network rehearsal|testnet]");
  let bad = 0;
  for (const f of files) {
    const r = await verifyExportFile(f, net);
    console.log(`verify-export ${f.replace(ROOT, "")} (${net.label}, from public RPCs):`);
    for (const x of r.rows) console.log(`  ${x.ok ? "✓" : "✗"} ${x.receiptHash}  ${x.detail}${x.failed ? `  — ${x.failed}` : ""}`);
    console.log(r.ok ? `  ${r.rows.length}/${r.rows.length} rows re-verified` : `  ${r.rows.filter((x) => !x.ok).length} of ${r.rows.length} rows FAILED`);
    if (!r.ok) bad++;
  }
  if (bad) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(`verify-export failed: ${(e as Error).message.split("\n")[0]}`);
    process.exit(1);
  });
}
