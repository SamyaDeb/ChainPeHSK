/**
 * HSP Agentic Payment — LOCAL MOCK. Never real HSP; every result carries _meta["io.chainpe/mock"] = true.
 * Behaviour follows the live tool descriptions (fixtures/tools-list.json), docs/HSP-INTEGRATION.md and the field notes
 * (docs/reference/field-notes/hsk-meter_HSP_STATUS.md). Everything not specified there is marked MOCK-ASSUMPTION and
 * listed in docs/HSP-INTEGRATION.md "Mock assumptions".
 */
import { createHmac, randomUUID } from "node:crypto";
import { getAddress, isAddressEqual, recoverTypedDataAddress, type Address, type Hex } from "viem";
import {
  canonicalJson,
  cartHash as computeCartHash,
  paymentHash as computePaymentHash,
  decimalToUnits,
  networksFromChainConfig,
  randomBytes32,
  type HspChainConfig,
  type HspToken,
} from "@chainpe/core";
import { E, MockToolError, type ErrorStyle } from "./errors.js";
import { validateCart, effectiveTotalUsd } from "./cart.js";
import { LIVE_CHAIN_CONFIG } from "./fixtures.js";
import { simulateSettlement, type Settlement } from "./settlement.js";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const rfc3339 = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z"); // live: no milliseconds
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const QUOTE_LOCK_MS = 5 * 60_000; // live: 5 minutes
const VALID_BEFORE_S = 3600; // live: ~1 h (maxTimeoutSeconds 3600)

export interface MockFaults {
  /** Return 30043 on the next submit_payment. */
  force30043Next?: boolean;
  /** Gateway outage: answer the next `count` calls of `tool` with HTTP 503 "no healthy upstream" (live QA, 2026-11-25). */
  unavailableNext?: { tool: string; count: number } | false;
  /** Return 30043 on the next prepare_payment or finalize_payment (HSP-INTEGRATION §8: 30043 can come at any of the three). */
  force30043AtNext?: "prepare" | "finalize" | false;
  /** The next submitted payment ends in payment-failed with this status_reason. */
  failNext?: string | false;
  /** The next submitted payment passes through payment-timeout (recoverable) before inclusion. */
  timeoutNext?: boolean;
  /** Stop advancing payment statuses. */
  freezeStatus?: boolean;
  /** USD price of one token (live example 0.9997 → 0.01 USD = 10003 raw). */
  usdAmountRate?: string;
  /** ADR-012 C3 test: report this string as `tx_signature` instead of the payment tx hash (M23 corrected). */
  txSignatureOverride?: string | false;
  /** Advance payment-safe → payment-finalized (never observed live; default false). */
  reachFinalized?: boolean;
  errorStyle?: ErrorStyle;
}

export interface HspMockOptions {
  /** Base chain config (default: the live fixture). */
  chainConfig?: HspChainConfig;
  /** Replace eip3009 token addresses (and optionally EIP-712 name/version) per chain, e.g. with a local MockUSDC. */
  tokenOverrides?: { chainId: number; address: string; name?: string; version?: string }[];
  /** chain: execute transferWithAuthorization on a configured chain; simulate: synthetic tx hashes. */
  settlement?: Settlement;
  /** Delay between status steps (ms). */
  stepMs?: number;
  /** MOCK-ASSUMPTION: gas_fee_advanced per network name; default true except sepolia (per field notes). */
  gasFeeAdvanced?: Record<string, boolean>;
  /** MOCK-ASSUMPTION: locked network fee in USD when the payer pays gas. */
  gasFeeUsd?: string;
  /** MOCK-ASSUMPTION: organisation base fee in USD reported by get_order (never added to the cart). */
  baseFeeUsd?: string;
  /** query_payment answers 10003 "payment timeout" once cart_expiry has passed (field notes). Default true. */
  expireAfterCart?: boolean;
  /** If set, query_payment answers 30001 "payment invalid" this many ms after submit (field notes: 20–40 min). */
  invalidAfterSubmitMs?: number;
  clock?: () => number;
  faults?: MockFaults;
}

interface Quote {
  paymentRequestId: string;
  chainId: number;
  asset: string;
  payTo: string;
  tokenTotalRaw: string;
  tokenUsd: string;
  gasFee: string;
  expiresAt: number;
}

interface Prepared {
  paymentDetailsId: string;
  flowId: string;
  payer: Address;
  eip712: Obj;
  paymentPayload: Obj;
  contents: Obj;
  tokenTotalRaw: string;
  submitted?: boolean;
}

interface Payment {
  paymentDetailsId: string;
  status: string;
  statusReason: string;
  txHash: string;
  simulated: boolean;
  payer: Address;
  authorization: Obj;
  signature: Hex;
  tokenTotalRaw: string;
  createdAt: number;
  updatedAt: number;
  broadcastAt?: number;
  includedAt?: number;
  completedAt?: number;
  submittedAt: number;
  fault: { fail?: string; timeout?: boolean };
}

