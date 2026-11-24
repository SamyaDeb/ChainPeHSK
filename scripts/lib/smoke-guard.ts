/**
 * The ONLY code path allowed to write to HSK mainnet (177) before the Phase 7 unlock (Phase 4 §3.6, hard rule): one
 * contract-creation tx of the SmokeTest artifact, from the dedicated smoke key, ≤ 0.5 HSK in total. It does NOT touch
 * `SEND_ALLOWED_CHAIN_IDS` (177 stays out of the general allowlist — deploy.md §6 is the reviewed unlock).
 *
 * Pure checks, unit-tested in scripts/test/smoke-guard.test.ts. Every check runs right before the signature.
 */
import { getAddress, type Address, type Hex } from "viem";

export const SMOKE_CHAIN_ID = 177;
/** hard cap on everything the smoke key may ever spend (all attempts, worst case) */
export const SMOKE_CAP_WEI = 5n * 10n ** 17n; // 0.5 HSK
/** SmokeTest deploys for ≈ 150–250 k gas; anything far above is not our artifact or a mispriced estimate */
export const SMOKE_MAX_GAS = 600_000n;
export const SMOKE_GATE_LINE = "MAINNET_SMOKE: APPROVED";

export class SmokeGuardError extends Error {
  constructor(m: string) {
    super(m);
    this.name = "SmokeGuardError";
  }
}

export interface SmokeTx {
  chainId: number;
  to?: Address | null;
  data: Hex;
  value: bigint;
  gas: bigint;
  maxFeePerGas: bigint;
}

/** Throws unless `tx` is exactly the SmokeTest contract creation on chain 177 within the remaining budget. */
export function assertSmokeTx(p: { rpcChainId: number; tx: SmokeTx; artifactBytecode: Hex; spentWei: bigint; capWei?: bigint }): void {
  const cap = p.capWei ?? SMOKE_CAP_WEI;
  if (cap > SMOKE_CAP_WEI) throw new SmokeGuardError(`smoke cap ${cap} above the hard cap ${SMOKE_CAP_WEI}`);
  if (p.rpcChainId !== SMOKE_CHAIN_ID) throw new SmokeGuardError(`RPC reports chain ${p.rpcChainId}, expected ${SMOKE_CHAIN_ID} — refusing to sign`);
  if (p.tx.chainId !== SMOKE_CHAIN_ID) throw new SmokeGuardError(`tx chainId ${p.tx.chainId} is not ${SMOKE_CHAIN_ID}`);
  if (p.tx.to !== undefined && p.tx.to !== null) throw new SmokeGuardError(`only a contract creation is allowed (tx has to=${p.tx.to})`);
  if (p.tx.value !== 0n) throw new SmokeGuardError("the smoke tx must not carry value");
  if (!/^0x[0-9a-fA-F]+$/.test(p.artifactBytecode) || p.artifactBytecode.length < 100) throw new SmokeGuardError("artifact bytecode missing");
  if (p.tx.data.toLowerCase() !== p.artifactBytecode.toLowerCase()) throw new SmokeGuardError("tx data is not the SmokeTest artifact bytecode — refusing");
  if (p.tx.gas <= 0n || p.tx.gas > SMOKE_MAX_GAS) throw new SmokeGuardError(`gas ${p.tx.gas} outside (0, ${SMOKE_MAX_GAS}]`);
  const worst = p.tx.gas * p.tx.maxFeePerGas;
  if (p.spentWei < 0n || p.spentWei + worst > cap) throw new SmokeGuardError(`worst case ${worst} wei + already spent ${p.spentWei} > cap ${cap} (0.5 HSK)`);
}

/** The approval gate: an exact line in docs/MANUAL-TASKS.md (start of line; quoted/indented text never counts). */
export function smokeApproved(manualTasks: string): boolean {
  return new RegExp(`^${SMOKE_GATE_LINE}\\s*$`, "m").test(manualTasks);
}

/** The smoke key must never be another role's key (a dedicated throwaway key). */
export function assertDedicatedKey(smoke: Address, others: (Address | undefined)[]): void {
  const s = getAddress(smoke);
  for (const o of others) if (o && getAddress(o) === s) throw new SmokeGuardError("MAINNET_SMOKE_KEY equals another role's key — it must be a dedicated key");
}

/** Spend accounting from the append-only smoke ledger: per tx the latest record wins (hold → actual). */
export function smokeSpent(records: { id: string; wei: string; phase: "hold" | "actual" | "void" }[]): bigint {
  const by = new Map<string, bigint>();
  for (const r of records) by.set(r.id, r.phase === "void" ? 0n : BigInt(r.wei));
  return [...by.values()].reduce((a, b) => a + b, 0n);
}
