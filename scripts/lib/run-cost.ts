/**
 * ADR-013 A2: the real per-run cost of a testnet e2e run, per role and chain, from the TxSender spend ledger
 * (`session-spend.jsonl`). PURE — unit-tested in scripts/test/fund-plan.test.ts.
 *   - only `actual` gas records count (gasUsed × effectiveGasPrice [+ value for a value-sending tx], ADR-010 A17);
 *     per id the latest record wins (a hold replaced by its actual, a void drops it);
 *   - funding transfers (`fund …` labels) are excluded: they move value between our own roles, they are not run cost;
 *   - the sender is the address inside the TxSender id (`<chainId>:<sender>:<ms>:<n>`), mapped to a role name.
 */
import { getAddress, type Address } from "viem";

export interface SpendRow { id: string; kind: "usdc" | "gas"; chainId: number; amount: string; label: string; at: string; phase: "hold" | "actual" | "void"; txHash?: string }

export interface RunCost { role: string; chainId: number; txs: number; wei: bigint }

export function measureRunCost(rows: SpendRow[], roleOf: (a: Address) => string | undefined, window: { since?: string; until?: string } = {}): RunCost[] {
  const eff = new Map<string, SpendRow>();
  for (const r of rows) eff.set(`${r.kind}:${r.id}`, r);
  const out = new Map<string, RunCost>();
  for (const r of eff.values()) {
    if (r.kind !== "gas" || r.phase !== "actual" || /^fund /.test(r.label)) continue;
    // review LOW: compare instants, not ISO strings ("…T15:54Z" vs "…T15:54:12.345Z" sorts wrong as text)
    const t = Date.parse(r.at);
    if ((window.since && t < Date.parse(window.since)) || (window.until && t > Date.parse(window.until))) continue;
    const parts = r.id.split(":");
    let sender: Address;
    try {
      sender = getAddress(parts[1] ?? "");
    } catch {
      continue;
    }
    const role = roleOf(sender) ?? sender;
    const k = `${role}@${r.chainId}`;
    const c = out.get(k) ?? { role, chainId: r.chainId, txs: 0, wei: 0n };
    c.txs++;
    c.wei += BigInt(r.amount);
    out.set(k, c);
  }
  return [...out.values()].sort((a, b) => a.role.localeCompare(b.role) || a.chainId - b.chainId);
}
