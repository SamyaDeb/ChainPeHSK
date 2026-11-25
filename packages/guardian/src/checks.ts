/**
 * Pre-sign checks (PRD P0-2, PAYMENT-LIFECYCLE §2 steps 4–7, SECURITY T1–T5, T8, T14). Pure: every input is passed in,
 * so each refusal is unit-tested. Pattern adapted from the AVAX facilitator's `checkStatic` (REUSE-MAP).
 * Any failure → GuardianRefusal (nothing reserved, nothing signed).
 */
import { getAddress, isAddressEqual, type Address, type Hex } from "viem";
import {
  canonicalJson, cartHash as computeCartHash, decodeTransferWithAuthorization, paymentHash, findPaymentToken, hexToBytes32Safe, MAX_AUTH_VALIDITY_S, ZERO_HASH,
  type Checkout, type ClosedMandate, type DecodedTransferWithAuthorization, type HspChainConfig,
} from "./core-shim.js";
import type { GetOrderOutput, PreparePaymentOutput } from "@chainpe/hsp";
import type { MandateView } from "./chain.js";

export type RefusalCode =
  | "BAD_REQUEST" | "CHECKOUT_SIG" | "PAYTO_NOT_AGENT_WALLET" | "PAYEE_MISMATCH" | "PAYEE_NOT_ALLOWED" | "MANDATE_UNKNOWN"
  | "MANDATE_REVOKED" | "MANDATE_EXPIRED" | "NOT_OUR_MANDATE" | "CHAIN_TOKEN" | "AGENT_SIG" | "CLOSED_MISMATCH" | "CLOSED_EXPIRED"
  | "CLOSED_NONCE_USED" | "CHECKOUT_EXPIRED" | "MERCHANT" | "FEE_CAP" | "OVER_MAX_AMOUNT" | "ORDER_MISMATCH" | "TOKEN_NOT_ENABLED"
  | "EIP712_MISMATCH" | "CART_HASH" | "QUOTE_EXPIRING" | "REPUTATION" | "RAIL_CART_HASH" | "PAYMENT_HASH" | "VALID_BEFORE" | "RAIL";

