/**
 * Persisted Guardian state (ADR-005 D2: better-sqlite3 behind the `Store` interface).
 *  - One `payments` row per checkoutHash (the buyer-facing record) with an optimistic `version`.
 *  - One `attempts` row per reservationKey; a partial UNIQUE index enforces "at most one ACTIVE attempt per checkout"
 *    (lifecycle rule 7); `settled` is UNIQUE per checkout too.
 *  - `events` (audit / SSE) and `snapshots` (every HSP response, verbatim).
 * Every write runs in BEGIN IMMEDIATE; a failed write throws and the engine stops (fail closed, rule 8).
 */
import Database from "better-sqlite3";
import { dirname } from "node:path";
import { ensureDir, jsonReplacer } from "@chainpe/node-kit";
import { canTransition, type State } from "./states.js";

export interface PaymentRow<D = Record<string, unknown>> {
  checkoutHash: string;
  rail: "hsp" | "direct-hsk";
  state: State;
  mandateId: string;
  mock: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
  data: D;
}

export interface AttemptRow<D = Record<string, unknown>> {
  reservationKey: string;
  checkoutHash: string;
  attempt: number;
  authNonce: string;
  state: State;
  active: boolean;
  settled: boolean;
  data: D;
}

export interface EventRow {
  id: number;
  checkoutHash: string;
  at: string;
  state: string;
  detail: Record<string, unknown>;
}

export class StoreConflictError extends Error {
  constructor(m: string) {
    super(m);
    this.name = "StoreConflictError";
  }
}

export interface Store {
  createPayment(p: Omit<PaymentRow, "version" | "createdAt" | "updatedAt">): PaymentRow;
  getPayment(checkoutHash: string): PaymentRow | undefined;
  /** Write-ahead transition with optimistic concurrency and transition validation. */
  transition(checkoutHash: string, from: State, to: State, patch?: Record<string, unknown>, detail?: Record<string, unknown>): PaymentRow;
  /** Patch data without changing state (same version check). */
  patch(checkoutHash: string, state: State, patch: Record<string, unknown>): PaymentRow;
  upsertAttempt(a: AttemptRow): void;
  getAttempt(reservationKey: string): AttemptRow | undefined;
  attemptsOf(checkoutHash: string): AttemptRow[];
  activeAttempt(checkoutHash: string): AttemptRow | undefined;
  nonTerminal(terminal: ReadonlySet<string>): PaymentRow[];
  events(checkoutHash: string, afterId?: number): EventRow[];
  /** newest first (public read-only feed, Phase 4 §3.5) */
  recent(limit: number): PaymentRow[];
  /** Phase 5: payments in one state (oldest first), e.g. RECEIPTED rows whose dispute window is still open */
  byState(state: State, limit?: number, newestFirst?: boolean): PaymentRow[];
  snapshot(checkoutHash: string | null, tool: string, input: unknown, output: unknown, ok: boolean, mock: boolean): void;
  snapshots(checkoutHash: string): { tool: string; at: string; ok: boolean; mock: boolean; input: unknown; output: unknown }[];
  close(): void;
}

const enc = (v: unknown) => JSON.stringify(v, jsonReplacer);

export class SqliteStore implements Store {
  private readonly db: Database.Database;

