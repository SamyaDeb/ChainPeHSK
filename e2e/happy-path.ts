/**
 * Phase 2 e2e — one A2A purchase on local chains, HSP rail via hsp-mock (chain settlement), MPC 2-of-2 signer:
 *   buyer discovers seller → 402 → closed mandate → Guardian: get_order/prepare/checks → reserve (HSK 133)
 *   → MPC co-sign (co-signer reads the reservation itself) → finalize/submit → payment-safe + own RPC check
 *   → settle → seller delivers (own HSP query + own RPC check) → acknowledged receipt anchored → feedback (agent key)
 * then verifies the receipt (digest, anchor, reservation, transfer).
 *
 *   npm run e2e:phase2                     happy path
 *   npm run e2e:30043  (= --variant 30043) inject 30043 at submit → query first → cancel (co-signed) → release
 *                                          → re-prepare → new nonce → success; the old signature is never resubmitted
 * Everything here is HSP MOCK (mock: true) on local Hardhat chains — no public chain, no real HSP.
 */
import type { Hex } from "viem";
import { microsToUsd, MOCK_USDC_ABI } from "@chainpe/core";
import { offlinePlanner, planCheapestEligible } from "@chainpe/buyer";
import { balance, check, events, main, registerMandate, short, startHarness, step, summary, verifyReceipt, waitState, PAY_CHAIN_ID } from "./lib/harness.js";

const variant30043 = process.argv.includes("--variant") && process.argv[process.argv.indexOf("--variant") + 1] === "30043";
const title = variant30043 ? "PHASE 2 E2E — 30043 VARIANT (HSP MOCK, local chains)" : "PHASE 2 E2E — HAPPY PATH (hsp rail via HSP MOCK, MPC signer, local chains)";