export class GuardianRefusal extends Error {
  constructor(
    readonly code: RefusalCode,
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`);
    this.name = "GuardianRefusal";
  }
}

export function refuseIf(cond: unknown, code: RefusalCode, detail: string): void {
  if (cond) throw new GuardianRefusal(code, detail);
}

// ------------------------------------------------------------------ request parsing (no raw address from the agent)
export interface PayRequest {
  mandateId: Hex;
  settlement: "hsp" | "direct-hsk";
  checkout: Checkout;
  checkoutSig: Hex;
  closedMandate: ClosedMandate;
  agentSig: Hex;
  /** Pre-signed closed mandates for re-attempts of the SAME checkout (30043 rule: a released reservation consumed the
   *  first closed-mandate nonce on-chain). Identical except nonce/expiry; at most 2. */
  retries: { closedMandate: ClosedMandate; agentSig: Hex }[];
}

/** Closed mandate + signature used for attempt n (1-based). */
export function closedFor(req: PayRequest, attempt: number): { closedMandate: ClosedMandate; agentSig: Hex } {
  if (attempt <= 1) return { closedMandate: req.closedMandate, agentSig: req.agentSig };
  const r = req.retries[attempt - 2];
  if (!r) throw new GuardianRefusal("CLOSED_MISMATCH", `no pre-signed closed mandate for attempt ${attempt}`);
  return r;
}

const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const SIG = /^0x[0-9a-fA-F]{130}$/;
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const UINT = /^[0-9]{1,78}$/;

function u(v: unknown, f: string): bigint {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return BigInt(v);
  if (typeof v === "string" && UINT.test(v)) return BigInt(v);
  throw new GuardianRefusal("BAD_REQUEST", `${f} must be a uint`);
}
function h32(v: unknown, f: string): Hex {
  if (typeof v !== "string" || !HEX32.test(v)) throw new GuardianRefusal("BAD_REQUEST", `${f} must be bytes32`);
  return v.toLowerCase() as Hex;
}
function addr(v: unknown, f: string): Address {
  if (typeof v !== "string" || !ADDR.test(v)) throw new GuardianRefusal("BAD_REQUEST", `${f} must be an address`);
  return getAddress(v);
}
function s(v: unknown, f: string, max = 200): string {
  if (typeof v !== "string" || v.length > max) throw new GuardianRefusal("BAD_REQUEST", `${f} must be a string ≤ ${max}`);
  return v;
}

/** Strictly parses POST /v1/pay. Unknown top-level fields are rejected (an agent cannot smuggle a payTo). */
export function parsePayRequest(body: unknown): PayRequest {
  refuseIf(!body || typeof body !== "object" || Array.isArray(body), "BAD_REQUEST", "body must be an object");
  const b = body as Record<string, unknown>;
  const allowed = new Set(["mandateId", "settlement", "checkout", "checkoutSig", "closedMandate", "agentSig", "retries"]);
  const extra = Object.keys(b).filter((k) => !allowed.has(k));
  refuseIf(extra.length, "BAD_REQUEST", `unknown fields: ${extra.join(", ")}`);
  refuseIf(b.settlement !== "hsp" && b.settlement !== "direct-hsk", "BAD_REQUEST", "settlement must be hsp | direct-hsk");
  const c = (b.checkout ?? {}) as Record<string, unknown>;
  const k = (b.closedMandate ?? {}) as Record<string, unknown>;
  const closed = (k: Record<string, unknown>, f: string): ClosedMandate => ({
    mandateId: h32(k.mandateId, `${f}.mandateId`), checkoutHash: h32(k.checkoutHash, `${f}.checkoutHash`),
    payeeAgentId: u(k.payeeAgentId, `${f}.payeeAgentId`), maxAmount: u(k.maxAmount, `${f}.maxAmount`),
    expiresAt: u(k.expiresAt, `${f}.expiresAt`), nonce: h32(k.nonce, `${f}.nonce`),
  });
  const rawRetries = b.retries === undefined ? [] : b.retries;
  refuseIf(!Array.isArray(rawRetries) || rawRetries.length > 2, "BAD_REQUEST", "retries must be an array of at most 2");
  const retries = (rawRetries as Record<string, unknown>[]).map((r, i) => {
    refuseIf(typeof r?.agentSig !== "string" || !SIG.test(r.agentSig as string), "BAD_REQUEST", `retries[${i}].agentSig must be a signature`);
    return { closedMandate: closed((r.closedMandate ?? {}) as Record<string, unknown>, `retries[${i}].closedMandate`), agentSig: r.agentSig as Hex };
  });
  refuseIf(typeof b.checkoutSig !== "string" || !SIG.test(b.checkoutSig), "BAD_REQUEST", "checkoutSig must be a 65-byte signature");
  refuseIf(typeof b.agentSig !== "string" || !SIG.test(b.agentSig), "BAD_REQUEST", "agentSig must be a 65-byte signature");
  return {
    mandateId: h32(b.mandateId, "mandateId"),
    settlement: b.settlement as PayRequest["settlement"],
    checkout: {
      sellerAgentId: u(c.sellerAgentId, "checkout.sellerAgentId"), payTo: addr(c.payTo, "checkout.payTo"), flowId: s(c.flowId, "checkout.flowId"),
      paymentRequestId: s(c.paymentRequestId, "checkout.paymentRequestId", 64), merchantName: s(c.merchantName, "checkout.merchantName", 100),
      priceUsdMicros: u(c.priceUsdMicros, "checkout.priceUsdMicros"), paymentChainId: u(c.paymentChainId, "checkout.paymentChainId"),
      token: addr(c.token, "checkout.token"), requestHash: h32(c.requestHash, "checkout.requestHash"), expiresAt: u(c.expiresAt, "checkout.expiresAt"),
    },
    checkoutSig: b.checkoutSig as Hex,
    closedMandate: closed(k, "closedMandate"),
    agentSig: b.agentSig as Hex,
    retries,
  };
}

// ------------------------------------------------------------------ step 4: intake (both rails)
export interface IntakeInput {
  req: PayRequest;
  checkoutHash: Hex;
  checkoutSigner: Address;
  agentSigner: Address;
  /** Recovered signers + on-chain nonce state of `req.retries`, in order. */
  retrySigners?: { signer: Address; nonceUsed: boolean }[];
  agentWallet: Address;
  mandate: MandateView;
  payeeAllowed: boolean;
  closedNonceUsed: boolean;
  now: bigint;
  guardianWriter: Address;
  payer: Address;
  merchantName: string;
  hskChainId: number;
  directToken?: Address;
  maxFeeBps: number;
  reputation?: number;
}

export function feeCap(priceUsdMicros: bigint, maxFeeBps: number): bigint {
  // USDC has 6 decimals, so USD micros = token base units at 1:1; the cap allows MAX_FEE_BPS on top (rate + fees).
  return (priceUsdMicros * BigInt(10_000 + maxFeeBps)) / 10_000n;
}

export function checkIntake(i: IntakeInput): void {
  const { req, mandate: m } = i;
  const c = req.checkout;
  const k = req.closedMandate;
  refuseIf(m.principal === "0x0000000000000000000000000000000000000000", "MANDATE_UNKNOWN", `mandate ${req.mandateId} not registered`);
  refuseIf(!isAddressEqual(m.guardian, i.guardianWriter), "NOT_OUR_MANDATE", "mandate.guardian is not this Guardian's writer");
  refuseIf(!isAddressEqual(m.payer, i.payer), "NOT_OUR_MANDATE", `mandate.payer ${m.payer} is not this signer's payer ${i.payer}`);
  refuseIf(m.revoked, "MANDATE_REVOKED", "mandate revoked");
  refuseIf(i.now < m.validAfter || i.now > m.validUntil, "MANDATE_EXPIRED", "mandate outside its validity window");
  // checkout: signed by the seller's on-chain agentWallet (T2), payee = agentId in the closed mandate (T1)
  refuseIf(!isAddressEqual(i.checkoutSigner, c.payTo), "CHECKOUT_SIG", "checkout signature does not recover to checkout.payTo");
  refuseIf(!isAddressEqual(c.payTo, i.agentWallet), "PAYTO_NOT_AGENT_WALLET", `payTo ${c.payTo} ≠ ERC-8004 agentWallet(${c.sellerAgentId}) ${i.agentWallet}`);
  refuseIf(k.payeeAgentId !== c.sellerAgentId, "PAYEE_MISMATCH", "closedMandate.payeeAgentId ≠ checkout.sellerAgentId");
  refuseIf(!i.payeeAllowed, "PAYEE_NOT_ALLOWED", `agentId ${k.payeeAgentId} is not in the mandate's allowed payees`);
  refuseIf(c.paymentChainId !== m.paymentChainId || !isAddressEqual(c.token, m.token), "CHAIN_TOKEN", "checkout chain/token ≠ the mandate's");
  // closed mandate (agent key = cnf)
  refuseIf(k.mandateId !== req.mandateId.toLowerCase(), "CLOSED_MISMATCH", "closedMandate.mandateId ≠ mandateId");
  refuseIf(k.checkoutHash !== i.checkoutHash.toLowerCase(), "CLOSED_MISMATCH", "closedMandate.checkoutHash ≠ hash(checkout)");
  refuseIf(!isAddressEqual(i.agentSigner, m.agentKey), "AGENT_SIG", "closed mandate not signed by the mandate's agent key");
  refuseIf(k.expiresAt < i.now, "CLOSED_EXPIRED", "closed mandate expired");
  refuseIf(i.closedNonceUsed, "CLOSED_NONCE_USED", "closed-mandate nonce already used (T6)");
  refuseIf(c.expiresAt < i.now, "CHECKOUT_EXPIRED", "checkout expired");
  // retry closed mandates: same authority (checkout, payee, cap), different nonce — each signed by the agent key
  const nonces = new Set([k.nonce]);
  req.retries.forEach((r, n) => {
    const x = r.closedMandate;
    const s = i.retrySigners?.[n];
    refuseIf(x.mandateId !== k.mandateId || x.checkoutHash !== k.checkoutHash || x.payeeAgentId !== k.payeeAgentId || x.maxAmount !== k.maxAmount, "CLOSED_MISMATCH", `retries[${n}] differs from the closed mandate`);
    refuseIf(nonces.has(x.nonce), "CLOSED_MISMATCH", `retries[${n}] reuses a nonce`);
    nonces.add(x.nonce);
    refuseIf(!s || !isAddressEqual(s.signer, m.agentKey), "AGENT_SIG", `retries[${n}] not signed by the agent key`);
    refuseIf(s!.nonceUsed, "CLOSED_NONCE_USED", `retries[${n}] nonce already used`);
  });
  // amounts (T3/T4): within the mandate's per-payment cap and the fee cap over the signed price
  refuseIf(k.maxAmount > feeCap(c.priceUsdMicros, i.maxFeeBps), "FEE_CAP", `maxAmount ${k.maxAmount} > price + ${i.maxFeeBps} bps`);
  refuseIf(k.maxAmount > m.maxPerPayment, "OVER_MAX_AMOUNT", "maxAmount > mandate.maxPerPayment");
  // rails
  if (req.settlement === "hsp") {
    refuseIf(!c.flowId, "RAIL", "hsp rail needs an HSP flowId");
    refuseIf(c.merchantName !== i.merchantName, "MERCHANT", `merchantName "${c.merchantName}" ≠ "${i.merchantName}"`);
    refuseIf(Number(c.paymentChainId) === i.hskChainId, "RAIL", "hsp rail cannot pay on the HSK chain");
  } else {
    refuseIf(c.flowId !== "", "RAIL", "direct-hsk rail has no HSP flowId");
    refuseIf(Number(c.paymentChainId) !== i.hskChainId, "RAIL", "direct-hsk rail pays on the HSK chain");
    refuseIf(!i.directToken || !isAddressEqual(c.token, i.directToken), "CHAIN_TOKEN", "direct-hsk token is not the configured Bridged USDC");
  }
  // reputation is off-chain (minReputation stored on-chain, evaluated here)
  if (m.minReputation > 0) {
    refuseIf(i.reputation === undefined, "REPUTATION", "minReputation set but no reputation source is configured (fail closed)");
    refuseIf((i.reputation ?? 0) < m.minReputation, "REPUTATION", `payment-backed reputation ${i.reputation} < ${m.minReputation}`);
  }
}

// ------------------------------------------------------------------ step 5: HSP order
export function checkOrder(p: { order: GetOrderOutput; checkout: Checkout; mandate: MandateView; chainConfig: HspChainConfig; merchantName: string }): void {
  const { order, checkout: c, mandate: m } = p;
  refuseIf(order.payment_request_id !== c.paymentRequestId, "ORDER_MISMATCH", "get_order.payment_request_id ≠ checkout.paymentRequestId");
  refuseIf(order.merchant_name !== p.merchantName, "MERCHANT", `order merchant_name "${order.merchant_name}"`);
  // Live get_order.method_data rows are FLAT (2026-11-25 live fixture); the cart mandate's rows (merchant-signed, covered
  // by cart_hash) are nested under `.data`. Normalise both, and require the match in BOTH lists with the same pay_to/network.
  const tok = findPaymentToken(p.chainConfig, Number(m.paymentChainId), m.token);
  const pick = (rows: readonly unknown[] | null | undefined, where: string) => {
    const flat = (rows ?? []).map(orderRowFields).filter((r): r is OrderRowFields => r !== undefined);
    const row = flat.find((r) => r.chain_id === Number(m.paymentChainId) && isAddressEqual(r.contract_address, m.token));
    refuseIf(!row, "ORDER_MISMATCH", `no ${where} method_data row for the mandate's payment chain + token`);
    refuseIf(!isAddressEqual(row!.pay_to, c.payTo), "ORDER_MISMATCH", `${where} pay_to ${row!.pay_to} ≠ checkout.payTo`);
    return row!;
  };
  const row = pick(order.method_data, "order");
  const cartRow = pick(order.cartmandate?.contents?.payment_request?.method_data, "cart mandate");
  refuseIf(!tok, "TOKEN_NOT_ENABLED", "mandate token is not an enabled eip3009 token in get_chain_config");
  refuseIf(tok!.decimals !== 6, "TOKEN_NOT_ENABLED", "token must have 6 decimals (USDC)");
  refuseIf(row.network !== tok!.network || cartRow.network !== tok!.network, "ORDER_MISMATCH", "method_data network ≠ get_chain_config network");
}

interface OrderRowFields { chain_id: number; network: unknown; contract_address: Address; pay_to: Address }
/** A method_data row in either shape (live flat, or nested `{ data: {...} }`); undefined if the fields are malformed. */
function orderRowFields(r: unknown): OrderRowFields | undefined {
  if (!r || typeof r !== "object") return undefined;
  const o = r as Record<string, unknown>;
  const d = (o.data && typeof o.data === "object" ? o.data : o) as Record<string, unknown>;
  const isAddr = (v: unknown): v is Address => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);
  if (typeof d.chain_id !== "number" || !isAddr(d.contract_address) || !isAddr(d.pay_to)) return undefined;
  return { chain_id: d.chain_id, network: d.network, contract_address: d.contract_address, pay_to: d.pay_to };
}