interface Order {
  flowId: string;
  merchantName: string;
  payTo: Address;
  paymentRequestId: string;
  cartMandateId: string;
  contents: Obj;
  merchantAuthorization: string;
  methodTokens: HspToken[];
  cartExpiryMs: number;
  createdAt: number;
  quotes: Map<string, Quote>;
  /** Only the most recently prepared payment_details_id may be finalized/submitted (a re-lock voids older ones). */
  latestPaymentDetailsId?: string;
  payment?: Payment;
}

export class HspMock {
  readonly chainConfig: HspChainConfig;
  readonly faults: MockFaults;
  private readonly opts: Required<Pick<HspMockOptions, "stepMs" | "gasFeeUsd" | "baseFeeUsd" | "expireAfterCart">> & HspMockOptions;
  private readonly orders = new Map<string, Order>(); // flow_id → order
  private readonly byRequest = new Map<string, string>(); // merchant \0 payment_request_id → flow_id
  private readonly prepared = new Map<string, Prepared>(); // payment_details_id → prepared
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private closed = false;

  constructor(opts: HspMockOptions = {}) {
    this.opts = { stepMs: 250, gasFeeUsd: "0.01", baseFeeUsd: "0", expireAfterCart: true, ...opts, settlement: opts.settlement ?? simulateSettlement() };
    this.faults = { usdAmountRate: "0.9997", reachFinalized: false, errorStyle: "json", ...opts.faults };
    const cfg = structuredClone(opts.chainConfig ?? LIVE_CHAIN_CONFIG);
    for (const o of opts.tokenOverrides ?? []) {
      for (const t of cfg.tokens ?? []) {
        if (t.chain_id === o.chainId && t.payment_protocol === "eip3009") {
          t.address = getAddress(o.address);
          if (o.name) t.name = o.name;
          if (o.version) t.version = o.version;
        }
      }
    }
    this.chainConfig = cfg;
  }

  private now(): number {
    return this.opts.clock ? this.opts.clock() : Date.now();
  }

  setFaults(f: Partial<MockFaults>): MockFaults {
    Object.assign(this.faults, f);
    return { ...this.faults };
  }

