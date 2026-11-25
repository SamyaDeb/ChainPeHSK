/** Every Guardian refusal path (SECURITY-AND-TESTING T1–T6, T8, T14; PAYMENT-LIFECYCLE step 4–7; ADR-002 rail guard). */
import { describe, expect, it } from "vitest";
import type { Address, Hex } from "viem";
import { buildTransferWithAuthorization, cartHash, ZERO_HASH } from "@chainpe/core";
import type { GetOrderOutput, PreparePaymentOutput } from "@chainpe/hsp";
import {
  assertRailCartHash, checkDirectMessage, checkIntake, checkOrder, checkPrepared, closedFor, feeCap, GuardianRefusal, parsePayRequest, type IntakeInput, type PayRequest,
} from "../src/checks.js";
import type { MandateView } from "../src/chain.js";

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const SIG = `0x${"11".repeat(65)}` as Hex;
const payer = A(0xa1), payTo = A(0xb2), agentKey = A(0xc3), writer = A(0xd4), token = A(0xe5), principal = A(0xf6), direct = A(0x77);

const code = (fn: () => unknown): string => {
  try {
    fn();
    return "OK";
  } catch (e) {
    if (e instanceof GuardianRefusal) return e.code;
    throw e;
  }
};

function body(over: Record<string, unknown> = {}) {
  return {
    mandateId: H(1), settlement: "hsp",
    checkout: { sellerAgentId: "3", payTo, flowId: "flow-1", paymentRequestId: "cp-000000000000000000000001", merchantName: "ChainPe", priceUsdMicros: "500000", paymentChainId: "84532", token, requestHash: H(9), expiresAt: "2000000000" },
    checkoutSig: SIG,
    closedMandate: { mandateId: H(1), checkoutHash: H(2), payeeAgentId: "3", maxAmount: "515000", expiresAt: "2000000000", nonce: H(7) },
    agentSig: SIG,
    ...over,
  };
}
const mandate = (o: Partial<MandateView> = {}): MandateView => ({
  principal, agentKey, guardian: writer, payer, paymentChainId: 84532n, token, budget: 5_000_000n, maxPerPayment: 1_000_000n, approvalThreshold: 1_000_000n,
  validAfter: 1n, validUntil: 3_000_000_000n, maxPayments: 0, minReputation: 0, spent: 0n, reserved: 0n, settledCount: 0, activeCount: 0, revoked: false, ...o,
});
function intake(o: Partial<IntakeInput> = {}, reqOver: Record<string, unknown> = {}): IntakeInput {
  const req = parsePayRequest(body(reqOver));
  return {
    req, checkoutHash: H(2), checkoutSigner: payTo, agentSigner: agentKey, agentWallet: payTo, mandate: mandate(), payeeAllowed: true, closedNonceUsed: false,
    now: 1_800_000_000n, guardianWriter: writer, payer, merchantName: "ChainPe", hskChainId: 133, directToken: direct, maxFeeBps: 300, ...o,
  };
}

describe("parsePayRequest — strict, no raw address from the agent", () => {
  it("accepts a well-formed request and normalises", () => {
    const r = parsePayRequest(body());
    expect(r.checkout.priceUsdMicros).toBe(500_000n);
    expect(r.retries).toEqual([]);
  });
  it.each([
    ["unknown top-level field (e.g. a smuggled payTo)", { payTo: A(0x99) }],
    ["bad settlement", { settlement: "x402" }],
    ["bad signature", { agentSig: "0x1234" }],
    ["bad uint", { checkout: { ...body().checkout, priceUsdMicros: "-1" } }],
    ["bad address", { checkout: { ...body().checkout, payTo: "0xnope" } }],
    ["too many retries", { retries: [1, 2, 3] }],
  ])("refuses %s", (_n, over) => {
    expect(code(() => parsePayRequest(body(over)))).toBe("BAD_REQUEST");
  });
  it("refuses a non-object body", () => {
    expect(code(() => parsePayRequest(null))).toBe("BAD_REQUEST");
    expect(code(() => parsePayRequest([1]))).toBe("BAD_REQUEST");
  });
});