await main(title, async () => {
  console.log(`${title}\nNo public chain, no real HSP, no LLM. Every HSP result is mock: true.\n`);
  const h = await startHarness({ name: variant30043 ? "e2e-30043" : "e2e-happy", portBase: variant30043 ? 18600 : 18500, sellers: ["hsp"] });
  try {
    const seller = h.env.sellers.find((s) => s.settlement === "hsp")!;
    step("local stack", `HSK 133 ${h.env.hsk.rpcUrl} · payment 84532 ${h.env.payment.rpcUrl} · hsp-mock ${h.mock.url} (mock: true)`);
    step("MPC payer (2-of-2 DKLs23)", `${h.env.mpc.address} — share A: Guardian process, share B: co-signer process`);

    // ---------------------------------------------------------------- mandate (principal)
    const { mandateId, txHash: mandateTx } = await registerMandate(h.env, {
      payer: h.env.mpc.address, paymentChainId: BigInt(PAY_CHAIN_ID), token: h.env.payment.usdc, allowedPayeeAgentIds: [BigInt(seller.agentId)],
      budget: 5_000_000n, maxPerPayment: 1_000_000n, approvalThreshold: 1_000_000n,
    });
    step("0 mandate registered (HSK)", `mandateId ${short(mandateId)} tx ${short(mandateTx)} budget 5.00 USDC`);

    // ---------------------------------------------------------------- discover + plan (offline planner)
    const { sellers, skipped } = await h.buyer.discover();
    const plan = planCheapestEligible(sellers, { minReputation: 0, settlements: ["hsp"] });
    const chosen = await offlinePlanner.choose("translate 'hello' to Korean", plan);
    check(chosen && chosen.agentId === BigInt(seller.agentId), "planner chose the hsp seller");
    step("1 discover (ERC-8004)", `${sellers.length} sellers (${skipped.length} skipped); chosen #${chosen.agentId} "${chosen.name}" ${chosen.priceUsd} USD, reputation raw ${chosen.reputation.raw} / backed ${chosen.reputation.backed}`);

    if (variant30043) {
      await fetch(new URL("/__mock/faults", h.mock.url), { method: "POST", body: JSON.stringify({ force30043Next: true }) });
      step("fault injected", "hsp-mock: next submit_payment → 30043 (quote rejected)");
    }
    const before = { payer: await balance(h.pay, h.env.payment.usdc, h.env.mpc.address), seller: await balance(h.pay, h.env.payment.usdc, seller.wallet) };

    // ---------------------------------------------------------------- hire
    const res = await h.buyer.hire({ seller: chosen, mandateId, path: "/translate", body: JSON.stringify({ text: "hello" }), waitMs: 180_000 });
    check(res.status === "delivered", `hire delivered (got ${res.status}, state ${String(res.payment.state)})`);
    const p = await waitState(h, res.checkoutHash, ["RECEIPTED"]);
    step("2 quote (402 + signed checkout)", `checkout ${short(res.checkoutHash)} flow ${String(p.flowId).slice(0, 8)}… paymentRequestId ${String(p.paymentRequestId)}`);
    const evs = await events(h, res.checkoutHash);
    const states = evs.map((e) => e.state);
    console.log(`     guardian states: ${states.join(" → ")}`);
    check(p.mock === true, "Guardian record is mock: true");
    for (const need of ["ORDER_LOADED", "PREPARED", "CHECKED", "RESERVING", "RESERVED", "SIGNING", "SIGNED", "SUBMITTING", "SUBMITTED", "SAFE", "SETTLING", "SETTLED", "ANCHORING", "RECEIPTED"]) {
      check(states.includes(need), `state ${need} reached`);
    }
    const reserveTxs = evs.filter((e) => e.state === "RESERVED").map((e) => String(e.detail.reserveTx));
    step("3 reserve (HSK MandateRegistry)", `tx ${reserveTxs.map(short).join(", ")}`);
    step("4 co-sign (MPC 2-of-2)", `signer ${String((p.signer as { kind: string }).kind)}, prevention ${String((p.signer as { prevention: boolean }).prevention)}`);

    if (variant30043) {
      check(Number(p.attempt) === 2, "second attempt succeeded");
      const failed = evs.find((e) => e.state === "FAILED")!;
      check(failed.detail.hspCode === 30043 && failed.detail.queryStatus === "payment-required", "30043 surfaced; query first showed no payment");
      const cancel = evs.find((e) => e.state === "RELEASING" && e.detail.cancelTx);
      const released = evs.find((e) => e.state === "RELEASED");
      check(cancel && released, "cancel + release recorded");
      step("  30043 at submit", `query_payment first → ${String(failed.detail.queryStatus)} → rule: ${String(failed.detail.rule)}`);
      step("  cancelAuthorization (84532)", `co-signed cancel tx ${short(String(cancel.detail.cancelTx))}`);
      step("  release (HSK)", `tx ${short(String(released.detail.releaseTx))} cancelTxHash ${short(String(released.detail.cancelTxHash))}`);
      const nonces = (await h.hsk.getContractEvents({ address: h.env.hsk.contracts.MandateRegistry!, abi: (await import("@chainpe/core")).MANDATE_REGISTRY_ABI, eventName: "Reserved", args: { checkoutHash: res.checkoutHash as Hex }, fromBlock: 0n })).map((l) => (l.args as { authNonce: Hex }).authNonce);
      check(nonces.length === 2 && nonces[0] !== nonces[1], "two reservations, two different authNonces");
      const canceled = await h.pay.getContractEvents({ address: h.env.payment.usdc, abi: MOCK_USDC_ABI, eventName: "AuthorizationCanceled", args: { authorizer: h.env.mpc.address, nonce: nonces[0] }, fromBlock: 0n });
      check(canceled.length === 1, "old authorization cancelled on-chain (can never be used)");
      const st = (await (await fetch(new URL("/__mock/state", h.mock.url))).json()) as { orders: { payment?: unknown }[] };
      step("  re-prepare → new nonce", `nonce ${short(nonces[0])} cancelled; nonce ${short(nonces[1])} paid; old signature never resubmitted (${st.orders.length} order, 1 payment)`);
    }

    step("5 paid (HSP mock → 84532)", `payment tx ${short(String(p.paymentTx))} hspStatus ${String(p.hspStatus)} attribution_verified ${String(p.attributionVerified)}`);
    step("6 settled (HSK)", `settle tx ${short(String(p.settleTx))}`);
    step("7 delivered (seller)", `${res.body} · deliveryHash ${short(res.deliveryHash)}`);
    step("8 receipt anchored (acknowledged)", `receiptHash ${short(res.receipt!.receiptHash)} anchor tx ${short(res.receipt!.anchorTx)} acknowledged ${res.receipt!.acknowledged}`);
    const after = { payer: await balance(h.pay, h.env.payment.usdc, h.env.mpc.address), seller: await balance(h.pay, h.env.payment.usdc, seller.wallet) };
    check(before.payer - after.payer === BigInt(String(p.amount)) && after.seller - before.seller === BigInt(String(p.amount)), "balances moved exactly token_total_raw once");
    step("  balances (84532 USDC mock)", `payer −${microsToUsd(before.payer - after.payer)} · seller +${microsToUsd(after.seller - before.seller)} (exactly once)`);

    // ---------------------------------------------------------------- verify the receipt independently
    const v = await verifyReceipt(h, res.receipt!.receiptHash);
    step("9 receipt verified", `digest ✓ anchor ✓ reservation Settled ✓ transfer ✓ (rail ${v.receipt.rail}, hspStatus ${v.receipt.hspStatus}, acknowledged ${v.acknowledged})`);

    // ---------------------------------------------------------------- feedback by the agent key
    const fb = await h.buyer.feedback({ agentId: chosen.agentId, receiptHash: res.receipt!.receiptHash, value: 90, paymentRequestId: String(p.paymentRequestId), tag2: "translate", endpoint: chosen.endpoint });
    check(fb.feedbackHash !== `0x${"00".repeat(32)}`, "feedbackHash is not 0x0");
    const again = (await h.buyer.discover()).sellers.find((s) => s.agentId === chosen.agentId)!;
    check(again.reputation.backed === 1, "feedback counts as payment-backed");
    step("10 feedback (agent key)", `tx ${short(fb.txHash)} feedbackHash ${short(fb.feedbackHash)} → raw ${again.reputation.raw} / backed ${again.reputation.backed}, score ${again.reputation.score} (${again.reputation.label})`);

    console.log(`\nFinal receipt (anchored on HSK 133, HSP MOCK — mock: true):\n${JSON.stringify(v.receipt, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2)}`);
  } finally {
    await h.stop();
  }
  summary(title);
});
