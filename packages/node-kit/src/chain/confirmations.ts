/**
 * Confirmation depth per chain (ADR-007 D2). One table used by the tx sender, the Guardian, the seller's RPC check and
 * the co-signer's reservation read, so every component waits for the same depth. Override per process with
 * CONFIRMATIONS_<chainId>=N (e.g. CONFIRMATIONS_133=4).
 */
export interface ChainTiming {
  /** blocks on top of (and including) the tx's block before we act on it */
  confirmations: number;
  /** measured average block time in ms (read-only measurement, ADR-007 evidence) */
  blockTimeMs: number;
  /** a tx with no receipt this long after its last broadcast is replaced (wall clock, ADR-007 D2) */
  stuckMs: number;
  /** receipt wait timeout before the tx is reported stuck */
  receiptTimeoutMs: number;
}

/**
 * ADR-007 D2 (judge verdict): depth only — no `safe`/`finalized` tags on the hot path (HSK testnet's safe head lags
 * ~45–55 min; the HSP quote lock is 5 min). Every depth is ≈ 10 s or more of chain time.
 *   133 / 177: 5 × 2.0 s ≈ 10 s · 84532: 50 × 0.2 s ≈ 10 s · 11155111: 3 × 12.3 s ≈ 37 s
 * 177's block time is assumed equal to 133's until measured on Dec 1 (runbook step "measure mainnet").
 */
export const CHAIN_TIMING: Record<number, ChainTiming> = {
  31337: { confirmations: 1, blockTimeMs: 1000, stuckMs: 10_000, receiptTimeoutMs: 30_000 },
  133: { confirmations: 5, blockTimeMs: 2000, stuckMs: 30_000, receiptTimeoutMs: 180_000 },
  177: { confirmations: 5, blockTimeMs: 2000, stuckMs: 30_000, receiptTimeoutMs: 180_000 },
  84532: { confirmations: 50, blockTimeMs: 200, stuckMs: 30_000, receiptTimeoutMs: 180_000 },
  11155111: { confirmations: 3, blockTimeMs: 12_300, stuckMs: 60_000, receiptTimeoutMs: 360_000 },
};

const DEFAULT: ChainTiming = { confirmations: 5, blockTimeMs: 2000, stuckMs: 30_000, receiptTimeoutMs: 180_000 };

/** True if the chain has a measured row (the co-signer refuses to start for a chain that has none — ADR-007 D2). */
export const hasChainTiming = (chainId: number): boolean => chainId in CHAIN_TIMING;

/**
 * Timing for a chain. Local Hardhat nodes imitate 133/84532 by chain id (ADR-005 D1), so `local: true` forces 1
 * confirmation for loopback RPCs — the tables above are for real networks.
 */
export function chainTiming(chainId: number, o: { local?: boolean; env?: Record<string, string | undefined> } = {}): ChainTiming {
  const base = CHAIN_TIMING[chainId] ?? DEFAULT;
  const env = o.env ?? process.env;
  const override = env[`CONFIRMATIONS_${chainId}`];
  const t = o.local ? { ...base, confirmations: 1, stuckMs: 2_000, receiptTimeoutMs: 30_000, blockTimeMs: 250 } : { ...base };
  // ADR-009 A9: an override may only RAISE the depth on a real network (never below the measured table)
  if (override && /^\d+$/.test(override) && Number(override) >= 1) t.confirmations = o.local ? Number(override) : Math.max(Number(override), base.confirmations);
  return t;
}
