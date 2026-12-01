/**
 * Buyer SDK (P0-5; shape from the AVAX repo's chainpe-sdk chainpe.ts): discover → hire → feedback | dispute.
 * The buyer holds ONLY the agent key (cnf): it signs closed mandates, feedback and disputes. It never holds a payer key
 * or an MPC share — payment goes through the Guardian. No raw payee address leaves the buyer: the Guardian derives payTo
 * from the seller-signed checkout and checks it against ERC-8004.
 */
import {
  createPublicClient, encodeFunctionData, getAddress, http, isAddressEqual, keccak256, recoverTypedDataAddress, stringToBytes, type Address, type Hex, type PublicClient,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import {
  caip2, CHAINPE_TYPES, deliveryHash as computeDeliveryHash, hashCheckout, hashDispute, IDENTITY_REGISTRY_ABI, mandateDomain, randomBytes32, receiptDomain,
  MANDATE_REGISTRY_ABI, RECEIPT_REGISTRY_ABI, REPUTATION_REGISTRY_ABI, requestHash as computeRequestHash, type Checkout, type ClosedMandate,
} from "@chainpe/core";
import { discover, discoverIds, sellerUrl, type FeedbackFile, type Registries, type SellerListing } from "./discovery.js";
import { TxSender, type SpendLedger } from "@chainpe/node-kit";

export interface BuyerConfig {
  hskRpcUrl: string;
  hskChainId: number;
  registries: Registries;
  agentKey: Hex;
  guardianUrl: string;
  guardianToken: string;
  /** Local mode: allow http:// registration files on loopback (ADR-005 D7). */
  local: boolean;
  maxFeeBps?: number;
  /** session spend ledger (required by the tx sender for a public chain) */
  spend?: SpendLedger;
}

export class HireError extends Error {
  constructor(
    readonly stage: "quote" | "verify" | "guardian" | "deliver" | "receipt",
    message: string,
    readonly detail?: unknown,
  ) {
    super(`${stage}: ${message}`);
    this.name = "HireError";
  }
}

export interface Quote402 {
  chainpe: 1;
  settlement: "hsp" | "direct-hsk";
  checkout: Record<string, string | number>;
  checkoutSig: Hex;
  checkoutHash: Hex;
  mock?: boolean;
}

export interface HireResult {
  status: "delivered" | "refused" | "awaiting_approval" | "failed";
  checkoutHash: Hex;
  payment: Record<string, unknown>;
  body?: string;
  deliveryHash?: Hex;
  sellerSig?: Hex;
  receipt?: { receiptHash: Hex; anchorTx: Hex; acknowledged: boolean };
  quote: Quote402;
}

const toCheckout = (c: Record<string, string | number>): Checkout => ({
  sellerAgentId: BigInt(c.sellerAgentId!), payTo: getAddress(String(c.payTo)), flowId: String(c.flowId), paymentRequestId: String(c.paymentRequestId), merchantName: String(c.merchantName),
  priceUsdMicros: BigInt(c.priceUsdMicros!), paymentChainId: BigInt(c.paymentChainId!), token: getAddress(String(c.token)), requestHash: String(c.requestHash) as Hex, expiresAt: BigInt(c.expiresAt!),
});

export class BuyerSdk {
  readonly pub: PublicClient;
  readonly agent: PrivateKeyAccount;
  private readonly cfg: BuyerConfig;

  constructor(cfg: BuyerConfig) {
    this.cfg = cfg;
    const chain = { id: cfg.hskChainId, name: "hsk", nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 }, rpcUrls: { default: { http: [cfg.hskRpcUrl] } } } as const;
    this.pub = createPublicClient({ chain, transport: http(cfg.hskRpcUrl) }) as PublicClient;
    this.agent = privateKeyToAccount(cfg.agentKey);
  }

  get agentAddress(): Address {
    return this.agent.address;
  }

  discover(opts: { tag?: string } = {}) {
    return discover(this.pub, this.cfg.registries, { allowLoopbackHttp: this.cfg.local, ...(opts.tag ? { tag: opts.tag } : {}) });
  }

  /** Listings for known agent ids (no registry scan, no reputation) — for callers that hire a fixed seller. */
  discoverIds(ids: bigint[]) {
    return discoverIds(this.pub, this.cfg.registries, ids, { allowLoopbackHttp: this.cfg.local });
  }

  private async guardian<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
    const r = await fetch(new URL(path, this.cfg.guardianUrl), {
      method, headers: { authorization: `Bearer ${this.cfg.guardianToken}`, "content-type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, json: (await r.json()) as T };
  }

  /**
   * Full purchase: request → 402 → verify checkout → sign ClosedMandate (agent key) → Guardian /v1/pay → wait for
   * SETTLED → retry with X-ChainPe-Payment → verify the delivery signature → POST /v1/receipts (acknowledged anchor).
   */
  async hire(p: {
    seller: SellerListing; mandateId: Hex; path: string; method?: string; body?: string; waitMs?: number; retries?: number; onEvent?: (e: string, d?: unknown) => void;
    /** P1-4: an alternative transport for the SAME request (e.g. `a2aTransport` — JSON-RPC message/send). It must answer
     *  like the seller's HTTP route (402 quote / 200 delivery + X-ChainPe-Delivery); every check below still applies. */
    transport?: (headers?: Record<string, string>) => Promise<Response>;
    /** ADR-019 b-1: the most the caller (user) approved, in USD micros — a seller-signed checkout above it is refused */
    maxPriceUsdMicros?: bigint;
    /** Phase 7 (ROADMAP §4 "≥ 1 above the approval threshold"): called ONCE when the Guardian holds the payment in
     *  AWAITING_APPROVAL. The callback obtains the PRINCIPAL's Approval signature (the mandate page's flow: GET
     *  /v1/payments/:h/approval → sign → POST /v1/approvals); the hire then keeps waiting. Without it: "awaiting_approval". */
    onApproval?: (checkoutHash: Hex) => Promise<void>;
  }): Promise<HireResult> {
    const method = (p.method ?? "POST").toUpperCase();
    // ADR-019 b-6: the route must stay on the seller's own origin (a registration path like //host/x must not redirect)
    if (!/^\/(?!\/)[A-Za-z0-9/_.~-]{0,120}$/.test(p.path)) throw new HireError("verify", "route path must be a plain path on the seller's host");
    // the base may carry a path prefix (a seller behind a reverse proxy): join without dropping it
    const base = new URL(p.seller.baseUrl);
    const prefix = base.pathname.replace(/\/+$/, "");
    const url = sellerUrl(p.seller.baseUrl, p.path);
    if (url.origin !== base.origin) throw new HireError("verify", "route path leaves the seller's origin");
    // no dot-segment may climb out of the prefix: the URL must be exactly <base prefix><route path>
    if (url.pathname !== `${prefix}${p.path}`) throw new HireError("verify", "route path leaves the seller's base path");
    const body = p.body ?? "";
    const send = p.transport ?? ((headers: Record<string, string> = {}) => fetch(url, { method, headers: { "content-type": "application/json", ...headers }, ...(method !== "GET" ? { body } : {}) }));
    const ev = p.onEvent ?? (() => undefined);

    // ---- quote
    const r1 = await send();
    if (r1.status !== 402) throw new HireError("quote", `expected 402, got ${r1.status}`);
    const quote = (await r1.json()) as Quote402;
    ev("quote", { settlement: quote.settlement, checkoutHash: quote.checkoutHash, mock: quote.mock });
    const checkout = toCheckout(quote.checkout);
    const dom = mandateDomain(this.cfg.hskChainId, this.cfg.registries.mandates);
    // ---- verify the checkout before authorizing anything
    if (hashCheckout(dom, checkout) !== quote.checkoutHash) throw new HireError("verify", "checkoutHash does not match the checkout");
    const signer = await recoverTypedDataAddress({ domain: dom, types: { Checkout: CHAINPE_TYPES.Checkout }, primaryType: "Checkout", message: checkout, signature: quote.checkoutSig });
    const wallet = (await this.pub.readContract({ address: this.cfg.registries.identity, abi: IDENTITY_REGISTRY_ABI, functionName: "getAgentWallet", args: [checkout.sellerAgentId] })) as Address;
    if (!isAddressEqual(signer, wallet) || !isAddressEqual(checkout.payTo, wallet)) throw new HireError("verify", "checkout not signed by / payable to the seller's ERC-8004 agentWallet");
    if (checkout.sellerAgentId !== p.seller.agentId) throw new HireError("verify", "checkout is for a different agentId than the one we chose");
    // the proxy strips the prefix, so the seller binds (and re-checks) the route path relative to its base
    if (checkout.requestHash !== computeRequestHash(method, `${url.pathname.slice(prefix.length)}${url.search}`, body)) throw new HireError("verify", "checkout.requestHash does not bind our request");
    if (quote.settlement !== p.seller.settlement) throw new HireError("verify", "settlement differs from the registration file");
    if (p.maxPriceUsdMicros !== undefined && checkout.priceUsdMicros > p.maxPriceUsdMicros) throw new HireError("verify", `the seller's checkout asks ${checkout.priceUsdMicros} USD micros, above the approved ${p.maxPriceUsdMicros}`);

    // ---- closed mandate (agent key = cnf). maxAmount = price × (1 + MAX_FEE_BPS) in token units (6 decimals).
    const closed: ClosedMandate = {
      mandateId: p.mandateId, checkoutHash: quote.checkoutHash, payeeAgentId: checkout.sellerAgentId,
      maxAmount: (checkout.priceUsdMicros * BigInt(10_000 + (this.cfg.maxFeeBps ?? 300))) / 10_000n,
      expiresAt: BigInt(Math.floor(Date.now() / 1000) + 15 * 60), nonce: randomBytes32(),
    };
    const sign = (c: ClosedMandate) => this.agent.signTypedData({ domain: dom, types: { ClosedMandate: CHAINPE_TYPES.ClosedMandate }, primaryType: "ClosedMandate", message: c });
    const agentSig = await sign(closed);
    // pre-signed retry for the same checkout (30043 rule); same checkout/payee/cap, new nonce — no extra authority
    const retries = [];
    for (let i = 0; i < (p.retries ?? 1); i++) {
      const r = { ...closed, nonce: randomBytes32() };
      retries.push({ closedMandate: r, agentSig: await sign(r) });
    }
    const ser = (o: object) => JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
    const pay = await this.guardian<Record<string, unknown>>("POST", "/v1/pay", { mandateId: p.mandateId, settlement: quote.settlement, checkout: ser(checkout), checkoutSig: quote.checkoutSig, closedMandate: ser(closed), agentSig, retries: ser(retries) });
    if (pay.status !== 202) throw new HireError("guardian", `pay rejected (${pay.status})`, pay.json);
    ev("guardian", pay.json);

    // ---- wait for the Guardian (long-poll)
    const deadline = Date.now() + (p.waitMs ?? 180_000);
    let payment = pay.json;
    let approvalAsked = false;
    for (;;) {
      const r = await this.guardian<Record<string, unknown>>("GET", `/v1/payments/${quote.checkoutHash}?waitFor=SETTLED,REFUSED,RELEASED,EXPIRED,AWAITING_APPROVAL,RECEIPTED&timeoutMs=30000`).catch(() => undefined);
      if (!r || r.status !== 200) {
        // Guardian restarting / unreachable: its state is persisted, keep waiting until the deadline
        if (Date.now() > deadline) return { status: "failed", checkoutHash: quote.checkoutHash, payment, quote };
        ev("guardian_unreachable");
        await new Promise((res) => setTimeout(res, 500));
        continue;
      }
      payment = r.json;
      const st = String(payment.state);
      if (st === "SETTLED" || st === "RECEIPTED") break;
      if (st === "REFUSED" || st === "RELEASED" || st === "EXPIRED") return { status: "refused", checkoutHash: quote.checkoutHash, payment, quote };
      if (st === "AWAITING_APPROVAL") {
        if (!p.onApproval) return { status: "awaiting_approval", checkoutHash: quote.checkoutHash, payment, quote };
        if (!approvalAsked) {
          approvalAsked = true; // the principal is asked exactly once per hire
          ev("awaiting_approval", payment);
          await p.onApproval(quote.checkoutHash);
        }
        if (Date.now() > deadline) return { status: "awaiting_approval", checkoutHash: quote.checkoutHash, payment, quote };
        await new Promise((res) => setTimeout(res, 500)); // the Guardian is applying the approval; keep waiting
        continue;
      }
      if (Date.now() > deadline) return { status: "failed", checkoutHash: quote.checkoutHash, payment, quote };
    }
    ev("settled", payment);
    return this.collect({ quote, checkout, payment, send });
  }

  /** After SETTLED: retry the seller with X-ChainPe-Payment, verify the delivery, post the evidence for anchoring. */
  async collect(p: { quote: Quote402; checkout: Checkout; payment: Record<string, unknown>; send: (h?: Record<string, string>) => Promise<Response> }): Promise<HireResult> {
    const header = Buffer.from(JSON.stringify({ checkoutHash: p.quote.checkoutHash, flowId: p.checkout.flowId, paymentRequestId: p.checkout.paymentRequestId })).toString("base64");
    // the seller verifies on its own (HSP query + RPC): it may lag the Guardian → retry 402 not_paid / 409 in_progress until expiry
    let r2 = await p.send({ "x-chainpe-payment": header });
    const until = Math.min(Number(p.checkout.expiresAt) * 1000, Date.now() + 120_000);
    while ((r2.status === 402 || (r2.status === 409 && ((await r2.clone().json().catch(() => ({}))) as { error?: string }).error === "in_progress")) && Date.now() < until) {
      await new Promise((res) => setTimeout(res, 1000));
      r2 = await p.send({ "x-chainpe-payment": header });
    }
    if (r2.status !== 200) throw new HireError("deliver", `seller answered ${r2.status}`, await r2.text());
    const bytes = Buffer.from(await r2.arrayBuffer());
    const d = JSON.parse(Buffer.from(r2.headers.get("x-chainpe-delivery") ?? "", "base64").toString("utf8") || "{}") as { deliveryHash?: Hex; sellerSig?: Hex };
    const dh = computeDeliveryHash(bytes);
    if (d.deliveryHash !== dh) throw new HireError("deliver", "deliveryHash does not match the body");
    const who = await recoverTypedDataAddress({
      domain: receiptDomain(this.cfg.hskChainId, this.cfg.registries.receipts), types: { Delivery: CHAINPE_TYPES.Delivery }, primaryType: "Delivery",
      message: { checkoutHash: p.quote.checkoutHash, deliveryHash: dh }, signature: d.sellerSig!,
    });
    if (!isAddressEqual(who, p.checkout.payTo)) throw new HireError("deliver", "delivery not signed by the seller's agentWallet");
    const rc = await this.guardian<{ receiptHash: Hex; anchorTx: Hex; acknowledged: boolean; error?: string }>("POST", "/v1/receipts", { checkoutHash: p.quote.checkoutHash, deliveryHash: dh, sellerSig: d.sellerSig });
    if (rc.status !== 200 || !rc.json.receiptHash) throw new HireError("receipt", `anchor failed (${rc.status})`, rc.json);
    return { status: "delivered", checkoutHash: p.quote.checkoutHash, payment: p.payment, body: bytes.toString("utf8"), deliveryHash: dh, sellerSig: d.sellerSig!, receipt: rc.json, quote: p.quote };
  }

  /** The agent key's tx sender (ADR-007 D3: chain-id guard, spend cap, nonce manager, confirmations). */
  private sender?: TxSender;
  private send(to: Address, data: Hex, label: string) {
    this.sender ??= new TxSender({ key: this.cfg.agentKey, chainId: this.cfg.hskChainId, rpcUrls: [this.cfg.hskRpcUrl], name: "buyer-agent-key", ...(this.cfg.spend ? { spend: this.cfg.spend } : {}) });
    return this.sender.send({ to, data, label });
  }

  /**
   * ERC-8004 feedback, posted by the AGENT KEY (clientAddress = cnf) with real proof: proofOfPayment = the payment tx,
   * io.chainpe.receiptHash = the anchored receipt; feedbackHash = keccak256(file bytes) — never 0x0.
   */
  async feedback(p: { agentId: bigint; receiptHash: Hex; value: number; paymentRequestId?: string; tag2?: string; endpoint?: string }): Promise<{ txHash: Hex; feedbackHash: Hex; file: FeedbackFile }> {
    const [r] = (await this.pub.readContract({ address: this.cfg.registries.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [p.receiptHash] })) as readonly [
      { payer: Address; payTo: Address; paymentChainId: bigint; paymentTxHash: Hex; mandateId: Hex; paymentRequestIdHash: Hex }, boolean, boolean, bigint,
    ];
    const file: FeedbackFile = {
      agentRegistry: `${caip2(this.cfg.hskChainId)}:${this.cfg.registries.identity}`,
      agentId: Number(p.agentId),
      clientAddress: `${caip2(this.cfg.hskChainId)}:${this.agent.address}`,
      createdAt: new Date().toISOString(),
      value: p.value, valueDecimals: 0, tag1: "chainpe", tag2: p.tag2 ?? "", endpoint: p.endpoint ?? "",
      proofOfPayment: { fromAddress: r.payer, toAddress: r.payTo, chainId: r.paymentChainId.toString(), txHash: r.paymentTxHash },
      "io.chainpe": { receiptHash: p.receiptHash, paymentRequestId: p.paymentRequestId ?? r.paymentRequestIdHash, mandateId: r.mandateId },
    };
    const text = JSON.stringify(file);
    const feedbackHash = keccak256(stringToBytes(text));
    const uri = `data:application/json;base64,${Buffer.from(text).toString("base64")}`;
    const rc = await this.send(this.cfg.registries.reputation, encodeFunctionData({ abi: REPUTATION_REGISTRY_ABI, functionName: "giveFeedback", args: [p.agentId, BigInt(p.value), 0, "chainpe", p.tag2 ?? "", p.endpoint ?? "", uri, feedbackHash] }), "giveFeedback");
    const txHash = rc.txHash;
    if (rc.status !== "success") throw new Error(`giveFeedback reverted (${txHash})`);
    return { txHash, feedbackHash, file };
  }

  /**
   * Dispute (DATA-FORMATS §5, PAYMENT-LIFECYCLE 17b): ≤ 24 h after anchoring (inclusive, as the contract), once per receipt,
   * signed by THIS agent key, which must be the paying mandate's `agentKey` (checked before sending — the contract
   * reverts otherwise). The reason JSON {code, note, receiptHash} is hashed (`reasonHash = keccak256(bytes)`) and returned
   * byte-exact so the caller stores it next to the buyer's records (`saveDisputeReason`); the ledger publishes it and
   * /proof shows it only if the bytes hash to the on-chain reasonHash (ADR-014 D3). The note is untrusted text.
   */
  async dispute(p: { receiptHash: Hex; code: DisputeCode; note: string; /** tests only: send even inside the last 60 s */ atWindowEdge?: boolean }): Promise<{ txHash: Hex; reasonHash: Hex; reason: string }> {
    const [receipt, , disputed, anchoredAt] = (await this.pub.readContract({ address: this.cfg.registries.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [p.receiptHash] }).catch((e: Error) => {
      throw new Error(/NoReceipt|revert/i.test(e.message) ? `no receipt anchored under ${p.receiptHash}` : e.message);
    })) as readonly [{ mandateId: Hex }, boolean, boolean, bigint];
    if (disputed) throw new Error("receipt already disputed (one dispute per receipt)");
    const now = (await this.pub.getBlock({ blockTag: "latest" })).timestamp;
    if (now > BigInt(anchoredAt) + 86_400n) throw new Error("dispute window (24 h after anchoring) is closed");
    // ADR-015 b-L4: the tx mines in a LATER block — refuse inside the last 60 s rather than waste gas on a revert
    if (now > BigInt(anchoredAt) + 86_400n - 60n && !p.atWindowEdge) throw new Error("less than 60 s of the dispute window left — refusing (the tx would likely revert)");
    const m = (await this.pub.readContract({ address: this.cfg.registries.mandates, abi: MANDATE_REGISTRY_ABI, functionName: "getMandate", args: [receipt.mandateId] })) as unknown as { agentKey: Address };
    if (!isAddressEqual(m.agentKey, this.agent.address)) throw new Error(`this agent key ${this.agent.address} is not the paying mandate's agent key ${m.agentKey} — only it can dispute`);
    const { reason, reasonHash } = buildDisputeReason(p);
    const dom = receiptDomain(this.cfg.hskChainId, this.cfg.registries.receipts);
    const agentSig = await this.agent.signTypedData({ domain: dom, types: { Dispute: CHAINPE_TYPES.Dispute }, primaryType: "Dispute", message: { receiptHash: p.receiptHash, reasonHash } });
    void hashDispute;
    const rc = await this.send(this.cfg.registries.receipts, encodeFunctionData({ abi: RECEIPT_REGISTRY_ABI, functionName: "dispute", args: [p.receiptHash, reasonHash, agentSig] }), "dispute");
    const txHash = rc.txHash;
    if (rc.status !== "success") throw new Error(`dispute reverted (${txHash})`);
    return { txHash, reasonHash, reason };
  }
}

export const DISPUTE_CODES = ["not_delivered", "wrong_content", "late", "other"] as const;
export type DisputeCode = (typeof DISPUTE_CODES)[number];

/** The exact reason bytes (fixed key order code, note, receiptHash; note ≤ 280 chars) and their keccak256. */
export function buildDisputeReason(p: { receiptHash: Hex; code: string; note: string }): { reason: string; reasonHash: Hex } {
  if (!(DISPUTE_CODES as readonly string[]).includes(p.code)) throw new Error(`dispute code must be one of ${DISPUTE_CODES.join(", ")}`);
  if (!/^0x[0-9a-fA-F]{64}$/.test(p.receiptHash)) throw new Error("receiptHash must be 0x + 64 hex characters");
  const reason = JSON.stringify({ code: p.code, note: String(p.note ?? "").slice(0, 280), receiptHash: p.receiptHash.toLowerCase() });
  return { reason, reasonHash: keccak256(stringToBytes(reason)) };
}
