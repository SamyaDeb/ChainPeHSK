/**
 * Guardian engine — the persisted state machine of PAYMENT-LIFECYCLE §3.
 *
 * Every step writes its INTENT state (RESERVING, SIGNING, SUBMITTING, SETTLING, CANCELLING, RELEASING, ANCHORING)
 * to the store BEFORE the side effect, and the outcome after it. `drive()` executes the step for the current state
 * until the payment is terminal or waits for outside input (AWAITING_APPROVAL, SETTLED waiting for the delivery
 * evidence). On boot, `recover()` maps every intent state to a safe continuation (rule 6). Any store write failure or
 * unexpected error stops the drive (fail closed, rule 8); a payment that cannot be resolved safely stays FAILED with
 * `stuck: true` for an operator.
 */
import { getAddress, isAddressEqual, recoverTypedDataAddress, type Abi, type Address, type Hex } from "viem";
import { blockAtOrBefore, getEventsChunked, MOCK_USDC_ABI, RECEIPT_REGISTRY_ABI } from "@chainpe/core";
import {
  buildCancelAuthorization, buildTransferWithAuthorization, CHAINPE_TYPES, hashApproval, hashCheckout, hashClosedMandate, hashDelivery, hashReceipt,
  hexHashToBytes32, HSP_STATUS_CODE, idHash, mandateDomain, randomBytes32, receiptDomain, RELEASE_UNSIGNED, reservationKey as resKey,
  tokenOfTypedData, ZERO_HASH, type Checkout, type ClosedMandate, type HspChainConfig, type Receipt,
} from "@chainpe/core";
import { HspClient, HspError, HspUnavailableError, isSafeStatus, type GetOrderOutput, type HspToolName, type PreparePaymentOutput, type QueryPaymentOutput } from "@chainpe/hsp";
import type { Logger, SpendLedger } from "@chainpe/node-kit";
import {
  anchorTx, authorizationState, cancelAuthorizationTx, chainNow, findAuthorizationTx, getAgentWallet, isAllowedPayee, isClosedNonceUsed, readMandate,
  readReservation, releaseTx, reservationByNonce, reserveTx, RevertError, settleTx, transferWithAuthorizationTx, verifyPaymentTx, PaymentMismatchError, findCancelTx,
  type HskChain, type MandateView, type PaymentChain, type TokenDomain,
} from "./chain.js";
import { assertRailCartHash, checkDirectMessage, checkFinalized, checkIntake, checkOrder, checkPrepared, closedFor, GuardianRefusal, parsePayRequest, type PayRequest, hspCanonical } from "./checks.js";
import { CosignRefusedError, type PayerSigner } from "./signers/types.js";
import { TERMINAL, type State } from "./states.js";
import { StoreConflictError, type PaymentRow, type Store } from "./store.js";

export const MOCK_LABEL = "HSP mock (local, not real HSP)";
/** Label of an hsp-rail payment until a result carries the mock marker (ADR-002 (d): the mock label comes from _meta only). */
export const HSP_LABEL = "HSP";
export const DIRECT_LABEL = "direct HSK rail (not HSP)";

export interface EngineConfig {
  merchantName: string;
  maxFeeBps: number;
  /** quote_expires_at must be at least this far away before reserving / signing (step 7d). */
  quoteMarginS: number;
  /** query_payment poll interval (live guidance: 15 s). */
  pollMs: number;
  /** Give up waiting for payment-safe after this long (then cancel if the authorization is unused). */
  safeTimeoutMs: number;
  /** Send a would-revert reserve anyway (fixed gas) so the reverted tx is on-chain evidence (attack panel A2). */
  reserveEvidenceOnRevert: boolean;
  /** Attempts per checkout (a 30043 after signing → cancel → release → new attempt). */
  maxAttempts: number;
  /** Anchor unacknowledged if the buyer never posts delivery evidence within this time (step 16). */
  receiptAckTimeoutMs: number;
  /** Direct rail: validBefore = now + this (seconds). */
  directValiditySeconds: number;
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  merchantName: "ChainPe", maxFeeBps: 300, quoteMarginS: 60, pollMs: 15_000, safeTimeoutMs: 10 * 60_000, reserveEvidenceOnRevert: true, maxAttempts: 2,
  receiptAckTimeoutMs: 10 * 60_000, directValiditySeconds: 3600,
};

export interface EngineDeps {
  store: Store;
  hsk: HskChain;
  paymentChains: Map<number, PaymentChain>;
  signer: PayerSigner;
  /** Creates a per-payment HSP client; the hook receives every raw result (snapshotted before interpretation). */
  hsp: (onResult: (tool: HspToolName, input: unknown, output: unknown, ok: boolean, mock: boolean) => void) => HspClient;
  /** Phase 4 §3.1: the HSP status snapshot store hook (same record for mock and live; the ledger reads only this + chain) */
  /** the CONFIGURED HSP mode: anything but "live" labels HSP payments as mock from the start (§3.1 audit: never rely on
   *  the mock's marker alone — a mock without it would otherwise be labelled live; the marker stays a cross-check) */
  hspMode?: "mock" | "live";
  onHspResult?: (r: { checkoutHash: string; tool: HspToolName; input: unknown; output: unknown; ok: boolean; mockMarker: boolean }) => void;
  directToken?: TokenDomain;
  reputation?: (agentId: bigint) => Promise<number | undefined>;
  /** Phase 3 SESSION_SPEND_CAP: test-USDC held before every signature (≤ 1 per payment, ≤ 25 total), freed on a release that proves no money moved. */
  spend?: SpendLedger;
  config?: Partial<EngineConfig>;
  log: Logger;
  /** Test hook: called after each persisted transition (crash-injection tests throw here). */
  afterTransition?: (row: PaymentRow, from: State) => void | Promise<void>;
}

/** Serialized pay request (bigints as strings) as stored in the payment row. */
type Json = Record<string, unknown>;
export interface PaymentData extends Json {
  req: Json;
  rail: "hsp" | "direct-hsk";
  label: string;
  attempt: number;
  payer: Address;
  payTo: Address;
  signerKind: string;
  prevention: boolean;
  mock: boolean;
  /** ADR-010 B17: how many times prepare_payment answered 30043 and was re-prepared */
  prepare30043?: number;
  /** HSP gateway outages absorbed at prepare (bounded by PREPARE_UNAVAILABLE_RETRIES). */
  prepareUnavailable?: number;
}

/** ADR-010 B17: bounded re-prepares after 30043 at prepare (then REFUSED as before). */
const PREPARE_30043_RETRIES = 2;
/** Re-prepares after a transient HSP gateway outage (nothing reserved/signed yet; back-off 3 s, 6 s, 9 s). */
const PREPARE_UNAVAILABLE_RETRIES = 3;
const ser = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MAX_STEPS = 200;

export class Engine {
  readonly cfg: EngineConfig;
  private readonly locks = new Map<string, Promise<void>>();
  private readonly ackTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private stopped = false;

  constructor(private readonly d: EngineDeps) {
    this.cfg = { ...DEFAULT_ENGINE_CONFIG, ...(d.config ?? {}) };
  }

  get store(): Store {
    return this.d.store;
  }

  private sweeper: ReturnType<typeof setInterval> | undefined;

  /** Periodic recovery sweep: re-drives every unfinished payment that is not running (transient errors heal without a reboot). */
  startSweeper(intervalMs = 15_000): void {
    if (this.sweeper) return;
    this.sweeper = setInterval(() => {
      for (const r of this.d.store.nonTerminal(new Set())) if (!this.isDone(r) && !this.locks.has(r.checkoutHash)) void this.kick(r.checkoutHash);
      void this.syncDisputes().catch((e: Error) => this.d.log.warn("dispute sync failed (retried next sweep)", { error: e.message }));
    }, intervalMs);
    this.sweeper.unref?.();
  }

  stop(): void {
    if (this.sweeper) clearInterval(this.sweeper);
    this.stopped = true;
    for (const t of this.ackTimers.values()) clearTimeout(t);
    this.ackTimers.clear();
  }

