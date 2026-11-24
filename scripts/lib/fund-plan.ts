/**
 * Pure funding plan for `npm run fund:roles` (ADR-010 A2): given each role's minimums and the balances read from chain,
 * compute exactly what the funder sends. No I/O — unit-tested in scripts/test/fund-plan.test.ts.
 *
 * Rules:
 * - native (HSK on 133, ETH on 84532): a role below its minimum (readiness floor) is topped up to its `nativeTarget`
 *   (ADR-013 A2: floor ≠ target, as R3 did for USDC; default target: minimum + 20 %) — only the shortfall;
 * - USDC (Base Sepolia only): a role below its minimum (readiness floor) is topped up to its `usdcTarget` (default: the
 *   minimum) — ADR-010 R3: floor ≠ target, so one payment does not drop a freshly funded payer to NO-GO;
 * - only roles in the plan input can ever be a recipient; the funder itself never is;
 * - an optional chain filter keeps one chain only;
 * - per-run caps (on top of TxSender's session ledger) refuse the whole plan, never a part of it.
 */
import { getAddress, type Address } from "viem";

export const FUND_BUFFER_BPS = 12_000n; // minimum + 20 %

export interface FundRole {
  role: string;
  to: Address;
  native?: Partial<Record<number, bigint>>;
  /** ADR-013 A2: the native level a role below its floor is topped up to (default: floor + 20 %) */
  nativeTarget?: Partial<Record<number, bigint>>;
  usdc?: Partial<Record<number, bigint>>;
  usdcTarget?: Partial<Record<number, bigint>>;
}

export interface FundItem {
  role: string;
  to: Address;
  chainId: number;
  kind: "native" | "usdc";
  amount: bigint;
}

export interface FundCaps {
  /** max native wei sent per chain per run */
  native: Record<number, bigint>;
  /** max USDC raw sent per run */
  usdc: bigint;
}

export interface FundPlanInput {
  roles: FundRole[];
  funder: Address;
  /** chains the funder can send on (others are ignored) */
  chains: number[];
  /** the chain that carries the USDC float */
  usdcChainId: number;
  /** Phase 7 A3: every chain that carries a USDC float (default: [usdcChainId]) — Base Sepolia + Eth Sepolia */
  usdcChainIds?: number[];
  nativeBalance: (chainId: number, a: Address) => bigint;
  usdcBalance: (a: Address, chainId: number) => bigint;
  onlyChain?: number;
}

export interface FundPlan {
  items: FundItem[];
  needNative: Record<number, bigint>;
  needUsdc: bigint;
  /** Phase 7 A3: the USDC shortfall per chain */
  needUsdcByChain: Record<number, bigint>;
}

export function planFunding(p: FundPlanInput): FundPlan {
  const funder = getAddress(p.funder);
  const items: FundItem[] = [];
  for (const r of p.roles) {
    const to = getAddress(r.to);
    if (to === funder) continue; // never "fund" the funder
    for (const [cid, min] of Object.entries(r.native ?? {})) {
      const id = Number(cid);
      if (min === undefined || !p.chains.includes(id)) continue;
      const have = p.nativeBalance(id, to);
      const target = r.nativeTarget?.[id] ?? (min * FUND_BUFFER_BPS) / 10_000n;
      if (target < min) throw new Error(`${r.role}: nativeTarget below its minimum`);
      if (have < min) items.push({ role: r.role, to, chainId: id, kind: "native", amount: target - have });
    }
    const usdcChains = p.usdcChainIds ?? [p.usdcChainId];
    for (const [cid, min] of Object.entries(r.usdc ?? {})) {
      const id = Number(cid);
      if (min === undefined || !usdcChains.includes(id)) continue;
      const have = p.usdcBalance(to, id);
      const target = r.usdcTarget?.[id] ?? min;
      if (target < min) throw new Error(`${r.role}: usdcTarget below its minimum`);
      if (have < min) items.push({ role: r.role, to, chainId: id, kind: "usdc", amount: target - have });
    }
  }
  const kept = p.onlyChain === undefined ? items : items.filter((i) => i.chainId === p.onlyChain);
  const needNative: Record<number, bigint> = {};
  for (const i of kept) if (i.kind === "native") needNative[i.chainId] = (needNative[i.chainId] ?? 0n) + i.amount;
  const needUsdc = kept.filter((i) => i.kind === "usdc").reduce((a, i) => a + i.amount, 0n);
  const needUsdcByChain: Record<number, bigint> = {};
  for (const i of kept) if (i.kind === "usdc") needUsdcByChain[i.chainId] = (needUsdcByChain[i.chainId] ?? 0n) + i.amount;
  return { items: kept, needNative, needUsdc, needUsdcByChain };
}

