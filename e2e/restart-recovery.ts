/**
 * Phase 2 e2e — restart recovery (PAYMENT-LIFECYCLE §3 rule 6). The Guardian process is killed mid-flow at a persisted
 * state (test hook GUARDIAN_TEST_CRASH_AFTER) and restarted:
 *   A. crash right after SIGNED  → on restart it RESUMES: finalize → submit → payment-safe → settle → receipt
 *   B. crash right after SIGNING (signature may exist) → on restart it RELEASES safely: FAILED → co-signed
 *      cancelAuthorization (the authorization can never land) → release(cancelTx) → RELEASED
 * HSP MOCK + local chains only.
 */
import { MOCK_USDC_ABI, MANDATE_REGISTRY_ABI } from "@chainpe/core";
import type { Hex } from "viem";
import { offlinePlanner, planCheapestEligible } from "@chainpe/buyer";
import { check, events, main, registerMandate, short, startHarness, step, summary, waitState, PAY_CHAIN_ID, type Harness } from "./lib/harness.js";

const title = "PHASE 2 E2E — GUARDIAN RESTART RECOVERY (HSP MOCK, local chains, MPC signer)";

async function crashRun(h: Harness, crashAfter: string, mandateId: Hex) {
  await h.stopGuardian();
  const g = await h.startGuardian({ GUARDIAN_TEST_CRASH_AFTER: crashAfter });
  const crashed = new Promise<number | null>((r) => g.once("exit", (c) => r(c)));
  const { sellers } = await h.buyer.discover();
  const chosen = (await offlinePlanner.choose("translate", planCheapestEligible(sellers, { minReputation: 0, settlements: ["hsp"] })))!;
  const hire = h.buyer.hire({ seller: chosen, mandateId, path: "/translate", body: JSON.stringify({ text: "hello" }), waitMs: 240_000 });
  const code = await crashed;
  step(`Guardian killed after ${crashAfter}`, `process exited ${code} with the payment persisted in ${crashAfter}`);
  await h.startGuardian(); // restart without the hook → boot recovery
  step("Guardian restarted", "boot recovery ran over every non-terminal payment");
  return hire;
}

await main(title, async () => {
  console.log(`${title}\n`);
  const h = await startHarness({ name: "e2e-restart", portBase: 19000, sellers: ["hsp"] });
  try {
    const seller = h.env.sellers.find((s) => s.settlement === "hsp")!;
    const { mandateId } = await registerMandate(h.env, { payer: h.env.mpc.address, paymentChainId: BigInt(PAY_CHAIN_ID), token: h.env.payment.usdc, allowedPayeeAgentIds: [BigInt(seller.agentId)] });

    // ---------------------------------------------------------------- A: crash after SIGNED → resume
    const a = await (await crashRun(h, "SIGNED", mandateId));
    check(a.status === "delivered", `A: delivered after the restart (got ${a.status})`);
    const pa = await waitState(h, a.checkoutHash, ["RECEIPTED"]);
    const sa = (await events(h, a.checkoutHash)).map((e) => e.state);
    console.log(`     A states: ${sa.join(" → ")}`);
    check(sa.filter((x) => x === "SIGNING").length === 1, "A: signed exactly once (no re-sign after restart)");
    step("A: resumed to completion", `paid ${short(String(pa.paymentTx))} settled ${short(String(pa.settleTx))} receipt ${short(String(pa.receiptHash))}`);

    // ---------------------------------------------------------------- B: crash after SIGNING → cancel + release
    const b = await (await crashRun(h, "SIGNING", mandateId));
    check(b.status === "refused", `B: buyer sees the payment released (got ${b.status})`);
    const pb = await waitState(h, b.checkoutHash, ["RELEASED"]);
    const eb = await events(h, b.checkoutHash);
    console.log(`     B states: ${eb.map((e) => e.state).join(" → ")}`);
    const nonce = String(pb.authNonce) as Hex;
    const canceled = await h.pay.getContractEvents({ address: h.env.payment.usdc, abi: MOCK_USDC_ABI, eventName: "AuthorizationCanceled", args: { authorizer: h.env.mpc.address, nonce }, fromBlock: 0n });
    check(canceled.length === 1, "B: the maybe-signed authorization was cancelled on-chain");
    const r = (await h.hsk.readContract({ address: h.env.hsk.contracts.MandateRegistry!, abi: MANDATE_REGISTRY_ABI, functionName: "getReservation", args: [String(pb.reservationKey) as Hex] })) as { status: number; cancelTxHash: Hex };
    check(Number(r.status) === 3 && r.cancelTxHash === pb.cancelTx, "B: reservation Released with the cancel tx hash");
    step("B: released safely", `cancelAuthorization ${short(String(pb.cancelTx))} → release ${short(String(pb.releaseTx))}; nothing paid`);
  } finally {
    await h.stop();
  }
  summary(title);
});
