/**
 * Audit export per mandate (DATA-FORMATS §13, PRD P0-14) — JSON + CSV. PURE and DETERMINISTIC (ADR-014 D2):
 *   - no wall clock: "export time" is the as-of HSK block and its timestamp (the snapshot generation's headBlocks), so
 *     the browser (apps/web) and the cron (ledger:cron) produce BYTE-IDENTICAL files for the same generation;
 *   - amounts are bigint → fixed decimals by hand (never Number, never toLocale*, never Intl); times are UTC ISO-8601
 *     `YYYY-MM-DDTHH:MM:SSZ` from unix seconds; rows ordered by (issuedAt, receiptHash); UTF-8, LF, one trailing newline;
 *   - JSON = canonical JSON (DATA-FORMATS §10: sorted keys, no whitespace); CSV header block = `# key: value` lines;
 *   - every CSV cell passes `csvCell` (formula neutralisation, ADR-011 risk 3);
 *   - no git sha inside the bytes (cron and bundle may be built from different commits); `VERIFIER_VERSION` is a constant
 *     the golden-file test forces to be bumped whenever the output changes.
 * Identity: the file's sha256 (returned here; shown in the UI and published in latest.json — never inside the file).
 * Every row carries its receiptHash and every tx hash, so `npm run verify-export` can re-run the 5 steps per row.
 */
import { canonicalJson, sha256Hex } from "@chainpe/core";
import { getAddress } from "viem";
import { fixed6 } from "./card.js";
import type { NetworkName } from "./types.js";

export const EXPORT_SCHEMA = 1 as const;
/** Bump whenever the export bytes change for the same inputs (the golden test fails until you do). */
export const VERIFIER_VERSION = "@chainpe/ledger@0.1.0 audit-export/2";

export const AUDIT_CSV_COLUMNS = ["issuedAt", "rail", "sellerAgentId", "sellerName", "amountUsd", "tokenRaw", "paymentChainId", "paymentTx", "hspPaymentRequestId", "hspFlowId", "hspStatus", "reserveTx", "settleTx", "anchorTx", "receiptHash", "deliveryHash", "acknowledged", "disputed", "approvalType", "verified"] as const;
/** §13's 20 columns + the honest label (Phase 5 §3.1). */
export const AUDIT_EXPORT_COLUMNS = [...AUDIT_CSV_COLUMNS, "label"] as const;

/** One CSV cell: quoted; line breaks become spaces; a leading = + - @ (also after leading whitespace, or the full-width
 *  ＝ ＋ － ＠ forms) or a leading tab/CR is prefixed with ' so spreadsheets never evaluate it (ADR-011 risk 3). */
