/**
 * Attack A2 — over budget (SECURITY T3). A mandate with room for ONE 0.20 payment; the agent hires twice. The first
 * settles; the second reaches MandateRegistry.reserve, which REVERTS with OverBudget() — and the Guardian sends that
 * reverting tx with a fixed gas limit on purpose (RESERVE_REVERT_EVIDENCE), so a real reverted transaction exists on HSK
 * (the rehearsal chain mines reverts: HARDHAT_REAL_CHAIN_SEMANTICS=1). Evidence: the reverted tx hash + decoded error.
 */
import { decodeErrorResult, getAddress, type Hex } from "viem";
import { MANDATE_REGISTRY_ABI } from "@chainpe/core";
import { HSK_TESTNET } from "../../scripts/lib/profile.js";
import { candidate, check, evidence, guardianGet, main, recordAttack, registerMandate, REQUESTS, setup, short, step, summary } from "./lib.js";

const title = "ATTACK A2 — over budget (reverted reserve on HSK)";

await main(title, async () => {
  const c = await setup(["hspE2e"]);
  const s = await candidate(c, "kr-market-data");
  const { mandateId } = await registerMandate(c, { payer: getAddress(c.stack.mpcPayer), paymentChainId: 84532n, token: getAddress(c.stack.paymentUsdc), allowedPayeeAgentIds: [s.agentId], budget: 250_000n, maxPerPayment: 250_000n, approvalThreshold: 250_000n });
  step("mandate", `budget 0.25 USDC (room for one 0.20 payment) · ${short(mandateId)}`);
  const first = await c.buyer.hire({ seller: s, mandateId, ...REQUESTS["kr-market-data"]!, waitMs: 300_000 });
  check(first.status === "delivered", `first payment delivered (${first.status})`);
  step("first payment", `${first.status} · checkout ${short(first.checkoutHash)}`);

  let checkoutHash: Hex | undefined;
  const second = await c.buyer.hire({ seller: s, mandateId, ...REQUESTS["kr-market-data"]!, waitMs: 180_000, onEvent: (e, d) => { if (e === "quote") checkoutHash = (d as { checkoutHash: Hex }).checkoutHash; } }).catch((e: Error) => ({ status: "error", error: e.message }));
  const rec = (await guardianGet<{ state: string; refusal?: { code: string; detail?: string }; reserveTx?: Hex }>(c, `/v1/payments/${checkoutHash}`)).json;
  check(rec.state === "REFUSED" && rec.refusal?.code === "RESERVE_REVERTED", `second payment REFUSED by a reverted reserve (state ${rec.state}, ${rec.refusal?.code}, ${JSON.stringify(second).slice(0, 120)})`);
  check(rec.reserveTx, "the reverted reserve tx hash is recorded");
  const rc = await c.hsk.getTransactionReceipt({ hash: rec.reserveTx! });
  check(rc.status === "reverted", `reserve tx ${rec.reserveTx} is mined and REVERTED`);
  // decode the revert reason by replaying the call at the tx's block
  const tx = await c.hsk.getTransaction({ hash: rec.reserveTx! });
  let reason = rec.refusal?.detail ?? "";
  try {
    await c.hsk.call({ to: tx.to!, data: tx.input, account: tx.from, blockNumber: rc.blockNumber - 1n });
  } catch (e) {
    const data = ((e as { cause?: { data?: Hex } }).cause?.data ?? (e as { data?: Hex }).data) as Hex | undefined;
    if (data) reason = decodeErrorResult({ abi: MANDATE_REGISTRY_ABI, data }).errorName;
  }
  check(/OverBudget/.test(reason), `revert reason OverBudget() (got ${reason})`);
  evidence("e2e/attacks/a2-over-budget.ts", HSK_TESTNET, rec.reserveTx, "MandateRegistry.reserve REVERTED OverBudget() (attack A2)", "HSK testnet (no payment)");
  step("second payment → reserve", `REVERTED ${reason}() · tx ${short(rec.reserveTx)} (block ${rc.blockNumber}) · nothing signed`);
  recordAttack(c, {
    id: "A2", title: "Over budget", tried: "a second 0.20 USDC payment on a 0.25 USDC mandate", stoppedBy: "MandateRegistry.reserve reverts with OverBudget(); the co-signer never sees a reservation", passed: true,
    evidence: [{ kind: "reverted-tx", text: `reserve reverted with ${reason}()`, chainId: HSK_TESTNET, tx: rec.reserveTx! }],
  });
  summary(title);
});
