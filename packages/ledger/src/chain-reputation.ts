/**
 * Payment-backed reputation read from chain (DATA-FORMATS §9): ERC-8004 NewFeedback events (+ their data: feedback files,
 * hash-checked) joined with anchored receipts and the paying mandate's agent key. Used by the buyer (discovery) and by
 * the Guardian (off-chain `minReputation`, step 7e). Minimal Phase 2 version; Phase 4 adds the reviewer-set filter + wash flag.
 */
import { getAddress, keccak256, type Address, type Hex, type PublicClient, type Abi } from "viem";
import { getEventsChunked, MANDATE_REGISTRY_ABI, RECEIPT_REGISTRY_ABI, REPUTATION_REGISTRY_ABI } from "@chainpe/core";
import { paymentBackedScore, type AnchoredReceipt, type FeedbackEntry, type ReputationSummary } from "./reputation.js";

export interface Registries {
  identity: Address;
  reputation: Address;
  receipts: Address;
  mandates: Address;
  /** first block to scan (the registries' deploy block; public RPCs cap getLogs ranges — ADR-007) */
  fromBlock?: bigint;
  /**
   * ADR-012 R1: only receipts of mandates guarded by these Guardian addresses (and, if given, signed by these principals)
   * can back a review. Anyone can register a self-guarded mandate, settle it with a made-up tx hash and anchor it — such a
   * receipt must never make a review "payment-backed". Unset = no receipt counts (fail closed).
   */
  trustedGuardians?: Address[];
  trustedPrincipals?: Address[];
  /** ADR-012 R1: optional payment-chain check (Transfer + AuthorizationUsed); a receipt it rejects never backs a review */
  verifyPayment?: (r: { paymentChainId: bigint; paymentTxHash: Hex; payer: Address; payTo: Address; amount: bigint; reservationKey: Hex; token: Address }) => Promise<boolean>;
}

function dataText(uri: string): string {
  const m = /^data:application\/json(;base64)?,(.*)$/s.exec(uri);
  if (!m) throw new Error("only data: feedback URIs are read in Phase 2");
  return m[1] ? new TextDecoder().decode(Uint8Array.from(atob(m[2]!), (c) => c.charCodeAt(0))) : decodeURIComponent(m[2]!);
}

export interface ReputationInputs {
  feedback: FeedbackEntry[];
  receipts: AnchoredReceipt[];
}

export async function reputationOf(pub: PublicClient, reg: Registries, agentId: bigint, agentWallet: Address, o: { fundedBySeller?: Address[]; reviewers?: Address[] } = {}): Promise<ReputationSummary> {
  const inp = await reputationInputs(pub, reg, agentId, agentWallet);
  return paymentBackedScore({ ...inp, sellerWallets: [agentWallet], ...(o.fundedBySeller ? { fundedBySeller: o.fundedBySeller } : {}), ...(o.reviewers ? { reviewers: o.reviewers } : {}) });
}

/** The scorer's inputs read from chain (feedback with hash-checked files; trusted, payment-verified anchored receipts).
 *  Phase 5 D5: the browser recomputes `paymentBackedScore` over these for any reviewer set without new RPC calls. */
export async function reputationInputs(pub: PublicClient, reg: Registries, agentId: bigint, agentWallet: Address): Promise<ReputationInputs> {
  const fb = await getEventsChunked(pub, { address: reg.reputation, abi: REPUTATION_REGISTRY_ABI as unknown as Abi, eventName: "NewFeedback", args: { agentId }, fromBlock: reg.fromBlock ?? 0n });
  // ADR-015 b-L1: revoked feedback never counts (as ERC-8004 getSummary skips it)
  const revoked = new Set((await getEventsChunked(pub, { address: reg.reputation, abi: REPUTATION_REGISTRY_ABI as unknown as Abi, eventName: "FeedbackRevoked", args: { agentId }, fromBlock: reg.fromBlock ?? 0n }))
    .map((l) => { const a = l.args as { clientAddress: Address; feedbackIndex: bigint }; return `${getAddress(a.clientAddress)}:${a.feedbackIndex}`; }));
  const feedback: FeedbackEntry[] = [];
  for (const l of fb) {
    const a = l.args as { clientAddress: Address; feedbackIndex: bigint; value: bigint; valueDecimals: number; feedbackURI: string; feedbackHash: Hex };
    if (revoked.has(`${getAddress(a.clientAddress)}:${a.feedbackIndex}`)) continue;
    let receiptHash: Hex | undefined;
    try {
      const text = dataText(a.feedbackURI);
      if (keccak256(new TextEncoder().encode(text)) === a.feedbackHash) receiptHash = (JSON.parse(text) as { "io.chainpe"?: { receiptHash?: Hex } })["io.chainpe"]?.receiptHash;
    } catch {
      /* unreadable feedback file: counts as raw only */
    }
    feedback.push({ agentId, clientAddress: getAddress(a.clientAddress), value: Number(a.value) / 10 ** Number(a.valueDecimals), feedbackHash: a.feedbackHash, ...(receiptHash ? { receiptHash } : {}) });
  }
  const anchored = await getEventsChunked(pub, { address: reg.receipts, abi: RECEIPT_REGISTRY_ABI as unknown as Abi, eventName: "ReceiptAnchored", fromBlock: reg.fromBlock ?? 0n });
  const receipts: AnchoredReceipt[] = [];
  const guardians = new Set((reg.trustedGuardians ?? []).map((x) => getAddress(x)));
  const principals = reg.trustedPrincipals ? new Set(reg.trustedPrincipals.map((x) => getAddress(x))) : undefined;
  const seenPayments = new Set<string>(); // ADR-012 R2: one payment ↔ at most one counted receipt, across mandates
  for (const l of anchored) {
    const rh = (l.args as { receiptHash: Hex }).receiptHash;
    const [r, , disputed] = (await pub.readContract({ address: reg.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [rh] })) as readonly [
      { payTo: Address; amount: bigint; mandateId: Hex; paymentChainId: bigint; paymentTxHash: Hex; payer: Address; reservationKey: Hex }, boolean, boolean, bigint,
    ];
    if (getAddress(r.payTo) !== getAddress(agentWallet)) continue;
    const m = (await pub.readContract({ address: reg.mandates, abi: MANDATE_REGISTRY_ABI, functionName: "getMandate", args: [r.mandateId] })) as unknown as { agentKey: Address; payer: Address; guardian: Address; principal: Address; token: Address };
    if (!guardians.has(getAddress(m.guardian))) continue;
    if (principals && !principals.has(getAddress(m.principal))) continue;
    const pk = `${r.paymentChainId}:${r.paymentTxHash.toLowerCase()}`;
    if (seenPayments.has(pk)) continue;
    if (reg.verifyPayment && !(await reg.verifyPayment({ paymentChainId: r.paymentChainId, paymentTxHash: r.paymentTxHash, payer: getAddress(r.payer), payTo: getAddress(r.payTo), amount: r.amount, reservationKey: r.reservationKey, token: getAddress(m.token) }).catch(() => false))) continue;
    seenPayments.add(pk);
    receipts.push({ receiptHash: rh, payTo: r.payTo, amount: r.amount, mandateAgentKey: getAddress(m.agentKey), disputed, mandateId: r.mandateId, payer: getAddress(m.payer) });
  }
  return { feedback, receipts };
}
