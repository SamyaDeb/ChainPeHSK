/**
 * Accountability Card (DATA-FORMATS §12, PRD P0-14) — one per payment. PURE: a function of ledger records (the chain event
 * index), this session's 5-step verification, the reserve tx calldata facts, the network config, our HSP status snapshot
 * summary and the co-signer's public approval record. No I/O, no clock, no LLM.
 *
 * Every field records its PROVENANCE (`card.provenance["paid.tx"]` …):
 *   "chain-verified" — checked by verification step n in THIS session (step + block + RPC host)
 *   "chain"          — read from chain events / calldata by this page or the cron, not re-checked by a step
 *   "config"         — the network configuration shipped with the build (network.json, pinned by hash — ADR-012 B4)
 *   "records"        — our own records (HSP status snapshot store, the co-signer's approval feed, a published reason file):
 *                      shown as "from our records (not verified in this browser)"
 * Labels only DOWNGRADE (ADR-011 D7): a missing or failed verification turns "chain-verified" into "chain"; a mock row is
 * "HSP mock" everywhere, including `paid.hsp.label` and the liability line.
 *
 * ADR-014 D1: "co-signed (chain-proven)" needs the payer to be our MPC payer (config) AND step 4 to have verified the
 * EIP-3009 transfer from it bound to the reserved nonce (such a signature cannot exist without the co-signer's share).
 * `rulesPassed` comes ONLY from a co-signer approval record whose (from, nonce, reservationKey) equal the verified payment;
 * otherwise it is null ("unknown"). The feed never sets or upgrades the co-signed status.
 *
 * The liability line is built from FIXED template fragments keyed by (rail, label, approval, acknowledged, disputed,
 * verified). Only validated hex, integers and decimal amounts enter it — never an on-chain or registration string.
 */
import { getAddress, type Address, type Hex } from "viem";
import { LABEL } from "./labels.js";
import type { AnchorRecord, MandateRecord, NetworkName, PaymentRow, ReservationIndexRecord } from "./types.js";
import type { VerifyResult } from "./verify.js";

export type Source = "chain-verified" | "chain" | "config" | "records";
export interface Provenance {
  source: Source;
  /** verification step that checked it (chain-verified only) */
  step?: number;
  block?: string;
  rpcHost?: string;
  note?: string;
}

export const RECORDS_NOTE = "from our records (not verified in this browser)";

/** The public-safe co-signer approval record (packages/cosigner ApprovalRecord; ADR-014 D1). */
export interface CosignApproval {
  at: string;
  kind: string;
  from: string;
  nonce: string;
  reservationKey: string | null;
  rulesPassed: number;
  rulesetVersion?: string;
  digest?: string;
}

export interface CardInput {
  network: NetworkName;
  row: PaymentRow;
  mandate: MandateRecord;
  reservation: ReservationIndexRecord;
  anchor?: AnchorRecord;
  /** the anchored receipt struct's fields the Card shows (ReceiptRegistry.getReceipt — chain) */
  receipt?: { deliveryHash: Hex; issuedAt: bigint; acknowledged?: boolean; disputed?: boolean };
  /** this session's 5-step result for the row's receipt */
  verify?: VerifyResult;
  /** decoded from the reserve tx calldata (chain): the approval signature passed to reserve() and the ClosedMandate digest */
  reserveCall?: { approvalSig: Hex; closedMandate?: Hex };
  /** network config: our Guardians, the payer's signer mode, the co-signer address and its scope note */
  config: { guardians: Address[]; payerMode: "mpc" | "local" | "okx" | "unknown"; /** ADR-019 b-3 */ payerLabel?: string; cosigner?: Address; cosignerScope?: string };
  /** co-signer approval feed records (matched here by from + nonce + reservationKey) */
  approvals?: CosignApproval[];
}