describe("checkIntake (step 4)", () => {
  it("passes the happy path", () => expect(code(() => checkIntake(intake()))).toBe("OK"));
  it.each<[string, Partial<IntakeInput>, Record<string, unknown>, string]>([
    ["unknown mandate", { mandate: mandate({ principal: A(0) }) }, {}, "MANDATE_UNKNOWN"],
    ["mandate for another Guardian", { guardianWriter: A(0x55) }, {}, "NOT_OUR_MANDATE"],
    ["mandate for another payer", { payer: A(0x55) }, {}, "NOT_OUR_MANDATE"],
    ["T5 revoked", { mandate: mandate({ revoked: true }) }, {}, "MANDATE_REVOKED"],
    ["T5 expired", { now: 3_000_000_001n }, {}, "MANDATE_EXPIRED"],
    ["checkout not signed by payTo", { checkoutSigner: A(0x66) }, {}, "CHECKOUT_SIG"],
    ["T2 payTo ≠ ERC-8004 agentWallet", { agentWallet: A(0x66) }, {}, "PAYTO_NOT_AGENT_WALLET"],
    ["T1 payee agentId mismatch", {}, { closedMandate: { ...body().closedMandate, payeeAgentId: "4" } }, "PAYEE_MISMATCH"],
    ["T1 payee not in the mandate", { payeeAllowed: false }, {}, "PAYEE_NOT_ALLOWED"],
    ["checkout chain ≠ mandate", { mandate: mandate({ paymentChainId: 11155111n }) }, {}, "CHAIN_TOKEN"],
    ["closed mandate for another mandate", {}, { closedMandate: { ...body().closedMandate, mandateId: H(5) } }, "CLOSED_MISMATCH"],
    ["closed mandate for another checkout", { checkoutHash: H(3) }, {}, "CLOSED_MISMATCH"],
    ["not signed by the agent key", { agentSigner: A(0x66) }, {}, "AGENT_SIG"],
    ["closed mandate expired", {}, { closedMandate: { ...body().closedMandate, expiresAt: "1" } }, "CLOSED_EXPIRED"],
    ["T6 closed-mandate nonce replay", { closedNonceUsed: true }, {}, "CLOSED_NONCE_USED"],
    ["checkout expired", {}, { checkout: { ...body().checkout, expiresAt: "1" } }, "CHECKOUT_EXPIRED"],
    ["T4 fee cap (maxAmount > price + 3%)", {}, { closedMandate: { ...body().closedMandate, maxAmount: "515001" } }, "FEE_CAP"],
    ["T3 over maxPerPayment", { mandate: mandate({ maxPerPayment: 500_000n }) }, {}, "OVER_MAX_AMOUNT"],
    ["hsp rail without flowId", {}, { checkout: { ...body().checkout, flowId: "" } }, "RAIL"],
    ["merchant_name differs", { merchantName: "Other" }, {}, "MERCHANT"],
    ["hsp rail paying on the HSK chain", { hskChainId: 84532 }, {}, "RAIL"],
    ["minReputation without a source (fail closed)", { mandate: mandate({ minReputation: 50 }) }, {}, "REPUTATION"],
    ["below minReputation", { mandate: mandate({ minReputation: 50 }), reputation: 49 }, {}, "REPUTATION"],
  ])("refuses: %s", (_n, o, reqOver, want) => {
    expect(code(() => checkIntake(intake(o, reqOver)))).toBe(want);
  });
  it("passes reputation at the threshold", () => expect(code(() => checkIntake(intake({ mandate: mandate({ minReputation: 50 }), reputation: 50 })))).toBe("OK"));

  describe("direct-hsk rail", () => {
    const d = (o: Partial<IntakeInput> = {}, c: Record<string, unknown> = {}) =>
      intake({ mandate: mandate({ paymentChainId: 133n, token: direct }), ...o }, { settlement: "direct-hsk", checkout: { ...body().checkout, flowId: "", paymentChainId: "133", token: direct, ...c } });
    it("passes", () => expect(code(() => checkIntake(d()))).toBe("OK"));
    it("refuses an HSP flowId, another chain, another token", () => {
      expect(code(() => checkIntake(d({}, { flowId: "f" })))).toBe("RAIL");
      expect(code(() => checkIntake(d({ hskChainId: 177 })))).toBe("RAIL");
      expect(code(() => checkIntake(d({ directToken: A(0x88) })))).toBe("CHAIN_TOKEN");
    });
  });

  describe("pre-signed retries (30043 rule)", () => {
    const retry = (o: Record<string, unknown> = {}) => ({ closedMandate: { ...body().closedMandate, nonce: H(8), ...o }, agentSig: SIG });
    it("accepts a retry identical except nonce", () => {
      expect(code(() => checkIntake(intake({ retrySigners: [{ signer: agentKey, nonceUsed: false }] }, { retries: [retry()] })))).toBe("OK");
      const req = parsePayRequest(body({ retries: [retry()] }));
      expect(closedFor(req, 2).closedMandate.nonce).toBe(H(8));
      expect(code(() => closedFor(req, 3))).toBe("CLOSED_MISMATCH");
    });
    it("refuses a retry with more authority, a reused nonce, a foreign signer or a used nonce", () => {
      expect(code(() => checkIntake(intake({ retrySigners: [{ signer: agentKey, nonceUsed: false }] }, { retries: [retry({ maxAmount: "600000" })] })))).toBe("CLOSED_MISMATCH");
      expect(code(() => checkIntake(intake({ retrySigners: [{ signer: agentKey, nonceUsed: false }] }, { retries: [retry({ nonce: H(7) })] })))).toBe("CLOSED_MISMATCH");
      expect(code(() => checkIntake(intake({ retrySigners: [{ signer: A(1), nonceUsed: false }] }, { retries: [retry()] })))).toBe("AGENT_SIG");
      expect(code(() => checkIntake(intake({ retrySigners: [{ signer: agentKey, nonceUsed: true }] }, { retries: [retry()] })))).toBe("CLOSED_NONCE_USED");
    });
  });
});