// ------------------------------------------------------------------ step 7: prepared payment
export function checkPrepared(p: {
  prep: PreparePaymentOutput; order: GetOrderOutput; checkout: Checkout; closed: ClosedMandate; mandate: MandateView; nowMs: number; quoteMarginS: number; maxFeeBps: number;
}): { decoded: DecodedTransferWithAuthorization; amount: bigint; cartHash: Hex } {
  const { prep, checkout: c, mandate: m } = p;
  let d: DecodedTransferWithAuthorization;
  try {
    d = decodeTransferWithAuthorization(prep.eip712);
  } catch (e) {
    throw new GuardianRefusal("EIP712_MISMATCH", (e as Error).message);
  }
  const amount = (() => {
    try {
      return BigInt(prep.token_total_raw);
    } catch {
      throw new GuardianRefusal("EIP712_MISMATCH", "token_total_raw is not an integer");
    }
  })();
  // (a) the typed data is exactly the payment we expect, field by field
  refuseIf(!isAddressEqual(d.to, c.payTo) || !isAddressEqual(prep.pay_to as Address, c.payTo), "EIP712_MISMATCH", "eip712.to / pay_to ≠ checkout.payTo");
  refuseIf(!isAddressEqual(d.from, m.payer) || !isAddressEqual(prep.payer as Address, m.payer), "EIP712_MISMATCH", "eip712.from / payer ≠ mandate.payer");
  refuseIf(d.value !== amount, "EIP712_MISMATCH", "eip712.value ≠ token_total_raw");
  refuseIf(!isAddressEqual(d.domain.verifyingContract, m.token), "CHAIN_TOKEN", "eip712 verifyingContract ≠ mandate token");
  refuseIf(BigInt(d.domain.chainId) !== m.paymentChainId, "CHAIN_TOKEN", "eip712 chainId ≠ mandate payment chain");
  refuseIf(prep.payment_request_id !== c.paymentRequestId, "ORDER_MISMATCH", "prepare.payment_request_id ≠ checkout.paymentRequestId");
  // ADR-009 B1: live bundles may set validAfter = the server's "now" (field notes) — allow clock skew, never a far future
  refuseIf(d.validAfter > BigInt(Math.floor(p.nowMs / 1000)) + VALID_AFTER_SKEW_S, "VALID_BEFORE", "validAfter is too far in the future");
  const nowS = BigInt(Math.floor(p.nowMs / 1000));
  refuseIf(d.validBefore <= nowS || d.validBefore > nowS + BigInt(MAX_AUTH_VALIDITY_S), "VALID_BEFORE", "validBefore outside (now, now + 1 day]");
  // (b) amount bounds (T4)
  refuseIf(amount > p.closed.maxAmount, "FEE_CAP", `token_total_raw ${amount} > closedMandate.maxAmount ${p.closed.maxAmount}`);
  refuseIf(amount > feeCap(c.priceUsdMicros, p.maxFeeBps), "FEE_CAP", `token_total_raw ${amount} > price + ${p.maxFeeBps} bps`);
  // (c) cart_hash recomputed from get_order.cartmandate.contents (T14; fail closed)
  const mine = computeCartHash(p.order.cartmandate.contents, hspCanonical());
  refuseIf(mine !== prep.cart_hash.replace(/^0x/, "").toLowerCase(), "CART_HASH", `recomputed cart_hash ${mine} ≠ ${prep.cart_hash}`);
  // (d) quote must leave time to reserve + co-sign + finalize
  const q = Date.parse(prep.quote_expires_at);
  refuseIf(!Number.isFinite(q) || q < p.nowMs + p.quoteMarginS * 1000, "QUOTE_EXPIRING", `quote expires at ${prep.quote_expires_at}`);
  return { decoded: d, amount, cartHash: hexToBytes32Safe(prep.cart_hash) };
}

