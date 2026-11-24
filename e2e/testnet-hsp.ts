/**
 * Phase 3 testnet e2e #1 — one HSP purchase anchored on HSK testnet:
 *   buyer discovers a seller (ERC-8004 on 133) → 402 → closed mandate → Guardian → reserve on 133 → co-signed (MPC 2-of-2)
 *   → HSP finalize/submit → payment-safe + own RPC check on Base Sepolia → settle on 133 → delivery → anchor on 133
 *   → feedback on 133 → INDEPENDENT verification (receipt digest, anchor + reservation on 133, Transfer + AuthorizationUsed
 *   on Base Sepolia from a public RPC that is not the Guardian's).
 * LIVE if the allowlist gate is open (testnet:up chose HSP_MODE=live); otherwise HSP MOCK settling a real EIP-3009
 * transfer on Base Sepolia — labelled "HSP mock" everywhere.
 */
import { hashReceipt, receiptDomain, RECEIPT_REGISTRY_ABI, MANDATE_REGISTRY_ABI, MOCK_USDC_ABI, microsToUsd, type Receipt } from "@chainpe/core";
import { offlinePlanner, planCheapestEligible } from "@chainpe/buyer";
import { verifyPaymentTx } from "@chainpe/guardian";
import { chainTiming } from "@chainpe/node-kit";
import { getAddress, type Hex } from "viem";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { BASE_SEPOLIA, HSK_TESTNET, rehearsal } from "../scripts/lib/profile.js";
import { paths } from "../scripts/lib/stack.js";
import { check, evidence, guardianEvents, main, registerMandate, setup, short, step, summary, waitPayment, writeEvidenceMarkdown, type Label } from "./lib/testnet.js";

const title = "PHASE 3 E2E — HSP PURCHASE ANCHORED ON HSK TESTNET";
const S = "e2e/testnet-hsp.ts";

