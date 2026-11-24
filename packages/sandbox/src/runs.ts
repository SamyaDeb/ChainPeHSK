/**
 * Sandbox runs: one per hire, keyed by checkoutHash. Every event is PUBLIC-SAFE by construction — a state name, a time,
 * validated tx hashes / receipt hash / chain ids, and fixed stage texts. Never a signature, a key, a token, a free-text
 * error from an RPC or HSP, or the visitor's input. Runs are appended to runs.jsonl so /try can show a recorded run.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export type RunStage = "quoted" | "paying" | "delivered" | "anchored" | "refused" | "failed";

export interface RunEvent {
  id: number;
  at: string;
  kind: "state" | "stage";
  /** Guardian state (kind "state") or buyer-side stage (kind "stage") */
  name: string;
  txs?: Record<string, string>;
  chainIds?: Record<string, number>;
  receiptHash?: string;
  note?: string;
}

export interface Run {
  checkoutHash: string;
  taskId: string;
  sellerAgentId: string;
  label: "HSP mock" | "HSP live" | "direct HSK rail (not HSP)";
  signer: string;
  startedAt: string;
  events: RunEvent[];
  done: boolean;
  outcome?: "delivered" | "refused" | "failed";
  receiptHash?: string;
  /** seconds from the hire request to the anchored receipt */
  seconds?: number;
}

const H32 = /^0x[0-9a-fA-F]{64}$/;
const TX_KEYS = /^(reserveTx|paymentTx|settleTx|cancelTx|releaseTx|anchorTx|disputeTx|receiptHash|checkoutHash)$/;

/** Keeps only validated hashes and chain ids from a Guardian event detail (allowlist; everything else is dropped). */
export function publicDetail(detail: unknown): { txs?: Record<string, string>; chainIds?: Record<string, number> } {
  if (!detail || typeof detail !== "object") return {};
  const txs: Record<string, string> = {};
  const chainIds: Record<string, number> = {};
  for (const [k, v] of Object.entries(detail as Record<string, unknown>)) {
    if (TX_KEYS.test(k) && typeof v === "string" && H32.test(v)) txs[k] = v.toLowerCase();
    if (/^(paymentChainId|hskChainId)$/.test(k) && (typeof v === "number" || (typeof v === "string" && /^\d{1,12}$/.test(v)))) chainIds[k] = Number(v);
  }
  return { ...(Object.keys(txs).length ? { txs } : {}), ...(Object.keys(chainIds).length ? { chainIds } : {}) };
}

export class RunStore {
  private readonly runs = new Map<string, Run>();
  private readonly listeners = new Map<string, Set<() => void>>();

  constructor(private readonly file?: string) {
    if (file && existsSync(file)) {
      for (const l of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
        try {
          const r = JSON.parse(l) as Run;
          if (H32.test(r.checkoutHash)) this.runs.set(r.checkoutHash, { ...r, done: true });
        } catch {
          /* skip a torn line */
        }
      }
    }
  }

  create(r: Omit<Run, "events" | "done">): Run {
    const run: Run = { ...r, events: [], done: false };
    this.runs.set(r.checkoutHash, run);
    return run;
  }

  get(h: string): Run | undefined {
    return this.runs.get(h.toLowerCase());
  }

  /** The latest finished, delivered run (the "recorded run" /try shows without a live backend). */
  lastDelivered(): Run | undefined {
    return [...this.runs.values()].filter((r) => r.outcome === "delivered").sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  }

  push(h: string, e: Omit<RunEvent, "id" | "at"> & { at?: string }): void {
    const r = this.runs.get(h);
    if (!r || r.done) return;
    // de-duplicate Guardian states (the relay may reconnect and replay)
    if (e.kind === "state" && r.events.some((x) => x.kind === "state" && x.name === e.name)) return;
    r.events.push({ id: r.events.length + 1, at: e.at ?? new Date().toISOString(), kind: e.kind, name: e.name, ...(e.txs ? { txs: e.txs } : {}), ...(e.chainIds ? { chainIds: e.chainIds } : {}), ...(e.receiptHash ? { receiptHash: e.receiptHash } : {}), ...(e.note ? { note: e.note } : {}) });
    this.notify(h);
  }

  finish(h: string, outcome: Run["outcome"], extra: Partial<Run> = {}): void {
    const r = this.runs.get(h);
    if (!r || r.done) return;
    Object.assign(r, extra, { outcome, done: true });
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      appendFileSync(this.file, JSON.stringify(r) + "\n");
    }
    this.notify(h);
  }

  subscribe(h: string, f: () => void): () => void {
    const s = this.listeners.get(h) ?? new Set();
    s.add(f);
    this.listeners.set(h, s);
    return () => s.delete(f);
  }

  private notify(h: string): void {
    for (const f of this.listeners.get(h) ?? []) f();
  }
}
