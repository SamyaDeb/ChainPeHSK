/** Phase 5: disputes in the payment-backed score (DATA-FORMATS §9), T22 griefing at the scorer level, reviewer-set filter. */
import { describe, expect, it } from "vitest";
import { getAddress, type Address, type Hex } from "viem";
import { paymentBackedScore, type AnchoredReceipt, type FeedbackEntry } from "../src/index.js";

const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const A = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`) as Address;
const SELLER = A(0x5e11);
const rc = (n: number, amount: bigint, agentKey: Address, disputed = false, payer = A(0x9a1)): AnchoredReceipt => ({ receiptHash: H(n), payTo: SELLER, amount, mandateAgentKey: agentKey, disputed, mandateId: H(0x1000 + n), payer });
const fb = (n: number, client: Address, value: number): FeedbackEntry => ({ agentId: 3n, clientAddress: client, value, receiptHash: H(n), feedbackHash: H(0x2000 + n) });

describe("§9 dispute weight", () => {
  const k1 = A(0xa1);
  const k2 = A(0xa2);
  it("a dispute sets the receipt's review weight to 0 and adds v = 0 with w = min(amountUsd, 5) — exact drop", () => {
    const before = paymentBackedScore({ feedback: [fb(1, k1, 100), fb(2, k2, 100)], receipts: [rc(1, 1_000_000n, k1), rc(2, 200_000n, k2)], sellerWallets: [SELLER] });
    expect(before).toMatchObject({ backed: 2, disputes: 0, score: 100 });
    const after = paymentBackedScore({ feedback: [fb(1, k1, 100), fb(2, k2, 100)], receipts: [rc(1, 1_000_000n, k1), rc(2, 200_000n, k2, true)], sellerWallets: [SELLER] });
    // (1·100 + 0) / (1 + 0.2) = 83.33
    expect(after).toMatchObject({ backed: 1, disputes: 1, score: 83.33, disputedReviews: 1, unbacked: 0 });
    // the weight is capped at 5 USDC: a 9 USDC disputed receipt weighs 5
    const big = paymentBackedScore({ feedback: [fb(1, k1, 100)], receipts: [rc(1, 5_000_000n, k1), rc(2, 9_000_000n, k2, true)], sellerWallets: [SELLER] });
    expect(big.score).toBe(50);
  });
  it("a dispute without any review still counts as a negative signal", () => {
    const s = paymentBackedScore({ feedback: [], receipts: [rc(1, 500_000n, k1, true)], sellerWallets: [SELLER] });
    expect(s).toMatchObject({ backed: 0, disputes: 1, score: 0 });
  });
});

describe("T22 dispute griefing (scorer level; the contract side runs in e2e:dispute)", () => {
  it("a receipt outside the trusted receipt set (a stranger's self-guarded mandate) never counts, disputed or not", () => {
    // reputationOf only passes receipts of our Guardian's / principals' mandates with a verified payment (ADR-012 R1);
    // the scorer counts exactly what it is given — the stranger's disputed receipt is absent
    const s = paymentBackedScore({ feedback: [fb(1, A(0xa1), 90)], receipts: [rc(1, 1_000_000n, A(0xa1))], sellerWallets: [SELLER] });
    expect(s).toMatchObject({ disputes: 0, score: 90 });
  });
  it("one dispute per receipt: the same receipt listed twice is counted once (dedupe by payment upstream; by hash here)", () => {
    const r = rc(1, 1_000_000n, A(0xa1), true);
    const s = paymentBackedScore({ feedback: [], receipts: [r, r], sellerWallets: [SELLER] });
    expect(s.disputes).toBe(1);
    expect(s.receipts).toBe(1);
  });
  it("a wash-flagged payer's review is dropped but its dispute still lowers the score (no upside for the seller)", () => {
    const s = paymentBackedScore({ feedback: [fb(1, A(0xa1), 100)], receipts: [rc(1, 1_000_000n, A(0xa1), true, A(0xfeed))], sellerWallets: [SELLER], fundedBySeller: [A(0xfeed)] });
    expect(s).toMatchObject({ backed: 0, washFlagged: 1, disputes: 1, score: 0 });
  });
});

describe("reviewer-set filter (PRD P0-16, ≈ getSummary(agentId, clientAddresses[]))", () => {
  const k1 = A(0xa1);
  const k2 = A(0xa2);
  const k3 = A(0xa3);
  const inp = { feedback: [fb(1, k1, 100), fb(2, k2, 40), fb(3, k3, 100)], receipts: [rc(1, 1_000_000n, k1), rc(2, 1_000_000n, k2), rc(3, 1_000_000n, k3, true)], sellerWallets: [SELLER] };
  it("recomputes raw, backed, disputes and score over the selected agent keys only", () => {
    expect(paymentBackedScore(inp)).toMatchObject({ raw: 3, backed: 2, disputes: 1, score: 46.67 });
    expect(paymentBackedScore({ ...inp, reviewers: [k1] })).toMatchObject({ raw: 1, backed: 1, disputes: 0, score: 100 });
    expect(paymentBackedScore({ ...inp, reviewers: [k2, k3] })).toMatchObject({ raw: 2, backed: 1, disputes: 1, score: 20 });
    expect(paymentBackedScore({ ...inp, reviewers: [] })).toMatchObject({ raw: 0, backed: 0, disputes: 0, score: null });
    // volume fields are not reviewer-dependent
    expect(paymentBackedScore({ ...inp, reviewers: [k1] }).totalSettledUsdMicros).toBe(3_000_000n);
  });
});
