import { describe, it, expect } from "vitest";
import { keccak256, sha256, stringToBytes, stringToHex } from "viem";
import {
  newCheckoutId, CHECKOUT_ID_RE, requestHash, deliveryHash, randomBytes32, usdToMicros, microsToUsd, decimalEquals,
  receiptToAp2, ZERO_HASH, idHash,
} from "../src/index.js";

describe("ids", () => {
  it("newCheckoutId is cp- + 24 hex and unique", () => {
    const ids = new Set(Array.from({ length: 200 }, newCheckoutId));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(CHECKOUT_ID_RE);
  });
  it("requestHash = keccak256(METHOD:path:sha256hex(body))", () => {
    const body = '{"text":"hello"}';
    const want = keccak256(stringToHex(`POST:/translate:${sha256(stringToBytes(body)).slice(2)}`));
    expect(requestHash("post", "/translate", body)).toBe(want);
    expect(requestHash("POST", "/translate", body)).not.toBe(requestHash("POST", "/translate", body + " "));
  });
  it("deliveryHash = keccak256(body bytes); randomBytes32 shape", () => {
    expect(deliveryHash("안녕하세요")).toBe(keccak256(stringToBytes("안녕하세요")));
    expect(randomBytes32()).toMatch(/^0x[0-9a-f]{64}$/);
    expect(idHash("cp-x")).toBe(keccak256(stringToHex("cp-x")));
  });
});

describe("amounts", () => {
  it("usd ↔ micros without floats", () => {
    expect(usdToMicros("0.50")).toBe(500000n);
    expect(usdToMicros("0.01")).toBe(10000n);
    expect(usdToMicros("12")).toBe(12000000n);
    expect(microsToUsd(500000n)).toBe("0.50");
    expect(microsToUsd(10003n)).toBe("0.010003");
    expect(() => usdToMicros("0.0000001")).toThrow();
    expect(() => usdToMicros("-1")).toThrow();
    expect(() => usdToMicros("1e3")).toThrow();
  });
  it("decimalEquals: 10.0 == 10.00", () => {
    expect(decimalEquals("10.0", "10.00")).toBe(true);
    expect(decimalEquals("10.01", "10.00")).toBe(false);
  });
});

describe("AP2 export", () => {
  it("maps a rail-0 receipt", () => {
    const out = receiptToAp2({
      receipt: {
        rail: 0, reservationKey: ZERO_HASH, mandateId: ZERO_HASH, checkoutHash: ZERO_HASH, paymentRequestIdHash: ZERO_HASH,
        flowIdHash: ZERO_HASH, cartHash: ZERO_HASH, paymentHash: ZERO_HASH, paymentChainId: 84532n, paymentTxHash: "0xabc",
        payer: "0x0000000000000000000000000000000000000001", payTo: "0x0000000000000000000000000000000000000002",
        amount: 1n, deliveryHash: ZERO_HASH, hspStatus: 6, issuedAt: 1764000000n,
      },
      receiptHash: "0x01", receiptRegistry: "0x0000000000000000000000000000000000000003", identityChainId: 177,
      closedMandateDigest: "0x02", paymentRequestId: "cp-1", flowId: "flow-1", acknowledged: true, hspSnapshot: { status: "payment-safe" },
    });
    expect(out).toMatchObject({
      status: "Success", iss: "eip155:177:0x0000000000000000000000000000000000000003", iat: 1764000000, reference: "0x02",
      payment_id: "cp-1", psp_confirmation_id: "flow-1", network_confirmation_id: "eip155:84532:0xabc",
    });
    expect(out["io.chainpe"].rail).toBe("hsp");
    expect(out["io.chainpe"].hspSnapshot).toEqual({ status: "payment-safe" });
  });
});
