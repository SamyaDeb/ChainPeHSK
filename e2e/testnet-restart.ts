/**
 * Phase 3 restart drill on testnet: the Guardian is started with GUARDIAN_TEST_CRASH_AFTER=SIGNED (it exits right
 * after persisting SIGNED, i.e. holding a live co-signed authorization), then restarted normally. Boot recovery must
 * resume (submit → payment-safe → settle) or release correctly — and the payer must pay AT MOST once.
 */
import type { ChildProcess } from "node:child_process";
import { getAddress, type Hex } from "viem";
import { MANDATE_REGISTRY_ABI, MOCK_USDC_ABI } from "@chainpe/core";
import { BASE_SEPOLIA, HSK_TESTNET, rehearsal } from "../scripts/lib/profile.js";
import { killOne, startGuardian } from "../scripts/lib/stack.js";
import { check, evidence, guardianEvents, main, registerMandate, setup, short, step, summary, waitPayment, writeEvidenceMarkdown, type Label } from "./lib/testnet.js";

const title = "PHASE 3 RESTART DRILL — Guardian killed after SIGNED, restarted (testnet)";
const S = "e2e/testnet-restart.ts";

await main(title, async () => {
  const c = await setup(["hspE2e"]);
  const label: Label = c.stack.hspMode === "live" ? "HSP live" : "HSP mock";
  console.log(`${title} (${rehearsal() ? "REHEARSAL — local chains" : "HSK testnet 133 + Base Sepolia"}) — ${label}\n`);
  const seller = c.stack.sellers.find((s) => s.slug === "kr-market-data")!;
  const { mandateId, txHash } = await registerMandate(c, { payer: getAddress(c.stack.mpcPayer), paymentChainId: BigInt(BASE_SEPOLIA), token: getAddress(c.stack.paymentUsdc), allowedPayeeAgentIds: [BigInt(seller.agentId)], budget: 1_000_000n });
  evidence(S, HSK_TESTNET, txHash, "MandateRegistry.register (restart drill)", "HSK testnet (no payment)");
  killOne("guardian", "SIGTERM");
  await new Promise((r) => setTimeout(r, 1500));
  const crashing: ChildProcess = await startGuardian({ GUARDIAN_TEST_CRASH_AFTER: "SIGNED" });
  const exited = new Promise<number | null>((r) => crashing.once("exit", (code) => r(code)));
  step("Guardian (crash mode)", "will exit right after persisting SIGNED");
  const { sellers } = await c.buyer.discover();
  const cand = sellers.find((s) => s.agentId.toString() === seller.agentId)!;
  let checkoutHash: Hex | undefined;
  const hire = c.buyer.hire({ seller: { ...cand, baseUrl: seller.url, endpoint: seller.url }, mandateId, path: "/brief", body: JSON.stringify({ markets: ["KRW-BTC"] }), waitMs: 900_000, onEvent: (e, d) => { if (e === "quote") checkoutHash = (d as { checkoutHash: Hex }).checkoutHash; } }).catch((e: unknown) => ({ error: e }));
  const code = await Promise.race([exited, new Promise<"timeout">((r) => setTimeout(() => r("timeout"), 600_000))]);
  check(code !== "timeout", "Guardian crashed after SIGNED");
  check(checkoutHash, "checkout known");
  step("crash after SIGNED", `Guardian exited (${String(code)}) holding a co-signed authorization for ${short(checkoutHash)}`);
  await startGuardian();
  step("Guardian restarted", "boot recovery runs");
  const p = await waitPayment(c, checkoutHash!, ["SETTLED", "ANCHORING", "RECEIPTED", "RELEASED"], 900_000);
  const evs = await guardianEvents(c, checkoutHash!);
  console.log(`     guardian states: ${evs.map((e) => e.state).join(" → ")}`);
  const resv = (await c.hsk.readContract({ address: c.manifest.contracts.MandateRegistry!.address, abi: MANDATE_REGISTRY_ABI, functionName: "getReservation", args: [p.reservationKey as Hex] })) as unknown as { status: number; authNonce: Hex };
  const used = (await c.base.readContract({ address: getAddress(c.stack.paymentUsdc), abi: MOCK_USDC_ABI, functionName: "authorizationState", args: [getAddress(c.stack.mpcPayer), resv.authNonce] })) as boolean;
  check((p.mock === true) === (label === "HSP mock"), `Guardian record label matches (${label})`);
  if (p.state === "RELEASED") {
    // authorizationState is true for used AND cancelled — tell them apart by the logs (ADR-009 B8)
    const { getEventsChunked } = await import("@chainpe/node-kit");
    const from = (await c.base.getBlockNumber()) - 20_000n;
    const ev = async (eventName: string) => getEventsChunked(c.basePublic, { address: getAddress(c.stack.paymentUsdc), abi: MOCK_USDC_ABI as never, eventName, args: { authorizer: getAddress(c.stack.mpcPayer), nonce: resv.authNonce }, fromBlock: from > 0n ? from : 0n });
    const usedLogs = await ev("AuthorizationUsed");
    check(Number(resv.status) === 3 && usedLogs.length === 0, "released → the authorization was never used (no AuthorizationUsed)");
    check(!used || (await ev("AuthorizationCanceled")).length === 1, "if its state is set, it was CANCELLED on-chain");
    step("recovered: RELEASED", `reservation released (${String(p.releaseTx ?? "")})`);
  } else {
    check(Number(resv.status) === 2 && used, "resumed → paid once and settled on 133");
    step("recovered: resumed + settled", `payment ${short(String(p.paymentTx))} settle ${short(String(p.settleTx))} — paid exactly once`);
    evidence(S, BASE_SEPOLIA, String(p.paymentTx), "EIP-3009 payment after Guardian restart", label);
    evidence(S, HSK_TESTNET, String(p.settleTx), "MandateRegistry.settle after restart", label);
  }
  await Promise.race([hire, new Promise((r) => setTimeout(r, 30_000))]); // the buyer's original call may have failed while the Guardian was down — expected
  console.log(`\nevidence → ${writeEvidenceMarkdown()}`);
  summary(title);
});
