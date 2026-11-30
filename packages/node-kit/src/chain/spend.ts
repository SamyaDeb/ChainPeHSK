/**
 * SESSION_SPEND_CAP guard (Phase 3 hard rule): caps on test-USDC per payment / in total and on native gas per chain,
 * enforced in code. State is an append-only JSON-lines ledger shared by every process of a session (Guardian, scripts,
 * the hsp-mock relayer): each record is fsync'd before the side effect it covers. Records are idempotent by `id`.
 *
 * A public-chain sender without a ledger refuses to send (see TxSender) — the cap cannot be skipped by forgetting it.
 */
import { JsonlFile } from "../durable.js";
import { withFileLockSync } from "../lock.js";

export interface SpendCaps {
  /** Max test-USDC (6-decimals raw) per payment. */
  usdcPerPayment: bigint;
  /** Max test-USDC (raw) across all payments of the session. */
  usdcTotal: bigint;
  /** Max native gas (wei) per chain id across the session; chains not listed are uncapped (local chains only). */
  nativeTotal: Record<number, bigint>;
}

/** Phase 3 caps: ≤ 1 USDC per payment, ≤ 25 USDC total, ≤ 5 testnet HSK; small ETH caps on the payment testnets. */
export const PHASE3_CAPS: SpendCaps = {
  usdcPerPayment: 1_000_000n,
  usdcTotal: 25_000_000n,
  // Phase 7: HSK mainnet 177 — the fork-rehearsal budget (docs/evidence/mainnet-fork-rehearsal.md) is ≈ 48 HSK with 2×
  // headroom across deployer + Guardian writer + principal; the session ledger refuses anything beyond 50 HSK
  nativeTotal: { 133: 5n * 10n ** 18n, 177: 50n * 10n ** 18n, 84532: 5n * 10n ** 16n, 11155111: 5n * 10n ** 16n },
};

export interface SpendRecord {
  id: string;
  kind: "usdc" | "gas";
  chainId: number;
  /** raw units (USDC 6 decimals) or wei, as a decimal string */
  amount: string;
  label: string;
  txHash?: string;
  at: string;
  /** "reserve" = worst-case hold before the side effect; "actual" = measured after; "void" cancels a hold */
  phase: "hold" | "actual" | "void";
}

export class SpendCapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpendCapError";
  }
}

export class SpendLedger {
  private readonly file: JsonlFile<SpendRecord>;
  constructor(readonly path: string, readonly caps: SpendCaps = PHASE3_CAPS) {
    this.file = new JsonlFile<SpendRecord>(path);
  }

  /** Effective records: per id the latest record wins (actual replaces hold; void removes). */
  private effective(): SpendRecord[] {
    const byId = new Map<string, SpendRecord>();
    for (const r of this.file.readAll()) byId.set(`${r.kind}:${r.id}`, r);
    return [...byId.values()].filter((r) => r.phase !== "void");
  }

  totals(): { usdc: bigint; gas: Map<number, bigint>; records: number } {
    let usdc = 0n;
    const gas = new Map<number, bigint>();
    const eff = this.effective();
    for (const r of eff) {
      if (r.kind === "usdc") usdc += BigInt(r.amount);
      else gas.set(r.chainId, (gas.get(r.chainId) ?? 0n) + BigInt(r.amount));
    }
    return { usdc, gas, records: eff.length };
  }

  /** Holds `amount` test-USDC for payment `id` (idempotent per id) or throws SpendCapError. */
  holdUsdc(id: string, chainId: number, amount: bigint, label: string): void {
    if (amount > this.caps.usdcPerPayment) throw new SpendCapError(`payment ${id}: ${amount} raw USDC > per-payment cap ${this.caps.usdcPerPayment}`);
    // ADR-010 A14: check-then-append under a cross-process lock (Guardian, relayer and scripts share the ledger)
    withFileLockSync(this.path, () => {
      const existing = this.effective().find((r) => r.kind === "usdc" && r.id === id);
      const prior = existing ? BigInt(existing.amount) : 0n;
      const total = this.totals().usdc - prior + amount;
      if (total > this.caps.usdcTotal) throw new SpendCapError(`payment ${id}: session USDC total would be ${total} raw > cap ${this.caps.usdcTotal}`);
      this.file.append({ id, kind: "usdc", chainId, amount: amount.toString(), label, at: new Date().toISOString(), phase: "hold" });
    });
  }

  /** Records that a held payment definitely did not move money (cancelled / never signed) — frees the hold. */
  voidUsdc(id: string, label: string): void {
    this.file.append({ id, kind: "usdc", chainId: 0, amount: "0", label, at: new Date().toISOString(), phase: "void" });
  }

  /** Holds a worst-case gas cost (gas × maxFee) for tx `id` on `chainId`, or throws. */
  holdGas(id: string, chainId: number, wei: bigint, label: string): void {
    const cap = this.caps.nativeTotal[chainId];
    withFileLockSync(this.path, () => {
      if (cap !== undefined) {
        // ADR-010 review #1: a re-hold of the same id REPLACES its earlier hold (latest record wins) — never count it twice
        const prior = this.effective().find((r) => r.kind === "gas" && r.id === id);
        const used = (this.totals().gas.get(chainId) ?? 0n) - (prior && prior.chainId === chainId ? BigInt(prior.amount) : 0n);
        if (used + wei > cap) throw new SpendCapError(`tx ${label}: gas would bring chain ${chainId} to ${used + wei} wei > session cap ${cap}`);
      }
      this.file.append({ id, kind: "gas", chainId, amount: wei.toString(), label, at: new Date().toISOString(), phase: "hold" });
    });
  }

  /** Replaces the hold with the measured cost (gasUsed × effectiveGasPrice). */
  actualGas(id: string, chainId: number, wei: bigint, label: string, txHash: string): void {
    this.file.append({ id, kind: "gas", chainId, amount: wei.toString(), label, txHash, at: new Date().toISOString(), phase: "actual" });
  }

  voidGas(id: string, label: string): void {
    this.file.append({ id, kind: "gas", chainId: 0, amount: "0", label, at: new Date().toISOString(), phase: "void" });
  }

  report(): { usdcRaw: string; gasWei: Record<string, string>; caps: { usdcPerPayment: string; usdcTotal: string; nativeTotal: Record<string, string> } } {
    const t = this.totals();
    return {
      usdcRaw: t.usdc.toString(),
      gasWei: Object.fromEntries([...t.gas].map(([k, v]) => [String(k), v.toString()])),
      caps: {
        usdcPerPayment: this.caps.usdcPerPayment.toString(),
        usdcTotal: this.caps.usdcTotal.toString(),
        nativeTotal: Object.fromEntries(Object.entries(this.caps.nativeTotal).map(([k, v]) => [k, v.toString()])),
      },
    };
  }
}

/** The session ledger named by SESSION_SPEND_FILE, if set. */
export function spendLedgerFromEnv(env: Record<string, string | undefined> = process.env): SpendLedger | undefined {
  const p = env.SESSION_SPEND_FILE?.trim();
  return p ? new SpendLedger(p) : undefined;
}
