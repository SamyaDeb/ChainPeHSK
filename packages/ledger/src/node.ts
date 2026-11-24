/**
 * Node-only ledger parts ("@chainpe/ledger/node"): the HSP status snapshot store writer (append-only JSON-lines) and the
 * static snapshot writer for /proof (content-addressed per-kind files + latest.json, ADR-011 D4).
 */
import { mkdirSync, readdirSync, renameSync, unlinkSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { JsonlFile } from "@chainpe/node-kit";
import { snapshotRecord, parseSnapshots } from "./hsp-store.js";
import { serialize, sha256Text, SNAPSHOT_SCHEMA, type LatestPointer, type SnapshotKind, type SnapshotMeta } from "./snapshot.js";
import type { HspSnapshotRecord } from "./types.js";

export class HspSnapshotWriter {
  private readonly f: JsonlFile<HspSnapshotRecord>;
  constructor(readonly path: string, readonly mode: "mock" | "live") {
    this.f = new JsonlFile<HspSnapshotRecord>(path);
  }
  /** The adapter hook: one record per HSP tool result. Never throws into the payment path. */
  append(p: { tool: string; input: unknown; output: unknown; ok: boolean; mockMarker?: boolean; checkoutHash?: string }): HspSnapshotRecord | undefined {
    try {
      const r = snapshotRecord({ ...p, mode: this.mode });
      this.f.append(r);
      return r;
    } catch {
      return undefined;
    }
  }
}

export function readSnapshotStore(path: string): HspSnapshotRecord[] {
  return existsSync(path) ? parseSnapshots(readFileSync(path, "utf8")).records : [];
}

const atomic = (file: string, text: string) => {
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
};

/** Writes one generation: every kind as `<kind>.<sha12>.json`, then latest.json (last, atomically). Keeps 3 generations. */
/** Phase 5: a generation id chosen BEFORE the data (the audit exports carry it in their header). */
export const newGenerationId = (): string => `${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}-${randomBytes(3).toString("hex")}`;

export function writeSnapshotGeneration(dir: string, meta: Omit<SnapshotMeta, "schema" | "generationId">, data: Partial<Record<SnapshotKind, unknown>>, o: { generationId?: string; exports?: { mandateId: string; json: string; csv: string; jsonSha256: string; csvSha256: string; fileBase: string; rows: number }[] } = {}): LatestPointer {
  mkdirSync(dir, { recursive: true });
  const generationId = o.generationId ?? newGenerationId();
  const m: SnapshotMeta = { schema: SNAPSHOT_SCHEMA, generationId, ...meta };
  const files: LatestPointer["files"] = {};
  for (const [kind, d] of Object.entries(data) as [SnapshotKind, unknown][]) {
    const text = serialize({ ...m, kind, data: d });
    const sha = sha256Text(text);
    const file = `${kind}.${sha.slice(0, 12)}.json`;
    atomic(join(dir, file), text);
    files[kind] = { file, sha256: sha };
  }
  // Phase 5: audit exports, content-addressed by their own sha256 (the bytes never contain it — ADR-014 D2)
  const exports: NonNullable<LatestPointer["exports"]> = {};
  if (o.exports?.length) {
    mkdirSync(join(dir, "export"), { recursive: true });
    for (const e of o.exports) {
      const jf = `export/${e.mandateId.toLowerCase()}.${e.jsonSha256.slice(0, 12)}.json`;
      const cf = `export/${e.mandateId.toLowerCase()}.${e.csvSha256.slice(0, 12)}.csv`;
      atomic(join(dir, jf), e.json);
      atomic(join(dir, cf), e.csv);
      exports[e.mandateId.toLowerCase()] = { json: { file: jf, sha256: e.jsonSha256 }, csv: { file: cf, sha256: e.csvSha256 }, fileBase: e.fileBase, rows: e.rows };
    }
  }
  const latest: LatestPointer = { ...m, files, ...(o.exports ? { exports } : {}) };
  atomic(join(dir, "latest.json"), serialize(latest));
  // garbage-collect: keep files referenced by the last 3 generations (tracked in generations.json)
  const genFile = join(dir, "generations.json");
  const own = [...Object.values(files).map((f) => f!.file), ...Object.values(exports).flatMap((x) => [x.json.file, x.csv.file])];
  const gens = (existsSync(genFile) ? (JSON.parse(readFileSync(genFile, "utf8")) as string[][]) : []).concat([own]).slice(-3);
  atomic(genFile, JSON.stringify(gens));
  const keep = new Set(gens.flat().concat(["latest.json", "generations.json", "network.json"]));
  for (const f of readdirSync(dir)) if (/^[a-z]+\.[0-9a-f]{12}\.json$/.test(f) && !keep.has(f)) unlinkSync(join(dir, f));
  if (existsSync(join(dir, "export"))) for (const f of readdirSync(join(dir, "export"))) if (/^0x[0-9a-f]{64}\.[0-9a-f]{12}\.(json|csv)$/.test(f) && !keep.has(`export/${f}`)) unlinkSync(join(dir, "export", f));
  return latest;
}

export { atomic as writeFileAtomic };
