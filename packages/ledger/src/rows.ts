/**
 * /proof rows and header counters (DEMO-AND-SUBMISSION §4, Phase 4 §2 honesty rules). PURE.
 * One row per SETTLED reservation of a mandate guarded by our Guardian (+ its anchor, if any). Labels are recomputed by
 * `labelOf` (downgrade-only); `verified` starts false and only the 5-step verification flips it, per session.
 */
import { outsideSellerCounts, type ExternalRegistrationRow } from "./outside.js";
import { getAddress, type Address, type Hex } from "viem";
import { idHash } from "@chainpe/core";
import { isOurMandate, type HskIndex } from "./chain-index.js";
import { labelOf } from "./labels.js";
import type { Finding } from "./reconcile.js";
import type { AttackEvidence, CosignerRefusal, HspSummary, LedgerNetwork, PaymentRow } from "./types.js";

export function buildRows(net: LedgerNetwork, ix: HskIndex, hsp: Map<string, HspSummary>, extra: { paymentTxFrom?: Map<string, Address>; times?: Map<string, number>; sellerNames?: Map<string, string> } = {}): PaymentRow[] {
  const payerMode = new Map(net.payers.map((p) => [getAddress(p.address), p.mode]));
  const payerLabel = new Map(net.payers.filter((p) => typeof p.label === "string").map((p) => [getAddress(p.address), String(p.label).slice(0, 60)]));
  const anchorsByRes = new Map([...ix.anchors.values()].map((a) => [a.reservationKey.toLowerCase(), a]));
  // HSP summaries keyed by keccak(payment_request_id) — the receipt carries only the hash
  const hspByIdHash = new Map([...hsp.values()].map((s) => [idHash(s.paymentRequestId).toLowerCase(), s]));
  const rows: PaymentRow[] = [];
  for (const r of ix.reservations.values()) {
    if (r.status !== "Settled" || !r.paymentTxHash) continue;
    const m = ix.mandates.get(r.mandateId.toLowerCase());
    if (!m || !isOurMandate(m, net.guardians, net.principals)) continue;
    const a = anchorsByRes.get(r.reservationKey.toLowerCase());
    const rail: PaymentRow["rail"] = a ? (a.rail === 1 ? "direct-hsk" : "hsp") : m.paymentChainId === net.hsk.chainId ? "direct-hsk" : "hsp";
    const summary = a && rail === "hsp" ? hspByIdHash.get(a.paymentRequestIdHash.toLowerCase()) : undefined;
    const from = extra.paymentTxFrom?.get(r.paymentTxHash.toLowerCase());
    const l = labelOf({ network: net.name, rail, ...(summary ? { hsp: summary } : {}), ...(from ? { paymentTxFrom: from } : {}), mockRelayers: net.mockRelayers, verified: false });
    const t = extra.times?.get(r.reserveTx.toLowerCase());
    const name = extra.sellerNames?.get(r.payeeAgentId.toString());
    rows.push({
      network: net.name, reservationKey: r.reservationKey, mandateId: r.mandateId, checkoutHash: r.checkoutHash, rail, sellerAgentId: r.payeeAgentId.toString(),
      ...(name ? { sellerName: name } : {}), payer: m.payer, payTo: r.payTo, amount: r.amount.toString(), paymentChainId: m.paymentChainId, paymentTxHash: r.paymentTxHash,
      reserveTx: r.reserveTx, ...(r.settleTx ? { settleTx: r.settleTx } : {}), ...(a ? { anchorTx: a.anchorTx, receiptHash: a.receiptHash, acknowledged: a.acknowledged, disputed: a.disputed } : {}),
      ...(t !== undefined ? { time: t } : {}), ...(summary ? { hsp: summary } : {}), ...(from ? { paymentTxFrom: from } : {}),
      signerMode: payerMode.get(m.payer) ?? "unknown", ...(payerLabel.get(m.payer) ? { signerLabel: payerLabel.get(m.payer)! } : {}), label: l.label, countsAs: l.countsAs, verified: false,
    });
  }
  return rows.sort((x, y) => (y.time ?? 0) - (x.time ?? 0) || y.reserveTx.localeCompare(x.reserveTx));
}

export interface Counters {
  /** HSP payments by payment network — ONLY rows whose label is "HSP" (live, verified this session). Never mock. */
  hspPaymentsByNetwork: Record<string, number>;
  hspPayments: number;
  directHsk: number;
  /** P1-2 (ADR-020 D4): bound open-registry sellers whose wallet is not ours and not our self-test (outsideSellerCounts) */
  outsideSellers: number;
  selfTestSellers: number;
  attacksRefused: number;
  cosignerRefusals: number;
  violations: number;
  /** separate, hidden by default in production builds */
  mockRehearsal: number;
  rows: number;
}