/** ADR-002: the only guard on a rail-1 reservation's cartHash (anchor cannot enforce it). */
export function assertRailCartHash(rail: "hsp" | "direct-hsk", cartHash: Hex): void {
  if (rail === "direct-hsk") refuseIf(cartHash.toLowerCase() !== ZERO_HASH, "RAIL_CART_HASH", "rail-1 (direct-hsk) reservation must have cartHash = 0");
  else refuseIf(cartHash.toLowerCase() === ZERO_HASH, "RAIL_CART_HASH", "rail-0 (hsp) reservation must carry HSP's cart_hash");
}

/** Direct rail (PAYMENT-LIFECYCLE §6): checks (a)/(b) on the Guardian's OWN message. */
export function checkDirectMessage(p: { typed: unknown; checkout: Checkout; closed: ClosedMandate; mandate: MandateView; maxFeeBps: number }): DecodedTransferWithAuthorization {
  const d = decodeTransferWithAuthorization(p.typed);
  refuseIf(!isAddressEqual(d.to, p.checkout.payTo) || !isAddressEqual(d.from, p.mandate.payer), "EIP712_MISMATCH", "direct message to/from");
  refuseIf(!isAddressEqual(d.domain.verifyingContract, p.mandate.token) || BigInt(d.domain.chainId) !== p.mandate.paymentChainId, "CHAIN_TOKEN", "direct message domain");
  refuseIf(d.value > p.closed.maxAmount || d.value > feeCap(p.checkout.priceUsdMicros, p.maxFeeBps), "FEE_CAP", "direct value over cap");
  return d;
}

