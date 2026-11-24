/**
 * The HSP status snapshot store (Phase 4 §3.1): append-only JSON-lines written by the HSP adapter's snapshot hook — one
 * record per tool result, same shape for mock and live, keyed by payment_request_id / flow_id, with `mode` and the raw
 * response hash. The ledger and /proof read ONLY this store plus chain data (never mock internals).
 *
 * Browser-safe and pure: record construction from a tool result, parsing (tolerant of torn lines) and per-payment summary.
 * Field paths follow the documented live shapes (HSP-INTEGRATION §3; live tools/list output schemas):
 *   query_payment → {payment_request_id, flow_id, status, attribution_verified, payment: {tx_signature, network, …}}
 *   prepare/finalize → cart_hash / payment_hash; create/get_order → flow_id, payment_request_id.
 */
import { canonicalJson, sha256Hex } from "@chainpe/core";
import type { HspSnapshotRecord, HspSummary } from "./types.js";

const JWT = /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/;
/** JWTs (user_authorization) and signatures never leave the process (same rule as go-live fixtures). */
export function stripSecrets<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => stripSecrets(x)) as T;
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k2, x] of Object.entries(v as Record<string, unknown>)) {
      if (k2 === "user_authorization" || (typeof x === "string" && JWT.test(x))) o[k2] = "[stripped]";
      else if (k2 === "payment_mandate_json" && typeof x === "string") o[k2] = "[stripped: contains user_authorization]";
      else o[k2] = stripSecrets(x);
    }
    return o as T;
  }
  return v;
}

const str = (x: unknown): string | undefined => (typeof x === "string" && x !== "" ? x : undefined);

export function snapshotRecord(p: { tool: string; input: unknown; output: unknown; ok: boolean; mode: "mock" | "live"; mockMarker?: boolean; checkoutHash?: string; at?: string; keepResponse?: boolean }): HspSnapshotRecord {
  const out = (p.output ?? {}) as Record<string, unknown>;
  const inp = (p.input ?? {}) as Record<string, unknown>;
  const pay = (out.payment ?? {}) as Record<string, unknown>;
  const clean = stripSecrets(p.output ?? null);
  const rec: HspSnapshotRecord = {
    v: 1, at: p.at ?? new Date().toISOString(), mode: p.mode, tool: p.tool, ok: p.ok,
    responseSha256: sha256Hex(canonicalJson(clean)),
  };
  if (p.mockMarker !== undefined) rec.mockMarker = p.mockMarker;
  if (p.checkoutHash) rec.checkoutHash = p.checkoutHash;
  const prid = str(out.payment_request_id) ?? str(inp.payment_request_id) ?? str(pay.payment_request_id);
  const flow = str(out.flow_id) ?? str(inp.flow_id) ?? str(pay.flow_id);
  if (prid) rec.paymentRequestId = prid;
  if (flow) rec.flowId = flow;
  if (p.tool === "query_payment" && p.ok) {
    if (str(out.status)) rec.status = str(out.status)!;
    if (typeof out.attribution_verified === "boolean") rec.attributionVerified = out.attribution_verified;
    if (str(pay.tx_signature)) rec.txHash = str(pay.tx_signature)!;
    if (str(pay.network) ?? str(pay.chain)) rec.network = (str(pay.network) ?? str(pay.chain))!;
  }
  if (str(out.cart_hash)) rec.cartHash = str(out.cart_hash)!;
  if (str(out.payment_hash)) rec.paymentHash = str(out.payment_hash)!;
  if (p.keepResponse !== false) rec.response = clean;
  return rec;
}

/** Parses JSON-lines; a torn last line is ignored, other corrupt lines are skipped and counted. */
export function parseSnapshots(text: string): { records: HspSnapshotRecord[]; corrupt: number } {
  const out: HspSnapshotRecord[] = [];
  let corrupt = 0;
  for (const l of text.split("\n")) {
    if (!l.trim()) continue;
    try {
      const r = JSON.parse(l) as HspSnapshotRecord;
      if (r && r.v === 1 && (r.mode === "mock" || r.mode === "live") && typeof r.tool === "string") out.push(r);
      else corrupt++;
    } catch {
      corrupt++;
    }
  }
  return { records: out, corrupt };
}

/** Per payment_request_id. Downgrade-only: ANY mock record (or mock marker) makes the payment "mock". */
export function summarizeHsp(records: HspSnapshotRecord[]): Map<string, HspSummary> {
  const flowToPr = new Map<string, string>();
  for (const r of records) if (r.flowId && r.paymentRequestId) flowToPr.set(r.flowId, r.paymentRequestId);
  const out = new Map<string, HspSummary>();
  const sorted = [...records].sort((a, b) => a.at.localeCompare(b.at));
  for (const r of sorted) {
    const id = r.paymentRequestId ?? (r.flowId ? flowToPr.get(r.flowId) : undefined);
    if (!id) continue;
    const cur = out.get(id) ?? { paymentRequestId: id, mode: "live" as const, lastAt: r.at, records: 0, lastResponseSha256: r.responseSha256 };
    if (r.mode === "mock" || r.mockMarker) cur.mode = "mock";
    if (r.flowId) cur.flowId = r.flowId;
    if (r.status) cur.status = r.status;
    if (r.attributionVerified !== undefined) cur.attributionVerified = r.attributionVerified;
    if (r.txHash) cur.txHash = r.txHash;
    if (r.network) cur.network = r.network;
    if (r.cartHash) cur.cartHash = r.cartHash;
    if (r.paymentHash && r.tool === "finalize_payment") cur.paymentHash = r.paymentHash;
    cur.lastAt = r.at;
    cur.records++;
    cur.lastResponseSha256 = r.responseSha256;
    out.set(id, cur);
  }
  return out;
}
