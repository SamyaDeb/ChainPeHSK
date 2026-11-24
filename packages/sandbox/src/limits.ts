/**
 * Rate limits + kill switch for the single-host sandbox (ADR-020 D2): sliding windows per IP (hour, day) and global
 * (hour, day) in SQLite (better-sqlite3, as the Guardian), so a restart or crash loop does not reset them, plus an
 * in-flight cap. FAIL CLOSED: if the store cannot be read or written, the attempt is refused (`store_unavailable`).
 * The kill switch is `SANDBOX_PAUSED=yes` OR the pause file existing (an operator can `touch` it without a restart).
 */
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import Database from "better-sqlite3";

export interface LimitConfig {
  perIpHour: number;
  perIpDay: number;
  globalHour: number;
  globalDay: number;
  maxInFlight: number;
}

export const DEFAULT_LIMITS: LimitConfig = { perIpHour: 3, perIpDay: 6, globalHour: 20, globalDay: 60, maxInFlight: 2 };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export type LimitRefusal = "rate_limited_ip" | "rate_limited_global" | "busy" | "store_unavailable";

export class RateLimiter {
  private readonly db: Database.Database;
  private inFlight = 0;

  /** `file` = SQLite path (":memory:" when omitted — tests only). */
  constructor(
    readonly cfg: LimitConfig,
    file?: string,
    private readonly now: () => number = Date.now,
  ) {
    if (file && file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new Database(file ?? ":memory:");
    this.db.pragma("journal_mode = WAL");
    this.db.exec("CREATE TABLE IF NOT EXISTS hits (ip TEXT NOT NULL, at INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS hits_ip ON hits(ip, at); CREATE INDEX IF NOT EXISTS hits_at ON hits(at); CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);");
    // ADR-020 D2 (judge): no visitor IP is stored in plain text — only a salted SHA-256 (salt kept in this store)
    const row = this.db.prepare("SELECT v FROM meta WHERE k = 'salt'").get() as { v: string } | undefined;
    this.salt = row?.v ?? randomBytes(16).toString("hex");
    if (!row) this.db.prepare("INSERT INTO meta (k, v) VALUES ('salt', ?)").run(this.salt);
  }

  private readonly salt: string;
  private key(ip: string): string {
    return createHash("sha256").update(`${this.salt}|${ip}`).digest("hex").slice(0, 32);
  }

  /** Atomically checks AND records one attempt (one synchronous transaction: no interleaving → no race). */
  take(visitorIp: string): { ok: true; release: () => void } | { ok: false; code: LimitRefusal; retryAfterS: number } {
    const t = this.now();
    let ip: string;
    try {
      ip = this.key(visitorIp);
    } catch {
      return { ok: false, code: "store_unavailable", retryAfterS: 60 };
    }
    try {
      return this.db.transaction(() => {
        this.db.prepare("DELETE FROM hits WHERE at <= ?").run(t - DAY);
        const count = (sql: string, ...a: unknown[]) => this.db.prepare(sql).get(...a) as { n: number; first: number | null };
        const ipH = count("SELECT COUNT(*) n, MIN(at) first FROM hits WHERE ip = ? AND at > ?", ip, t - HOUR);
        const ipD = count("SELECT COUNT(*) n, MIN(at) first FROM hits WHERE ip = ?", ip);
        const gH = count("SELECT COUNT(*) n, MIN(at) first FROM hits WHERE at > ?", t - HOUR);
        const gD = count("SELECT COUNT(*) n, MIN(at) first FROM hits");
        const retry = (first: number | null, win: number) => Math.max(1, Math.ceil(((first ?? t) + win - t) / 1000));
        if (ipH.n >= this.cfg.perIpHour) return { ok: false as const, code: "rate_limited_ip" as const, retryAfterS: retry(ipH.first, HOUR) };
        if (ipD.n >= this.cfg.perIpDay) return { ok: false as const, code: "rate_limited_ip" as const, retryAfterS: retry(ipD.first, DAY) };
        if (gH.n >= this.cfg.globalHour) return { ok: false as const, code: "rate_limited_global" as const, retryAfterS: retry(gH.first, HOUR) };
        if (gD.n >= this.cfg.globalDay) return { ok: false as const, code: "rate_limited_global" as const, retryAfterS: retry(gD.first, DAY) };
        if (this.inFlight >= this.cfg.maxInFlight) return { ok: false as const, code: "busy" as const, retryAfterS: 30 };
        this.db.prepare("INSERT INTO hits (ip, at) VALUES (?, ?)").run(ip, t);
        this.inFlight++;
        let done = false;
        return {
          ok: true as const,
          release: () => {
            if (done) return;
            done = true;
            this.inFlight--;
          },
        };
      })();
    } catch {
      return { ok: false, code: "store_unavailable", retryAfterS: 60 }; // fail closed
    }
  }

  /** Headroom for GET /v1/sandbox/status (global only — never other visitors' IPs). */
  headroom(): { globalHourLeft: number; globalDayLeft: number; inFlight: number; maxInFlight: number } {
    const t = this.now();
    try {
      const h = (this.db.prepare("SELECT COUNT(*) n FROM hits WHERE at > ?").get(t - HOUR) as { n: number }).n;
      const d = (this.db.prepare("SELECT COUNT(*) n FROM hits WHERE at > ?").get(t - DAY) as { n: number }).n;
      return { globalHourLeft: Math.max(0, this.cfg.globalHour - h), globalDayLeft: Math.max(0, this.cfg.globalDay - d), inFlight: this.inFlight, maxInFlight: this.cfg.maxInFlight };
    } catch {
      return { globalHourLeft: 0, globalDayLeft: 0, inFlight: this.inFlight, maxInFlight: this.cfg.maxInFlight };
    }
  }

  close(): void {
    this.db.close();
  }
}

export function killSwitch(env: { SANDBOX_PAUSED?: boolean }, pauseFile?: string): { paused: boolean; by?: "env" | "file" } {
  if (env.SANDBOX_PAUSED) return { paused: true, by: "env" };
  if (pauseFile && existsSync(pauseFile)) return { paused: true, by: "file" };
  return { paused: false };
}