// ------------------------------------------------------------------ steps 5 + 7
const contents = {
  id: "order-1", cart_expiry: "2030-01-01T00:00:00Z", user_cart_confirmation_required: false,
  payment_request: { method_data: [{ supported_methods: "https://www.x402.org/", data: { x402Version: 2, network: "base-sepolia", chain_id: 84532, contract_address: token, pay_to: payTo, coin: "USDC" } }], details: { id: "cp-000000000000000000000001", total: { label: "Total", amount: { currency: "USD", value: "0.50" } } } },
};
const order = (o: Partial<GetOrderOutput> = {}): GetOrderOutput => ({
  payment_request_id: "cp-000000000000000000000001", cart_mandate_id: "order-1", merchant_name: "ChainPe", method_data: contents.payment_request.method_data, payment_amount: {}, status: "payment-required",
  base_fee: "0", gas_fee_configs: [], cartmandate: { contents: contents as unknown as GetOrderOutput["cartmandate"]["contents"] }, ...o,
});
const chainConfig = { networks: [{ chain_id: 84532, name: "base-sepolia", display_name: "Base Sepolia", is_testnet: true }], tokens: [{ chain_id: 84532, symbol: "USDC", name: "USDC", address: token, decimals: 6, version: "2", payment_protocol: "eip3009", is_stablecoin: true, permit2_spender: A(0x85) }] };

