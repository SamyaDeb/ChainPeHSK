/**
 * Reservation Co-signer rule gate — DATA-FORMATS §11, all 9 rules, from a real MandateRegistry.reservationOf read
 * (ADR-001 "Must fix in Phase 2"). The co-signer trusts nothing from the Guardian except the raw typed data: it decodes
 * it itself, computes the digest itself, and reads HSK through its OWN RPC after the reserve tx has ≥ minConfirmations.
 *
 * Two kinds of request:
 *  - "transfer": EIP-3009 TransferWithAuthorization — rules 1–9.
 *  - "cancel":   EIP-3009 CancelAuthorization (ADR-005 D8) — rules 1, 2, 3, 4, 6, 8 (own set), 9. A cancel can never move
 *                funds, so rules 5/7 do not apply; it is still bound to an existing Reserved reservation on the same
 *                chain/token, so the co-signer only cancels nonces the registry knows.
 */
import { getAddress, isAddressEqual, type Address, type Hex } from "viem";
import { decodeCancelAuthorization, decodeTransferWithAuthorization, normalizeChainId } from "@chainpe/core";

export const REFUSAL_RULES = [
  "MALFORMED", "NOT_MY_KEY", "NO_RESERVATION", "STATUS", "PAYTO", "AMOUNT", "VALIDITY", "CHAIN_TOKEN", "REVOKED", "REPLAY", "DIGEST",
  "UNSETTLED_RELEASE", "PRINCIPAL",
] as const;
export type RefusalRule = (typeof REFUSAL_RULES)[number];

export type RequestKind = "transfer" | "cancel";

/** Public refusal record (DATA-FORMATS §11). Contains no secrets: only fields of the (public) typed data. */
export interface Refusal {
  at: string;
  sessionId: string;
  kind: RequestKind;
  rule: RefusalRule;
  from: string | null;
  to: string | null;
  value: string | null;
  nonce: string | null;
  chainId: number | null;
  detail?: string;
}

/** ResStatus in MandateRegistry: 0 None, 1 Reserved, 2 Settled, 3 Released. */
export const RES_STATUS = { None: 0, Reserved: 1, Settled: 2, Released: 3 } as const;

export interface ReservationView {
  key: Hex;
  status: number;
  payTo: Address;
  amount: bigint;
  validBefore: bigint;
  paymentChainId: bigint;
  token: Address;
  mandateRevoked: boolean;
  mandateValidUntil: bigint;
  /** the mandate's principal (rule 11, ADR-008: anyone can register a mandate NAMING our payer) */
  principal: Address;
  /** HSK block timestamp the view was read at (rule 7 uses chain time, not the co-signer's clock). */
  blockTimestamp: bigint;
}

export class ReaderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReaderError";
  }
}

export interface ReservationReader {
  /**
   * Resolves once `txHash` is a successful MandateRegistry tx carrying a `Reserved` event for `authNonce`, with
   * ≥ minConfirmations on EVERY configured RPC; returns that event's reservationKey and the confirmed block height.
   * Throws ReaderError otherwise (ADR-006: the confirmation is tied to THIS reservation, not to any tx).
   */
  awaitConfirmed(txHash: Hex, minConfirmations: number, timeoutMs: number, expect: { authNonce: Hex }): Promise<{ reservationKey: Hex; confirmedBlock: bigint }>;
  /** Reservation view at `atBlock` (default latest). */
  reservationOf(payer: Address, authNonce: Hex, atBlock?: bigint): Promise<ReservationView>;
  /** EIP-3009 outcome of (payer, nonce) on the token's chain, and that chain's current time (rule 10). */
  /** `sinceTs` bounds the log scan (public RPCs cap getLogs ranges; ADR-007): the co-sign time of that transfer. */
  authorizationOutcome(chainId: number, token: Address, payer: Address, nonce: Hex, sinceTs?: bigint): Promise<{ outcome: "used" | "canceled" | "none"; now: bigint }>;
  /** boot check: each RPC reports the chain it is configured for (optional for test readers) */
  assertChains?(): Promise<void>;
}

/** A transfer this co-signer co-signed, kept open until its budget accounting is closed (rule 10, ADR-006). */
export interface CosignedTransfer {
  from: Address;
  nonce: Hex;
  reservationKey: Hex;
  paymentChainId: number;
  token: Address;
  validBefore: string;
  /** when it was co-signed (bounds rule 10's log scan) */
  at?: string;
}

export interface CosignLedger {
  open(): CosignedTransfer[];
  close(nonce: Hex, reason: string): void;
}

export interface ReplaySet {
  has(key: string): boolean;
}

export const replayKey = (kind: RequestKind, from: string, nonce: string) => `${kind}:${from.toLowerCase()}:${nonce.toLowerCase()}`;

