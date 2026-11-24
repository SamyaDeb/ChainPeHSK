/**
 * Reconciliation (PAYMENT-LIFECYCLE §2 step 18, §5 "Detection"; Phase 4 §3.2; ADR-011). PURE: the caller supplies what it
 * read from chain, so the browser (/proof) and the node cron run the same code.
 *
 * Every token Transfer FROM a watched payer wallet must be the `paymentTxHash` of a Settled reservation:
 *   OK             settled reservation, same payTo and amount
 *   VIOLATION      no reservation at all (a payment made outside the Guardian — e.g. a single-key payer signing alone)
 *   PENDING_SETTLE the transfer used the authNonce of a still-Reserved reservation and is younger than the grace window
 *                  (an honest payment between "landed on the payment chain" and "settle on HSK" — ADR-011 risk 1)
 *   INCONSISTENT   a reservation exists but disagrees with the chain:
 *                    - settled amount / payTo ≠ the transfer;
 *                    - a payment landed for a RELEASED reservation (ADR-004 #7);
 *                    - a RELEASE_UNSIGNED reservation whose nonce was used;
 *                    - a release citing a cancel that never happened;
 *                    - a payment that landed for a reservation still not settled after the grace window
 *   STALE          Reserved past validBefore, never settled or released
 * Each finding carries evidence tx links (chainId + tx).
 */
import { getAddress, type Address, type Hex } from "viem";
import { RELEASE_UNSIGNED } from "@chainpe/core";
import type { Evidence } from "./types.js";

export interface PayerTransfer {
  chainId: number;
  txHash: Hex;
  token: Address;
  from: Address;
  to: Address;
  value: bigint;
  blockNumber?: bigint;
  /** log index within the tx (two identical transfers in one tx are two payments — ADR-012 D2) */
  logIndex?: number;
  /** when this process first saw the transfer (ms) — for the PENDING_SETTLE grace window */
  seenAtMs?: number;
}

export interface ReservationRecord {
  reservationKey: Hex;
  checkoutHash: Hex;
  mandateId: Hex;
  payer: Address;
  paymentChainId: number;
  authNonce: Hex;
  /** 1 Reserved, 2 Settled, 3 Released */
  status: number;
  validBefore: bigint;
  paymentTxHash: Hex;
  cancelTxHash: Hex;
  amount: bigint;
  payTo: Address;
  /** HSK tx hashes, for evidence links */
  reserveTx?: Hex;
  settleTx?: Hex;
  releaseTx?: Hex;
}

export type FindingKind = "OK" | "VIOLATION" | "PENDING_SETTLE" | "STALE" | "INCONSISTENT";

export interface Finding {
  kind: FindingKind;
  chainId: number;
  txHash?: Hex;
  reservationKey?: Hex;
  payer?: Address;
  message: string;
  evidence: Evidence[];
}

export interface Authorization {
  chainId: number;
  payer: Address;
  nonce: Hex;
  txHash: Hex;
}

export interface ReconcileInput {
  transfers: PayerTransfer[];
  reservations: ReservationRecord[];
  payers: Address[];
  /** (payer, nonce) pairs seen in AuthorizationUsed logs on the payment chains. */
  usedAuthorizations?: Authorization[];
  /** (payer, nonce) pairs seen in AuthorizationCanceled logs; when given, a release citing a cancel that never happened is INCONSISTENT. */
  canceledAuthorizations?: Authorization[];
  /** Current timestamp of the HSK chain (for STALE). */
  now: bigint;
  /** HSK chain id (evidence links for reservation txs) */
  hskChainId?: number;
  /** wall clock (ms) and grace window for PENDING_SETTLE (default 120 s) */
  nowMs?: number;
  graceMs?: number;
}

const k = (chainId: number, tx: string) => `${chainId}:${tx.toLowerCase()}`;
const nk = (chainId: number, payer: string, nonce: string) => `${chainId}:${getAddress(payer)}:${nonce.toLowerCase()}`;
const isZero = (h: string) => /^0x0{64}$/i.test(h);
export const DEFAULT_SETTLE_GRACE_MS = 120_000;