describe("checkOrder (step 5, T2)", () => {
  const req = parsePayRequest(body());
  const run = (o: Partial<GetOrderOutput> = {}, cfg = chainConfig) => code(() => checkOrder({ order: order(o), checkout: req.checkout, mandate: mandate(), chainConfig: cfg, merchantName: "ChainPe" }));
  it("passes", () => expect(run()).toBe("OK"));
  it("refuses id mismatch, swapped pay_to, missing row, wrong merchant, disabled token, wrong network label", () => {
    expect(run({ payment_request_id: "cp-x" })).toBe("ORDER_MISMATCH");
    expect(run({ method_data: [{ ...contents.payment_request.method_data[0]!, data: { ...contents.payment_request.method_data[0]!.data, pay_to: A(0x99) } }] })).toBe("ORDER_MISMATCH");
    expect(run({ method_data: [] })).toBe("ORDER_MISMATCH");
    expect(run({ merchant_name: "Mallory" })).toBe("MERCHANT");
    expect(run({}, { ...chainConfig, tokens: [] })).toBe("TOKEN_NOT_ENABLED");
    expect(run({}, { ...chainConfig, tokens: [{ ...chainConfig.tokens[0]!, decimals: 18 }] })).toBe("TOKEN_NOT_ENABLED");
    expect(run({ method_data: [{ ...contents.payment_request.method_data[0]!, data: { ...contents.payment_request.method_data[0]!.data, network: "sepolia" } }] })).toBe("ORDER_MISMATCH");
  });
  // live HSP (2026-11-25 fixture): get_order.method_data rows are flat; the cart mandate keeps the nested rows
  const flat = { ...contents.payment_request.method_data[0]!.data };
  it("passes the live flat get_order.method_data shape", () => expect(run({ method_data: [flat] })).toBe("OK"));
  it("refuses a flat row with a swapped pay_to, wrong network, or malformed fields", () => {
    expect(run({ method_data: [{ ...flat, pay_to: A(0x99) }] })).toBe("ORDER_MISMATCH");
    expect(run({ method_data: [{ ...flat, network: "sepolia" }] })).toBe("ORDER_MISMATCH");
    expect(run({ method_data: [{ ...flat, chain_id: "84532" } as never] })).toBe("ORDER_MISMATCH");
  });
  it("refuses when the merchant-signed cart mandate row disagrees with get_order (pay_to, missing row)", () => {
    const cart = (row: unknown) => ({ cartmandate: { contents: { ...contents, payment_request: { ...contents.payment_request, method_data: row === undefined ? [] : [row] } } as unknown as GetOrderOutput["cartmandate"]["contents"] } });
    expect(run({ method_data: [flat], ...cart({ ...contents.payment_request.method_data[0]!, data: { ...flat, pay_to: A(0x99) } }) })).toBe("ORDER_MISMATCH");
    expect(run({ method_data: [flat], ...cart(undefined) })).toBe("ORDER_MISMATCH");
  });
});

describe("checkPrepared (step 7: field-by-field, cart_hash, quote, fee cap)", () => {
  const req = parsePayRequest(body());
  const now = 1_800_000_000_000;
  const typed = (o: Partial<{ to: Address; from: Address; value: bigint; chainId: number; token: Address; validBefore: bigint }> = {}) => {
    const t = buildTransferWithAuthorization({ token: { address: o.token ?? token, name: "USDC", version: "2", chainId: o.chainId ?? 84532 }, from: o.from ?? payer, to: o.to ?? payTo, value: o.value ?? 500_150n, validBefore: o.validBefore ?? 1_800_003_600n, nonce: H(0xabc) });
    return { ...t, domain: { ...t.domain, chainId: `0x${t.domain.chainId.toString(16)}` }, message: { ...t.message, value: t.message.value.toString(), validAfter: "0", validBefore: t.message.validBefore.toString() } };
  };
  const prep = (o: Partial<PreparePaymentOutput> = {}, t = typed()): PreparePaymentOutput => ({
    eip712: t as unknown as PreparePaymentOutput["eip712"], cart_hash: cartHash(contents), token_total_raw: "500150", quote_expires_at: new Date(now + 300_000).toISOString(), pay_to: payTo, payer,
    payment_request_id: "cp-000000000000000000000001", payment_details_id: "pd", payment_details_total: "0.50", payment_payload: {}, payment_mandate_contents: {}, ...o,
  });
  const run = (p: PreparePaymentOutput, m = mandate()) => code(() => checkPrepared({ prep: p, order: order(), checkout: req.checkout, closed: req.closedMandate, mandate: m, nowMs: now, quoteMarginS: 60, maxFeeBps: 300 }));
  it("passes and returns the cartHash as bytes32", () => {
    expect(run(prep())).toBe("OK");
    const r = checkPrepared({ prep: prep(), order: order(), checkout: req.checkout, closed: req.closedMandate, mandate: mandate(), nowMs: now, quoteMarginS: 60, maxFeeBps: 300 });
    expect(r.cartHash).toBe(`0x${cartHash(contents)}`);
  });
  it.each<[string, () => PreparePaymentOutput, string]>([
    ["eip712.to ≠ payTo", () => prep({}, typed({ to: A(0x99) })), "EIP712_MISMATCH"],
    ["pay_to field ≠ payTo", () => prep({ pay_to: A(0x99) }), "EIP712_MISMATCH"],
    ["eip712.from ≠ payer", () => prep({}, typed({ from: A(0x99) })), "EIP712_MISMATCH"],
    ["value ≠ token_total_raw", () => prep({ token_total_raw: "500151" }), "EIP712_MISMATCH"],
    ["verifyingContract ≠ token", () => prep({}, typed({ token: A(0x99) })), "CHAIN_TOKEN"],
    ["domain chainId ≠ payment chain", () => prep({}, typed({ chainId: 11155111 })), "CHAIN_TOKEN"],
    ["payment_request_id differs", () => prep({ payment_request_id: "cp-x" }), "ORDER_MISMATCH"],
    ["T4 inflated rate (> closed.maxAmount)", () => prep({ token_total_raw: "515001" }, typed({ value: 515_001n })), "FEE_CAP"],
    ["T14 cart_hash mismatch", () => prep({ cart_hash: "ab".repeat(32) }), "CART_HASH"],
    ["quote expiring within the margin", () => prep({ quote_expires_at: new Date(now + 30_000).toISOString() }), "QUOTE_EXPIRING"],
    ["validBefore beyond 1 day", () => prep({}, typed({ validBefore: 1_800_000_000n + 86_401n })), "VALID_BEFORE"],
    ["validBefore in the past", () => prep({}, typed({ validBefore: 1_700_000_000n })), "VALID_BEFORE"],
    ["malformed typed data", () => prep({ eip712: { primaryType: "Permit" } as unknown as PreparePaymentOutput["eip712"] }), "EIP712_MISMATCH"],
  ])("refuses: %s", (_n, mk, want) => expect(run(mk())).toBe(want));
});

