/**
 * Payment-backed reputation (DATA-FORMATS §9), adapted from the AVAX repo's reputation.ts (amount-weighted, capped per
 * payment, self-review excluded). Minimal Phase 2 scorer; the full ledger (wash flag, reviewer-set filter) is Phase 4.
 *   score = Σ w_i · v_i / Σ w_i over counted reviews, w_i = min(amountUsd_i, 5); a dispute adds v = 0 with the same weight.
 * A review counts only if: its receipt is anchored, clientAddress == the agentKey of the receipt's mandate, one review
 * per payment, reviewer ∉ the seller's own wallets. Labelled "payment-backed, not Sybil-proof".
 */
import { getAddress, type Address, type Hex } from "viem";

export interface FeedbackEntry {
  agentId: bigint;
  clientAddress: Address;
  /** 0..100 */
  value: number;
  receiptHash?: Hex;
  feedbackHash: Hex;
}

export interface AnchoredReceipt {
  receiptHash: Hex;
  payTo: Address;
  amount: bigint; // token base units, 6 decimals
  mandateAgentKey: Address;
  disputed: boolean;
  /** the paying mandate (volume field: distinct paying mandates — ADR-006 C14) */
  mandateId?: Hex;
  /** the payer wallet (wash flag: a payer funded by the seller does not count) */
  payer?: Address;
}

export interface ReputationSummary {
  raw: number;
  backed: number;
  disputes: number;
  /** null when there is no counted signal. */
  score: number | null;
  /** settled volume of the counted (backed) reviews */
  volumeUsdMicros: bigint;
  /** ADR-006 C14: total settled volume over ALL anchored receipts to this seller (reviewed or not) */
  totalSettledUsdMicros: bigint;
  /** ADR-006 C14: distinct paying mandates over all anchored receipts */
  distinctPayingMandates: number;
  receipts: number;
  /** reviews dropped by the wash flag (payer funded by the seller) */
  washFlagged: number;
  /** reviews with no anchored receipt of theirs, a foreign reviewer, a duplicate, or a self-review */
  unbacked: number;
  /** paid reviews on a receipt the buyer later disputed (weight 0; the dispute counts instead) — ADR-015 b-L2 */
  disputedReviews: number;
  label: "payment-backed, not Sybil-proof";
}

/**
 * `reviewers` (PRD P0-16 reviewer-set filter, ≈ ERC-8004 getSummary(agentId, clientAddresses[])): when given, only feedback
 * whose clientAddress is in the set counts (raw included), and only disputes of receipts whose mandate agent key is in the
 * set (a dispute is signed by that key on chain). Volume fields stay over all receipts (they are not reviewer-dependent).
 */
export function paymentBackedScore(p: { feedback: FeedbackEntry[]; receipts: AnchoredReceipt[]; sellerWallets: Address[]; fundedBySeller?: Address[]; reviewers?: Address[] }): ReputationSummary {
  const set = p.reviewers ? new Set(p.reviewers.map((a) => getAddress(a))) : undefined;
  if (set) p = { ...p, feedback: p.feedback.filter((f) => set.has(getAddress(f.clientAddress))) };
  const wash = new Set((p.fundedBySeller ?? []).map((a) => getAddress(a)));
  let washFlagged = 0;
  let disputedReviews = 0;
  const receipts = new Map(p.receipts.map((r) => [r.receiptHash.toLowerCase(), r]));
  const own = new Set(p.sellerWallets.map((a) => getAddress(a)));
  const usedReceipts = new Set<string>();
  let wv = 0;
  let w = 0;
  let backed = 0;
  let volume = 0n;
  for (const f of p.feedback) {
    const rh = f.receiptHash?.toLowerCase();
    const r = rh ? receipts.get(rh) : undefined;
    if (!r || !rh || usedReceipts.has(rh)) continue;
    if (getAddress(f.clientAddress) !== getAddress(r.mandateAgentKey) || own.has(getAddress(f.clientAddress))) continue;
    if (r.payer && (own.has(getAddress(r.payer)) || wash.has(getAddress(r.payer)))) {
      washFlagged++;
      continue;
    }
    usedReceipts.add(rh);
    const weight = Math.min(Number(r.amount) / 1e6, 5);
    if (r.disputed) {
      disputedReviews++; // weight 0 (the dispute is counted below) — paid, so not "unbacked"
      continue;
    }
    wv += weight * Math.max(0, Math.min(100, f.value));
    w += weight;
    backed++;
    volume += r.amount;
  }
  let disputes = 0;
  for (const r of receipts.values()) { // one per receipt hash (ADR-015 b-L3)
    if (!r.disputed) continue;
    if (set && !set.has(getAddress(r.mandateAgentKey))) continue;
    disputes++;
    w += Math.min(Number(r.amount) / 1e6, 5); // v = 0
  }
  const total = [...receipts.values()].reduce((a, r) => a + r.amount, 0n);
  const mandates = new Set([...receipts.values()].map((r) => (r.mandateId ?? r.receiptHash).toLowerCase()));
  return {
    raw: p.feedback.length, backed, disputes, score: w > 0 ? Math.round((wv / w) * 100) / 100 : null, volumeUsdMicros: volume,
    totalSettledUsdMicros: total, distinctPayingMandates: receipts.size ? mandates.size : 0, receipts: receipts.size, washFlagged,
    unbacked: p.feedback.length - backed - washFlagged - disputedReviews, disputedReviews, label: "payment-backed, not Sybil-proof",
  };
}
