/**
 * Snapshot format (ADR-011 D4): `ledger:cron` writes per-kind, content-addressed JSON under
 * apps/web/public/data/<network>/ plus `latest.json` (no-cache; the only mutable pointer). Every file repeats the
 * generationId + headBlocks. /proof uses them ONLY as acceleration: a file whose sha256 / generation / schema does not match
 * is ignored and the browser re-verifies from chain (rows start "pre-filled · verifying").
 * Browser-safe: validation uses viem's sha256.
 */
import { sha256, stringToBytes } from "viem";

export const SNAPSHOT_SCHEMA = 1 as const;
export const SNAPSHOT_KINDS = ["payments", "findings", "refusals", "reputation", "counters", "attacks", "hsp", "cards", "approvals", "disputes", "registry"] as const;
export type SnapshotKind = (typeof SNAPSHOT_KINDS)[number];

export interface SnapshotMeta {
  schema: typeof SNAPSHOT_SCHEMA;
  generationId: string;
  network: string;
  /** chainId → last scanned block (decimal string) */
  headBlocks: Record<string, string>;
  generatedAt: string;
  mode: "mock" | "live" | "mixed";
  /** honest labels for the whole snapshot */
  labels: string[];
}

export interface LatestPointer extends SnapshotMeta {
  files: Partial<Record<SnapshotKind, { file: string; sha256: string }>>;
  /** Phase 5: per-mandate audit exports of THIS generation (content-addressed under export/; as of headBlocks) */
  exports?: Record<string, { json: { file: string; sha256: string }; csv: { file: string; sha256: string }; fileBase: string; rows: number }>;
}

export interface SnapshotFile<T> extends SnapshotMeta {
  kind: SnapshotKind;
  data: T;
}

const bigintSafe = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);
export const sha256Text = (s: string): string => sha256(stringToBytes(s)).slice(2);
export const serialize = (v: unknown): string => JSON.stringify(v, bigintSafe, 1);

/** Returns the file's data if hash, schema, kind and generation all match the pointer; otherwise the reason. */
export function acceptSnapshotFile<T>(latest: LatestPointer, kind: SnapshotKind, text: string): { ok: true; data: T } | { ok: false; reason: string } {
  if (latest.schema !== SNAPSHOT_SCHEMA) return { ok: false, reason: `schema ${String(latest.schema)} unsupported` };
  const ent = latest.files[kind];
  if (!ent) return { ok: false, reason: `no ${kind} file in this generation` };
  if (sha256Text(text) !== ent.sha256) return { ok: false, reason: `${kind}: sha256 mismatch — ignored, verifying from chain` };
  let f: SnapshotFile<T>;
  try {
    f = JSON.parse(text) as SnapshotFile<T>;
  } catch {
    return { ok: false, reason: `${kind}: not JSON` };
  }
  if (f.schema !== SNAPSHOT_SCHEMA || f.kind !== kind) return { ok: false, reason: `${kind}: wrong schema/kind` };
  if (f.generationId !== latest.generationId || JSON.stringify(f.headBlocks) !== JSON.stringify(latest.headBlocks)) return { ok: false, reason: `${kind}: from another generation — ignored` };
  return { ok: true, data: f.data };
}