  constructor(path: string) {
    if (path !== ":memory:") ensureDir(dirname(path));
    this.db = new Database(path, { timeout: 2000 });
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = FULL");
    this.db.pragma("foreign_keys = ON");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS payments (
        checkout_hash TEXT PRIMARY KEY, rail TEXT NOT NULL, state TEXT NOT NULL, mandate_id TEXT NOT NULL,
        mock INTEGER NOT NULL, version INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS attempts (
        reservation_key TEXT PRIMARY KEY, checkout_hash TEXT NOT NULL REFERENCES payments(checkout_hash), attempt INTEGER NOT NULL,
        auth_nonce TEXT NOT NULL, state TEXT NOT NULL, active INTEGER NOT NULL, settled INTEGER NOT NULL, data TEXT NOT NULL,
        UNIQUE (checkout_hash, attempt));
      CREATE UNIQUE INDEX IF NOT EXISTS one_active_attempt ON attempts(checkout_hash) WHERE active = 1;
      CREATE UNIQUE INDEX IF NOT EXISTS one_settled_attempt ON attempts(checkout_hash) WHERE settled = 1;
      CREATE UNIQUE INDEX IF NOT EXISTS one_nonce ON attempts(auth_nonce);
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, checkout_hash TEXT NOT NULL, at TEXT NOT NULL, state TEXT NOT NULL, detail TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT, checkout_hash TEXT, tool TEXT NOT NULL, at TEXT NOT NULL, ok INTEGER NOT NULL,
        mock INTEGER NOT NULL, input TEXT NOT NULL, output TEXT NOT NULL);
    `);
  }

  private tx<T>(fn: () => T): T {
    return this.db.transaction(fn).immediate();
  }

  private row(r: Record<string, unknown> | undefined): PaymentRow | undefined {
    if (!r) return undefined;
    return {
      checkoutHash: r.checkout_hash as string, rail: r.rail as PaymentRow["rail"], state: r.state as State, mandateId: r.mandate_id as string,
      mock: !!r.mock, version: r.version as number, createdAt: r.created_at as string, updatedAt: r.updated_at as string,
      data: JSON.parse(r.data as string),
    };
  }

  createPayment(p: Omit<PaymentRow, "version" | "createdAt" | "updatedAt">): PaymentRow {
    const now = new Date().toISOString();
    return this.tx(() => {
      if (this.getPayment(p.checkoutHash)) throw new StoreConflictError(`payment ${p.checkoutHash} already exists`);
      this.db
        .prepare("INSERT INTO payments VALUES (?,?,?,?,?,?,?,?,?)")
        .run(p.checkoutHash, p.rail, p.state, p.mandateId, p.mock ? 1 : 0, 1, now, now, enc(p.data));
      this.db.prepare("INSERT INTO events (checkout_hash, at, state, detail) VALUES (?,?,?,?)").run(p.checkoutHash, now, p.state, enc({ mock: p.mock }));
      return this.getPayment(p.checkoutHash)!;
    });
  }

  getPayment(h: string): PaymentRow | undefined {
    return this.row(this.db.prepare("SELECT * FROM payments WHERE checkout_hash = ?").get(h) as Record<string, unknown> | undefined);
  }

  transition(h: string, from: State, to: State, patch: Record<string, unknown> = {}, detail: Record<string, unknown> = {}): PaymentRow {
    if (!canTransition(from, to)) throw new StoreConflictError(`illegal transition ${from} → ${to}`);
    return this.write(h, from, to, patch, detail);
  }

  patch(h: string, state: State, patch: Record<string, unknown>): PaymentRow {
    return this.write(h, state, state, patch, undefined);
  }

  private write(h: string, from: State, to: State, patch: Record<string, unknown>, detail: Record<string, unknown> | undefined): PaymentRow {
    const now = new Date().toISOString();
    return this.tx(() => {
      const cur = this.getPayment(h);
      if (!cur) throw new StoreConflictError(`unknown payment ${h}`);
      if (cur.state !== from) throw new StoreConflictError(`payment ${h} is ${cur.state}, expected ${from}`);
      const data = { ...cur.data, ...patch };
      const r = this.db
        .prepare("UPDATE payments SET state = ?, data = ?, version = version + 1, updated_at = ? WHERE checkout_hash = ? AND version = ?")
        .run(to, enc(data), now, h, cur.version);
      if (r.changes !== 1) throw new StoreConflictError(`concurrent update of ${h}`);
      if (detail !== undefined) this.db.prepare("INSERT INTO events (checkout_hash, at, state, detail) VALUES (?,?,?,?)").run(h, now, to, enc(detail));
      return this.getPayment(h)!;
    });
  }

  upsertAttempt(a: AttemptRow): void {
    this.tx(() => {
      this.db
        .prepare(`INSERT INTO attempts VALUES (?,?,?,?,?,?,?,?)
          ON CONFLICT(reservation_key) DO UPDATE SET state = excluded.state, active = excluded.active, settled = excluded.settled, data = excluded.data`)
        .run(a.reservationKey, a.checkoutHash, a.attempt, a.authNonce.toLowerCase(), a.state, a.active ? 1 : 0, a.settled ? 1 : 0, enc(a.data));
    });
  }

  private attemptRow(r: Record<string, unknown> | undefined): AttemptRow | undefined {
    if (!r) return undefined;
    return {
      reservationKey: r.reservation_key as string, checkoutHash: r.checkout_hash as string, attempt: r.attempt as number,
      authNonce: r.auth_nonce as string, state: r.state as State, active: !!r.active, settled: !!r.settled, data: JSON.parse(r.data as string),
    };
  }

  getAttempt(k: string): AttemptRow | undefined {
    return this.attemptRow(this.db.prepare("SELECT * FROM attempts WHERE reservation_key = ?").get(k) as Record<string, unknown> | undefined);
  }

  attemptsOf(h: string): AttemptRow[] {
    return (this.db.prepare("SELECT * FROM attempts WHERE checkout_hash = ? ORDER BY attempt").all(h) as Record<string, unknown>[]).map((r) => this.attemptRow(r)!);
  }

  activeAttempt(h: string): AttemptRow | undefined {
    return this.attemptRow(this.db.prepare("SELECT * FROM attempts WHERE checkout_hash = ? AND active = 1").get(h) as Record<string, unknown> | undefined);
  }

  nonTerminal(terminal: ReadonlySet<string>): PaymentRow[] {
    return (this.db.prepare("SELECT * FROM payments ORDER BY created_at").all() as Record<string, unknown>[])
      .map((r) => this.row(r)!)
      .filter((p) => !terminal.has(p.state));
  }

  byState(state: State, limit = 500, newestFirst = false): PaymentRow[] {
    return (this.db.prepare(`SELECT * FROM payments WHERE state = ? ORDER BY ${newestFirst ? "updated_at DESC" : "created_at"} LIMIT ?`).all(state, Math.max(1, Math.min(limit, 5000))) as Record<string, unknown>[]).map((r) => this.row(r)!);
  }

  recent(limit: number): PaymentRow[] {
    return (this.db.prepare("SELECT * FROM payments ORDER BY created_at DESC LIMIT ?").all(Math.max(1, Math.min(limit, 500))) as Record<string, unknown>[]).map((r) => this.row(r)!);
  }

  events(h: string, afterId = 0): EventRow[] {
    return (this.db.prepare("SELECT * FROM events WHERE checkout_hash = ? AND id > ? ORDER BY id").all(h, afterId) as Record<string, unknown>[]).map((r) => ({
      id: r.id as number, checkoutHash: r.checkout_hash as string, at: r.at as string, state: r.state as string, detail: JSON.parse(r.detail as string),
    }));
  }

  snapshot(h: string | null, tool: string, input: unknown, output: unknown, ok: boolean, mock: boolean): void {
    this.tx(() => {
      this.db
        .prepare("INSERT INTO snapshots (checkout_hash, tool, at, ok, mock, input, output) VALUES (?,?,?,?,?,?,?)")
        .run(h, tool, new Date().toISOString(), ok ? 1 : 0, mock ? 1 : 0, enc(input ?? null), enc(output ?? null));
    });
  }

  snapshots(h: string) {
    return (this.db.prepare("SELECT * FROM snapshots WHERE checkout_hash = ? ORDER BY id").all(h) as Record<string, unknown>[]).map((r) => ({
      tool: r.tool as string, at: r.at as string, ok: !!r.ok, mock: !!r.mock, input: JSON.parse(r.input as string), output: JSON.parse(r.output as string),
    }));
  }

  close(): void {
    this.db.close();
  }
}