export interface RuleInput {
  sessionId: string;
  kind: RequestKind;
  typedData: unknown;
  claimedDigest: unknown;
  reserveTxHash?: unknown;
  myAddress: Address;
  reader: ReservationReader;
  signed: ReplaySet;
  inFlight: ReplaySet;
  minConfirmations: number;
  confirmTimeoutMs: number;
  /** Rule 10 (transfer only). Without it the rule is skipped (unit tests of rules 1–9). */
  ledger?: CosignLedger;
  /**
   * Rule 11 (ADR-008, pre-deploy audit HIGH-1): principals whose mandates may spend from our payer. Required; an empty
   * list refuses everything (fail closed).
   */
  allowedPrincipals: readonly Address[];
}

export type GateResult =
  | { ok: true; digest: Hex; replayKey: string; from: Address; nonce: Hex; rulesPassed: number; cosigned?: CosignedTransfer }
  | { ok: false; refusal: Refusal };

const str = (v: unknown): string | null => (typeof v === "string" ? v : typeof v === "number" || typeof v === "bigint" ? String(v) : null);

const transferKind = (k: RequestKind) => k === "transfer";

export async function checkRules(i: RuleInput): Promise<GateResult> {
  const td = (i.typedData && typeof i.typedData === "object" ? i.typedData : {}) as { domain?: { chainId?: unknown }; message?: Record<string, unknown> };
  const m = td.message ?? {};
  let chainId: number | null = null;
  try {
    chainId = normalizeChainId(td.domain?.chainId);
  } catch {
    /* reported as MALFORMED below */
  }
  const refuse = (rule: RefusalRule, detail?: string): GateResult => ({
    ok: false,
    refusal: {
      at: new Date().toISOString(),
      sessionId: i.sessionId,
      kind: i.kind,
      rule,
      from: str(m.from ?? m.authorizer),
      to: str(m.to),
      value: str(m.value),
      nonce: str(m.nonce),
      chainId,
      ...(detail ? { detail: detail.slice(0, 300) } : {}),
    },
  });

  // Rule 1 — primaryType + strict domain/types; digest computed HERE (rule 9 uses it).
  let from: Address, nonce: Hex, digest: Hex, domain: { chainId: number; verifyingContract: Address };
  let transfer: ReturnType<typeof decodeTransferWithAuthorization> | undefined;
  try {
    if (i.kind === "transfer") {
      transfer = decodeTransferWithAuthorization(i.typedData);
      ({ from, nonce, digest, domain } = transfer);
    } else if (i.kind === "cancel") {
      const c = decodeCancelAuthorization(i.typedData);
      ({ authorizer: from, nonce, digest, domain } = c);
    } else return refuse("MALFORMED", "unknown request kind");
  } catch (e) {
    return refuse("MALFORMED", (e as Error).message);
  }

  // Rule 2 — the payer is the MPC address this co-signer holds share B for.
  if (!isAddressEqual(from, i.myAddress)) return refuse("NOT_MY_KEY");

  // Rule 3 — reservationOf(from, nonce) on OUR RPC, after reserveTxHash has ≥ minConfirmations.
  if (typeof i.reserveTxHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(i.reserveTxHash)) return refuse("NO_RESERVATION", "missing reserveTxHash");
  let r: ReservationView;
  try {
    const conf = await i.reader.awaitConfirmed(i.reserveTxHash as Hex, i.minConfirmations, i.confirmTimeoutMs, { authNonce: nonce });
    r = await i.reader.reservationOf(from, nonce, conf.confirmedBlock);
    if (!/^0x0{64}$/.test(r.key) && r.key.toLowerCase() !== conf.reservationKey.toLowerCase()) return refuse("NO_RESERVATION", "reserveTxHash is not this reservation's reserve tx");
  } catch (e) {
    // Never publish raw RPC errors: they can carry the RPC URL (and an API key in it). ReaderError messages are ours.
    return refuse("NO_RESERVATION", `fail closed: ${e instanceof ReaderError ? e.message : "rpc_error"}`);
  }
  if (/^0x0{64}$/.test(r.key)) return refuse("NO_RESERVATION");

  // ADR-009 A4: existence + key binding come from the CONFIRMED height; status / revocation / validity must ALSO hold at
  // `latest` (a release or revoke in the last blocks must not be co-signed against a stale view).
  if (transferKind(i.kind)) {
    let now: ReservationView;
    try {
      now = await i.reader.reservationOf(from, nonce);
    } catch (e) {
      return refuse("NO_RESERVATION", `fail closed: ${e instanceof ReaderError ? e.message : "rpc_error"}`);
    }
    if (now.key.toLowerCase() !== r.key.toLowerCase()) return refuse("NO_RESERVATION", "reservation differs at latest");
    if (now.status !== RES_STATUS.Reserved) return refuse("STATUS", `status ${now.status} at latest`);
    if (now.mandateRevoked) return refuse("REVOKED", "revoked at latest");
    if (now.blockTimestamp > now.mandateValidUntil) return refuse("REVOKED", "mandate expired");
  }

  // Rule 11 — the reservation's mandate was signed by a principal we serve. Without this, anyone could register a
  // mandate naming our payer (the payer never consents on-chain) and a compromised Guardian could spend through it.
  if (!i.allowedPrincipals.some((p) => isAddressEqual(p, r.principal))) return refuse("PRINCIPAL", `mandate principal ${r.principal} is not allowed`);

  // Rule 4 — still Reserved (not Settled / Released).
  if (r.status !== RES_STATUS.Reserved) return refuse("STATUS", `status ${r.status}`);

  // Rule 5 — exact payee, amount bound, identical validBefore (transfer only).
  if (transfer) {
    if (!isAddressEqual(transfer.to, r.payTo)) return refuse("PAYTO");
    if (transfer.value > r.amount) return refuse("AMOUNT", `value ${transfer.value} > reserved ${r.amount}`);
    if (transfer.validBefore !== r.validBefore) return refuse("VALIDITY", "validBefore differs from the reservation");
  }

  // Rule 6 — domain chain/token == the mandate's payment chain/token.
  if (BigInt(domain.chainId) !== r.paymentChainId || !isAddressEqual(domain.verifyingContract, getAddress(r.token))) {
    return refuse("CHAIN_TOKEN", `domain ${domain.chainId}/${domain.verifyingContract} vs mandate ${r.paymentChainId}/${r.token}`);
  }

  // Rule 7 — mandate not revoked and within validity, by HSK chain time (transfer only).
  if (transfer) {
    if (r.mandateRevoked) return refuse("REVOKED");
    if (r.blockTimestamp > r.mandateValidUntil) return refuse("REVOKED", "mandate expired");
  }

  // Rule 10 (ADR-006) — no co-signed transfer may be left outside the budget: every earlier transfer this co-signer
  // signed whose reservation is now RELEASED must be provably dead on its payment chain (cancelled, or past validBefore).
  // Otherwise a compromised Guardian could co-sign, release (any non-zero cancel hash is accepted on-chain), re-reserve and
  // collect live authorizations beyond the budget. Honest flows always cancel before releasing a signed reservation.
  if (transfer && i.ledger) {
    try {
      for (const t of i.ledger.open()) {
        if (t.nonce.toLowerCase() === nonce.toLowerCase()) continue;
        const v = await i.reader.reservationOf(t.from, t.nonce);
        if (v.status === RES_STATUS.Settled) {
          i.ledger.close(t.nonce, "settled");
          continue;
        }
        if (v.status !== RES_STATUS.Released) continue; // still Reserved → still counted in the mandate's reserved budget
        const a = await i.reader.authorizationOutcome(t.paymentChainId, t.token, t.from, t.nonce, t.at ? BigInt(Math.floor(Date.parse(t.at) / 1000)) - 300n : undefined);
        if (a.outcome === "canceled") i.ledger.close(t.nonce, "released after cancel");
        else if (a.outcome === "used") return refuse("UNSETTLED_RELEASE", `co-signed authorization ${t.nonce} was used after its reservation was released`);
        else if (a.now >= BigInt(t.validBefore)) i.ledger.close(t.nonce, "released after validBefore");
        else return refuse("UNSETTLED_RELEASE", `co-signed authorization ${t.nonce} is still live but its reservation was released`);
      }
    } catch (e) {
      return refuse("UNSETTLED_RELEASE", `fail closed: ${e instanceof ReaderError ? e.message : "rpc_error"}`);
    }
  }

  // Rule 8 — at most once per (kind, from, nonce): persisted set + in-flight guard.
  const key = replayKey(i.kind, from, nonce);
  if (i.signed.has(key) || i.inFlight.has(key)) return refuse("REPLAY");

  // Rule 9 — the Guardian's claimed digest must equal OUR hashTypedData (we never sign a digest we were handed).
  if (typeof i.claimedDigest !== "string" || i.claimedDigest.toLowerCase() !== digest.toLowerCase()) {
    return refuse("DIGEST", "claimedDigest != hashTypedData(typedData)");
  }
  const cosigned: CosignedTransfer | undefined = transfer
    ? { from, nonce, reservationKey: r.key, paymentChainId: domain.chainId, token: domain.verifyingContract, validBefore: transfer.validBefore.toString(), at: new Date().toISOString() }
    : undefined;
  return { ok: true, digest, replayKey: key, from, nonce, rulesPassed: transfer ? (i.ledger ? 11 : 10) : 8, ...(cosigned ? { cosigned } : {}) };
}