/** Allowed clock skew for an authorization's validAfter (MOCK-ASSUMPTION M25: live validAfter ∈ {0, ≈ now}). */
export const VALID_AFTER_SKEW_S = 120n;

/**
 * HSP canonical JSON variant for cart_hash / payment_hash (ADR-009 B2): HSP_CANONICAL=plain (default; JS-style, non-ASCII
 * kept) | ascii (Python-style \uXXXX escaping). Set it to what the first live golden test shows (go-live prints it).
 */
export function hspCanonical(env: Record<string, string | undefined> = process.env): { asciiEscape: boolean } {
  const v = (env.HSP_CANONICAL ?? "plain").trim();
  if (v !== "plain" && v !== "ascii") throw new Error("HSP_CANONICAL must be plain | ascii");
  return { asciiEscape: v === "ascii" };
}

/**
 * ADR-010 B19 — after finalize_payment, before submit: the returned PaymentMandate must be exactly what we prepared plus
 * OUR signature. Fails closed (returns the reason) on any difference:
 *  - cart_hash echoed unchanged;
 *  - payment_mandate_contents equal to prepare's, except `payment_response.details.payment_payload` (the refreshed base64);
 *  - that base64 decodes to prepare's payment_payload with `payload.signature` = the signature we produced, nothing else;
 *  - payment_hash = SHA-256(canonical(contents)) (variant per HSP_CANONICAL);
 *  - the user_authorization JWT's `transaction_data` = [cart_hash, payment_hash] (the HMAC itself authenticates nobody).
 * MOCK-ASSUMPTION (M26): the signed payload sits at payment_response.details.payment_payload as standard base64 of the
 * compact x402 v2 JSON (field notes: hsk-meter HSP_STATUS "payment_payload"; the live tool text says the server
 * "writes the signature, refreshes the base64"). A different live layout fails closed here and shows in go-live's M-table.
 */
