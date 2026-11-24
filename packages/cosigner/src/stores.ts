/** Durable co-signer state: the signed set (rule 8) and the public refusal feed. Both are JSON-lines with fsync. */
import { JsonlFile } from "@chainpe/node-kit";
import type { CosignedTransfer, CosignLedger, Refusal } from "./rules.js";

/** Append-only set of (kind, from, nonce) keys. `record` returns only after fsync — call it BEFORE the final round. */
export class SignedSet {
  private readonly set = new Set<string>();
  private readonly file: JsonlFile<{ k: string; sessionId: string; at: string }>;
  constructor(path: string) {
    this.file = new JsonlFile(path);
    for (const r of this.file.readAll()) this.set.add(r.k);
  }
  has(k: string): boolean {
    return this.set.has(k);
  }
  record(k: string, sessionId: string): void {
    if (this.set.has(k)) throw new Error(`replay key already recorded (${k})`); // two sessions can never both pass this point
    this.file.append({ k, sessionId, at: new Date().toISOString() }); // throws on I/O error → session aborts (fail closed)
    this.set.add(k);
  }
  get size(): number {
    return this.set.size;
  }
}

export class RefusalLog {
  private readonly file: JsonlFile<Refusal>;
  private readonly cache: Refusal[];
  constructor(path: string, private readonly maxServed = 500) {
    this.file = new JsonlFile(path);
    this.cache = this.file.readAll();
  }
  add(r: Refusal): void {
    this.file.append(r);
    this.cache.push(r);
    if (this.cache.length > this.maxServed * 2) this.cache.splice(0, this.cache.length - this.maxServed);
  }
  /** Most recent first. */
  list(limit = 100): Refusal[] {
    return this.cache.slice(-Math.min(limit, this.maxServed)).reverse();
  }
}

/** Rule 10 bookkeeping: every co-signed transfer stays "open" until its budget accounting is closed (ADR-006). */
export class CosignedLedger implements CosignLedger {
  private readonly file: JsonlFile<({ t: "signed" } & CosignedTransfer & { at: string }) | { t: "closed"; nonce: string; reason: string; at: string }>;
  private readonly openMap = new Map<string, CosignedTransfer>();
  constructor(path: string) {
    this.file = new JsonlFile(path);
    for (const r of this.file.readAll()) {
      if (r.t === "signed") this.openMap.set(r.nonce.toLowerCase(), { from: r.from, nonce: r.nonce, reservationKey: r.reservationKey, paymentChainId: r.paymentChainId, token: r.token, validBefore: r.validBefore, at: r.at });
      else this.openMap.delete(r.nonce.toLowerCase());
    }
  }
  /** fsync'd — called in the same beforeFinal hook as the replay record, before the last round is released. */
  add(t: CosignedTransfer): void {
    this.file.append({ t: "signed", ...t, at: new Date().toISOString() });
    this.openMap.set(t.nonce.toLowerCase(), t);
  }
  open(): CosignedTransfer[] {
    return [...this.openMap.values()];
  }
  close(nonce: string, reason: string): void {
    if (!this.openMap.has(nonce.toLowerCase())) return;
    this.file.append({ t: "closed", nonce, reason, at: new Date().toISOString() });
    this.openMap.delete(nonce.toLowerCase());
  }
}

/**
 * ADR-014 D1: the PUBLIC-SAFE approval record — one per completed 2-of-2 co-sign, served at GET /v1/approvals next to the
 * refusal feed. Allowlisted fields only (built field by field, never by spreading a request): what was co-signed (kind,
 * from, nonce, reservationKey, chain, token, the digest WE computed) and the rule count the gate returned. No session id,
 * no signature, no share, no certificate, no RPC detail. It is the co-signer's own report ("from the co-signer's records");
 * the Card fills `rulesPassed` from it only when (from, nonce, reservationKey) match the chain-verified payment.
 */
export interface ApprovalRecord {
  at: string;
  kind: "transfer" | "cancel";
  from: string;
  nonce: string;
  reservationKey: string | null;
  paymentChainId: number | null;
  token: string | null;
  digest: string;
  rulesPassed: number;
  rulesetVersion: string;
}
export const RULESET_VERSION = "chainpe-cosigner rules 1-11 (DATA-FORMATS §11)";

const HEX = (v: unknown, n: number) => (typeof v === "string" && new RegExp(`^0x[0-9a-fA-F]{${n}}$`).test(v) ? v : null);

export function approvalRecord(p: { kind: string; from: string; nonce: string; digest: string; rulesPassed: number; cosigned?: { reservationKey: string; paymentChainId: number; token: string } }, at = new Date().toISOString()): ApprovalRecord {
  return {
    at, kind: p.kind === "cancel" ? "cancel" : "transfer", from: HEX(p.from, 40) ?? "", nonce: HEX(p.nonce, 64) ?? "",
    reservationKey: HEX(p.cosigned?.reservationKey, 64), paymentChainId: Number.isSafeInteger(p.cosigned?.paymentChainId) ? p.cosigned!.paymentChainId : null,
    token: HEX(p.cosigned?.token, 40), digest: HEX(p.digest, 64) ?? "", rulesPassed: Number.isSafeInteger(p.rulesPassed) ? p.rulesPassed : 0, rulesetVersion: RULESET_VERSION,
  };
}

export class ApprovalLog {
  private readonly file: JsonlFile<ApprovalRecord>;
  private readonly cache: ApprovalRecord[];
  constructor(path: string, private readonly maxServed = 500) {
    this.file = new JsonlFile(path);
    this.cache = this.file.readAll();
  }
  add(r: ApprovalRecord): void {
    this.file.append(r);
    this.cache.push(r);
    if (this.cache.length > this.maxServed * 2) this.cache.splice(0, this.cache.length - this.maxServed);
  }
  /** Most recent first. */
  list(limit = 100): ApprovalRecord[] {
    return this.cache.slice(-Math.min(limit, this.maxServed)).reverse();
  }
}