  // ================================================================ intake
  /** POST /v1/pay. Parses strictly, creates the record (409 on a duplicate checkout), starts the drive. */
  async submit(body: unknown): Promise<PaymentRow> {
    const req = parsePayRequest(body);
    const checkoutHash = hashCheckout(mandateDomain(this.d.hsk.chainId, this.d.hsk.mandateRegistry), req.checkout);
    const mock = req.settlement === "hsp" && this.d.hspMode !== "live";
    const data: PaymentData = {
      req: ser(req) as Json, rail: req.settlement, label: req.settlement === "hsp" ? (mock ? MOCK_LABEL : HSP_LABEL) : DIRECT_LABEL, attempt: 1, payer: this.d.signer.address,
      payTo: req.checkout.payTo, signerKind: this.d.signer.kind, prevention: this.d.signer.prevention, mock,
      paymentRequestId: req.checkout.paymentRequestId, flowId: req.checkout.flowId,
    };
    const row = this.d.store.createPayment({ checkoutHash, rail: req.settlement, state: "RECEIVED", mandateId: req.mandateId, mock, data });
    this.kick(checkoutHash);
    return row;
  }

  /** Start (or join) the drive of one payment; never two drives of the same checkout at once (rule 7). */
  kick(checkoutHash: string): Promise<void> {
    const cur = this.locks.get(checkoutHash);
    if (cur) return cur;
    const p = this.drive(checkoutHash)
      .catch((e) => this.d.log.error("drive stopped", { checkoutHash, error: (e as Error).message }))
      .finally(() => this.locks.delete(checkoutHash));
    this.locks.set(checkoutHash, p);
    return p;
  }

  /** Waits until the payment's current drive has finished (tests / e2e). */
  async idle(checkoutHash: string): Promise<PaymentRow | undefined> {
    await this.locks.get(checkoutHash);
    return this.d.store.getPayment(checkoutHash);
  }

  // ================================================================ disputes (PAYMENT-LIFECYCLE 17b)
  /**
   * RECEIPTED → DISPUTED from chain truth: for every RECEIPTED payment anchored within the dispute window (+ 1 h margin),
   * read ReceiptRegistry.getReceipt; if disputed, take the ReceiptDisputed event (its tx + reasonHash) and transition.
   * Idempotent (only RECEIPTED moves; a concurrent move loses the version check and is skipped) and restart-safe (the
   * state is persisted; boot runs it again). Read-only on chain.
   */
  private syncing = false;
  async syncDisputes(o: { full?: boolean; nowMs?: number } = {}): Promise<string[]> {
    if (this.syncing) return [];
    this.syncing = true;
    const moved: string[] = [];
    const now = o.nowMs ?? Date.now();
    const disputeEvent = async (rh: Hex, anchorTx?: Hex): Promise<{ disputeTx?: Hex; reasonHash?: Hex }> => {
      const anchorBlock = anchorTx ? (await this.d.hsk.pub.getTransactionReceipt({ hash: anchorTx })).blockNumber : 0n;
      const ev = await getEventsChunked(this.d.hsk.pub, { address: this.d.hsk.receiptRegistry, abi: RECEIPT_REGISTRY_ABI as never, eventName: "ReceiptDisputed", args: { receiptHash: rh }, fromBlock: anchorBlock });
      const e = ev[0] as { transactionHash?: Hex; args?: { reasonHash?: Hex } } | undefined;
      return { ...(e?.transactionHash ? { disputeTx: e.transactionHash } : {}), ...(e?.args?.reasonHash ? { reasonHash: e.args.reasonHash } : {}) };
    };
    try {
      // ADR-015 b-M1: newest first; the sweep stops at the first row anchored > 25 h ago (its window is closed for good —
      // the contract refuses later disputes), so old rows never starve new ones. Boot does one FULL pass (a Guardian that
      // was down through a whole window still learns about the dispute).
      for (const row of this.d.store.byState("RECEIPTED", o.full ? 5000 : 500, true)) {
        if (!o.full && now - Date.parse(row.updatedAt) > 25 * 3_600_000) break;
        const d = row.data as PaymentData;
        const rh = d.receiptHash as Hex | undefined;
        if (!rh) continue;
        const got = (await this.d.hsk.pub.readContract({ address: this.d.hsk.receiptRegistry, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [rh] }).catch(() => undefined)) as readonly [unknown, boolean, boolean, bigint] | undefined;
        if (!got || !got[2]) continue; // not disputed (after anchoredAt + 24 h the contract refuses disputes)
        const ev = await disputeEvent(rh, d.anchorTx as Hex | undefined).catch(() => ({} as { disputeTx?: Hex; reasonHash?: Hex }));
        try {
          this.d.store.transition(row.checkoutHash, "RECEIPTED", "DISPUTED", { disputed: true, ...ev }, { ...ev, source: "ReceiptRegistry.getReceipt disputed flag" });
          moved.push(row.checkoutHash);
          this.d.log.info("payment DISPUTED (buyer's on-chain dispute)", { checkoutHash: row.checkoutHash, receiptHash: rh, disputeTx: ev.disputeTx });
        } catch (e) {
          if (!(e instanceof StoreConflictError)) throw e;
        }
      }
      // ADR-015 b-L5: a DISPUTED row whose event lookup failed gets its dispute tx + reasonHash filled in later
      for (const row of this.d.store.byState("DISPUTED", 50, true)) {
        const d = row.data as PaymentData;
        if (d.disputeTx || !d.receiptHash) continue;
        const ev = await disputeEvent(d.receiptHash as Hex, d.anchorTx as Hex | undefined).catch(() => ({} as { disputeTx?: Hex; reasonHash?: Hex }));
        if (ev.disputeTx) this.d.store.patch(row.checkoutHash, "DISPUTED", ev);
      }
    } finally {
      this.syncing = false;
    }
    return moved;
  }

  // ================================================================ boot recovery (rule 6)
  async recover(): Promise<string[]> {
    const rows = this.d.store.nonTerminal(new Set()).filter((r) => !this.isDone(r));
    const resumed: string[] = [];
    for (const row of rows) {
      try {
        await this.recoverOne(row);
        resumed.push(row.checkoutHash);
        this.kick(row.checkoutHash);
      } catch (e) {
        this.d.log.error("recovery failed", { checkoutHash: row.checkoutHash, state: row.state, error: (e as Error).message });
      }
    }
    await this.syncDisputes({ full: true }).catch((e: Error) => this.d.log.warn("dispute sync at boot failed (the sweeper retries)", { error: e.message }));
    return resumed;
  }