export function checkFinalized(p: {
  prep: PreparePaymentOutput;
  fin: { payment_mandate_json: string; payment_hash: string; cart_hash: string };
  signature: Hex;
  canonical: { asciiEscape: boolean };
}): string | undefined {
  const norm = (h: string) => h.replace(/^0x/, "").toLowerCase();
  if (norm(p.fin.cart_hash) !== norm(p.prep.cart_hash)) return "finalize changed cart_hash";
  let top: { payment_mandate?: { payment_mandate_contents?: Record<string, unknown>; user_authorization?: unknown } };
  try {
    top = JSON.parse(p.fin.payment_mandate_json) as typeof top;
  } catch {
    return "payment_mandate_json is not JSON";
  }
  const contents = top.payment_mandate?.payment_mandate_contents;
  if (!contents || typeof contents !== "object") return "payment_mandate_contents missing";
  const details = ((contents.payment_response as Record<string, unknown> | undefined)?.details ?? undefined) as Record<string, unknown> | undefined;
  const b64 = details?.payment_payload;
  if (typeof b64 !== "string") return "payment_response.details.payment_payload missing";
  // 1) everything except the refreshed payload equals what prepare returned
  const strip = (c: unknown) => {
    const x = structuredClone(c) as Record<string, Record<string, Record<string, unknown>>>;
    if (x.payment_response?.details) delete x.payment_response.details.payment_payload;
    return canonicalJson(x);
  };
  if (strip(contents) !== strip(p.prep.payment_mandate_contents)) return "finalize changed payment_mandate_contents beyond the signed payload";
  // 2) the payload is prepare's payload + our signature
  let signed: { payload?: { signature?: unknown } } & Record<string, unknown>;
  try {
    signed = JSON.parse(Buffer.from(b64, "base64").toString("utf8")) as typeof signed;
  } catch {
    return "signed payment_payload is not base64 JSON";
  }
  if (typeof signed.payload?.signature !== "string" || signed.payload.signature.toLowerCase() !== p.signature.toLowerCase()) return "signed payment_payload does not carry our signature";
  const unsign = (o: unknown) => {
    const x = structuredClone(o) as { payload?: { signature?: unknown } };
    if (x.payload) x.payload.signature = "";
    return canonicalJson(x);
  };
  if (unsign(signed) !== unsign(p.prep.payment_payload)) return "signed payment_payload differs from prepare's payment_payload";
  // 3) payment_hash
  if (paymentHash(contents, p.canonical) !== norm(p.fin.payment_hash)) return "payment_hash mismatch";
  // 4) JWT claims bind both hashes
  const jwt = top.payment_mandate?.user_authorization;
  if (typeof jwt !== "string" || jwt.split(".").length !== 3) return "user_authorization missing";
  let claims: { transaction_data?: unknown };
  try {
    claims = JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64url").toString("utf8")) as typeof claims;
  } catch {
    return "user_authorization claims unreadable";
  }
  const td = claims.transaction_data;
  if (!Array.isArray(td) || td.length !== 2 || norm(String(td[0])) !== norm(p.fin.cart_hash) || norm(String(td[1])) !== norm(p.fin.payment_hash)) return "user_authorization transaction_data ≠ [cart_hash, payment_hash]";
  return undefined;
}
