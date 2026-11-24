import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { canonicalJson, cartHash, paymentHash, sha256Hex, hexHashToBytes32 } from "../src/index.js";

const nodeSha = (s: string) => createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex");

describe("canonical JSON", () => {
  it("matches the HSP official appendix example", () => {
    // docs/reference/hsp-official-docs/doc_appendix.md: {"a":1,"b":2,"nested":{"m":"middle","z":"last"}}
    expect(canonicalJson({ b: 2, nested: { z: "last", m: "middle" }, a: 1 })).toBe('{"a":1,"b":2,"nested":{"m":"middle","z":"last"}}');
  });
  it("sorts keys at every level, keeps array order, compact", () => {
    const v = { z: [3, { y: 1, x: [{ b: 1, a: 2 }] }, 1], a: { c: null, b: true } };
    expect(canonicalJson(v)).toBe('{"a":{"b":true,"c":null},"z":[3,{"x":[{"a":2,"b":1}],"y":1},1]}');
  });
  it("does not escape non-ASCII by default (Korean), escapes with asciiEscape", () => {
    const v = { label: "EN→KR 번역 · seller agentId 3" };
    expect(canonicalJson(v)).toBe('{"label":"EN→KR 번역 · seller agentId 3"}');
    expect(canonicalJson(v, { asciiEscape: true })).toBe('{"label":"EN\\u2192KR \\ubc88\\uc5ed \\u00b7 seller agentId 3"}');
    // the escaped form must still parse back to the same value
    expect(JSON.parse(canonicalJson(v, { asciiEscape: true }))).toEqual(v);
  });
  it("keeps numbers and numeric strings as given", () => {
    expect(canonicalJson({ value: "0.50", n: 10003, x: 2, f: 0.5 })).toBe('{"f":0.5,"n":10003,"value":"0.50","x":2}');
  });
  it("escapes control characters and quotes like JSON.stringify", () => {
    expect(canonicalJson({ s: 'a"b\\c\n' })).toBe('{"s":"a\\"b\\\\c\\n"}');
  });
  it("drops undefined members; rejects bigint / non-finite", () => {
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(() => canonicalJson({ a: 1n })).toThrow();
    expect(() => canonicalJson({ a: Infinity })).toThrow();
  });
  it("is independent of insertion order", () => {
    expect(canonicalJson({ a: 1, b: { d: 1, c: 2 } })).toBe(canonicalJson({ b: { c: 2, d: 1 }, a: 1 }));
  });
});

describe("cart_hash / payment_hash", () => {
  const contents = {
    id: "order-1",
    user_cart_confirmation_required: false,
    cart_expiry: "2026-11-25T10:15:00Z",
    merchant_name: "ChainPe",
    payment_request: {
      method_data: [{ supported_methods: "https://www.x402.org/", data: { x402Version: 2, network: "base-sepolia", chain_id: 84532, contract_address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", pay_to: "0x0000000000000000000000000000000000000077", coin: "USDC" } }],
      details: {
        id: "cp-0123456789abcdef01234567",
        display_items: [{ label: "영한 번역 · seller agentId 1", amount: { currency: "USD", value: "0.50" } }],
        total: { label: "Total", amount: { currency: "USD", value: "0.50" } },
      },
    },
  };
  it("is lowercase hex sha256 of the canonical UTF-8 bytes (no 0x)", () => {
    const h = cartHash(contents);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(nodeSha(canonicalJson(contents)));
    expect(paymentHash(contents)).toBe(h);
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
  it("asciiEscape changes the hash when Korean is present", () => {
    expect(cartHash(contents, { asciiEscape: true })).not.toBe(cartHash(contents));
  });
  it("hexHashToBytes32", () => {
    expect(hexHashToBytes32("AB".repeat(32))).toBe("0x" + "ab".repeat(32));
    expect(() => hexHashToBytes32("abc")).toThrow();
  });
});