export function countersOf(p: { rows: PaymentRow[]; findings: Finding[]; refusals: CosignerRefusal[]; attacks: AttackEvidence[]; registry: ExternalRegistrationRow[]; ourAddresses: string[]; chainName: (id: number) => string }): Counters {
  const live = p.rows.filter((r) => r.countsAs === "hsp-live" && r.verified === true);
  const byNet: Record<string, number> = {};
  for (const r of live) byNet[p.chainName(r.paymentChainId)] = (byNet[p.chainName(r.paymentChainId)] ?? 0) + 1;
  const outside = outsideSellerCounts(p.registry, p.ourAddresses);
  return {
    hspPaymentsByNetwork: byNet, hspPayments: live.length,
    directHsk: p.rows.filter((r) => r.countsAs === "direct" && r.verified === true).length, // ADR-012: verified only
    outsideSellers: outside.outside,
    selfTestSellers: outside.selfTest,
    attacksRefused: new Set(p.attacks.filter((a) => a.passed).map((a) => a.id)).size,
    cosignerRefusals: p.refusals.length,
    violations: p.findings.filter((f) => f.kind === "VIOLATION").length,
    mockRehearsal: p.rows.filter((r) => r.countsAs === "hsp-mock" || r.countsAs === "rehearsal").length,
    rows: p.rows.length,
  };
}

/** Co-signer refusal feed merged into the ledger timeline: each refusal links to its (unsigned) session and to the
 *  presence / absence of a reservation for (from, nonce) on HSK. */
export interface RefusalTimelineItem {
  at: string;
  sessionId: string;
  rule: string;
  kind: string;
  from?: string;
  nonce?: string;
  detail?: string;
  /** "no reservation on HSK" is checked against the index (NO_RESERVATION must have none) */
  reservation: { exists: boolean; reservationKey?: Hex; status?: string };
  signature: "none (refused before the final round)";
}

export function mergeRefusals(refusals: CosignerRefusal[], ix: HskIndex): RefusalTimelineItem[] {
  const byNonce = new Map<string, { key: Hex; status: string; payer?: Address }>();
  for (const r of ix.reservations.values()) {
    const m = ix.mandates.get(r.mandateId.toLowerCase());
    byNonce.set(`${(m?.payer ?? "").toLowerCase()}:${r.authNonce.toLowerCase()}`, { key: r.reservationKey, status: r.status, ...(m ? { payer: m.payer } : {}) });
  }
  return refusals.map((x) => {
    const hit = x.from && x.nonce ? byNonce.get(`${x.from.toLowerCase()}:${x.nonce.toLowerCase()}`) : undefined;
    return {
      at: x.at, sessionId: x.sessionId, rule: x.rule, kind: x.kind, ...(x.from ? { from: x.from } : {}), ...(x.nonce ? { nonce: x.nonce } : {}), ...(x.detail !== undefined ? { detail: String(x.detail) } : {}),
      reservation: hit ? { exists: true, reservationKey: hit.key, status: hit.status } : { exists: false }, signature: "none (refused before the final round)" as const,
    };
  }).sort((a, b) => b.at.localeCompare(a.at));
}

/** Re-labels a row from THIS session's 5-step result (downgrade-only `labelOf`; shared by the browser and the cron). */
export function applyVerification(net: LedgerNetwork, r: PaymentRow, v: { ok: boolean; facts: { paymentTxFrom?: Address; hspStatus?: number; cartHash?: Hex; paymentHash?: Hex; disputed?: boolean; acknowledged?: boolean } }): PaymentRow {
  // ADR-015 a-M2: a sender already known for this payment (a mock relayer!) is kept when step 4 did not get that far.
  // A KNOWN mock relayer from either source downgrades; the verified sender is what can count for "live".
  const known = r.paymentTxFrom && net.mockRelayers.some((m) => getAddress(m) === getAddress(r.paymentTxFrom!)) ? r.paymentTxFrom : undefined;
  const from = known ?? v.facts.paymentTxFrom;
  const l = labelOf({
    network: net.name, rail: r.rail, ...(r.hsp ? { hsp: r.hsp } : {}), ...(from ? { paymentTxFrom: from } : {}), mockRelayers: net.mockRelayers,
    ...(v.facts.hspStatus !== undefined && v.facts.cartHash && v.facts.paymentHash ? { anchored: { hspStatus: v.facts.hspStatus, cartHash: v.facts.cartHash, paymentHash: v.facts.paymentHash } } : {}),
    verified: v.ok,
  });
  return { ...r, label: l.label, countsAs: l.countsAs, verified: v.ok, ...(v.facts.paymentTxFrom ? { paymentTxFrom: v.facts.paymentTxFrom } : {}), ...(v.facts.disputed !== undefined ? { disputed: v.facts.disputed } : {}) };
}