  private async recoverOne(row: PaymentRow): Promise<void> {
    const h = row.checkoutHash;
    const data = row.data as PaymentData;
    const tx = (from: State, to: State, patch: Json = {}, detail: Json = {}) => this.d.store.transition(h, from, to, patch, { recovery: true, ...detail });
    this.d.log.info("recovering", { checkoutHash: h, state: row.state });
    switch (row.state) {
      case "RESERVING": {
        const key = await reservationByNonce(this.d.hsk, data.payer, data.authNonce as Hex);
        if (key !== ZERO_HASH) return void tx("RESERVING", "RESERVED", { reserveTx: data.reserveTx }, { note: "reservation found on-chain" });
        if (data.reserveTx) {
          // a sent reserve tx may still be pending: wait for it (bounded); if it is not mined, stay RESERVING (the sweep retries)
          const rc = await this.d.hsk.pub.waitForTransactionReceipt({ hash: data.reserveTx as Hex, timeout: 60_000 }).catch(() => undefined);
          if (!rc) throw new Error("reserve tx still pending — staying in RESERVING");
          if (rc.status === "success") return void tx("RESERVING", "RESERVED", { reserveTx: data.reserveTx }, { note: "reserve tx mined after the restart" });
          if (rc.status === "reverted") {
            tx("RESERVING", "RESERVE_REVERTED", {}, { reserveTx: data.reserveTx });
            return void tx("RESERVE_REVERTED", "REFUSED", { refusal: { code: "RESERVE_REVERTED", detail: "reserve tx reverted (found at recovery)" } });
          }
        }
        this.setAttempt(h, data, { active: false, state: "REFUSED" });
        return void tx("RESERVING", "REFUSED", { refusal: { code: "RECOVERY", detail: "reserve did not land before the restart; nothing reserved" } });
      }
      case "SIGNING":
        // the co-signer may have released its final round before the crash: treat as maybe-signed
        return void tx("SIGNING", "FAILED", { maybeSigned: true, failure: "restart during signing" });
      case "SUBMITTING":
      case "SUBMITTED": {
        if (data.rail === "hsp") {
          const q = await this.query(h, data).catch(() => undefined);
          if (q && q.status !== "payment-required" && q.status !== "payment-failed") return row.state === "SUBMITTING" ? void tx("SUBMITTING", "SUBMITTED", {}, { hspStatus: q.status }) : undefined;
          if (row.state === "SUBMITTED") return; // keep polling (snapshot covers a silent HSP)
        }
        return void tx(row.state, "FAILED", { maybeSigned: true, failure: `restart in ${row.state}` });
      }
      case "SETTLING": {
        const r = await readReservation(this.d.hsk, data.reservationKey as Hex);
        if (r.status === 2) return void tx("SETTLING", "SETTLED", { paymentTx: r.paymentTxHash }, { note: "settled on-chain before the restart" });
        if (r.status === 3) {
          // ADR-004 #7: the principal released an in-flight reservation and the payment landed — cannot settle; flag it
          return void tx("SETTLING", "FAILED", { stuck: true, failure: "reservation released by the principal while the payment was in flight (ledger flag)" });
        }
        return; // still Reserved: drive re-sends settle
      }
      case "RELEASING": {
        const r = await readReservation(this.d.hsk, data.reservationKey as Hex);
        if (r.status === 3) {
          this.setAttempt(h, data, { active: false, state: "RELEASED" });
          return void tx("RELEASING", "RELEASED", { releaseTx: data.releaseTx }, { note: "released on-chain before the restart" });
        }
        return;
      }
      case "ANCHORING": {
        const { RECEIPT_REGISTRY_ABI } = await import("@chainpe/core");
        const existing = (await this.d.hsk.pub.readContract({
          address: this.d.hsk.receiptRegistry, abi: RECEIPT_REGISTRY_ABI, functionName: "receiptOfPaymentRequest", args: [row.mandateId as Hex, data.receipt ? ((data.receipt as Json).paymentRequestIdHash as Hex) : ZERO_HASH],
        })) as Hex;
        if (existing !== ZERO_HASH) return void tx("ANCHORING", "RECEIPTED", { receiptHash: existing }, { note: "anchored before the restart" });
        return;
      }
      case "SETTLED":
        this.armAckTimer(h);
        return;
      default:
        return; // RECEIVED…CHECKED have no external side effects; RESERVED/SIGNED/FAILED/CANCELLING/WAIT_VALID_BEFORE re-run safely
    }
  }

  // ================================================================ buyer inputs
  /** POST /v1/approvals — principal approves exactly payTo, payer and token_total_raw (HSP-INTEGRATION §10). */
  async approve(checkoutHash: string, approvalSig: Hex): Promise<PaymentRow> {
    const row = this.mustGet(checkoutHash);
    if (row.state !== "AWAITING_APPROVAL") throw new GuardianRefusal("BAD_REQUEST", `payment is ${row.state}, not AWAITING_APPROVAL`);
    const data = row.data as PaymentData;
    const m = await readMandate(this.d.hsk, row.mandateId as Hex);
    const approval = this.approvalOf(row);
    const who = await recoverTypedDataAddress({
      domain: mandateDomain(this.d.hsk.chainId, this.d.hsk.mandateRegistry), types: { Approval: CHAINPE_TYPES.Approval }, primaryType: "Approval", message: approval, signature: approvalSig,
    });
    if (!isAddressEqual(who, m.principal)) throw new GuardianRefusal("BAD_REQUEST", "approval is not signed by the mandate's principal");
    if (data.rail === "hsp" && Date.parse(String(data.quoteExpiresAt)) < Date.now() + this.cfg.quoteMarginS * 1000) {
      return this.d.store.transition(checkoutHash, "AWAITING_APPROVAL", "EXPIRED", {}, { reason: "quote expired while waiting for approval" });
    }
    const next = this.d.store.patch(checkoutHash, "AWAITING_APPROVAL", { approvalSig });
    this.kick(checkoutHash);
    return next;
  }

  /** The exact Approval struct the principal signs (shown on the approval card). */
  approvalOf(row: PaymentRow) {
    const data = row.data as PaymentData;
    return {
      mandateId: row.mandateId as Hex, checkoutHash: row.checkoutHash as Hex, payTo: getAddress(data.payTo), payer: getAddress(data.payer),
      amount: BigInt(String(data.amount)), authNonce: data.authNonce as Hex,
    };
  }

  /** POST /v1/receipts — the buyer posts the seller's delivery evidence; we anchor an acknowledged receipt. */
  async deliver(checkoutHash: string, deliveryHash: Hex, sellerSig: Hex): Promise<PaymentRow> {
    const row = this.mustGet(checkoutHash);
    if (row.state === "ANCHORING" || row.state === "RECEIPTED") return row; // already anchoring (e.g. unacknowledged after the ack window)
    if (row.state !== "SETTLED") throw new GuardianRefusal("BAD_REQUEST", `payment is ${row.state}, not SETTLED`);
    const data = row.data as PaymentData;
    const who = await recoverTypedDataAddress({
      domain: receiptDomain(this.d.hsk.chainId, this.d.hsk.receiptRegistry), types: { Delivery: CHAINPE_TYPES.Delivery }, primaryType: "Delivery",
      message: { checkoutHash: checkoutHash as Hex, deliveryHash }, signature: sellerSig,
    });
    if (!isAddressEqual(who, data.payTo)) throw new GuardianRefusal("BAD_REQUEST", "delivery signature does not recover to the seller's payTo");
    this.clearAckTimer(checkoutHash);
    this.d.store.transition(checkoutHash, "SETTLED", "ANCHORING", { deliveryHash, sellerSig }, { acknowledged: true });
    await this.kick(checkoutHash);
    return this.mustGet(checkoutHash);
  }

  private mustGet(h: string): PaymentRow {
    const r = this.d.store.getPayment(h);
    if (!r) throw new GuardianRefusal("BAD_REQUEST", "unknown payment");
    return r;
  }

  // ================================================================ the drive
  private async drive(h: string): Promise<void> {
    for (let i = 0; i < MAX_STEPS && !this.stopped; i++) {
      const row = this.d.store.getPayment(h);
      if (!row || this.isDone(row)) return;
      const before = row.state;
      const advanced = await this.step(row);
      const after = this.d.store.getPayment(h)!;
      if (after.state !== before) await this.d.afterTransition?.(after, before);
      if (!advanced) return; // waiting for outside input
    }
  }

  /** Terminal, except a RELEASED payment that still has a 30043 retry to make. */
  isDone(row: PaymentRow): boolean {
    const d = row.data as PaymentData;
    if (row.state === "RELEASED") return !(d.retry && d.rail === "hsp" && d.attempt < this.cfg.maxAttempts && Array.isArray((d.req as { retries?: unknown[] }).retries) && (d.req as { retries: unknown[] }).retries.length >= d.attempt);
    return TERMINAL.has(row.state);
  }