await main(title, async () => {
  const c = await setup(["hspE2e"]);
  const label: Label = c.stack.hspMode === "live" ? "HSP live" : "HSP mock";
  console.log(`${title} (${rehearsal() ? "REHEARSAL — local chains" : "HSK testnet 133 + Base Sepolia"}) — ${label}${label === "HSP mock" ? " (hsp-mock settles a real EIP-3009 transfer on the payment chain; NOT a real HSP payment)" : ""}\n`);
  const hspSellers = c.stack.sellers.filter((s) => s.settlement === "hsp");
  step("stack", `Guardian ${c.stack.guardian.url} · co-signer ${c.stack.cosigner.placement} · MPC payer ${c.stack.mpcPayer}`);

  // ---------------------------------------------------------------- mandate (principal), ≤ 1 USDC per payment (session cap)
  const { mandateId, txHash: mandateTx } = await registerMandate(c, {
    payer: getAddress(c.stack.mpcPayer), paymentChainId: BigInt(BASE_SEPOLIA), token: getAddress(c.stack.paymentUsdc),
    allowedPayeeAgentIds: hspSellers.map((s) => BigInt(s.agentId)), budget: 2_000_000n, maxPerPayment: 1_000_000n, approvalThreshold: 1_000_000n,
  });
  step("0 mandate registered (133)", `mandateId ${short(mandateId)} budget 2.00 USDC, ≤ 1.00 per payment`);
  evidence(S, HSK_TESTNET, mandateTx, "MandateRegistry.register", "HSK testnet (no payment)");

  // ---------------------------------------------------------------- discover + plan (offline planner: cheapest eligible)
  const { sellers, skipped } = await c.buyer.discover();
  const plan = planCheapestEligible(sellers.filter((s) => hspSellers.some((h) => h.agentId === s.agentId.toString())), { minReputation: 0, settlements: ["hsp"] });
  const chosen = await offlinePlanner.choose("Korean market brief for BTC and ETH", plan);
  check(chosen, "an eligible HSP seller was found");
  const running = hspSellers.find((s) => s.agentId === chosen.agentId.toString())!;
  const seller = { ...chosen, baseUrl: running.url, endpoint: running.url }; // testnet: sellers run on this machine (VPS later, manual task)
  step("1 discover (ERC-8004 on 133)", `${sellers.length} sellers (${skipped.length} skipped) · chosen #${chosen.agentId} "${chosen.name}" ${chosen.priceUsd} USD`);
  const route = chosen.routes[0]!;
  const body = route.path === "/brief" ? JSON.stringify({ markets: ["KRW-BTC", "KRW-ETH"] }) : route.path === "/screen" ? JSON.stringify({ addresses: ["0x098B716B8Aaf21512996dC57EB0615e2383E2f96"] }) : JSON.stringify({ text: "Thank you." });
  const before = (await c.base.readContract({ address: getAddress(c.stack.paymentUsdc), abi: MOCK_USDC_ABI, functionName: "balanceOf", args: [getAddress(c.stack.mpcPayer)] })) as bigint;

  // ---------------------------------------------------------------- hire (quote → Guardian → HSP → delivery → receipt)
  const t0 = Date.now();
  // record the checkout as soon as it is quoted: go-live captures this payment's fixtures even if the purchase fails (ADR-009 B4)
  const lastFile = join(paths().shared, "last-hsp-payment.json");
  const res = await c.buyer.hire({
    seller, mandateId, path: route.path, body, waitMs: 900_000,
    onEvent: (e, d) => {
      if (e === "quote") writeFileSync(lastFile, JSON.stringify({ checkoutHash: (d as { checkoutHash: string }).checkoutHash, label, at: new Date().toISOString(), payTo: seller.agentWallet, stage: "quoted" }, null, 2));
    },
  });
  check(res.status === "delivered", `hire delivered (got ${res.status}, state ${String(res.payment.state)})`);
  const p = await waitPayment(c, res.checkoutHash, ["RECEIPTED"]);
  const evs = await guardianEvents(c, res.checkoutHash);
  console.log(`     guardian states: ${evs.map((e) => e.state).join(" → ")}`);
  check((p.mock === true) === (label === "HSP mock"), `Guardian record label matches (${label})`);
  const at = (s: string) => evs.find((e) => e.state === s);
  const reserveTx = String(at("RESERVED")?.detail.reserveTx ?? "");
  step("2 quote (402 + signed checkout)", `checkout ${short(res.checkoutHash)} paymentRequestId ${String(p.paymentRequestId)}`);
  step("3 reserve (MandateRegistry, 133)", `tx ${short(reserveTx)}`);
  evidence(S, HSK_TESTNET, reserveTx, "MandateRegistry.reserve", label);

  // co-sign latency: Reserved included (RESERVED persisted after the confirmation depth) → SIGNED
  const tReserved = Date.parse(String(at("RESERVED")?.at));
  const tSigned = Date.parse(String(at("SIGNED")?.at));
  const depth = chainTiming(HSK_TESTNET, { local: rehearsal() }).confirmations;
  step("4 co-sign (MPC 2-of-2)", `RESERVED → SIGNED ${tSigned - tReserved} ms (co-signer waits ${depth} confirmation(s) on 133 = ~${depth * 2} s, then rules 1–11 + DKLs23) · quote lock 300 s`);
  check(tSigned - tReserved < 120_000, "co-signature well inside HSP's 5-minute quote lock");

  step(`5 paid (${label} → Base Sepolia)`, `payment tx ${short(String(p.paymentTx))} hspStatus ${String(p.hspStatus)} attribution_verified ${String(p.attributionVerified)}`);
  evidence(S, BASE_SEPOLIA, String(p.paymentTx), `EIP-3009 transferWithAuthorization (${label === "HSP mock" ? "hsp-mock relayer" : "HSP Gateway relayer"})`, label);
  step("6 settled (133)", `settle tx ${short(String(p.settleTx))}`);
  evidence(S, HSK_TESTNET, String(p.settleTx), "MandateRegistry.settle", label);
  step("7 delivered (seller)", `${String(res.body).slice(0, 140).replace(/\n/g, " ")}… deliveryHash ${short(res.deliveryHash)}`);
  step("8 receipt anchored (133)", `receiptHash ${short(res.receipt!.receiptHash)} anchor tx ${short(res.receipt!.anchorTx)} acknowledged ${res.receipt!.acknowledged}`);
  evidence(S, HSK_TESTNET, res.receipt!.anchorTx, "ReceiptRegistry.anchor", label);

  // ---------------------------------------------------------------- independent verification (public RPC ≠ Guardian's)
  const reg = c.manifest.contracts;
  const [r, acknowledged] = (await c.hsk.readContract({ address: reg.ReceiptRegistry!.address, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [res.receipt!.receiptHash] })) as unknown as [Receipt, boolean, boolean, bigint];
  check(hashReceipt(receiptDomain(HSK_TESTNET, reg.ReceiptRegistry!.address), r) === res.receipt!.receiptHash, "recomputed EIP-712 receipt digest == anchored receiptHash");
  const resv = (await c.hsk.readContract({ address: reg.MandateRegistry!.address, abi: MANDATE_REGISTRY_ABI, functionName: "getReservation", args: [r.reservationKey] })) as unknown as { status: number; paymentTxHash: Hex; authNonce: Hex; amount: bigint };
  check(Number(resv.status) === 2 && resv.paymentTxHash === r.paymentTxHash && resv.amount === r.amount, "reservation on 133 is Settled with the same paymentTxHash/amount");
  await verifyPaymentTx(c.basePublic, { txHash: r.paymentTxHash, token: getAddress(c.stack.paymentUsdc), payer: r.payer, payTo: r.payTo, value: r.amount, nonce: resv.authNonce, minConfirmations: chainTiming(BASE_SEPOLIA, { local: rehearsal() }).confirmations });
  step("9 independent verification", `digest ✓ anchor ✓ reservation Settled ✓ Transfer + AuthorizationUsed ✓ (public RPC, not the Guardian's) · acknowledged ${acknowledged}`);
  const after = (await c.base.readContract({ address: getAddress(c.stack.paymentUsdc), abi: MOCK_USDC_ABI, functionName: "balanceOf", args: [getAddress(c.stack.mpcPayer)] })) as bigint;
  check(before - after === r.amount, "payer paid exactly the reserved amount, once");

  // ---------------------------------------------------------------- feedback (agent key)
  const fb = await c.buyer.feedback({ agentId: chosen.agentId, receiptHash: res.receipt!.receiptHash, value: 90, paymentRequestId: String(p.paymentRequestId), tag2: chosen.tag ?? "chainpe", endpoint: seller.endpoint });
  step("10 feedback (agent key, 133)", `tx ${short(fb.txHash)} feedbackHash ${short(fb.feedbackHash)}`);
  evidence(S, HSK_TESTNET, fb.txHash, "ReputationRegistry.giveFeedback", "HSK testnet (no payment)");
  step("spend", `paid ${microsToUsd(r.amount)} test-USDC (${label}) · ${((Date.now() - t0) / 1000).toFixed(0)} s end to end`);
  // for go-live: which payment to capture fixtures from
  writeFileSync(lastFile, JSON.stringify({ checkoutHash: res.checkoutHash, paymentRequestId: p.paymentRequestId, payTo: r.payTo, label, at: new Date().toISOString(), cosignMs: tSigned - tReserved, stage: "receipted" }, null, 2));
  console.log(`\nevidence → ${writeEvidenceMarkdown()}`);
  summary(title);
});