describe("rail guards (ADR-002)", () => {
  it("refuses to reserve a rail-1 payment with a non-zero cartHash (the only guard on that field)", () => {
    expect(code(() => assertRailCartHash("direct-hsk", H(1)))).toBe("RAIL_CART_HASH");
    expect(code(() => assertRailCartHash("direct-hsk", ZERO_HASH))).toBe("OK");
  });
  it("refuses a rail-0 reservation without HSP's cart_hash", () => {
    expect(code(() => assertRailCartHash("hsp", ZERO_HASH))).toBe("RAIL_CART_HASH");
    expect(code(() => assertRailCartHash("hsp", H(1)))).toBe("OK");
  });
  it("direct message checks (a)/(b) on the Guardian's own message", () => {
    const req = parsePayRequest(body({ settlement: "direct-hsk", checkout: { ...body().checkout, flowId: "", paymentChainId: "133", token: direct } }));
    const m = mandate({ paymentChainId: 133n, token: direct });
    const t = (o: { to?: Address; value?: bigint; chainId?: number }) => buildTransferWithAuthorization({ token: { address: direct, name: "Bridged USDC", version: "2", chainId: o.chainId ?? 133 }, from: payer, to: o.to ?? payTo, value: o.value ?? 500_000n, validBefore: 2n ** 40n, nonce: H(1) });
    expect(code(() => checkDirectMessage({ typed: t({}), checkout: req.checkout, closed: req.closedMandate, mandate: m, maxFeeBps: 300 }))).toBe("OK");
    expect(code(() => checkDirectMessage({ typed: t({ to: A(9) }), checkout: req.checkout, closed: req.closedMandate, mandate: m, maxFeeBps: 300 }))).toBe("EIP712_MISMATCH");
    expect(code(() => checkDirectMessage({ typed: t({ chainId: 177 }), checkout: req.checkout, closed: req.closedMandate, mandate: m, maxFeeBps: 300 }))).toBe("CHAIN_TOKEN");
    expect(code(() => checkDirectMessage({ typed: t({ value: 600_000n }), checkout: req.checkout, closed: req.closedMandate, mandate: m, maxFeeBps: 300 }))).toBe("FEE_CAP");
  });
  it("feeCap is price × (1 + bps)", () => expect(feeCap(500_000n, 300)).toBe(515_000n));
});