export interface AccountabilityCard {
  receiptHash: string;
  rail: "hsp" | "direct-hsk";
  /** the row's honest label (HSP / HSP mock / HSP (unverified) / direct HSK rail (not HSP) / local rehearsal …) */
  label: string;
  authorized: { principal: string; mandateId: string; mandateTx: string; budget: string; approval: "threshold-approval" | "mandate" };
  requested: { agentKey: string; closedMandate: string };
  reserved: { guardian: string; reserveTx: string };
  cosigned: { mode: "mpc" | "local" | "okx" | "unknown"; status: "co-signed (chain-proven)" | "single key (no co-signer)" | "not proven"; cosigner: string; rulesPassed: number | null; rulesSource: "co-signer records" | "none"; scope?: string };
  paid: { hsp?: { paymentRequestId: string; flowId?: string; status?: string; attributionVerified?: boolean; label: string }; tx: string; paymentChainId: number; amount: string };
  delivered: { sellerAgentId: string; deliveryHash: string; acknowledged: boolean; disputed: boolean; disputeTx?: string; reasonHash?: string };
  anchored: { anchorTx: string };
  verified: boolean;
  liability: string;
  provenance: Record<string, Provenance>;
}

const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const DIGITS = /^\d{1,30}$/;

/** Exact token amount (6 decimals) as a decimal string with at least 2 decimals: 200000 → "0.20", 1234567 → "1.234567". */
export function fixed6(raw: bigint | string): string {
  const v = BigInt(raw);
  const neg = v < 0n;
  const a = neg ? -v : v;
  const int = a / 1_000_000n;
  let frac = (a % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  if (frac.length < 2) frac = frac.padEnd(2, "0");
  return `${neg ? "-" : ""}${int}.${frac}`;
}

const hex32 = (v: string | undefined, what: string): string => {
  if (!v || !HEX32.test(v)) throw new Error(`card: ${what} is not a 32-byte hex value`);
  return v.toLowerCase();
};
const addr = (v: string, what: string): string => {
  if (!ADDR.test(v)) throw new Error(`card: ${what} is not an address`);
  return getAddress(v);
};
const digits = (v: string, what: string): string => {
  if (!DIGITS.test(v)) throw new Error(`card: ${what} is not an integer`);
  return v;
};

// ------------------------------------------------------------------ liability templates (fixed; snapshot-tested)
export type LiabilityLabel = "hsp-live" | "hsp-mock" | "hsp-unverified" | "direct" | "rehearsal-hsp" | "rehearsal-direct";
export interface LiabilityKey {
  label: LiabilityLabel;
  approval: "threshold-approval" | "mandate";
  acknowledged: boolean;
  disputed: boolean;
  verified: boolean;
  cosign: "co-signed (chain-proven)" | "single key (no co-signer)" | "not proven";
}
export interface LiabilityFacts {
  principal: string;
  budget: string;
  amount: string;
  sellerAgentId: string;
  deliveryHash: string;
  disputeTx?: string;
}

const T = {
  rehearsal: "Local rehearsal (not a public chain): ",
  authorized: (f: LiabilityFacts) => `Authorized by principal ${f.principal} up to ${f.budget} USDC`,
  approval: { "threshold-approval": "; this payment is above the approval threshold and the principal signed an approval for it", mandate: "" },
  reserved: "; payment pre-committed against a reservation on HSK",
  cosign: {
    "co-signed (chain-proven)": " and co-signed by the 2-of-2 MPC payer against that reservation",
    "single key (no co-signer)": " and signed by a single-key payer (no co-signer)",
    "not proven": " (co-signature not proven by this page)",
  },
  paid: {
    "hsp-live": (f: LiabilityFacts) => `; ${f.amount} USDC settled through HSP`,
    "hsp-mock": (f: LiabilityFacts) => `; ${f.amount} USDC settled through the HSP mock (not an HSP payment)`,
    "hsp-unverified": (f: LiabilityFacts) => `; ${f.amount} USDC paid on the HSP rail, HSP status not verified`,
    direct: (f: LiabilityFacts) => `; ${f.amount} USDC paid on the direct HSK rail (not HSP)`,
    "rehearsal-hsp": (f: LiabilityFacts) => `; ${f.amount} test USDC settled through the HSP mock`,
    "rehearsal-direct": (f: LiabilityFacts) => `; ${f.amount} test USDC paid on the direct HSK rail (not HSP)`,
  },
  delivered: {
    ack: (f: LiabilityFacts) => `; seller agent #${f.sellerAgentId} signed delivery ${f.deliveryHash} and is accountable for its content (it signed that delivery hash — not a legal finding).`,
    unack: (f: LiabilityFacts) => `; seller agent #${f.sellerAgentId} signed no delivery acknowledgement for this receipt.`,
  },
  disputed: (f: LiabilityFacts) => ` The buyer's agent key disputed this receipt on HSK${f.disputeTx ? ` (tx ${f.disputeTx})` : ""}; the dispute counts against the seller's payment-backed score.`,
  verified: { yes: " All 5 verification steps passed.", no: " Not verified in this browser: these facts are from our records and chain events, not re-checked." },
} as const;

/** The liability line from fixed fragments. Throws on any fact that is not validated hex / integer / decimal. */
export function liabilityLine(k: LiabilityKey, f: LiabilityFacts): string {
  const v: LiabilityFacts = {
    principal: addr(f.principal, "principal"), budget: /^\d+\.\d{2,6}$/.test(f.budget) ? f.budget : (() => { throw new Error("card: budget"); })(),
    amount: /^\d+\.\d{2,6}$/.test(f.amount) ? f.amount : (() => { throw new Error("card: amount"); })(),
    sellerAgentId: digits(f.sellerAgentId, "sellerAgentId"), deliveryHash: hex32(f.deliveryHash, "deliveryHash"), ...(f.disputeTx ? { disputeTx: hex32(f.disputeTx, "disputeTx") } : {}),
  };
  const rehearsal = k.label === "rehearsal-hsp" || k.label === "rehearsal-direct";
  return [
    rehearsal ? T.rehearsal : "", T.authorized(v), T.approval[k.approval], T.reserved, T.cosign[k.cosign], T.paid[k.label](v),
    k.acknowledged ? T.delivered.ack(v) : T.delivered.unack(v), k.disputed ? T.disputed(v) : "", k.verified ? T.verified.yes : T.verified.no,
  ].join("");
}

export function liabilityLabelOf(row: PaymentRow): LiabilityLabel {
  if (row.countsAs === "rehearsal") return row.rail === "direct-hsk" ? "rehearsal-direct" : "rehearsal-hsp";
  if (row.rail === "direct-hsk") return "direct";
  return row.countsAs === "hsp-live" ? "hsp-live" : row.countsAs === "hsp-mock" ? "hsp-mock" : "hsp-unverified";
}

/** approval = threshold-approval iff the reservation carried an approval signature the contract CHECKED: above the
 *  mandate's threshold `reserve()` reverts without a valid principal signature (MandateRegistry `_checkApproval`), so a
 *  Settled reservation with amount > threshold proves it (ADR-015 a-L1: no silent fallback when the calldata is unread).
 *  A signature passed below the threshold is never checked, so it proves nothing. `approvalSig`, when read, must agree. */
export function approvalTypeOf(p: { amount: bigint; approvalThreshold?: bigint; approvalSig?: Hex }): "threshold-approval" | "mandate" {
  if (p.approvalThreshold === undefined || p.amount <= p.approvalThreshold) return "mandate";
  if (p.approvalSig !== undefined && p.approvalSig === "0x") return "mandate"; // impossible on chain (reserve would revert) — never claim it
  return "threshold-approval";
}

export function buildCard(i: CardInput): AccountabilityCard {
  const { row, mandate: m, reservation: r, anchor: a, verify: v } = i;
  const prov: Record<string, Provenance> = {};
  const ok = v?.ok === true;
  const step = (n: number) => v?.steps.find((s) => s.n === n);
  const verifiedBy = (n: number, fallback: Provenance): Provenance => {
    const s = step(n);
    return ok && s && (s.status === "pass" || s.status === "n/a") ? { source: "chain-verified", step: n, ...(s.block ? { block: s.block } : {}), ...(s.rpcHost ? { rpcHost: s.rpcHost } : {}) } : { ...fallback, note: `${fallback.note ? `${fallback.note} — ` : ""}not verified in this session` };
  };
  const ev: Provenance = { source: "chain", note: "chain events (index)" };

  // authorized
  const approval = approvalTypeOf({ amount: r.amount, ...(m.terms ? { approvalThreshold: m.terms.approvalThreshold } : {}), ...(i.reserveCall ? { approvalSig: i.reserveCall.approvalSig } : {}) });
  prov["authorized.principal"] = ev;
  prov["authorized.mandateId"] = verifiedBy(3, ev);
  prov["authorized.mandateTx"] = ev;
  prov["authorized.budget"] = ev;
  prov["authorized.approval"] = m.terms ? { source: "chain", note: "amount vs the mandate's approval threshold: above it reserve() requires and checks the principal's signature" } : { source: "chain", note: "mandate terms not indexed — shown as mandate" };
  // requested
  prov["requested.agentKey"] = ev;
  prov["requested.closedMandate"] = i.reserveCall?.closedMandate ? { source: "chain", note: "EIP-712 digest of the ClosedMandate in the reserve() calldata" } : { source: "chain", note: "unknown — the reserve() calldata could not be read" };
  // reserved
  const ourGuardian = i.config.guardians.some((g) => getAddress(g) === m.guardian);
  prov["reserved.guardian"] = { source: "chain", note: ourGuardian ? "the mandate's guardian — one of ours (network config)" : "the mandate's guardian — NOT one of ours" };
  prov["reserved.reserveTx"] = ev;
  // co-signed (ADR-014 D1)
  const mode = i.config.payerMode;
  const step4 = step(4);
  const chainProven = ok && step4?.status === "pass" && mode === "mpc";
  const status: AccountabilityCard["cosigned"]["status"] = mode === "local" ? "single key (no co-signer)" : chainProven ? "co-signed (chain-proven)" : "not proven";
  const match = chainProven
    ? i.approvals?.find((x) => x && x.kind === "transfer" && typeof x.from === "string" && ADDR.test(x.from) && getAddress(x.from) === getAddress(row.payer) && typeof x.nonce === "string" && x.nonce.toLowerCase() === r.authNonce.toLowerCase() && typeof x.reservationKey === "string" && x.reservationKey.toLowerCase() === r.reservationKey.toLowerCase())
    : undefined;
  // DATA-FORMATS §11: a transfer co-sign passes 11 rules (rule-10 ledger on) or 10 (without) — anything else is not a valid report
  const rulesPassed = match && (match.rulesPassed === 11 || match.rulesPassed === 10) ? match.rulesPassed : null;
  prov["cosigned.mode"] = { source: "config", note: "payer signer mode from the network configuration" };
  prov["cosigned.status"] = chainProven ? { source: "chain-verified", step: 4, note: "an EIP-3009 signature by the MPC payer, bound to the reserved nonce" } : { source: mode === "local" ? "config" : "chain", note: mode === "local" ? "single-key payer (config)" : "co-signature not proven in this session" };
  prov["cosigned.cosigner"] = { source: "config" };
  prov["cosigned.rulesPassed"] = rulesPassed !== null ? { source: "records", note: `from the co-signer's records (${match!.rulesetVersion ?? "rules"}), matched to the verified payment by payer + nonce + reservation` } : { source: "records", note: "unknown — no matching co-signer approval record" };
  // paid
  const mock = row.countsAs === "hsp-mock" || row.countsAs === "rehearsal" || row.hsp?.mode === "mock";
  const hspLabel = row.countsAs === "hsp-live" ? LABEL.hspLive : mock ? LABEL.hspMock : LABEL.hspUnverified;
  prov["paid.tx"] = verifiedBy(4, ev);
  if (row.rail === "hsp") prov["paid.hsp"] = { source: "records", note: `${RECORDS_NOTE}: our HSP status snapshot store${mock ? " — HSP mock" : ""}` };
  // delivered / anchored
  const acknowledged = i.receipt?.acknowledged ?? a?.acknowledged ?? row.acknowledged ?? false;
  const disputed = (v?.facts.disputed ?? i.receipt?.disputed ?? a?.disputed ?? row.disputed) === true;
  prov["delivered.sellerAgentId"] = v?.facts.payeeAgentId !== undefined && v.facts.payeeAgentId === r.payeeAgentId ? verifiedBy(3, ev) : { ...ev, note: "chain events (index) — not compared by a verification step" };
  prov["delivered.deliveryHash"] = verifiedBy(2, { source: "chain", note: "the anchored receipt" });
  prov["delivered.acknowledged"] = verifiedBy(5, ev);
  prov["delivered.disputed"] = verifiedBy(2, ev);
  if (a?.disputeTx) prov["delivered.disputeTx"] = ev;
  prov["anchored.anchorTx"] = verifiedBy(5, ev);
  prov["receiptHash"] = verifiedBy(1, ev);

  const receiptHash = a?.receiptHash ?? row.receiptHash;
  const deliveryHash = i.receipt ? hex32(i.receipt.deliveryHash, "deliveryHash") : "";
  const budget = fixed6(m.budget);
  const amount = fixed6(r.amount);
  const label = liabilityLabelOf(row);
  const facts: LiabilityFacts = { principal: m.principal, budget, amount, sellerAgentId: r.payeeAgentId.toString(), deliveryHash: deliveryHash || `0x${"00".repeat(32)}`, ...(disputed && a?.disputeTx ? { disputeTx: a.disputeTx } : {}) };

  return {
    receiptHash: receiptHash ? hex32(receiptHash, "receiptHash") : "", rail: row.rail, label: row.label,
    authorized: { principal: getAddress(m.principal), mandateId: hex32(m.mandateId, "mandateId"), mandateTx: hex32(m.registerTx, "mandateTx"), budget, approval },
    requested: { agentKey: getAddress(m.agentKey), closedMandate: i.reserveCall?.closedMandate ? hex32(i.reserveCall.closedMandate, "closedMandate") : "unknown" },
    reserved: { guardian: getAddress(m.guardian), reserveTx: hex32(r.reserveTx, "reserveTx") },
    cosigned: { mode, status, cosigner: mode === "mpc" && i.config.cosigner ? getAddress(i.config.cosigner) : "none (no co-signer for this payer)", rulesPassed, rulesSource: rulesPassed !== null ? "co-signer records" : "none", ...(mode === "okx" && i.config.payerLabel ? { scope: i.config.payerLabel } : i.config.cosignerScope ? { scope: i.config.cosignerScope } : {}) },
    paid: {
      ...(row.rail === "hsp"
        ? { hsp: { paymentRequestId: row.hsp?.paymentRequestId ?? "unknown (no HSP status snapshot published)", ...(row.hsp?.flowId ? { flowId: row.hsp.flowId } : {}), ...(row.hsp?.status ? { status: row.hsp.status } : {}), ...(row.hsp?.attributionVerified !== undefined ? { attributionVerified: row.hsp.attributionVerified } : {}), label: hspLabel } }
        : {}),
      tx: hex32(row.paymentTxHash, "paymentTx"), paymentChainId: row.paymentChainId, amount,
    },
    delivered: { sellerAgentId: r.payeeAgentId.toString(), deliveryHash, acknowledged, disputed, ...(a?.disputeTx ? { disputeTx: a.disputeTx } : {}), ...(a?.reasonHash ? { reasonHash: a.reasonHash } : {}) },
    anchored: { anchorTx: a?.anchorTx ?? row.anchorTx ?? "" },
    verified: ok,
    liability: liabilityLine({ label, approval, acknowledged, disputed, verified: ok, cosign: status }, facts),
    provenance: prov,
  };
}
