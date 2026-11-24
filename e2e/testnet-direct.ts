/**
 * Phase 3 testnet e2e #2 — the direct HSK rail on testnet 133 with OUR "Bridged USDC"/"2" MockUSDC (rail = 1):
 * buyer hires the direct-rail instance of the translation seller → Guardian builds the EIP-3009 authorization → reserve
 * → MPC co-sign → the Guardian's HSK writer submits transferWithAuthorization on 133 → own RPC check → settle → deliver
 * → anchor (rail 1). Labelled "direct HSK rail (not HSP)" everywhere; it never counts toward HSP payment numbers.
 */
import { hashReceipt, receiptDomain, RECEIPT_REGISTRY_ABI, microsToUsd, type Receipt } from "@chainpe/core";
import { verifyPaymentTx } from "@chainpe/guardian";
import { getAddress } from "viem";
import { HSK_TESTNET, rehearsal } from "../scripts/lib/profile.js";
import { DIRECT_SELLER } from "../scripts/testnet-up.js";
import { check, evidence, guardianEvents, main, registerMandate, setup, short, step, summary, waitPayment, writeEvidenceMarkdown } from "./lib/testnet.js";

const title = "PHASE 3 E2E — DIRECT HSK RAIL ON TESTNET 133 (not HSP)";
const S = "e2e/testnet-direct.ts";
const L = "direct HSK rail (not HSP)" as const;

await main(title, async () => {
  const c = await setup(["direct"]);
  console.log(`${title} (${rehearsal() ? "REHEARSAL — local chains" : "HSK testnet 133"}) — token: our MockUSDC "Bridged USDC"/"2" (test token, not real USDC)\n`);
  const direct = c.stack.sellers.find((s) => s.slug === DIRECT_SELLER.slug)!;
  const token = getAddress(c.manifest.contracts.BridgedUSDC!.address);
  const { mandateId, txHash } = await registerMandate(c, { payer: getAddress(c.stack.mpcPayer), paymentChainId: BigInt(HSK_TESTNET), token, allowedPayeeAgentIds: [BigInt(direct.agentId)], budget: 2_000_000n });
  step("0 mandate (133, Bridged USDC mock)", `mandateId ${short(mandateId)}`);
  evidence(S, HSK_TESTNET, txHash, "MandateRegistry.register (direct rail)", "HSK testnet (no payment)");
  const { sellers } = await c.buyer.discover();
  const reg = sellers.find((s) => s.agentId.toString() === direct.agentId)!;
  check(reg, "translate seller found on ERC-8004");
  // the same agent (same agentWallet) runs a second `chainpe start --settlement direct-hsk` instance
  const seller = { ...reg, settlement: "direct-hsk" as const, baseUrl: direct.url, endpoint: `${direct.url}/translate`, priceUsd: reg.priceUsd };
  const res = await c.buyer.hire({ seller, mandateId, path: "/translate", body: JSON.stringify({ text: "Your order has been shipped." }), waitMs: 600_000 });
  check(res.status === "delivered", `delivered (got ${res.status})`);
  check(res.quote.settlement === "direct-hsk", "the 402 said direct-hsk");
  const p = await waitPayment(c, res.checkoutHash, ["RECEIPTED"]);
  const evs = await guardianEvents(c, res.checkoutHash);
  console.log(`     guardian states: ${evs.map((e) => e.state).join(" → ")}`);
  check(String(p.label ?? "").includes("direct HSK rail"), "Guardian labels it direct HSK rail (not HSP)");
  const reserveTx = String(evs.find((e) => e.state === "RESERVED")?.detail.reserveTx ?? "");
  evidence(S, HSK_TESTNET, reserveTx, "MandateRegistry.reserve (direct)", L);
  step("1 reserved + co-signed (MPC)", `reserve ${short(reserveTx)}`);
  step("2 paid on 133 (transferWithAuthorization)", `tx ${short(String(p.paymentTx))}`);
  evidence(S, HSK_TESTNET, String(p.paymentTx), "Bridged USDC (mock) transferWithAuthorization", L);
  evidence(S, HSK_TESTNET, String(p.settleTx), "MandateRegistry.settle (direct)", L);
  evidence(S, HSK_TESTNET, res.receipt!.anchorTx, "ReceiptRegistry.anchor (rail 1)", L);
  const [r] = (await c.hsk.readContract({ address: c.manifest.contracts.ReceiptRegistry!.address, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [res.receipt!.receiptHash] })) as unknown as [Receipt];
  check(Number(r.rail) === 1 && Number(r.hspStatus) === 0 && /^0x0+$/.test(r.flowIdHash) && /^0x0+$/.test(r.paymentHash), "receipt rail = 1, no HSP fields");
  check(hashReceipt(receiptDomain(HSK_TESTNET, c.manifest.contracts.ReceiptRegistry!.address), r) === res.receipt!.receiptHash, "receipt digest recomputed");
  const resv = (await c.hsk.readContract({ address: c.manifest.contracts.MandateRegistry!.address, abi: (await import("@chainpe/core")).MANDATE_REGISTRY_ABI, functionName: "getReservation", args: [r.reservationKey] })) as unknown as { authNonce: `0x${string}` };
  await verifyPaymentTx(c.hsk, { txHash: r.paymentTxHash, token, payer: r.payer, payTo: r.payTo, value: r.amount, nonce: resv.authNonce });
  step("3 receipt (rail 1) verified (HSK RPC — the only public 133 RPC, also the Guardian's: NOT independent)", `receiptHash ${short(res.receipt!.receiptHash)} · ${microsToUsd(r.amount)} test "Bridged USDC" (mock) · ${String(res.body).slice(0, 80)}`);
  console.log(`\nevidence → ${writeEvidenceMarkdown()}`);
  summary(title);
});
