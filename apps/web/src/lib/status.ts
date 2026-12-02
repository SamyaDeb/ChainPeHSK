/** The network pill's state (docs/internal-pages/PLAN.md §3.3): did the last public-RPC read of HSK succeed? Set by
 *  `indexFromChain`; read by the shell. Never triggers a retry (ADR-025: no silent retries). */
import { useSyncExternalStore } from "react";

export type RpcStatus = { state: "idle" | "ok" | "down"; host?: string; at?: number };
let current: RpcStatus = { state: "idle" };
const subs = new Set<() => void>();

export function reportRpc(s: RpcStatus): void {
  current = { ...s, at: Date.now() };
  for (const f of subs) f();
}

export function useRpcStatus(): RpcStatus {
  return useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => current);
}
