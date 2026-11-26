/** ADR-025: `verifyReceiptRetrying` re-runs ONLY a transient (RPC "error") verification, never a "fail". */
import { describe, expect, it } from "vitest";
import type { Address, Hex } from "viem";
import { hashReceipt, receiptDomain, type Receipt } from "@chainpe/core";
import { CheckFailure, isTransientVerify, verifyReceiptRetrying, type RpcPool, type VerifyContext } from "../src/index.js";

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const receipt: Receipt = {
  rail: 0, reservationKey: H(1), mandateId: H(2), checkoutHash: H(3), paymentRequestIdHash: H(4), flowIdHash: H(5), cartHash: H(6), paymentHash: H(7),
  paymentChainId: 84532n, paymentTxHash: H(8), payer: A(1), payTo: A(2), amount: 500_000n, deliveryHash: H(9), hspStatus: 1, issuedAt: 1_000n,
};
const registry = A(0xabc);
const receiptHash = hashReceipt(receiptDomain(133, registry), receipt);

/** An HSK pool whose every call runs `behaviour(callNumber)` — a throttled public RPC, then (optionally) a real answer. */
function ctxWith(behaviour: (call: number) => never): { ctx: VerifyContext; calls: () => number } {
  let calls = 0;
  const hsk = { chainId: 133, urls: ["https://rpc.invalid"], single: true, pinned: async () => behaviour(++calls) } as unknown as RpcPool;
  return { ctx: { hskChainId: 133, receiptRegistry: registry, mandateRegistry: A(0xdef), identityRegistry: A(0xfed), hsk, payment: () => undefined } as VerifyContext, calls: () => calls };
}
const throttled = () => {
  throw new Error("HTTP request failed. Status: 429");
};

describe("verifyReceiptRetrying (ADR-025)", () => {
  it("retries a throttled RPC with back-off, bounded, and stays UNVERIFIED (never a pass)", async () => {
    const { ctx, calls } = ctxWith(throttled);
    const seen: number[] = [];
    const v = await verifyReceiptRetrying(ctx, { receiptHash, receipt }, { retries: 3, baseMs: 1, onRetry: (i) => seen.push(i) });
    expect(v.ok).toBe(false);
    expect(isTransientVerify(v)).toBe(true);
    expect(v.steps[0]!.status).toBe("pass"); // the digest is pure
    expect(v.steps[1]!.status).toBe("error");
    expect(seen).toEqual([1, 2, 3]);
    expect(calls()).toBe(4); // 1 + 3 retries
  });

  it("never retries a real failure: a tampered receipt fails at step 1 without touching the RPC", async () => {
    const { ctx, calls } = ctxWith(throttled);
    const v = await verifyReceiptRetrying(ctx, { receiptHash, receipt: { ...receipt, amount: receipt.amount + 1n } }, { retries: 3, baseMs: 1 });
    expect(v.failedStep).toBe(1);
    expect(v.steps[0]!.status).toBe("fail");
    expect(isTransientVerify(v)).toBe(false);
    expect(calls()).toBe(0);
  });

  it("stops retrying as soon as the chain gives a real answer (429, then a CheckFailure → fail)", async () => {
    const { ctx, calls } = ctxWith((n) => {
      if (n === 1) throttled();
      throw new CheckFailure(`no receipt anchored under ${receiptHash}`);
    });
    const v = await verifyReceiptRetrying(ctx, { receiptHash, receipt }, { retries: 4, baseMs: 1 });
    expect(v.steps[1]!.status).toBe("fail");
    expect(calls()).toBe(2);
  });
});