/** Throws if the plan exceeds the per-run caps (the whole plan is refused). */
export function assertWithinCaps(plan: FundPlan, caps: FundCaps): void {
  for (const [cid, need] of Object.entries(plan.needNative)) {
    const cap = caps.native[Number(cid)];
    if (cap === undefined) throw new Error(`fund-roles: no cap configured for chain ${cid} — refusing`);
    if (need > cap) throw new Error(`fund-roles: plan sends ${need} wei on chain ${cid} > per-run cap ${cap} — refusing`);
  }
  if (plan.needUsdc > caps.usdc) throw new Error(`fund-roles: plan sends ${plan.needUsdc} raw USDC > per-run cap ${caps.usdc} — refusing`);
}

/** `--chain <id>` parsing: absent → undefined; present but not one of the allowed chains → throws. */
export function parseOnlyChain(argv: string[], allowed: number[]): number | undefined {
  const i = argv.indexOf("--chain");
  if (i < 0) return undefined;
  const v = Number(argv[i + 1]);
  if (!Number.isInteger(v) || !allowed.includes(v)) throw new Error(`--chain must be one of ${allowed.join(", ")}`);
  return v;
}

/**
 * ADR-013 A2: the pre-flight top-up step of the testnet e2e entry points. PURE: given the plan, the funder's balances and
 * the caps, decide whether to send (`fund:roles --send`), do nothing, or stop with ONE clear message naming the funder and
 * the exact amount to send it. `gasPerTx` is the worst-case gas per funding tx on each chain (the funder pays it too).
 */
export type TopUpDecision = { action: "none"; message: string } | { action: "send"; message: string } | { action: "stop"; message: string; shortfall: { chainId: number; kind: "native" | "usdc"; amount: bigint }[] };

export function decideTopUp(p: { plan: FundPlan; funder: Address; funderNative: Record<number, bigint>; funderUsdc: bigint; /** Phase 7 A3: per-chain funder USDC (else `funderUsdc` covers the single USDC chain) */ funderUsdcByChain?: Record<number, bigint>; caps: FundCaps; gasPerTx: Record<number, bigint>; fmt: (chainId: number, kind: "native" | "usdc", v: bigint) => string }): TopUpDecision {
  if (!p.plan.items.length) return { action: "none", message: "every role is at or above its floor — no top-up needed" };
  try {
    assertWithinCaps(p.plan, p.caps);
  } catch (e) {
    return { action: "stop", message: `pre-flight top-up refused: ${(e as Error).message}`, shortfall: [] };
  }
  const shortfall: { chainId: number; kind: "native" | "usdc"; amount: bigint }[] = [];
  const txs: Record<number, bigint> = {};
  for (const i of p.plan.items) txs[i.chainId] = (txs[i.chainId] ?? 0n) + 1n;
  for (const [cid, n] of Object.entries(txs)) {
    const id = Number(cid);
    const need = (p.plan.needNative[id] ?? 0n) + n * (p.gasPerTx[id] ?? 0n);
    const have = p.funderNative[id] ?? 0n;
    if (have < need) shortfall.push({ chainId: id, kind: "native", amount: need - have });
  }
  if (p.funderUsdcByChain) {
    for (const [cid, need] of Object.entries(p.plan.needUsdcByChain)) {
      const have = p.funderUsdcByChain[Number(cid)] ?? 0n;
      if (have < need) shortfall.push({ chainId: Number(cid), kind: "usdc", amount: need - have });
    }
  } else if (p.funderUsdc < p.plan.needUsdc) shortfall.push({ chainId: p.plan.items.find((i) => i.kind === "usdc")!.chainId, kind: "usdc", amount: p.plan.needUsdc - p.funderUsdc });
  if (shortfall.length) {
    const what = shortfall.map((s) => `${p.fmt(s.chainId, s.kind, s.amount)}`).join(" + ");
    return { action: "stop", shortfall, message: `The testnet funder ${getAddress(p.funder)} is short: send it at least ${what} (faucets: https://faucet.hsk.xyz · https://faucet.circle.com), then re-run.` };
  }
  return { action: "send", message: `topping up ${p.plan.items.length} role balance(s) from the funder (within the per-run caps)` };
}
