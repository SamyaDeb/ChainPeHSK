/**
 * Live-HSP guard (Phase 3 hard rules), enforced in code for HSP_MODE=live, shared by every process on this machine
 * (Guardian, sellers, go-live) through small files in HSP_GUARD_DIR (default `.data/` under the working directory):
 *  - ≤ 1 request per second overall (cross-process pacing: `hsp-rate.json` holds the next free slot);
 *  - ≤ HSP_LIVE_PAYMENT_CAP live payments per session (default 10; `hsp-live-payments.json` counts submit_payment);
 *  - Cloudflare latch: the first 403 / challenge / unexpected HTML writes `hsp-cloudflare-latch.json` (timestamped) and
 *    EVERY process refuses all further live calls until a human deletes it (fall back to HSP_MODE=mock).
 * Mock mode is untouched.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withFileLockSync } from "@chainpe/node-kit";
import { HspBlockedError } from "./errors.js";

export interface LiveGuardOptions {
  dir?: string;
  minIntervalMs?: number;
  paymentCap?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class LiveGuard {
  readonly dir: string;
  readonly minIntervalMs: number;
  readonly paymentCap: number;
  constructor(o: LiveGuardOptions = {}, env: Record<string, string | undefined> = process.env) {
    this.dir = o.dir ?? env.HSP_GUARD_DIR ?? join(process.cwd(), ".data");
    this.minIntervalMs = o.minIntervalMs ?? Number(env.HSP_MIN_INTERVAL_MS ?? 1000);
    this.paymentCap = o.paymentCap ?? Number(env.HSP_LIVE_PAYMENT_CAP ?? 10);
    // ADR-009: a malformed value must never disable a guard (NaN compares false)
    if (!Number.isInteger(this.paymentCap) || this.paymentCap < 0 || this.paymentCap > 10) throw new Error("HSP_LIVE_PAYMENT_CAP must be an integer 0–10");
    if (!Number.isFinite(this.minIntervalMs) || this.minIntervalMs < (o.minIntervalMs !== undefined || env.VITEST ? 0 : 1000)) throw new Error("HSP_MIN_INTERVAL_MS must be ≥ 1000");
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  get latchFile(): string {
    return join(this.dir, "hsp-cloudflare-latch.json");
  }

  private write(file: string, data: unknown): void {
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    renameSync(tmp, file);
  }

  private read<T>(file: string, dflt: T): T {
    try {
      return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : dflt;
    } catch {
      return dflt;
    }
  }

  /** Throws if any process tripped the Cloudflare latch. */
  assertNotLatched(): void {
    if (existsSync(this.latchFile)) {
      const l = this.read<{ at?: string; status?: number }>(this.latchFile, {});
      throw new HspBlockedError(`HSP live calls are latched off since ${l.at ?? "?"} (HTTP ${l.status ?? "?"}) — fix the allowlist with HashKey, then delete ${this.latchFile}`, l, undefined);
    }
  }

  trip(status: number | undefined, body: string, tool: string | undefined): void {
    if (!existsSync(this.latchFile)) this.write(this.latchFile, { at: new Date().toISOString(), status, tool, bodyStart: body.slice(0, 200), pid: process.pid });
  }

  /** Waits for a free slot: `slots` requests (e.g. connect = initialize + tools/list + notification ≈ 3). */
  /** Returns the start (ms) of the slot it reserved — reserved under the cross-process lock. */
  async pace(slots = 1): Promise<number> {
    const file = join(this.dir, "hsp-rate.json");
    for (;;) {
      // ADR-010 A14: read-check-write of the next free slot is atomic across processes
      const wait = withFileLockSync(file, () => {
        const { next } = this.read<{ next: number }>(file, { next: 0 });
        const now = Date.now();
        if (now >= next) {
          this.write(file, { next: now + this.minIntervalMs * slots, pid: process.pid });
          return { reserved: now };
        }
        return { wait: next - now };
      });
      if ("reserved" in wait && wait.reserved !== undefined) return wait.reserved;
      await sleep(Math.min(wait.wait ?? 0, 1000));
    }
  }

  /** Counts a live submit_payment; refuses beyond the session cap. */
  reservePayment(paymentDetailsId: string): void {
    const file = join(this.dir, "hsp-live-payments.json");
    withFileLockSync(file, () => {
      const cur = this.read<{ payments: { id: string; at: string }[] }>(file, { payments: [] });
      if (cur.payments.some((p) => p.id === paymentDetailsId)) return;
      if (cur.payments.length >= this.paymentCap) throw new HspBlockedError(`live HSP payment cap reached (${this.paymentCap} this session) — refusing submit_payment`, cur, "submit_payment");
      cur.payments.push({ id: paymentDetailsId, at: new Date().toISOString() });
      this.write(file, cur);
    });
  }

  livePayments(): number {
    return this.read<{ payments: unknown[] }>(join(this.dir, "hsp-live-payments.json"), { payments: [] }).payments.length;
  }
}