  /** Executes one state's step. Returns false when the payment waits for outside input. */
  private async step(row: PaymentRow): Promise<boolean> {
    const h = row.checkoutHash;
    const data = row.data as PaymentData;
    const st = this.d.store;
    const req = this.req(data);
    const t = (to: State, patch: Json = {}, detail: Json = {}) => st.transition(h, row.state, to, ser(patch) as Json, ser({ ...detail, mock: data.mock }) as Json);
    try {
      switch (row.state) {
        case "RECEIVED":
          return await this.stepReceived(row, req, t);
        case "ORDER_LOADED": {
          const prep = await this.hspCall(h, data, (c) => c.preparePayment({ flow_id: req.checkout.flowId, payer: data.payer, protocol: "eip3009" }));
          t("PREPARED", { prep }, { quoteExpiresAt: prep.quote_expires_at, tokenTotalRaw: prep.token_total_raw });
          return true;
        }
        case "PREPARED": {
          const m = await readMandate(this.d.hsk, req.mandateId);
          const r = checkPrepared({ prep: data.prep as unknown as PreparePaymentOutput, order: data.order as unknown as GetOrderOutput, checkout: req.checkout, closed: req.closedMandate, mandate: m, nowMs: Date.now(), quoteMarginS: this.cfg.quoteMarginS, maxFeeBps: this.cfg.maxFeeBps });
          const prep = data.prep as unknown as PreparePaymentOutput;
          t("CHECKED", { typedData: prep.eip712, amount: r.amount, authNonce: r.decoded.nonce, validBefore: r.decoded.validBefore, cartHash: r.cartHash, quoteExpiresAt: prep.quote_expires_at, reservationKey: resKey(row.mandateId as Hex, h as Hex, r.decoded.nonce) }, { checks: "pre-sign checks passed", amount: r.amount });
          return true;
        }
        case "CHECKED": {
          assertRailCartHash(data.rail, data.cartHash as Hex);
          const m = await readMandate(this.d.hsk, req.mandateId);
          if (BigInt(String(data.amount)) > m.approvalThreshold && !data.approvalSig) {
            t("AWAITING_APPROVAL", { approvalRequired: true }, { approvalCard: { payTo: data.payTo, payer: data.payer, amount: data.amount } });
            return false;
          }
          this.beginAttempt(row);
          t("RESERVING", {}, { reservationKey: data.reservationKey, authNonce: data.authNonce });
          return true;
        }
        case "AWAITING_APPROVAL": {
          if (!data.approvalSig) {
            if (data.rail === "hsp" && Date.parse(String(data.quoteExpiresAt)) < Date.now()) {
              t("EXPIRED", {}, { reason: "quote expired while waiting for approval (nothing reserved)" });
              return true;
            }
            return false;
          }
          this.beginAttempt(row);
          t("RESERVING", {}, { reservationKey: data.reservationKey, approved: true });
          return true;
        }
        case "RESERVING":
          return await this.stepReserve(row, req, t);
        case "RESERVED": {
          if (data.rail === "hsp" && Date.parse(String(data.quoteExpiresAt)) < Date.now() + 5_000) {
            // quote expired before signing: nothing signed → release with the sentinel, then a fresh attempt
            t("RELEASING", { cancelTxHash: RELEASE_UNSIGNED, retry: true, failure: "quote expired before signing" }, { unsigned: true });
            return true;
          }
          t("SIGNING", { signRequested: true }, { signer: data.signerKind, prevention: data.prevention });
          return true;
        }
        case "SIGNING":
          return await this.stepSign(row, t);
        case "COSIGN_REFUSED":
          t("RELEASING", { cancelTxHash: RELEASE_UNSIGNED }, { unsigned: true, note: "co-signer refused: no signature exists" });
          return true;
        case "SIGNED":
          return await this.stepSigned(row, req, t);
        case "SUBMITTING":
          return await this.stepSubmit(row, req, t);
        case "SUBMITTED":
          return await this.stepAwaitSafe(row, t);
        case "SAFE":
          return await this.stepVerify(row, req, t);
        case "SETTLING": {
          const out = await settleTx(this.d.hsk, data.reservationKey as Hex, data.paymentTx as Hex);
          if (out.status !== "success") throw new Error(`settle reverted (${out.txHash})`);
          this.setAttempt(h, data, { active: false, settled: true, state: "SETTLED" });
          t("SETTLED", { settleTx: out.txHash }, { settleTx: out.txHash, paymentTx: data.paymentTx });
          this.armAckTimer(h);
          return false;
        }
        case "SETTLED":
          return false; // waits for POST /v1/receipts or the ack timeout
        case "ANCHORING":
          return await this.stepAnchor(row, req, t);
        case "RESERVE_REVERTED":
          t("REFUSED", { refusal: { code: "RESERVE_REVERTED", detail: String(data.reserveError ?? "reverted") } });
          return true;
        case "FAILED":
          return await this.stepFailed(row, t);
        case "CANCELLING":
          return await this.stepCancel(row, t);
        case "WAIT_VALID_BEFORE":
          return await this.stepWaitValidBefore(row, t);
        case "RELEASING":
          return await this.stepRelease(row, t);
        case "RELEASED": {
          if (data.retry && data.rail === "hsp" && data.attempt < this.cfg.maxAttempts && this.req(data).retries.length >= data.attempt) {
            // 30043 rule: re-prepare → new authNonce → new reservation → sign. The old signature is never resubmitted.
            t("ORDER_LOADED", { attempt: data.attempt + 1, retry: false, prepare30043: 0, signature: null, signRequested: false, maybeSigned: false, approvalSig: null, cancelTx: null, cancelTxHash: null, paymentMandateJson: null }, { newAttempt: data.attempt + 1 });
            return true;
          }
          return false;
        }
        default:
          return false;
      }
    } catch (e) {
      if (e instanceof GuardianRefusal && (row.state === "RECEIVED" || row.state === "ORDER_LOADED" || row.state === "PREPARED" || row.state === "CHECKED" || row.state === "AWAITING_APPROVAL")) {
        this.d.log.warn("REFUSED", { checkoutHash: h, code: e.code, detail: e.detail });
        st.transition(h, row.state, "REFUSED", { refusal: { code: e.code, detail: e.detail } }, { refusal: e.code, detail: e.detail, mock: data.mock });
        return true;
      }
      if (e instanceof HspError && row.state === "ORDER_LOADED" && e.code === 30043 && (data.prepare30043 ?? 0) < PREPARE_30043_RETRIES) {
        // ADR-010 B17 (HSP-INTEGRATION §8): 30043 at prepare = the quote lock moved on. Nothing is reserved or signed for this
        // attempt, so the rule is "query first, then prepare again". A live payment at HSP (not payment-required/failed) ⇒ refuse.
        const q = await this.query(h, data).catch(() => undefined);
        // MOCK-ASSUMPTION (M24): no payment at HSP reads as payment-required (or a query error before any prepare).
        const live = q && q.status !== "payment-required" && q.status !== "payment-failed";
        if (!live) {
          st.transition(h, row.state, "ORDER_LOADED", { prepare30043: (data.prepare30043 ?? 0) + 1 }, { hsp: 30043, rule: "30043 at prepare: query first → re-prepare", queryStatus: q?.status ?? null, mock: data.mock });
          return true;
        }
      }
      if (e instanceof HspUnavailableError && row.state === "ORDER_LOADED" && (data.prepareUnavailable ?? 0) < PREPARE_UNAVAILABLE_RETRIES) {
        // HSP's gateway was down (no healthy upstream / fault filter abort / connect timeout — seen on the QA server
        // 2026-11-25). Nothing is reserved or signed yet and a newer quote supersedes an older one, so re-preparing is
        // as safe as the 30043 rule above. Bounded, with a short back-off; after that, refuse as before.
        const n = (data.prepareUnavailable ?? 0) + 1;
        this.d.log.warn("hsp unavailable at prepare; retrying", { checkoutHash: h, attempt: n, of: PREPARE_UNAVAILABLE_RETRIES, error: e.message });
        await new Promise((r) => setTimeout(r, 3_000 * n));
        st.transition(h, row.state, "ORDER_LOADED", { prepareUnavailable: n }, { hsp: "unavailable", rule: "HSP gateway down at prepare: back off → re-prepare", attempt: n, mock: data.mock });
        return true;
      }
      if (e instanceof HspError && row.state === "ORDER_LOADED") {
        this.d.log.warn("REFUSED", { checkoutHash: h, code: "HSP", hspCode: e.code, detail: e.message });
        st.transition(h, row.state, "REFUSED", { refusal: { code: "HSP", detail: e.message, hspCode: e.code } }, { hsp: e.code });
        return true;
      }
      throw e;
    }
  }

  private req(data: PaymentData): PayRequest {
    return parsePayRequest(data.req);
  }

  private beginAttempt(row: PaymentRow): void {
    const data = row.data as PaymentData;
    this.d.store.upsertAttempt({
      reservationKey: String(data.reservationKey), checkoutHash: row.checkoutHash, attempt: data.attempt, authNonce: String(data.authNonce), state: "RESERVING",
      active: true, settled: false, data: { amount: String(data.amount), validBefore: String(data.validBefore) },
    });
  }

