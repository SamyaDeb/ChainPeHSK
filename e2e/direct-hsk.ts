/**
 * Phase 2 e2e — the same purchase on the DIRECT HSK RAIL (not HSP), PAYMENT-LIFECYCLE §6: no HSP calls; the Guardian
 * builds the EIP-3009 message for the HSK "Bridged USDC"/"2" mock (domain read from DOMAIN_SEPARATOR at boot), the
 * co-signer joins against the reservation, the Guardian's HSK writer submits transferWithAuthorization on chain 133,
 * receipt rail = 1 with flowIdHash = cartHash = paymentHash = 0 and hspStatus = 0. Local chains only.
 */
import { offlinePlanner, planCheapestEligible } from "@chainpe/buyer";
import { ZERO_HASH } from "@chainpe/core";
import { balance, check, events, main, registerMandate, short, startHarness, step, summary, verifyReceipt, waitState, HSK_CHAIN_ID } from "./lib/harness.js";

const title = "PHASE 2 E2E — DIRECT HSK RAIL (not HSP; Bridged USDC mock on local chain 133, MPC signer)";

await main(title, async () => {
  console.log(`${title}\n`);
  const h = await startHarness({ name: "e2e-direct", portBase: 18800, sellers: ["direct-hsk"] });
  try {
    const seller = h.env.sellers.find((s) => s.settlement === "direct-hsk")!;
    const token = h.env.hsk.contracts.BridgedUSDC!;
    const { mandateId } = await registerMandate(h.env, { payer: h.env.mpc.address, paymentChainId: BigInt(HSK_CHAIN_ID), token, allowedPayeeAgentIds: [BigInt(seller.agentId)] });
    step("mandate (paymentChainId 133, Bridged USDC)", `mandateId ${short(mandateId)}`);
    const { sellers } = await h.buyer.discover();
    const chosen = await offlinePlanner.choose("translate", planCheapestEligible(sellers, { minReputation: 0, settlements: ["direct-hsk"] }));
    check(chosen && chosen.agentId === BigInt(seller.agentId), "planner chose the direct-rail seller");
    step("discover", `#${chosen.agentId} "${chosen.name}" settlement ${chosen.settlement}`);
    const before = { payer: await balance(h.hsk, token, h.env.mpc.address), seller: await balance(h.hsk, token, seller.wallet) };
    const res = await h.buyer.hire({ seller: chosen, mandateId, path: "/translate", body: JSON.stringify({ text: "thank you" }) });
    check(res.status === "delivered", `delivered (got ${res.status})`);
    check(res.quote.settlement === "direct-hsk" && String(res.quote.checkout.flowId) === "", "402 says direct-hsk, no HSP flowId");
    const p = await waitState(h, res.checkoutHash, ["RECEIPTED"]);
    const states = (await events(h, res.checkoutHash)).map((e) => e.state);
    console.log(`     guardian states: ${states.join(" → ")}`);
    check(!states.includes("ORDER_LOADED") && !states.includes("SUBMITTED"), "no HSP steps on the direct rail");
    check(p.label === "direct HSK rail (not HSP)" && p.mock === false, "labelled direct HSK rail (not HSP), not mock");
    step("quote (402, direct-hsk)", `checkout ${short(res.checkoutHash)} paymentRequestId ${String(p.paymentRequestId)} (= checkoutId)`);
    step("reserve (cartHash = 0)", `tx ${short(String(p.reserveTx))}`);
    step("co-sign (MPC) + HSK writer submit", `transferWithAuthorization tx ${short(String(p.paymentTx))} on chain 133`);
    step("settle", `tx ${short(String(p.settleTx))}`);
    step("delivered", `${res.body}`);
    const v = await verifyReceipt(h, res.receipt!.receiptHash);
    check(v.receipt.rail === 1 && v.receipt.flowIdHash === ZERO_HASH && v.receipt.cartHash === ZERO_HASH && v.receipt.paymentHash === ZERO_HASH && v.receipt.hspStatus === 0, "rail-1 receipt fields zeroed");
    step("receipt (rail 1) verified", `receiptHash ${short(res.receipt!.receiptHash)} anchor ${short(res.receipt!.anchorTx)} flowIdHash=cartHash=paymentHash=0 hspStatus=0`);
    const after = { payer: await balance(h.hsk, token, h.env.mpc.address), seller: await balance(h.hsk, token, seller.wallet) };
    check(before.payer - after.payer === 500_000n && after.seller - before.seller === 500_000n, "0.50 Bridged USDC moved once");
    step("balances (Bridged USDC mock)", "payer −0.50 · seller +0.50");
  } finally {
    await h.stop();
  }
  summary(title);
});