export function reconcile(i: ReconcileInput): Finding[] {
  const payers = new Set(i.payers.map((p) => getAddress(p)));
  const hsk = i.hskChainId ?? 0;
  const resEv = (r: ReservationRecord): Evidence[] => [
    ...(r.reserveTx ? [{ chainId: hsk, tx: r.reserveTx, what: "reserve" }] : []),
    ...(r.settleTx ? [{ chainId: hsk, tx: r.settleTx, what: "settle" }] : []),
    ...(r.releaseTx ? [{ chainId: hsk, tx: r.releaseTx, what: "release" }] : []),
  ];
  const settled = new Map<string, ReservationRecord>();
  for (const r of i.reservations) if (r.status === 2) settled.set(k(r.paymentChainId, r.paymentTxHash), r);
  const byNonce = new Map<string, ReservationRecord>();
  for (const r of i.reservations) byNonce.set(nk(r.paymentChainId, r.payer, r.authNonce), r);
  // AuthorizationUsed per tx: which nonce a transfer consumed
  const usedInTx = new Map<string, Authorization>();
  for (const u of i.usedAuthorizations ?? []) usedInTx.set(`${k(u.chainId, u.txHash)}:${getAddress(u.payer)}`, u);
  const nowMs = i.nowMs ?? Date.now();
  const grace = i.graceMs ?? DEFAULT_SETTLE_GRACE_MS;
  const reported = new Set<string>(); // reservationKeys already reported INCONSISTENT via their transfer
  const consumed = new Set<string>(); // settled reservations already matched to a transfer

  const out: Finding[] = [];
  for (const t of i.transfers) {
    const from = getAddress(t.from);
    if (!payers.has(from)) continue;
    const pay: Evidence = { chainId: t.chainId, tx: t.txHash, what: "payment transfer" };
    // ADR-012 D3: the settled reservation must be THIS payer's, and it can account for one transfer only
    const cand0 = settled.get(k(t.chainId, t.txHash));
    const r = cand0 && getAddress(cand0.payer) === from && !consumed.has(cand0.reservationKey) ? cand0 : undefined;
    if (r) consumed.add(r.reservationKey);
    if (r) {
      if (getAddress(r.payTo) !== getAddress(t.to) || r.amount !== t.value) {
        reported.add(r.reservationKey);
        out.push({ kind: "INCONSISTENT", chainId: t.chainId, txHash: t.txHash, reservationKey: r.reservationKey, payer: from, evidence: [pay, ...resEv(r)], message: `payment ${t.txHash} differs from its settled reservation (${r.amount} → ${r.payTo} reserved; ${t.value} → ${t.to} paid) → INCONSISTENT` });
      } else {
        out.push({ kind: "OK", chainId: t.chainId, txHash: t.txHash, reservationKey: r.reservationKey, payer: from, evidence: [pay, ...resEv(r)], message: `payment ${t.txHash} matches settled reservation ${r.reservationKey}` });
      }
      continue;
    }
    // not the paymentTxHash of any settled reservation: did it consume the nonce of one of our reservations?
    const used = usedInTx.get(`${k(t.chainId, t.txHash)}:${from}`);
    const cand = used ? byNonce.get(nk(t.chainId, from, used.nonce)) : undefined;
    if (cand && cand.status === 1) {
      const age = t.seenAtMs !== undefined ? nowMs - t.seenAtMs : 0;
      if (age <= grace && getAddress(cand.payTo) === getAddress(t.to) && t.value <= cand.amount) {
        out.push({ kind: "PENDING_SETTLE", chainId: t.chainId, txHash: t.txHash, reservationKey: cand.reservationKey, payer: from, evidence: [pay, ...resEv(cand)], message: `payment ${t.txHash} used the nonce of Reserved ${cand.reservationKey} — waiting for settle on HSK` });
      } else {
        reported.add(cand.reservationKey);
        out.push({ kind: "INCONSISTENT", chainId: t.chainId, txHash: t.txHash, reservationKey: cand.reservationKey, payer: from, evidence: [pay, ...resEv(cand)], message: `payment ${t.txHash} landed for reservation ${cand.reservationKey}, which is still not settled${age > grace ? ` after ${Math.round(age / 1000)} s` : " (payee/amount differ)"} → INCONSISTENT` });
      }
      continue;
    }
    if (cand && cand.status === 3) {
      reported.add(cand.reservationKey);
      out.push({ kind: "INCONSISTENT", chainId: t.chainId, txHash: t.txHash, reservationKey: cand.reservationKey, payer: from, evidence: [pay, ...resEv(cand)], message: `payment ${t.txHash} landed for RELEASED reservation ${cand.reservationKey} (ADR-004 #7) → INCONSISTENT` });
      continue;
    }
    if (cand && cand.status === 2) {
      // settled with ANOTHER paymentTxHash, yet this tx consumed its nonce
      reported.add(cand.reservationKey);
      out.push({ kind: "INCONSISTENT", chainId: t.chainId, txHash: t.txHash, reservationKey: cand.reservationKey, payer: from, evidence: [pay, ...resEv(cand)], message: `payment ${t.txHash} consumed the nonce of ${cand.reservationKey}, which was settled with ${cand.paymentTxHash} → INCONSISTENT` });
      continue;
    }
    out.push({ kind: "VIOLATION", chainId: t.chainId, txHash: t.txHash, payer: from, evidence: [pay], message: `Payment ${t.txHash} has no reservation on HSK → VIOLATION (${t.value} from ${from} to ${t.to})` });
  }

  const usedByNonce = new Map((i.usedAuthorizations ?? []).map((u) => [nk(u.chainId, u.payer, u.nonce), u]));
  for (const r of i.reservations) {
    if (r.status === 1 && i.now > r.validBefore) {
      out.push({ kind: "STALE", chainId: r.paymentChainId, reservationKey: r.reservationKey, payer: r.payer, evidence: resEv(r), message: `reservation ${r.reservationKey} is Reserved past validBefore → STALE` });
    }
    if (r.status === 3 && !reported.has(r.reservationKey)) {
      const u = usedByNonce.get(nk(r.paymentChainId, r.payer, r.authNonce));
      if (u) {
        const why = r.cancelTxHash.toLowerCase() === RELEASE_UNSIGNED.toLowerCase() ? "released as never-signed" : "released";
        out.push({ kind: "INCONSISTENT", chainId: r.paymentChainId, reservationKey: r.reservationKey, txHash: u.txHash, payer: r.payer, evidence: [{ chainId: u.chainId, tx: u.txHash, what: "authorization used" }, ...resEv(r)], message: `reservation ${r.reservationKey} was ${why}, but its authorization was used in ${u.txHash} → INCONSISTENT` });
      } else if (i.canceledAuthorizations && r.cancelTxHash.toLowerCase() !== RELEASE_UNSIGNED.toLowerCase() && !isZero(r.cancelTxHash)) {
        const c = i.canceledAuthorizations.find((x) => x.chainId === r.paymentChainId && getAddress(x.payer) === getAddress(r.payer) && x.nonce.toLowerCase() === r.authNonce.toLowerCase());
        if (!c || c.txHash.toLowerCase() !== r.cancelTxHash.toLowerCase()) {
          out.push({ kind: "INCONSISTENT", chainId: r.paymentChainId, reservationKey: r.reservationKey, payer: r.payer, evidence: resEv(r), message: `reservation ${r.reservationKey} was released citing cancel ${r.cancelTxHash}, but no such cancelAuthorization exists → INCONSISTENT` });
        }
      }
    }
  }
  return out;
}

export function countFindings(f: Finding[]): Record<FindingKind, number> {
  const c: Record<FindingKind, number> = { OK: 0, VIOLATION: 0, PENDING_SETTLE: 0, STALE: 0, INCONSISTENT: 0 };
  for (const x of f) c[x.kind]++;
  return c;
}
