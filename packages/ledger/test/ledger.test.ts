import { describe, expect, it } from "vitest";
import type { Address, Hex } from "viem";
import { RELEASE_UNSIGNED } from "@chainpe/core";
import { paymentBackedScore, reconcile, type ReservationRecord } from "../src/index.js";

const payer = "0x1111111111111111111111111111111111111111" as Address;
const seller = "0x2222222222222222222222222222222222222222" as Address;
const agentKey = "0x3333333333333333333333333333333333333333" as Address;
const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const res = (o: Partial<ReservationRecord>): ReservationRecord => ({
  reservationKey: tx(100), checkoutHash: tx(101), mandateId: tx(102), payer, paymentChainId: 84532, authNonce: tx(103), status: 2, validBefore: 1000n,
  paymentTxHash: tx(1), cancelTxHash: `0x${"00".repeat(32)}`, amount: 500_000n, payTo: seller, ...o,
});

describe("reconcile", () => {
  it("OK for a settled payment, VIOLATION for an unreserved one, ignores other senders", () => {
    const f = reconcile({
      payers: [payer], now: 10n, reservations: [res({})],
      transfers: [
        { chainId: 84532, txHash: tx(1), token: seller, from: payer, to: seller, value: 500_000n },
        { chainId: 84532, txHash: tx(2), token: seller, from: payer, to: seller, value: 7n },
        { chainId: 84532, txHash: tx(3), token: seller, from: seller, to: payer, value: 1n },
      ],
    });
    expect(f.map((x) => x.kind)).toEqual(["OK", "VIOLATION"]);
    expect(f[1]!.message).toContain("has no reservation on HSK → VIOLATION");
  });
  it("same tx hash on another chain is not a match; a settled amount ≠ the transfer is INCONSISTENT", () => {
    const f = reconcile({ payers: [payer], now: 0n, reservations: [res({})], transfers: [{ chainId: 133, txHash: tx(1), token: seller, from: payer, to: seller, value: 500_000n }, { chainId: 84532, txHash: tx(1), token: seller, from: payer, to: seller, value: 1n }] });
    expect(f.map((x) => x.kind)).toEqual(["VIOLATION", "INCONSISTENT"]);
  });
  it("STALE and INCONSISTENT", () => {
    const f = reconcile({
      payers: [payer], now: 2000n, transfers: [],
      reservations: [res({ status: 1, reservationKey: tx(7) }), res({ status: 3, reservationKey: tx(8), authNonce: tx(9), cancelTxHash: RELEASE_UNSIGNED })],
      usedAuthorizations: [{ chainId: 84532, payer, nonce: tx(9), txHash: tx(55) }],
    });
    expect(f.map((x) => x.kind)).toEqual(["STALE", "INCONSISTENT"]);
    expect(f[1]!.message).toContain("never-signed");
  });
});

describe("reconcile — release citing a cancel that never happened", () => {
  it("is INCONSISTENT; a real cancel is fine", () => {
    const base = { payers: [payer], now: 0n, transfers: [], usedAuthorizations: [] };
    const released = res({ status: 3, authNonce: tx(21), cancelTxHash: tx(22) });
    expect(reconcile({ ...base, reservations: [released], canceledAuthorizations: [] }).map((x) => x.kind)).toEqual(["INCONSISTENT"]);
    expect(reconcile({ ...base, reservations: [released], canceledAuthorizations: [{ chainId: 84532, payer, nonce: tx(21), txHash: tx(22) }] })).toEqual([]);
    expect(reconcile({ ...base, reservations: [res({ status: 3, cancelTxHash: RELEASE_UNSIGNED })], canceledAuthorizations: [] })).toEqual([]);
  });
});

describe("paymentBackedScore (DATA-FORMATS §9)", () => {
  const rc = (n: number, o: Partial<{ amount: bigint; disputed: boolean; mandateAgentKey: Address }> = {}) => ({ receiptHash: tx(n), payTo: seller, amount: 500_000n, mandateAgentKey: agentKey, disputed: false, ...o });
  it("counts only reviews by the paying mandate's agent key, once per receipt, weighted by min(amountUsd, 5)", () => {
    const s = paymentBackedScore({
      sellerWallets: [seller],
      receipts: [rc(1), rc(2, { amount: 10_000_000n })],
      feedback: [
        { agentId: 1n, clientAddress: agentKey, value: 90, receiptHash: tx(1), feedbackHash: tx(11) },
        { agentId: 1n, clientAddress: agentKey, value: 10, receiptHash: tx(1), feedbackHash: tx(12) }, // second review of the same payment
        { agentId: 1n, clientAddress: payer, value: 0, receiptHash: tx(2), feedbackHash: tx(13) }, // not the agent key
        { agentId: 1n, clientAddress: agentKey, value: 50, receiptHash: tx(2), feedbackHash: tx(14) },
        { agentId: 1n, clientAddress: agentKey, value: 100, feedbackHash: tx(15) }, // no receipt
      ],
    });
    expect(s.raw).toBe(5);
    expect(s.backed).toBe(2);
    expect(s.score).toBeCloseTo((0.5 * 90 + 5 * 50) / 5.5, 2);
  });
  it("a dispute zeroes the review and adds a v=0 signal", () => {
    const s = paymentBackedScore({ sellerWallets: [], receipts: [rc(1, { disputed: true })], feedback: [{ agentId: 1n, clientAddress: agentKey, value: 100, receiptHash: tx(1), feedbackHash: tx(2) }] });
    expect(s).toMatchObject({ backed: 0, disputes: 1, score: 0 });
  });
});