export function csvCell(v: unknown): string {
  let s = v === undefined || v === null ? "" : String(v);
  s = s.replace(/\r\n?|\n/g, " ");
  if (/^[\t\r]|^\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** UTC ISO-8601 without milliseconds from unix seconds (deterministic in every engine). */
export function isoUtc(unixSeconds: bigint | number): string {
  const s = BigInt(unixSeconds);
  // ADR-015 a-L7: a mandate may say validUntil = 2^64 − 1; beyond year 9999 print the raw seconds instead of throwing
  if (s < 0n || s > 253_402_300_799n) return `${s} (unix seconds)`;
  return new Date(Number(s) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export interface ExportMandate {
  mandateId: string;
  principal: string;
  agentKey: string;
  guardian: string;
  payer: string;
  paymentChainId: number;
  token: string;
  registerTx: string;
  revoked: boolean;
  /** MandateRegistry.getMandate at asOf.hskBlock */
  budget: bigint;
  spent: bigint;
  reserved: bigint;
  terms?: { maxPerPayment: bigint; approvalThreshold: bigint; allowedPayeeAgentIds: bigint[]; minReputation: number; validAfter: bigint; validUntil: bigint; maxPayments: number };
}

export interface ExportRow {
  issuedAt: bigint;
  rail: "hsp" | "direct-hsk";
  sellerAgentId: string;
  sellerName?: string;
  amount: bigint;
  paymentChainId: number;
  paymentTx: string;
  hsp?: { paymentRequestId?: string; flowId?: string; status?: string; mode?: "mock" | "live" };
  reserveTx: string;
  settleTx?: string;
  anchorTx: string;
  receiptHash: string;
  deliveryHash: string;
  acknowledged: boolean;
  disputed: boolean;
  approvalType: "threshold-approval" | "mandate";
  verified: boolean;
  label: string;
}

export interface ExportAsOf {
  hskChainId: number;
  hskBlock: bigint;
  /** the HSK block's timestamp (unix seconds) */
  hskBlockTime: bigint;
  /** chainId → last scanned block (decimal string), from the snapshot generation */
  paymentBlocks: Record<string, string>;
}

export interface AuditExportInput {
  network: NetworkName;
  networkLabel: string;
  mandate: ExportMandate;
  rows: ExportRow[];
  asOf: ExportAsOf;
  generationId?: string;
  verifierVersion?: string;
  /** ADR-015 a-M3: settled reservations of this mandate whose receipt was NOT yet anchored at the as-of block (they are in
   *  `spent` but have no row) */
  unanchored?: { count: number; amount: bigint };
}

export interface AuditExport {
  json: string;
  csv: string;
  jsonSha256: string;
  csvSha256: string;
  /** chainpe-export-<mandateId>-b<hskBlock> (+ .json / .csv) */
  fileBase: string;
  header: Record<string, unknown>;
}

const one = (s: string) => s.replace(/[\r\n]+/g, " ");

export function honestScopeLabels(network: NetworkName, rows: ExportRow[]): string[] {
  const out: string[] = [];
  if (network === "rehearsal") out.push("local rehearsal: test chains on this machine, not a public network");
  if (rows.some((r) => r.rail === "hsp" && (r.hsp?.mode === "mock" || /mock/i.test(r.label)))) out.push("HSP mock rows are labelled 'HSP mock' and are NOT HSP payments");
  if (rows.some((r) => r.rail === "direct-hsk")) out.push("direct HSK rail rows are not HSP payments");
  out.push("hspPaymentRequestId / hspFlowId / hspStatus are from our records (HSP status snapshot store), not verified on chain");
  out.push("verified = the 5 receipt verification steps passed when this file was generated; re-run them with `npm run verify-export`");
  out.push("disputed = the buyer's agent key disputed the receipt on HSK (a reputation signal, not a refund or a legal finding)");
  out.push("export time = the as-of HSK block's timestamp (no wall clock), so every generator produces the same bytes");
  return out;
}

const hspStatusCell = (r: ExportRow): string => (r.rail !== "hsp" ? "" : `${r.hsp?.status ?? "unknown"}${r.hsp?.mode === "mock" || /mock/i.test(r.label) ? " (HSP mock)" : ""}`);

function rowValues(r: ExportRow): Record<(typeof AUDIT_EXPORT_COLUMNS)[number], string> {
  return {
    issuedAt: isoUtc(r.issuedAt), rail: r.rail, sellerAgentId: r.sellerAgentId, sellerName: one(r.sellerName ?? ""), amountUsd: fixed6(r.amount), tokenRaw: r.amount.toString(),
    paymentChainId: String(r.paymentChainId), paymentTx: r.paymentTx.toLowerCase(), hspPaymentRequestId: r.rail === "hsp" ? r.hsp?.paymentRequestId ?? "" : "", hspFlowId: r.rail === "hsp" ? r.hsp?.flowId ?? "" : "",
    hspStatus: hspStatusCell(r), reserveTx: r.reserveTx.toLowerCase(), settleTx: (r.settleTx ?? "").toLowerCase(), anchorTx: r.anchorTx.toLowerCase(), receiptHash: r.receiptHash.toLowerCase(),
    deliveryHash: r.deliveryHash.toLowerCase(), acknowledged: String(r.acknowledged), disputed: String(r.disputed), approvalType: r.approvalType, verified: String(r.verified), label: one(r.label),
  };
}

export const sortExportRows = (rows: ExportRow[]): ExportRow[] => [...rows].sort((a, b) => (a.issuedAt < b.issuedAt ? -1 : a.issuedAt > b.issuedAt ? 1 : a.receiptHash.toLowerCase() < b.receiptHash.toLowerCase() ? -1 : a.receiptHash.toLowerCase() > b.receiptHash.toLowerCase() ? 1 : 0));

const GEN_ID = /^[0-9]{8,14}-[0-9a-f]{4,12}$/;
const DIGITS = /^[0-9]{1,20}$/;

export function auditExport(p: AuditExportInput): AuditExport {
  const m = p.mandate;
  // ADR-015 c-M1: inputs that reach the header from a (possibly tampered) snapshot pointer are validated, never trusted
  if (p.generationId !== undefined && !GEN_ID.test(p.generationId)) throw new Error("audit export: generationId is malformed");
  for (const [k, v] of Object.entries(p.asOf.paymentBlocks)) if (!DIGITS.test(k) || !DIGITS.test(String(v))) throw new Error("audit export: asOf.paymentBlocks is malformed");
  const remaining = m.budget - m.spent - m.reserved; // = MandateRegistry.remaining(mandateId)
  const rows = sortExportRows(p.rows);
  const header: Record<string, unknown> = {
    kind: "chainpe.audit-export", schema: EXPORT_SCHEMA, verifierVersion: p.verifierVersion ?? VERIFIER_VERSION,
    network: p.network, networkLabel: one(p.networkLabel),
    exportTime: isoUtc(p.asOf.hskBlockTime),
    asOf: { hskChainId: p.asOf.hskChainId, hskBlock: p.asOf.hskBlock.toString(), hskBlockTime: isoUtc(p.asOf.hskBlockTime), paymentBlocks: { ...p.asOf.paymentBlocks } },
    ...(p.generationId ? { generationId: p.generationId } : {}),
    mandate: {
      mandateId: m.mandateId.toLowerCase(), principal: getAddress(m.principal), agentKey: getAddress(m.agentKey), guardian: getAddress(m.guardian), payer: getAddress(m.payer),
      paymentChainId: m.paymentChainId, token: getAddress(m.token), registerTx: m.registerTx.toLowerCase(), revoked: m.revoked,
      ...(m.terms ? { maxPerPayment: fixed6(m.terms.maxPerPayment), approvalThreshold: fixed6(m.terms.approvalThreshold), allowedPayeeAgentIds: m.terms.allowedPayeeAgentIds.map(String), minReputation: m.terms.minReputation, validAfter: isoUtc(m.terms.validAfter), validUntil: isoUtc(m.terms.validUntil), maxPayments: m.terms.maxPayments } : {}),
    },
    principal: getAddress(m.principal),
    budget: fixed6(m.budget), spent: fixed6(m.spent), reserved: fixed6(m.reserved), remaining: fixed6(remaining),
    budgetRaw: m.budget.toString(), spentRaw: m.spent.toString(), reservedRaw: m.reserved.toString(), remainingRaw: remaining.toString(),
    rows: rows.length,
    settledNotAnchored: p.unanchored?.count ?? 0, settledNotAnchoredRaw: (p.unanchored?.amount ?? 0n).toString(),
    labels: [...honestScopeLabels(p.network, rows), ...(p.unanchored?.count ? [`spent includes ${p.unanchored.count} settled payment(s) (${fixed6(p.unanchored.amount)} USDC) whose receipt was not yet anchored at the as-of block — they have no row`] : [])],
  };
  const values = rows.map(rowValues);
  const json = `${canonicalJson({ header, columns: [...AUDIT_EXPORT_COLUMNS], rows: values })}\n`;
  const lines: string[] = [];
  const flat = (prefix: string, v: unknown): void => {
    if (v && typeof v === "object" && !Array.isArray(v)) for (const k of Object.keys(v as object).sort()) flat(prefix ? `${prefix}.${k}` : k, (v as Record<string, unknown>)[k]);
    // ADR-015 c-M1: each header line is ONE quoted CSV cell (commas / quotes inside can never start a new, evaluated cell)
    else lines.push(csvCell(`# ${prefix}: ${one(Array.isArray(v) ? v.join(" | ") : String(v))}`));
  };
  flat("", header);
  lines.push(AUDIT_EXPORT_COLUMNS.map(csvCell).join(","));
  for (const v of values) lines.push(AUDIT_EXPORT_COLUMNS.map((c) => csvCell(v[c])).join(","));
  const csv = `${lines.join("\n")}\n`;
  return { json, csv, jsonSha256: sha256Hex(json), csvSha256: sha256Hex(csv), fileBase: `chainpe-export-${m.mandateId.toLowerCase()}-b${p.asOf.hskBlock}`, header };
}

/** Parses an exported JSON file back (for verify-export): rows with every hash needed to re-run the 5 steps. */
export function parseExportJson(text: string): { header: Record<string, unknown>; rows: Record<(typeof AUDIT_EXPORT_COLUMNS)[number], string>[] } {
  const j = JSON.parse(text) as { header?: Record<string, unknown>; columns?: string[]; rows?: Record<string, string>[] };
  if (!j.header || j.header.kind !== "chainpe.audit-export" || !Array.isArray(j.rows)) throw new Error("not a ChainPe audit export (JSON)");
  return { header: j.header, rows: j.rows as never };
}

/** Parses an exported CSV back: `"# …"` header lines are skipped; cells unquoted; a leading ' added by csvCell is kept. */
export function parseExportCsv(text: string): Record<string, string>[] {
  const body = text.split("\n").filter((l) => l && !l.startsWith('"# ') && !l.startsWith("# "));
  const cells = (l: string) => [...l.matchAll(/"((?:[^"]|"")*)"/g)].map((x) => x[1]!.replace(/""/g, '"'));
  const [head, ...rest] = body;
  if (!head) return [];
  const cols = cells(head);
  return rest.map((l) => Object.fromEntries(cells(l).map((v, i) => [cols[i]!, v])));
}
