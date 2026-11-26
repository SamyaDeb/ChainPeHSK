/**
 * Attack A4 — tampered receipt (SECURITY T11). The latest anchored receipt is shown with ONE field changed (amount +1,
 * then the deliveryHash). The ledger's 5-step verification — the same code /proof runs in the browser — must fail at
 * step 1 (digest) for the tampered copy and pass all steps for the genuine one. Public RPCs only.
 */
import { createPublicClient, http, type Hex } from "viem";
import { RECEIPT_REGISTRY_ABI } from "@chainpe/core";
import { emptyHskIndex, indexHsk, RpcPool, toReceipt, verifyReceipt, verifyReceiptRetrying } from "@chainpe/ledger";
import { buildLedgerNetwork } from "../../scripts/lib/ledger-net.js";
import { check, main, recordAttack, setup, short, step, summary } from "./lib.js";

const title = "ATTACK A4 — tampered receipt fails verification";

await main(title, async () => {
  const c = await setup(["hspE2e"]);
  const net = buildLedgerNetwork();
  const pub = createPublicClient({ transport: http(net.hsk.rpcs[0]!) });
  const ix = await indexHsk(pub as never, { mandates: net.hsk.mandates, receipts: net.hsk.receipts, index: emptyHskIndex(BigInt(net.hsk.fromBlock)) });
  const anchor = [...ix.anchors.values()].sort((a, b) => Number(b.anchorBlock - a.anchorBlock))[0];
  check(anchor, "an anchored receipt exists (run a purchase first)");
  const [raw] = (await pub.readContract({ address: net.hsk.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [anchor!.receiptHash] })) as unknown as readonly [Record<string, unknown>];
  const genuine = toReceipt(raw);
  const pays = new Map(net.paymentChains.map((p) => [p.chainId, new RpcPool(p.chainId, p.rpcs)]));
  const ctx = { hskChainId: net.hsk.chainId, receiptRegistry: net.hsk.receipts, mandateRegistry: net.hsk.mandates, identityRegistry: net.hsk.identity, hsk: new RpcPool(net.hsk.chainId, net.hsk.rpcs), payment: (id: number) => pays.get(id) };
  // a throttled public RPC makes a step "error" (UNVERIFIED), never "fail": only that case is retried (ADR-025)
  const ok = await verifyReceiptRetrying(ctx, { receiptHash: anchor!.receiptHash, receipt: genuine, anchorTx: anchor!.anchorTx }, { onRetry: (i, v) => console.log(`  … transient RPC error (${v.steps.filter((s) => s.status === "error").map((s) => `${s.n}: ${s.detail.slice(0, 90)}`).join("; ")}) — retry ${i}/4`) });
  check(ok.ok, `genuine receipt verifies (${ok.steps.map((s) => `${s.n}:${s.status}${s.status === "pass" ? "" : ` ${s.detail.slice(0, 120)}`}`).join(" ")})`);
  step("genuine receipt", `${short(anchor!.receiptHash)} — all 5 steps ${ok.steps.map((s) => s.status).join("/")}`);
  const bad1 = await verifyReceipt(ctx, { receiptHash: anchor!.receiptHash, receipt: { ...genuine, amount: genuine.amount + 1n }, anchorTx: anchor!.anchorTx });
  const bad2 = await verifyReceipt(ctx, { receiptHash: anchor!.receiptHash, receipt: { ...genuine, deliveryHash: `0x${"11".repeat(32)}` as Hex }, anchorTx: anchor!.anchorTx });
  check(!bad1.ok && bad1.failedStep === 1 && bad1.steps.slice(1).every((s) => s.status === "skip"), "tampered amount fails at step 1");
  check(!bad2.ok && bad2.failedStep === 1, "tampered deliveryHash fails at step 1");
  step("tampered copies", `amount+1 → ✗ step 1 (${bad1.steps[0]!.detail.slice(0, 70)}…) · deliveryHash → ✗ step 1`);
  recordAttack(c, {
    id: "A4", title: "Tampered receipt", tried: `receipt ${short(anchor!.receiptHash)} shown with amount +1 and with another deliveryHash`, stoppedBy: "5-step verification: the recomputed EIP-712 digest differs (step 1)", passed: true,
    evidence: [{ kind: "verify-step", text: `tampered amount → fails at step 1: ${bad1.steps[0]!.detail.slice(0, 140)}` }, { kind: "verify-step", text: "genuine receipt passes all 5 steps from public RPCs", chainId: net.hsk.chainId, tx: anchor!.anchorTx }],
  });
  summary(title);
});