  private setAttempt(h: string, data: PaymentData, p: { active?: boolean; settled?: boolean; state: State }): void {
    const a = data.reservationKey ? this.d.store.getAttempt(String(data.reservationKey)) : undefined;
    if (!a) return;
    this.d.store.upsertAttempt({ ...a, state: p.state, active: p.active ?? a.active, settled: p.settled ?? a.settled, data: { ...a.data, ...ser(data.cancelTx ? { cancelTx: data.cancelTx } : {}) as Json } });
    void h;
  }

  // ---------------------------------------------------------------- RECEIVED
  private async stepReceived(row: PaymentRow, req: PayRequest, t: (to: State, p?: Json, d?: Json) => PaymentRow): Promise<boolean> {
    const h = row.checkoutHash;
    const data = row.data as PaymentData;
    const dom = mandateDomain(this.d.hsk.chainId, this.d.hsk.mandateRegistry);
    const [mandate, agentWallet, payeeAllowed, closedNonceUsed, now] = await Promise.all([
      readMandate(this.d.hsk, req.mandateId), getAgentWallet(this.d.hsk, req.checkout.sellerAgentId), isAllowedPayee(this.d.hsk, req.mandateId, req.closedMandate.payeeAgentId),
      isClosedNonceUsed(this.d.hsk, req.mandateId, req.closedMandate.nonce), chainNow(this.d.hsk.pub),
    ]);
    const checkoutSigner = await recoverTypedDataAddress({ domain: dom, types: { Checkout: CHAINPE_TYPES.Checkout }, primaryType: "Checkout", message: req.checkout, signature: req.checkoutSig });
    const agentSigner = await recoverTypedDataAddress({ domain: dom, types: { ClosedMandate: CHAINPE_TYPES.ClosedMandate }, primaryType: "ClosedMandate", message: req.closedMandate, signature: req.agentSig });
    const retrySigners = await Promise.all(req.retries.map(async (r) => ({
      signer: await recoverTypedDataAddress({ domain: dom, types: { ClosedMandate: CHAINPE_TYPES.ClosedMandate }, primaryType: "ClosedMandate", message: r.closedMandate, signature: r.agentSig }),
      nonceUsed: await isClosedNonceUsed(this.d.hsk, req.mandateId, r.closedMandate.nonce),
    })));
    const reputation = mandate.minReputation > 0 && this.d.reputation ? await this.d.reputation(req.checkout.sellerAgentId) : undefined;
    checkIntake({
      req, checkoutHash: h as Hex, checkoutSigner, agentSigner, retrySigners, agentWallet, mandate, payeeAllowed, closedNonceUsed, now, guardianWriter: this.d.hsk.writer.address,
      payer: this.d.signer.address, merchantName: this.cfg.merchantName, hskChainId: this.d.hsk.chainId, maxFeeBps: this.cfg.maxFeeBps,
      ...(this.d.directToken ? { directToken: this.d.directToken.address } : {}), ...(reputation !== undefined ? { reputation } : {}),
    });
    const closedDigest = hashClosedMandate(dom, req.closedMandate);
    if (data.rail === "hsp") {
      const cfg = await this.hspCall(h, data, (c) => c.getChainConfig());
      const order = await this.hspCall(h, data, (c) => c.getOrder(req.checkout.flowId));
      checkOrder({ order, checkout: req.checkout, mandate, chainConfig: cfg as HspChainConfig, merchantName: this.cfg.merchantName });
      t("ORDER_LOADED", { order, closedMandateDigest: closedDigest }, { checks: "intake + get_order checks passed" });
      return true;
    }
    // direct HSK rail: the Guardian builds the EIP-3009 message itself (domain read from DOMAIN_SEPARATOR at boot)
    if (!this.d.directToken) throw new GuardianRefusal("RAIL", "direct-hsk rail is not configured");
    const nowS = BigInt(Math.floor(Date.now() / 1000));
    const authNonce = randomBytes32();
    const typed = buildTransferWithAuthorization({ token: this.d.directToken, from: this.d.signer.address, to: req.checkout.payTo, value: req.checkout.priceUsdMicros, validBefore: nowS + BigInt(this.cfg.directValiditySeconds), nonce: authNonce });
    const d = checkDirectMessage({ typed, checkout: req.checkout, closed: req.closedMandate, mandate, maxFeeBps: this.cfg.maxFeeBps });
    t("CHECKED", { typedData: ser(typed), amount: d.value, authNonce, validBefore: d.validBefore, cartHash: ZERO_HASH, reservationKey: resKey(row.mandateId as Hex, h as Hex, authNonce), closedMandateDigest: closedDigest }, { checks: "intake + direct-rail message checks passed", label: DIRECT_LABEL });
    return true;
  }

  // ---------------------------------------------------------------- RESERVING
  private async stepReserve(row: PaymentRow, req: PayRequest, t: (to: State, p?: Json, d?: Json) => PaymentRow): Promise<boolean> {
    const h = row.checkoutHash;
    const data = row.data as PaymentData;
    assertRailCartHash(data.rail, data.cartHash as Hex); // re-checked right before the side effect
    const cm = closedFor(req, data.attempt);
    try {
      const out = await reserveTx(this.d.hsk, {
        mandateId: req.mandateId, closed: cm.closedMandate, agentSig: cm.agentSig, amount: BigInt(String(data.amount)), payTo: req.checkout.payTo,
        authNonce: data.authNonce as Hex, validBefore: BigInt(String(data.validBefore)), cartHash: data.cartHash as Hex, approvalSig: (data.approvalSig as Hex | undefined) ?? "0x",
      }, this.cfg.reserveEvidenceOnRevert, (txHash) => void this.d.store.patch(h, "RESERVING", { reserveTx: txHash }));
      if (out.status === "success") {
        this.setAttempt(h, data, { state: "RESERVED" });
        t("RESERVED", { reserveTx: out.txHash }, { reserveTx: out.txHash, reservationKey: data.reservationKey });
      } else {
        this.setAttempt(h, data, { active: false, state: "RESERVE_REVERTED" });
        t("RESERVE_REVERTED", { reserveTx: out.txHash, reserveError: out.error }, { reserveTx: out.txHash, error: out.error, evidence: "reverted HSK tx" });
      }
    } catch (e) {
      if (!(e instanceof RevertError)) throw e;
      this.setAttempt(h, data, { active: false, state: "REFUSED" });
      t("REFUSED", { refusal: { code: "RESERVE_REVERTED", detail: e.errorName } }, { error: e.errorName, evidence: "simulation only" });
    }
    return true;
  }

  // ---------------------------------------------------------------- SIGNING
  private async stepSign(row: PaymentRow, t: (to: State, p?: Json, d?: Json) => PaymentRow): Promise<boolean> {
    const data = row.data as PaymentData;
    try {
      // spend cap BEFORE the signature exists (a SpendCapError leaves nothing signed → FAILED → RELEASE_UNSIGNED path below)
      if (this.d.spend) {
        try {
          this.d.spend.holdUsdc(String(data.authNonce), Number(this.req(data).checkout.paymentChainId), BigInt(String(data.amount)), `${data.rail} ${row.checkoutHash.slice(0, 10)}`);
        } catch (e) {
          t("COSIGN_REFUSED", { cosignRefusal: { rule: "SPEND_CAP", detail: (e as Error).message } }, { rule: "SPEND_CAP", evidence: "session spend cap (Phase 3) — nothing signed" });
          return true;
        }
      }
      const signature = await this.d.signer.signTransfer(data.typedData, { reserveTxHash: data.reserveTx as Hex, reservationKey: data.reservationKey as Hex });
      t("SIGNED", { signature }, { signer: data.signerKind, prevention: data.prevention, note: data.prevention ? "co-signed against the reservation (MPC 2-of-2)" : "single-key signer (detection only)" });
    } catch (e) {
      if (e instanceof CosignRefusedError) {
        t("COSIGN_REFUSED", { cosignRefusal: e.refusal }, { rule: e.rule, evidence: "co-signer refusal record" });
      } else {
        t("FAILED", { maybeSigned: true, failure: `signing failed: ${(e as Error).message}` });
      }
    }
    return true;
  }

