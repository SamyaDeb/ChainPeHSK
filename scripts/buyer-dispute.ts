/**
 * `npm run buyer:dispute -- <receiptHash> --code not_delivered|wrong_content|late|other --note "…"`
 * The buyer's AGENT KEY (AGENT_KEY in .env, or the rehearsal env with CHAINPE_REHEARSAL=1) signs Dispute{receiptHash,
 * reasonHash} and submits ReceiptRegistry.dispute through the guarded TxSender (testnet 133 / rehearsal only; spend
 * ledger). Refuses before sending if the receipt is unknown, already disputed, past its 24 h window, or not this key's
 * mandate. The exact reason bytes are stored in .data/<profile>/disputes/<receiptHash>.json (ledger:cron publishes them).
 * `--resave` (ADR-015 b-L6): the dispute tx landed but the reason file was lost — rebuild the bytes from the same
 * --code/--note and store them only if they hash to the on-chain reasonHash (nothing is sent).
 */
import { join } from "node:path";
import { SpendLedger } from "@chainpe/node-kit";
import { BuyerSdk, DISPUTE_CODES, saveDisputeReason, type DisputeCode } from "@chainpe/buyer";
import type { Hex } from "viem";
import { HSK_TESTNET, loadEnv, readManifest, rehearsal, roleKey, rpcs } from "./lib/profile.js";
import { paths } from "./lib/stack.js";

const arg = (k: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined);
const receiptHash = process.argv.slice(2).find((a) => /^0x[0-9a-fA-F]{64}$/.test(a)) as Hex | undefined;
const code = (arg("--code") ?? "other") as DisputeCode;
const note = arg("--note") ?? "";

async function main(): Promise<void> {
  if (!receiptHash) throw new Error("usage: npm run buyer:dispute -- <receiptHash 0x…64> --code <code> --note <text>");
  if (!DISPUTE_CODES.includes(code)) throw new Error(`--code must be one of ${DISPUTE_CODES.join(", ")}`);
  const m = readManifest();
  if (!m?.contracts.ReceiptRegistry) throw new Error("no deployment manifest for this profile");
  const env = loadEnv();
  const sdk = new BuyerSdk({
    hskRpcUrl: rpcs(env).hsk[0]!, hskChainId: HSK_TESTNET, agentKey: roleKey(env, "AGENT_KEY"), guardianUrl: "http://127.0.0.1:1", guardianToken: "-", local: rehearsal(), spend: new SpendLedger(paths().spendFile),
    registries: { identity: m.contracts.IdentityRegistry!.address, reputation: m.contracts.ReputationRegistry!.address, receipts: m.contracts.ReceiptRegistry.address, mandates: m.contracts.MandateRegistry!.address },
  });
  if (process.argv.includes("--resave")) {
    const { buildDisputeReason } = await import("@chainpe/buyer");
    const { getEventsChunked, RECEIPT_REGISTRY_ABI } = await import("@chainpe/core");
    const ev = await getEventsChunked(sdk.pub, { address: m.contracts.ReceiptRegistry.address, abi: RECEIPT_REGISTRY_ABI as never, eventName: "ReceiptDisputed", args: { receiptHash }, fromBlock: BigInt(m.contracts.ReceiptRegistry.block ?? 0) });
    const e = ev[0] as { transactionHash?: Hex; args?: { reasonHash?: Hex } } | undefined;
    if (!e?.args?.reasonHash || !e.transactionHash) throw new Error("this receipt has no on-chain dispute");
    const { reason, reasonHash } = buildDisputeReason({ receiptHash, code, note });
    if (reasonHash.toLowerCase() !== e.args.reasonHash.toLowerCase()) throw new Error("--code / --note do not reproduce the on-chain reasonHash");
    const f = saveDisputeReason(join(paths().shared, "disputes"), { receiptHash, reasonHash, reasonJson: reason, disputeTx: e.transactionHash });
    return console.log(`reason re-saved (hash matches the on-chain dispute ${e.transactionHash}): ${f}`);
  }
  const d = await sdk.dispute({ receiptHash, code, note });
  const f = saveDisputeReason(join(paths().shared, "disputes"), { receiptHash, reasonHash: d.reasonHash, reasonJson: d.reason, disputeTx: d.txHash });
  console.log(`disputed ${receiptHash} (${rehearsal() ? "local rehearsal" : "HSK testnet 133"}) · tx ${d.txHash} · reasonHash ${d.reasonHash}\nreason stored: ${f}`);
}

main().catch((e) => {
  console.error(`buyer:dispute refused: ${(e as Error).message.split("\n")[0]}`);
  process.exit(1);
});