  close(): void {
    this.closed = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  /** Debug view (admin endpoint). */
  snapshot(): unknown {
    return [...this.orders.values()].map((o) => ({
      flow_id: o.flowId, payment_request_id: o.paymentRequestId, merchant_name: o.merchantName, status: o.payment?.status ?? "payment-required",
      tx: o.payment?.txHash ?? "", simulated: o.payment?.simulated ?? false,
    }));
  }

  // ================================================================== dispatch
  async call(name: string, args: Obj): Promise<Obj> {
    switch (name) {
      case "get_chain_config": return this.getChainConfig();
      case "create_order": return this.createOrder(args);
      case "get_order": return this.getOrder(args);
      case "estimate_fee": return this.estimateFee(args);
      case "prepare_payment": return this.preparePayment(args);
      case "finalize_payment": return this.finalizePayment(args);
      case "submit_payment": return this.submitPayment(args);
      case "query_payment": return this.queryPayment(args);
      default: throw E.invalid(`unknown tool ${name}`);
    }
  }

  // ================================================================== get_chain_config
  getChainConfig(): Obj {
    // Duplicate rows kept on purpose (the live server returns base-sepolia twice).
    return structuredClone(this.chainConfig) as unknown as Obj;
  }

  // ================================================================== create_order
  createOrder(a: Obj): Obj {
    const merchantName = str(a.merchant_name, "merchant_name");
    const payTo = str(a.pay_to, "pay_to");
    if (!ADDR.test(payTo)) throw E.invalid("pay_to must be a 42-character 0x address");
    if (a.redirect_url !== undefined && typeof a.redirect_url !== "string") throw E.invalid("redirect_url must be a string");
    const v = validateCart(a.cart_mandate, merchantName, payTo, this.chainConfig);
    const key = `${merchantName}\0${v.paymentRequestId}`;
    // details.id must be unique for the merchant. MOCK-ASSUMPTION: duplicate → 10004 conflict (REST appendix).
    if (this.byRequest.has(key)) throw E.conflict("duplicate payment_request_id for this merchant");
    // MOCK-ASSUMPTION: flow_id format (UUID); payment_url uses a mock:// scheme so it can never be opened as real.
    const flowId = randomUUID();
    const order: Order = {
      flowId,
      merchantName,
      payTo: getAddress(payTo),
      paymentRequestId: v.paymentRequestId,
      cartMandateId: String(v.contents.id),
      contents: v.contents,
      // MOCK-ASSUMPTION: live signs an ES256K merchant_authorization JWT; the mock stores an unsigned placeholder.
      merchantAuthorization: `mock.${Buffer.from(JSON.stringify({ cart_hash: computeCartHash(v.contents) })).toString("base64url")}.unsigned`,
      methodTokens: v.methodTokens,
      cartExpiryMs: v.cartExpiryMs,
      createdAt: this.now(),
      quotes: new Map(),
    };
    this.orders.set(flowId, order);
    this.byRequest.set(key, flowId);
    return { merchant_name: merchantName, payment_request_id: v.paymentRequestId, flow_id: flowId, payment_url: `mock://hsp-mock/flow/${flowId}` };
  }

  // ================================================================== get_order
  getOrder(a: Obj): Obj {
    const o = this.order(str(a.flow_id, "flow_id"));
    const methods = (o.contents.payment_request as Obj).method_data as Obj[];
    const networks = [...new Set(methods.map((m) => String((m.data as Obj).network)))];
    return {
      payment_request_id: o.paymentRequestId,
      cart_mandate_id: o.cartMandateId, // MOCK-ASSUMPTION: = contents.id
      merchant_name: o.merchantName,
      // live shape (2026-11-25 fixture): get_order.method_data rows are FLAT (the cart mandate's `.data` fields, no wrapper)
      method_data: methods.map((m) => structuredClone(m.data as Obj)),
      payment_amount: structuredClone(((o.contents.payment_request as Obj).details as Obj).total as Obj).amount as Obj, // MOCK-ASSUMPTION: {currency, value}
      status: o.payment?.status ?? "payment-required",
      base_fee: this.opts.baseFeeUsd,
      gas_fee_configs: networks.map((n) => ({ network: n, gas_fee_advanced: this.gasAdvanced(n) })),
      cartmandate: { contents: structuredClone(o.contents), merchant_authorization: o.merchantAuthorization },
    };
  }

  // ================================================================== estimate_fee
  estimateFee(a: Obj): Obj {
    const merchantName = str(a.merchant_name, "merchant_name");
    const prid = str(a.payment_request_id, "payment_request_id");
    const flowId = this.byRequest.get(`${merchantName}\0${prid}`);
    if (!flowId) throw E.notFound("payment request not found");
    const o = this.order(flowId);
    let payload: Obj;
    try {
      payload = JSON.parse(Buffer.from(str(a.payment_payload, "payment_payload"), "base64").toString("utf8")) as Obj;
    } catch {
      throw E.invalid("payment_payload must be standard-base64 x402 v2 JSON");
    }
    const acc = payload.accepted;
    if (payload.x402Version !== 2 || !isObj(acc) || acc.scheme !== "exact") throw E.invalid("x402Version must be 2 and accepted.scheme exact");
    const idx = this.methodIndex(o, String(acc.network ?? ""), String(acc.asset ?? ""));
    if (!isObj(acc.extra) || acc.extra.protocol !== o.methodTokens[idx]!.payment_protocol) throw E.invalid("accepted.extra.protocol mismatch");
    if (typeof acc.payTo !== "string" || !isAddressEqual(acc.payTo as Address, o.payTo)) throw E.invalid("accepted.payTo must equal method_data.pay_to");
    const auth = isObj(payload.payload) ? (payload.payload.authorization as Obj | undefined) : undefined;
    if (o.methodTokens[idx]!.payment_protocol === "eip3009") {
      if (!isObj(auth) || typeof auth.from !== "string" || !ADDR.test(auth.from)) throw E.invalid("payload.authorization.from is required");
      if (isAddressEqual(auth.from as Address, o.payTo)) throw E.invalid("payer must differ from pay_to");
      if (typeof auth.to !== "string" || !isAddressEqual(auth.to as Address, o.payTo)) throw E.invalid("authorization.to must equal payTo");
    }
    const q = this.lockQuote(o, idx);
    return { merchant_name: o.merchantName, token_total_raw: q.tokenTotalRaw, quote_expires_at: rfc3339(q.expiresAt), token_usd: q.tokenUsd, gas_fee: q.gasFee };
  }

  // ================================================================== prepare_payment
  preparePayment(a: Obj): Obj {
    const o = this.order(str(a.flow_id, "flow_id"));
    const payerIn = str(a.payer, "payer");
    if (!ADDR.test(payerIn)) throw E.invalid("payer must be a 42-character 0x address");
    const payer = getAddress(payerIn);
    // pay_to must differ from the payer (field notes, charter). MOCK-ASSUMPTION: rejected with 10001.
    if (isAddressEqual(payer, o.payTo)) throw E.invalid("payer must differ from pay_to");
    const protocol = str(a.protocol, "protocol");
    if (protocol !== "eip3009" && protocol !== "permit2") throw E.invalid("protocol must be eip3009 or permit2");
    if (this.now() > o.cartExpiryMs) throw E.mandateState("cart expired"); // MOCK-ASSUMPTION: 40001
    if (o.payment && o.payment.status !== "payment-failed") throw E.conflict("order already has a payment"); // MOCK-ASSUMPTION
    // MOCK-ASSUMPTION: the first method_data row whose token uses `protocol` is chosen.
    const idx = o.methodTokens.findIndex((t) => t.payment_protocol === protocol);
    if (idx < 0) throw E.invalid(`no method_data row uses ${protocol}`);
    if (protocol === "permit2") throw E.invalid("permit2 is not supported by the ChainPe HSP mock"); // MOCK-ASSUMPTION (out of scope)
    const token = o.methodTokens[idx]!;
    if (this.faults.force30043AtNext === "prepare") {
      this.faults.force30043AtNext = false;
      throw E.quote("quote validation failed (injected at prepare)");
    }
    const q = this.lockQuote(o, idx); // prepare_payment locks the quote internally (calls estimate_fee)
    const nowS = Math.floor(this.now() / 1000);
    const authorization = {
      from: payer,
      nonce: randomBytes32(),
      to: o.payTo,
      validAfter: "0",
      validBefore: String(nowS + VALID_BEFORE_S),
      value: q.tokenTotalRaw,
    };
    const chainIdHex = `0x${token.chain_id.toString(16)}`; // live sends the domain chainId as a hex string
    const eip712 = {
      domain: { chainId: chainIdHex, name: token.name, verifyingContract: getAddress(token.address), version: token.version },
      message: { ...authorization },
      primaryType: "TransferWithAuthorization",
      types: {
        EIP712Domain: [
          { name: "name", type: "string" }, { name: "version", type: "string" },
          { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" },
        ],
        TransferWithAuthorization: [
          { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
          { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
        ],
      },
    };
    // Shapes below follow hsk-meter's live prepare_payment fixture (2026-11-01).
    const paymentPayload = {
      accepted: {
        amount: q.tokenTotalRaw,
        asset: getAddress(token.address),
        extra: { name: token.name, protocol: "eip3009", version: token.version },
        maxTimeoutSeconds: VALID_BEFORE_S,
        network: `eip155:${token.chain_id}`,
        payTo: o.payTo,
        scheme: "exact",
      },
      payload: { authorization: { ...authorization }, signature: "" },
      x402Version: 2,
    };
    const paymentDetailsId = randomUUID(); // globally unique (live: UUID)
    // live (M11, 2 samples: 0.01 → "0.01", 0.20 → "0.2"): the total is a canonical decimal, trailing zeros stripped
    const total = trimDecimal(this.payerTotalUsd(q, token));
    const contents = {
      merchant_agent: "HSP Agentic Payment",
      payment_details_id: paymentDetailsId,
      payment_details_total: { amount: { currency: "USD", value: total }, label: "Total" },
      payment_mandate_id: o.paymentRequestId,
      payment_response: {
        details: { payment_payload: b64(paymentPayload) },
        method_name: "https://www.x402.org", // live: no trailing slash here
        request_id: o.paymentRequestId,
      },
      timestamp: rfc3339(this.now()),
    };
    o.latestPaymentDetailsId = paymentDetailsId;
    this.prepared.set(paymentDetailsId, {
      paymentDetailsId, flowId: o.flowId, payer, eip712, paymentPayload, contents, tokenTotalRaw: q.tokenTotalRaw,
    });
    return {
      eip712: structuredClone(eip712),
      cart_hash: computeCartHash(o.contents),
      token_total_raw: q.tokenTotalRaw,
      quote_expires_at: rfc3339(q.expiresAt),
      pay_to: o.payTo,
      payer,
      payment_request_id: o.paymentRequestId,
      payment_details_id: paymentDetailsId,
      payment_details_total: total,
      payment_payload: structuredClone(paymentPayload),
      payment_mandate_contents: structuredClone(contents),
    };
  }

  // ================================================================== finalize_payment
  async finalizePayment(a: Obj): Promise<Obj> {
    const sig = str(a.signature, "signature");
    if (!/^0x[0-9a-fA-F]{130}$/.test(sig)) throw E.invalid("signature must be a 0x-prefixed 65-byte hex string");
    if (!isObj(a.payment_payload) || !isObj(a.payment_mandate_contents)) throw E.invalid("payment_payload and payment_mandate_contents are required objects");
    const cartHashIn = str(a.cart_hash, "cart_hash");
    const pdid = a.payment_mandate_contents.payment_details_id;
    const p = typeof pdid === "string" ? this.prepared.get(pdid) : undefined;
    if (!p) throw E.notFound("payment details not found");
    const o = this.order(p.flowId);
    // MOCK-ASSUMPTION: modified payloads / wrong cart_hash → 30001 invalid authorization.
    if (canonicalJson(a.payment_payload) !== canonicalJson(p.paymentPayload)) throw E.invalidAuth("payment_payload was modified");
    if (canonicalJson(a.payment_mandate_contents) !== canonicalJson(p.contents)) throw E.invalidAuth("payment_mandate_contents was modified");
    if (cartHashIn !== computeCartHash(o.contents)) throw E.invalidAuth("cart_hash mismatch");
    const signer = await recoverEip712(p.eip712, sig as Hex);
    if (!signer || !isAddressEqual(signer, p.payer)) throw E.invalidAuth("signature does not recover to the payer");
    if (this.faults.force30043AtNext === "finalize") {
      this.faults.force30043AtNext = false;
      throw E.quote("quote validation failed (injected at finalize)");
    }
    // MOCK-ASSUMPTION (M20): finalize also checks the quote lock — expired, or superseded by a newer prepare → 30043.
    if (!this.quoteValid(o, p)) throw E.quote();

    const signedPayload = structuredClone(p.paymentPayload);
    (signedPayload.payload as Obj).signature = sig;
    const contents = structuredClone(p.contents);
    ((contents.payment_response as Obj).details as Obj).payment_payload = b64(signedPayload);
    const payment_hash = computePaymentHash(contents);
    const cart_hash = computeCartHash(o.contents);
    const jwt = hs256(
      {
        aud: "HashkeyMerchant",
        exp: Math.floor(o.cartExpiryMs / 1000),
        iat: Math.floor(this.now() / 1000),
        iss: p.payer,
        nonce: randomBytes32(),
        transaction_data: [cart_hash, payment_hash],
      },
      p.payer,
    );
    return {
      payment_mandate_json: JSON.stringify({ payment_mandate: { payment_mandate_contents: contents, user_authorization: jwt } }),
      payment_hash,
      cart_hash,
    };
  }

  // ================================================================== submit_payment
  async submitPayment(a: Obj): Promise<Obj> {
    let top: Obj;
    try {
      top = JSON.parse(str(a.payment_mandate_json, "payment_mandate_json")) as Obj;
    } catch {
      throw E.invalid("payment_mandate_json must be JSON");
    }
    if (!isObj(top) || Object.keys(top).join() !== "payment_mandate" || !isObj(top.payment_mandate)) {
      throw E.invalid("top level must contain only payment_mandate");
    }
    const pm = top.payment_mandate;
    const contents = pm.payment_mandate_contents;
    const jwt = pm.user_authorization;
    if (!isObj(contents) || typeof jwt !== "string") throw E.invalid("payment_mandate_contents and user_authorization are required");
    const p = typeof contents.payment_details_id === "string" ? this.prepared.get(contents.payment_details_id) : undefined;
    if (!p) throw E.notFound("payment details not found");
    const o = this.order(p.flowId);
    if (p.submitted) throw E.conflict("payment_details_id already submitted"); // MOCK-ASSUMPTION
    // MOCK-ASSUMPTION (M21): one live payment per order — a second submit while a non-failed payment exists → 10004.
    if (o.payment && o.payment.status !== "payment-failed") throw E.conflict("order already has a payment");
    let signedPayload: Obj;
    try {
      signedPayload = JSON.parse(Buffer.from(String(((contents.payment_response as Obj).details as Obj).payment_payload), "base64").toString("utf8")) as Obj;
    } catch {
      throw E.invalid("payment_payload must be base64 JSON");
    }
    const claims = verifyHs256(jwt, p.payer);
    if (!claims) throw E.invalidAuth("user_authorization invalid");
    const td = claims.transaction_data;
    if (!Array.isArray(td) || td[0] !== computeCartHash(o.contents) || td[1] !== computePaymentHash(contents)) {
      throw E.invalidAuth("transaction_data does not match cart / payment mandate");
    }
    const sig = String((signedPayload.payload as Obj | undefined)?.signature ?? "") as Hex;
    const signer = /^0x[0-9a-fA-F]{130}$/.test(sig) ? await recoverEip712(p.eip712, sig) : undefined;
    if (!signer || !isAddressEqual(signer, p.payer)) throw E.invalidAuth("payload signature invalid");

    // Quote check (live: older than 5 min, or a different network/asset/payTo → 30043; a newer quote replaces the old).
    const acc = signedPayload.accepted as Obj;
    const auth = (signedPayload.payload as Obj).authorization as Obj;
    const quoteKey = `${o.paymentRequestId}|${String(acc.network)}|${String(acc.asset).toLowerCase()}|${String(acc.payTo).toLowerCase()}`;
    const q = o.quotes.get(quoteKey);
    if (this.faults.force30043Next) {
      this.faults.force30043Next = false;
      throw E.quote("quote validation failed (injected)");
    }
    if (!q || this.now() > q.expiresAt || q.tokenTotalRaw !== String(auth.value)) throw E.quote();
    // live: "the old signed amount can no longer be submitted" after a re-lock — only the latest preparation counts.
    if (o.latestPaymentDetailsId !== p.paymentDetailsId) throw E.quote("quote validation failed (superseded by a newer quote)");
    if (Number(auth.validBefore) * 1000 <= this.now()) throw E.invalidAuth("authorization expired");

    p.submitted = true;
    const now = this.now();
    const fault: Payment["fault"] = {};
    if (this.faults.failNext) {
      fault.fail = this.faults.failNext;
      this.faults.failNext = false;
    }
    if (this.faults.timeoutNext) {
      fault.timeout = true;
      this.faults.timeoutNext = false;
    }
    o.payment = {
      paymentDetailsId: p.paymentDetailsId, status: "payment-submitted", statusReason: "", txHash: "", simulated: false,
      payer: p.payer, authorization: auth, signature: sig, tokenTotalRaw: p.tokenTotalRaw,
      createdAt: now, updatedAt: now, submittedAt: now, fault,
    };
    this.schedule(o);
    // MOCK-ASSUMPTION: live `data` is untyped; the mock echoes the status and ids.
    // live shape (M15, 2026-11-25 fixture): { flow_id, metadata: { message, status } }
    return { data: { flow_id: o.flowId, metadata: { message: "payment processing, check status later or wait for webhook", status: "payment-submitted" } } };
  }

  // ================================================================== query_payment
  queryPayment(a: Obj): Obj {
    const expected = str(a.expected_merchant_name, "expected_merchant_name");
    let o: Order | undefined;
    if (typeof a.flow_id === "string" && a.flow_id) o = this.orders.get(a.flow_id);
    else if (typeof a.payment_request_id === "string" && a.payment_request_id) {
      const matches = [...this.orders.values()].filter((x) => x.paymentRequestId === a.payment_request_id);
      o = matches.find((x) => x.merchantName === expected) ?? matches[0];
    } else throw E.invalid("provide flow_id or payment_request_id");
    if (!o) throw E.notFound("payment not found"); // live: unknown id → 10003 payment not found
    const now = this.now();
    // Live quirks (field notes): 10003 "payment timeout" once cart_expiry passes; 30001 "payment invalid" later.
    if (this.opts.invalidAfterSubmitMs !== undefined && o.payment && now > o.payment.submittedAt + this.opts.invalidAfterSubmitMs) {
      throw E.invalidAuth("payment invalid");
    }
    if (this.opts.expireAfterCart && now > o.cartExpiryMs) throw E.notFound("payment timeout");
    const p = o.payment;
    const status = p?.status ?? "payment-required";
    const methods = (o.contents.payment_request as Obj).method_data as Obj[];
    const network = String((methods[0]!.data as Obj).network);
    const payment: Obj = { gas_fee_advanced: this.gasAdvanced(network) };
    if (p) {
      const prep = this.prepared.get(p.paymentDetailsId)!;
      const acc = prep.paymentPayload.accepted as Obj;
      const token = o.methodTokens.find((t) => t.address.toLowerCase() === String(acc.asset).toLowerCase())!;
      const netName = networksFromChainConfig(this.chainConfig).find((n) => n.chain_id === token.chain_id)?.name ?? network;
      const q = [...o.quotes.values()].find((x) => x.tokenTotalRaw === p.tokenTotalRaw);
      Object.assign(payment, {
        gas_fee_advanced: this.gasAdvanced(netName),
        amount: scale(p.tokenTotalRaw, token.decimals),
        base_fee: this.opts.baseFeeUsd,
        chain: `eip155:${token.chain_id}`,
        content_id: o.cartMandateId,
        created_at: rfc3339(p.createdAt),
        deadline_time: rfc3339(Number(p.authorization.validBefore) * 1000),
        extra_protocol: "eip3009",
        flow_id: o.flowId,
        gas_fee: q?.gasFee ?? "0",
        network: netName,
        payer_address: p.payer,
        payment_request_id: o.paymentRequestId,
        request_id: p.paymentDetailsId,
        status,
        status_reason: p.statusReason,
        to_pay_address: o.payTo,
        token: token.symbol,
        token_address: getAddress(token.address),
        tx_signature: this.faults.txSignatureOverride && p.txHash ? this.faults.txSignatureOverride : p.txHash,
        updated_at: rfc3339(p.updatedAt),
        usd_amount: q?.tokenUsd ?? "",
        usd_amount_rate: this.faults.usdAmountRate,
        usd_pay_amount: q ? this.payerTotalUsd(q, token) : "",
      });
      if (p.broadcastAt) payment.broadcast_at = rfc3339(p.broadcastAt);
      if (p.includedAt) payment.included_at = rfc3339(p.includedAt);
      payment.completed_at = p.completedAt ? rfc3339(p.completedAt) : "";
    }
    return {
      merchant_name: o.merchantName,
      expected_merchant_name: expected,
      payment_request_id: o.paymentRequestId,
      flow_id: o.flowId,
      status,
      // Live quirk: true whenever the name matches — even on an unpaid order. Says nothing about payment.
      attribution_verified: expected === o.merchantName,
      payment,
    };
  }

  /** Whether the last payment for a flow was settled with a synthetic tx (simulate mode). */
  isSimulated(flowId: string): boolean {
    return this.orders.get(flowId)?.payment?.simulated ?? false;
  }

  // ================================================================== internals
  private order(flowId: string): Order {
    const o = this.orders.get(flowId);
    if (!o) throw E.notFound("order not found");
    return o;
  }

  private quoteValid(o: Order, p: Prepared): boolean {
    if (o.latestPaymentDetailsId !== p.paymentDetailsId) return false;
    const acc = p.paymentPayload.accepted as Obj;
    const q = o.quotes.get(`${o.paymentRequestId}|${String(acc.network)}|${String(acc.asset).toLowerCase()}|${String(acc.payTo).toLowerCase()}`);
    return !!q && this.now() <= q.expiresAt && q.tokenTotalRaw === p.tokenTotalRaw;
  }

  private gasAdvanced(network: string): boolean {
    return this.opts.gasFeeAdvanced?.[network] ?? network !== "sepolia";
  }

  private methodIndex(o: Order, network: string, asset: string): number {
    const m = /^eip155:(\d+)$/.exec(network);
    if (!m) throw E.invalid("accepted.network must be eip155:<chain_id>");
    const idx = o.methodTokens.findIndex((t) => t.chain_id === Number(m[1]) && t.address.toLowerCase() === asset.toLowerCase());
    if (idx < 0) throw E.invalid("accepted.network/asset do not match the order's method_data");
    return idx;
  }

  private lockQuote(o: Order, idx: number): Quote {
    const token = o.methodTokens[idx]!;
    const network = networksFromChainConfig(this.chainConfig).find((n) => n.chain_id === token.chain_id)!.name;
    const tokenUsd = effectiveTotalUsd(o.contents, idx);
    const gasFee = this.gasAdvanced(network) ? "0" : this.opts.gasFeeUsd;
    const payerUsd = decimalToUnits(tokenUsd, 18) + decimalToUnits(gasFee, 18);
    const raw = usdToTokenRaw(payerUsd, this.faults.usdAmountRate ?? "1", token.decimals);
    const q: Quote = {
      paymentRequestId: o.paymentRequestId,
      chainId: token.chain_id,
      asset: token.address,
      payTo: o.payTo,
      tokenTotalRaw: raw,
      tokenUsd, // MOCK-ASSUMPTION: echoed as written in the cart (live 0.01 → "0.01")
      gasFee,
      expiresAt: this.now() + QUOTE_LOCK_MS,
    };
    // Snapshot keyed by payment_request_id, chain, asset, payTo; a new quote replaces the previous one.
    o.quotes.set(`${o.paymentRequestId}|eip155:${token.chain_id}|${token.address.toLowerCase()}|${o.payTo.toLowerCase()}`, q);
    return q;
  }

  private payerTotalUsd(q: Quote, token: HspToken): string {
    const network = networksFromChainConfig(this.chainConfig).find((n) => n.chain_id === token.chain_id)!.name;
    if (this.gasAdvanced(network)) return q.tokenUsd;
    return fromUnits(decimalToUnits(q.tokenUsd, 18) + decimalToUnits(q.gasFee, 18), 18);
  }

  private later(fn: () => void | Promise<void>, ms = this.opts.stepMs): void {
    if (this.closed) return;
    const t = setTimeout(() => {
      this.timers.delete(t);
      if (!this.closed) void fn();
    }, ms);
    this.timers.add(t);
  }

  private set(o: Order, status: string, reason = ""): void {
    const p = o.payment!;
    p.status = status;
    p.statusReason = reason;
    p.updatedAt = this.now();
    if (status === "payment-failed" || status === "payment-finalized" || (status === "payment-safe" && !this.faults.reachFinalized)) {
      p.completedAt = p.completedAt ?? this.now();
    }
  }

  /** Status progression: submitted → verified → processing (broadcast) → included → safe (→ finalized if enabled). */
  private schedule(o: Order): void {
    const step = async (): Promise<void> => {
      const p = o.payment!;
      if (this.faults.freezeStatus) return this.later(step);
      switch (p.status) {
        case "payment-submitted":
          this.set(o, "payment-verified");
          return this.later(step);
        case "payment-verified": {
          if (p.fault.fail) return this.set(o, "payment-failed", p.fault.fail);
          try {
            const accepted = this.prepared.get(p.paymentDetailsId)!.paymentPayload.accepted as Obj;
            const net = /^eip155:(\d+)$/.exec(String(accepted.network ?? ""));
            const sent = await this.opts.settlement!.broadcast({
              token: String(accepted.asset) as Address,
              ...(net ? { chainId: Number(net[1]) } : {}),
              authorization: p.authorization,
              signature: p.signature,
            });
            p.txHash = sent.txHash;
            p.simulated = sent.simulated;
            p.broadcastAt = this.now();
            this.set(o, "payment-processing");
            if (p.fault.timeout) {
              p.fault.timeout = false;
              this.later(() => this.set(o, "payment-timeout", "confirmation timed out; delayed reconciliation"));
              return this.later(async () => this.include(o, sent.wait, step), this.opts.stepMs * 3);
            }
            return this.later(async () => this.include(o, sent.wait, step));
          } catch (e) {
            return this.set(o, "payment-failed", `broadcast failed: ${(e as Error).message.split("\n")[0]}`);
          }
        }
        case "payment-included":
          this.set(o, "payment-safe");
          if (this.faults.reachFinalized) this.later(step);
          return;
        case "payment-safe":
          if (this.faults.reachFinalized) this.set(o, "payment-finalized");
          return;
        default:
          return;
      }
    };
    this.later(step);
  }

  private async include(o: Order, wait: () => Promise<boolean>, step: () => Promise<void>): Promise<void> {
    if (this.faults.freezeStatus) return this.later(() => this.include(o, wait, step));
    try {
      const ok = await wait();
      if (!ok) return this.set(o, "payment-failed", "transaction reverted");
      o.payment!.includedAt = this.now();
      this.set(o, "payment-included");
      this.later(step);
    } catch (e) {
      this.set(o, "payment-failed", `receipt error: ${(e as Error).message.split("\n")[0]}`);
    }
  }
}

// ------------------------------------------------------------------ helpers
function str(v: unknown, field: string): string {
  if (typeof v !== "string" || !v) throw E.invalid(`${field} is required`);
  return v;
}

/** Standard base64 of compact sorted-key JSON (live: equals canonical JSON of the payload object). */
function b64(v: unknown): string {
  return Buffer.from(canonicalJson(v), "utf8").toString("base64");
}

async function recoverEip712(eip712: Obj, signature: Hex): Promise<Address | undefined> {
  const d = eip712.domain as Obj;
  const types = { ...(eip712.types as Record<string, { name: string; type: string }[]>) };
  delete types.EIP712Domain;
  const msg = eip712.message as Obj;
  try {
    return await recoverTypedDataAddress({
      domain: { name: String(d.name), version: String(d.version), chainId: BigInt(String(d.chainId)), verifyingContract: d.verifyingContract as Address },
      types,
      primaryType: String(eip712.primaryType),
      message: {
        from: msg.from, to: msg.to, value: BigInt(String(msg.value)), validAfter: BigInt(String(msg.validAfter)),
        validBefore: BigInt(String(msg.validBefore)), nonce: msg.nonce,
      },
      signature,
    } as Parameters<typeof recoverTypedDataAddress>[0]);
  } catch {
    return undefined;
  }
}

/** HS256 JWT keyed with the UTF-8 bytes of `key` (live: the payer address string). Header {"alg":"HS256"} per field notes. */
export function hs256(claims: Obj, key: string): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${enc({ alg: "HS256" })}.${enc(claims)}`;
  return `${body}.${createHmac("sha256", Buffer.from(key, "utf8")).update(body).digest("base64url")}`;
}

export function verifyHs256(jwt: string, key: string): Obj | undefined {
  const parts = jwt.split(".");
  if (parts.length !== 3) return undefined;
  const sig = createHmac("sha256", Buffer.from(key, "utf8")).update(`${parts[0]}.${parts[1]}`).digest("base64url");
  if (sig !== parts[2]) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as Obj;
    return claims.iss === key ? claims : undefined;
  } catch {
    return undefined;
  }
}

/** raw = round_half_up(usd / rate × 10^decimals). MOCK-ASSUMPTION: rounding mode (live example 0.01 / 0.9997 → 10003). */
export function usdToTokenRaw(usdUnits18: bigint, rate: string, decimals: number): string {
  const rateUnits = decimalToUnits(rate, 18);
  if (rateUnits === 0n) throw new MockToolError(10005, "usd_amount_rate is zero");
  const num = usdUnits18 * 10n ** BigInt(decimals);
  const raw = (num * 2n + rateUnits) / (rateUnits * 2n);
  return raw.toString();
}

function scale(raw: string, decimals: number): string {
  return fromUnits(BigInt(raw), decimals);
}

function fromUnits(v: bigint, decimals: number): string {
  const s = v.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

/** "0.20" → "0.2", "1.00" → "1", "0.01" → "0.01" (live HSP formats USD totals this way — M11). */
export function trimDecimal(v: string): string {
  return v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v;
}