  // ---------------------------------------------------------------- SIGNED → finalize (hsp) / submit (direct)
  private async stepSigned(row: PaymentRow, req: PayRequest, t: (to: State, p?: Json, d?: Json) => PaymentRow): Promise<boolean> {
    const h = row.checkoutHash;
    const data = row.data as PaymentData;
    if (data.rail === "direct-hsk") {
      t("SUBMITTING", {}, { via: "Guardian HSK writer transferWithAuthorization", label: DIRECT_LABEL });
      return true;
    }
    const prep = data.prep as unknown as PreparePaymentOutput;
    try {
      const f = await this.hspCall(h, data, (c) => c.finalizePayment({ signature: String(data.signature), payment_payload: prep.payment_payload, payment_mandate_contents: prep.payment_mandate_contents, cart_hash: prep.cart_hash }));
      // ADR-010 B19: the PaymentMandate must be what we prepared + our signature (also re-checks payment_hash)
      const bad = checkFinalized({ prep, fin: f, signature: String(data.signature) as Hex, canonical: hspCanonical() });
      if (bad) {
        t("FAILED", { maybeSigned: true, failure: `${bad} (fail closed)` }, { rule: "ADR-010 B19 finalize cross-check" });
        return true;
      }
      t("SUBMITTING", { paymentMandateJson: f.payment_mandate_json, paymentHash: hexHashToBytes32(f.payment_hash) }, { paymentHash: f.payment_hash });
    } catch (e) {
      await this.after30043OrUnknown(row, e, t, "finalize");
    }
    void req;
    return true;
  }

  /** Lifecycle rule 2 / ADR-002: query first; re-sign only after a table-confirmed 30043 and no live payment at HSP. */
  private async after30043OrUnknown(row: PaymentRow, e: unknown, t: (to: State, p?: Json, d?: Json) => PaymentRow, at: "finalize" | "submit"): Promise<void> {
    const data = row.data as PaymentData;
    const q = await this.query(row.checkoutHash, data).catch(() => undefined);
    // MOCK-ASSUMPTION (M24): after a rejected finalize/submit, query_payment reports "payment-required" when HSP holds no payment.
    const live = q && q.status !== "payment-required" && q.status !== "payment-failed";
    if (live) {
      t("SUBMITTED", { submittedAt: new Date().toISOString() }, { hspStatus: q!.status, note: "query first: HSP already has the payment → poll to payment-safe" });
      return;
    }
    // re-sign only on a table-confirmed 30043 AND a query that SHOWED no payment (ADR-002 (b))
    const is30043 = e instanceof HspError && e.code === 30043 && q?.status === "payment-required";
    t("FAILED", { maybeSigned: true, retry: is30043, failure: `${at}: ${(e as Error).message}`, hspCode: e instanceof HspError ? e.code ?? null : null }, {
      hspCode: e instanceof HspError ? e.code : undefined, queryStatus: q?.status, rule: is30043 ? "30043: cancel live authorization → release → re-prepare (new nonce)" : "unknown error: no re-sign",
    });
  }

  // ---------------------------------------------------------------- SUBMITTING
  private async stepSubmit(row: PaymentRow, req: PayRequest, t: (to: State, p?: Json, d?: Json) => PaymentRow): Promise<boolean> {
    const h = row.checkoutHash;
    const data = row.data as PaymentData;
    if (data.rail === "direct-hsk") {
      const m = (data.typedData as { message: Record<string, string> }).message;
      const out = await transferWithAuthorizationTx(this.d.hsk.writer, this.d.directToken!.address, {
        from: getAddress(m.from!), to: getAddress(m.to!), value: BigInt(m.value!), validAfter: BigInt(m.validAfter!), validBefore: BigInt(m.validBefore!), nonce: m.nonce as Hex,
      }, data.signature as Hex, (txHash) => void this.d.store.patch(h, "SUBMITTING", { paymentTx: txHash }));
      if (out.status !== "success") {
        t("FAILED", { maybeSigned: true, paymentTx: out.txHash, failure: "transferWithAuthorization reverted" });
        return true;
      }
      t("SAFE", { paymentTx: out.txHash }, { paymentTx: out.txHash, confirmations: 1, label: DIRECT_LABEL });
      return true;
    }
    try {
      await this.hspCall(h, data, (c) => c.submitPayment(String(data.paymentMandateJson)));
      t("SUBMITTED", { submittedAt: new Date().toISOString() }, { hspStatus: "payment-submitted" });
    } catch (e) {
      if (e instanceof HspError && e.code === 30043) await this.after30043OrUnknown(row, e, t, "submit");
      else t("SUBMITTED", { submitError: (e as Error).message }, { note: "submit error without a confirmed code → query_payment only (ADR-002)" });
    }
    void req;
    return true;
  }

  // ---------------------------------------------------------------- SUBMITTED → poll until payment-safe
  private async stepAwaitSafe(row: PaymentRow, t: (to: State, p?: Json, d?: Json) => PaymentRow): Promise<boolean> {
    const h = row.checkoutHash;
    const data = row.data as PaymentData;
    const t0 = Date.parse(String(data.submittedAt ?? row.updatedAt));
    let last = "";
    for (;;) {
      if (this.stopped) return false;
      let q: QueryPaymentOutput | undefined;
      try {
        q = await this.query(h, data);
      } catch (e) {
        this.d.log.warn("query_payment failed; relying on snapshots", { checkoutHash: h, error: (e as Error).message });
      }
      if (q) {
        if (q.status !== last) {
          last = q.status;
          this.d.store.patch(h, "SUBMITTED", { hspStatus: q.status });
        }
        // MOCK-ASSUMPTION (M23): payment.tx_signature is the payment-chain tx hash once the status is payment-safe.
        if (isSafeStatus(q.status) && q.attribution_verified === true && q.payment?.tx_signature) {
          t("SAFE", { paymentTx: q.payment.tx_signature, hspStatus: q.status, attributionVerified: true }, { hspStatus: q.status, attributionVerified: true, paymentTx: q.payment.tx_signature });
          return true;
        }
        if (q.status === "payment-failed") {
          t("FAILED", { maybeSigned: true, failure: `payment-failed: ${q.payment?.status_reason ?? ""}` }, { statusReason: q.payment?.status_reason });
          return true;
        }
        // payment-timeout is recoverable: keep polling, never release while the authorization can still land (rule 4)
      }
      if (Date.now() - t0 > this.cfg.safeTimeoutMs && !data.pending) {
        // HSP-INTEGRATION §7: after 10 min report pending and keep the same ids — never re-order, keep polling
        data.pending = true;
        this.d.store.patch(h, "SUBMITTED", { pending: true });
      }
      // give up only when the authorization can no longer land (validBefore) — then FAILED re-checks it on-chain
      if (Date.now() / 1000 > Number(data.validBefore) + 30) {
        t("FAILED", { maybeSigned: true, failure: "not payment-safe before validBefore" });
        return true;
      }
      await sleep(this.cfg.pollMs);
    }
  }

  // ---------------------------------------------------------------- SAFE → own RPC check (step 13) → SETTLING
  private async stepVerify(row: PaymentRow, req: PayRequest, t: (to: State, p?: Json, d?: Json) => PaymentRow): Promise<boolean> {
    const data = row.data as PaymentData;
    const pc = this.payChain(Number(req.checkout.paymentChainId));
    // ADR-012 C3 (MOCK-ASSUMPTION M23): HSP's tx_signature is assumed to be the payment-chain tx hash. If it is not a
    // usable tx hash, the money may still have moved: find the tx from OUR OWN chain data — the AuthorizationUsed event of
    // (payer, the reserved authNonce) — instead of trusting HSP's field or getting stuck in SAFE.
    const resolveByNonce = async (): Promise<Hex | undefined> => {
      const from = await blockAtOrBefore(pc.pub, sinceOf(row)).catch(() => 0n);
      const logs = await getEventsChunked(pc.pub, { address: req.checkout.token, abi: MOCK_USDC_ABI as unknown as Abi, eventName: "AuthorizationUsed", args: { authorizer: data.payer, nonce: data.authNonce as Hex }, fromBlock: from, maxRange: 200n, initialRange: 200n });
      return logs[0]?.transactionHash ?? undefined;
    };
    if (!/^0x[0-9a-fA-F]{64}$/.test(String(data.paymentTx ?? ""))) {
      const found = await resolveByNonce();
      if (!found) throw new Error(`HSP tx_signature ${String(data.paymentTx).slice(0, 24)} is not a tx hash and no AuthorizationUsed for the reserved nonce yet — retrying`);
      this.d.store.patch(row.checkoutHash, "SAFE", { paymentTx: found, hspTxSignature: data.paymentTx ?? null });
      data.paymentTx = found;
    }
    for (let n = 0; ; n++) {
      try {
        await verifyPaymentTx(pc.pub, { txHash: data.paymentTx as Hex, token: req.checkout.token, payer: data.payer, payTo: req.checkout.payTo, value: BigInt(String(data.amount)), nonce: data.authNonce as Hex, minConfirmations: pc.confirmations ?? 1 });
        break;
      } catch (e) {
        if (e instanceof PaymentMismatchError) {
          t("FAILED", { maybeSigned: true, stuck: true, failure: `own RPC check failed: ${e.message}` }, { evidence: "RPC check failed — not settled (fail closed)" });
          return true;
        }
        // transport error / receipt not visible yet on our RPC: retry with backoff; then stop (the sweep / boot retries)
        if (n >= 5) {
          // tx_signature named a tx our RPC never finds: resolve it from the reserved nonce once (C3), else retry later
          const found = await resolveByNonce().catch(() => undefined);
          if (found && found.toLowerCase() !== String(data.paymentTx).toLowerCase()) {
            this.d.store.patch(row.checkoutHash, "SAFE", { paymentTx: found, hspTxSignature: data.paymentTx ?? null });
            data.paymentTx = found;
            n = 0;
            continue;
          }
          throw new Error(`payment-chain RPC check unavailable: ${(e as Error).message}`);
        }
        await sleep(Math.min(8000, 500 * 2 ** n));
      }
    }
    t("SETTLING", {}, { rpcCheck: "Transfer + AuthorizationUsed verified on the payment chain", paymentChainId: Number(req.checkout.paymentChainId) });
    return true;
  }

  // ---------------------------------------------------------------- ANCHORING (step 16)
  private async stepAnchor(row: PaymentRow, req: PayRequest, t: (to: State, p?: Json, d?: Json) => PaymentRow): Promise<boolean> {
    const data = row.data as PaymentData;
    const hsp = data.rail === "hsp";
    let status = String(data.hspStatus ?? "");
    if (hsp && status !== "payment-safe" && status !== "payment-finalized") {
      // the receipt states an HSP status: never claim one HSP did not report (e.g. settled on RPC evidence after a FAILED)
      const q = await this.query(row.checkoutHash, data).catch(() => undefined);
      if (!q || !isSafeStatus(q.status)) throw new Error(`HSP has not reported payment-safe (last ${q?.status ?? status}); not anchoring yet`);
      status = q.status;
      this.d.store.patch(row.checkoutHash, "ANCHORING", { hspStatus: q.status });
    }
    const receipt: Receipt = {
      rail: hsp ? 0 : 1,
      reservationKey: data.reservationKey as Hex,
      mandateId: row.mandateId as Hex,
      checkoutHash: row.checkoutHash as Hex,
      paymentRequestIdHash: idHash(req.checkout.paymentRequestId),
      flowIdHash: hsp ? idHash(req.checkout.flowId) : ZERO_HASH,
      cartHash: data.cartHash as Hex,
      paymentHash: hsp ? (data.paymentHash as Hex) : ZERO_HASH,
      paymentChainId: req.checkout.paymentChainId,
      paymentTxHash: data.paymentTx as Hex,
      payer: data.payer,
      payTo: req.checkout.payTo,
      amount: BigInt(String(data.amount)),
      deliveryHash: (data.deliveryHash as Hex | undefined) ?? ZERO_HASH,
      hspStatus: hsp ? (status === "payment-finalized" ? HSP_STATUS_CODE["payment-finalized"] : HSP_STATUS_CODE["payment-safe"]) : 0,
      issuedAt: BigInt(Math.floor(Date.now() / 1000)),
    };
    const sellerSig = (data.sellerSig as Hex | undefined) ?? "0x";
    const receiptHash = hashReceipt(receiptDomain(this.d.hsk.chainId, this.d.hsk.receiptRegistry), receipt);
    this.d.store.patch(row.checkoutHash, "ANCHORING", ser({ receipt, receiptHash }) as Json);
    const out = await anchorTx(this.d.hsk, receipt, sellerSig);
    if (out.status !== "success") throw new Error(`anchor reverted (${out.txHash})`);
    t("RECEIPTED", { anchorTx: out.txHash, receiptHash, acknowledged: sellerSig !== "0x" }, { anchorTx: out.txHash, receiptHash, acknowledged: sellerSig !== "0x" });
    return true;
  }

  // ---------------------------------------------------------------- FAILED → cancel / wait / settle-after-all
  private async stepFailed(row: PaymentRow, t: (to: State, p?: Json, d?: Json) => PaymentRow): Promise<boolean> {
    const data = row.data as PaymentData;
    if (data.stuck) return false; // operator attention (RPC check failed after money may have moved)
    if (!data.maybeSigned && !data.signature) {
      t("RELEASING", { cancelTxHash: RELEASE_UNSIGNED }, { unsigned: true });
      return true;
    }
    const req = this.req(data);
    const pc = this.payChain(Number(req.checkout.paymentChainId));
    const used = await authorizationState(pc.pub, req.checkout.token, data.payer, data.authNonce as Hex);
    if (used) {
      // the authorization landed (late HSP broadcast, or a transfer we lost track of): verify and settle, never release
      const txh = (data.paymentTx as Hex | undefined) ?? (await findAuthorizationTx(pc.pub, req.checkout.token, data.payer, data.authNonce as Hex, sinceOf(row)));
      if (!txh) {
        t("FAILED", { stuck: true, failure: "authorization used (or cancelled) but no AuthorizationUsed log found" });
        return false;
      }
      t("SAFE", { paymentTx: txh }, { note: "authorization was used on-chain — settling instead of releasing" });
      return true;
    }
    const canCancel = !!(data.rail === "direct-hsk" ? this.d.hsk.writer : pc.writer);
    t(canCancel ? "CANCELLING" : "WAIT_VALID_BEFORE", {}, { note: canCancel ? "cancel the live authorization (cancelAuthorization)" : "no payment-chain gas key: wait for validBefore" });
    return true;
  }

  private async stepCancel(row: PaymentRow, t: (to: State, p?: Json, d?: Json) => PaymentRow): Promise<boolean> {
    const data = row.data as PaymentData;
    const req = this.req(data);
    const pc = this.payChain(Number(req.checkout.paymentChainId));
    const writer = data.rail === "direct-hsk" ? this.d.hsk.writer : pc.writer!;
    const { decodeTransferWithAuthorization } = await import("@chainpe/core");
    const token = tokenOfTypedData(decodeTransferWithAuthorization(data.typedData));
    const prior = (data.cancelTx as Hex | undefined) ?? (await findCancelTx(pc.pub, req.checkout.token, data.payer, data.authNonce as Hex, sinceOf(row)));
    if (prior) {
      // a cancel was already sent (restart after sending it): use it
      t("RELEASING", { cancelTx: prior, cancelTxHash: prior }, { cancelTx: prior, note: "existing cancelAuthorization found" });
      return true;
    }
    const cancel = buildCancelAuthorization({ token, authorizer: data.payer, nonce: data.authNonce as Hex });
    let sig: Hex;
    try {
      sig = await this.d.signer.signCancel(cancel, { reserveTxHash: data.reserveTx as Hex, reservationKey: data.reservationKey as Hex });
    } catch (e) {
      t("WAIT_VALID_BEFORE", { cancelError: (e as Error).message }, { note: "cancel signature unavailable → wait for validBefore", rule: e instanceof CosignRefusedError ? e.rule : undefined });
      return true;
    }
    const out = await cancelAuthorizationTx(writer, req.checkout.token, data.payer, data.authNonce as Hex, sig, (h) => void this.d.store.patch(row.checkoutHash, "CANCELLING", { cancelTx: h })).catch((e: unknown) => ({ status: "reverted" as const, txHash: undefined, error: (e as Error).message }));
    if (out.status === "success" && out.txHash) {
      t("RELEASING", { cancelTx: out.txHash, cancelTxHash: out.txHash }, { cancelTx: out.txHash, chainId: pc.chainId });
      return true;
    }
    // cancel failed: maybe the authorization landed in between → FAILED re-checks authorizationState
    const used = await authorizationState(pc.pub, req.checkout.token, data.payer, data.authNonce as Hex);
    if (used) {
      const txh = await findAuthorizationTx(pc.pub, req.checkout.token, data.payer, data.authNonce as Hex, sinceOf(row));
      if (txh) {
        t("SAFE", { paymentTx: txh }, { note: "authorization was used before the cancel" });
        return true;
      }
    }
    t("WAIT_VALID_BEFORE", { cancelError: "cancelAuthorization failed" });
    return true;
  }

  private async stepWaitValidBefore(row: PaymentRow, t: (to: State, p?: Json, d?: Json) => PaymentRow): Promise<boolean> {
    const data = row.data as PaymentData;
    const req = this.req(data);
    const pc = this.payChain(Number(req.checkout.paymentChainId));
    for (;;) {
      if (this.stopped) return false;
      if (await authorizationState(pc.pub, req.checkout.token, data.payer, data.authNonce as Hex)) {
        const txh = await findAuthorizationTx(pc.pub, req.checkout.token, data.payer, data.authNonce as Hex, sinceOf(row));
        if (txh) {
          t("SAFE", { paymentTx: txh }, { note: "authorization landed while waiting" });
          return true;
        }
      }
      // EIP-3009 enforces validBefore against the PAYMENT chain's block time (+ margin for clock skew)
      const now = await chainNow(pc.pub);
      if (now > BigInt(String(data.validBefore)) + 30n) {
        t("RELEASING", { cancelTxHash: ZERO_HASH }, { note: "validBefore passed (release path c)" });
        return true;
      }
      await sleep(Math.max(1000, this.cfg.pollMs));
    }
  }

  private async stepRelease(row: PaymentRow, t: (to: State, p?: Json, d?: Json) => PaymentRow): Promise<boolean> {
    const data = row.data as PaymentData;
    if ((data.maybeSigned || data.signature) && String(data.cancelTxHash ?? "") === ZERO_HASH) {
      // validBefore path: re-check right before releasing that the authorization did not land meanwhile
      const req = this.req(data);
      const pc = this.payChain(Number(req.checkout.paymentChainId));
      if (await authorizationState(pc.pub, req.checkout.token, data.payer, data.authNonce as Hex)) {
        const txh = await findAuthorizationTx(pc.pub, req.checkout.token, data.payer, data.authNonce as Hex, sinceOf(row));
        if (txh) {
          t("SAFE", { paymentTx: txh }, { note: "authorization landed just before release — settling instead" });
          return true;
        }
      }
    }
    const releaseHash = ((data.cancelTxHash as Hex | undefined) ?? RELEASE_UNSIGNED) as Hex;
    // ADR-007 D1: the RELEASE_UNSIGNED sentinel is sent only when no signature can exist (never requested, or the
    // co-signer answered with a definitive refusal). A maybe-signed reservation is released only with a real
    // cancelAuthorization tx hash or with 0 after validBefore. Fail closed: never send the sentinel otherwise.
    if (releaseHash.toLowerCase() === RELEASE_UNSIGNED.toLowerCase() && (data.maybeSigned || data.signature)) {
      throw new Error("refusing RELEASE_UNSIGNED for a reservation that may have been signed (ADR-007 D1)");
    }
    const out = await releaseTx(this.d.hsk, data.reservationKey as Hex, releaseHash);
    if (out.status !== "success") throw new Error(`release reverted (${out.txHash})`);
    this.setAttempt(row.checkoutHash, data, { active: false, state: "RELEASED" });
    // cancelled or never signed ⇒ no money moved ⇒ the held USDC is free again (a 0-hash release after validBefore keeps it: conservative)
    if (this.d.spend && releaseHash !== ZERO_HASH) this.d.spend.voidUsdc(String(data.authNonce), "released without payment");
    t("RELEASED", { releaseTx: out.txHash }, { releaseTx: out.txHash, cancelTxHash: data.cancelTxHash ?? RELEASE_UNSIGNED });
    return true;
  }

  // ================================================================ helpers
  private payChain(chainId: number): PaymentChain {
    const pc = chainId === this.d.hsk.chainId ? { chainId, pub: this.d.hsk.pub, writer: this.d.hsk.writer, ...(this.d.hsk.confirmations ? { confirmations: this.d.hsk.confirmations } : {}) } : this.d.paymentChains.get(chainId);
    if (!pc) throw new Error(`no RPC configured for payment chain ${chainId} (fail closed)`);
    return pc;
  }

  private async query(h: string, data: PaymentData): Promise<QueryPaymentOutput> {
    return this.hspCall(h, data, (c) => c.queryPayment({ flow_id: String(data.flowId) }));
  }

  /** One HSP call with a fresh client whose snapshot hook writes every raw result to the store first. */
  private async hspCall<T>(h: string, data: PaymentData, fn: (c: HspClient) => Promise<T>): Promise<T> {
    const c = this.d.hsp((tool, input, output, ok, mock) => {
      this.d.store.snapshot(h, tool, input, output, ok, mock);
      this.d.onHspResult?.({ checkoutHash: h, tool, input, output, ok, mockMarker: mock });
      if (mock && !data.mock) {
        data.mock = true;
        const cur = this.d.store.getPayment(h);
        if (cur) this.d.store.patch(h, cur.state, { mock: true, label: MOCK_LABEL });
      }
    });
    try {
      return await fn(c);
    } finally {
      await c.close();
    }
  }

  private armAckTimer(h: string): void {
    if (this.ackTimers.has(h)) return;
    const timer = setTimeout(() => {
      this.ackTimers.delete(h);
      const row = this.d.store.getPayment(h);
      if (row?.state !== "SETTLED") return;
      this.d.store.transition(h, "SETTLED", "ANCHORING", {}, { acknowledged: false, note: "no delivery evidence within the ack window → unacknowledged receipt" });
      this.kick(h);
    }, this.cfg.receiptAckTimeoutMs);
    timer.unref?.();
    this.ackTimers.set(h, timer);
  }

  private clearAckTimer(h: string): void {
    const t = this.ackTimers.get(h);
    if (t) clearTimeout(t);
    this.ackTimers.delete(h);
  }
}

/** Public view of a payment (GET /v1/payments/:checkoutHash). Never includes the signature or the raw mandate json. */
export function publicView(row: PaymentRow): Json {
  const d = row.data as PaymentData;
  const pick = (k: string) => (d[k] === undefined || d[k] === null ? undefined : d[k]);
  return ser({
    checkoutHash: row.checkoutHash, state: row.state, rail: row.rail, label: d.label, mock: d.mock, mandateId: row.mandateId, attempt: d.attempt,
    paymentRequestId: pick("paymentRequestId"), flowId: pick("flowId") || undefined, payer: d.payer, payTo: d.payTo, amount: pick("amount"),
    signer: { kind: d.signerKind, prevention: d.prevention }, reservationKey: pick("reservationKey"), authNonce: pick("authNonce"),
    reserveTx: pick("reserveTx"), paymentTx: pick("paymentTx"), settleTx: pick("settleTx"), cancelTx: pick("cancelTx"), releaseTx: pick("releaseTx"),
    anchorTx: pick("anchorTx"), receiptHash: pick("receiptHash"), receipt: pick("receipt"), acknowledged: pick("acknowledged"), hspStatus: pick("hspStatus"),
    attributionVerified: pick("attributionVerified"), disputed: pick("disputed"), disputeTx: pick("disputeTx"), reasonHash: pick("reasonHash"), refusal: pick("refusal"), cosignRefusal: pick("cosignRefusal"), failure: pick("failure"),
    approvalRequired: pick("approvalRequired"), quoteExpiresAt: pick("quoteExpiresAt"), updatedAt: row.updatedAt,
  }) as Json;
}

export type { Checkout, ClosedMandate, MandateView };
void hashDelivery;

/** Lower time bound for log scans about this payment: its record was created before any of its txs (−5 min clock margin). */
function sinceOf(row: { createdAt: string }): bigint {
  return BigInt(Math.floor(Date.parse(row.createdAt) / 1000)) - 300n;
}
