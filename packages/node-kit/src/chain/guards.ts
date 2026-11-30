/**
 * Chain-id guard (Phase 3 hard rule). Every tx-sending path in this repo calls `assertSendAllowed` with the RPC's own
 * `eth_chainId` BEFORE signing. PHASE 7 (ops/phase7/mainnet-unlock.patch, owner-reviewed): HSK mainnet 177 is allowed,
 * under the mainnet session caps in spend.ts. Every other mainnet stays refused.
 */

/** Chains this code base may SEND transactions to: Hardhat, HSK testnet, HSK MAINNET (Phase 7), Base Sepolia, Ethereum Sepolia. */
export const SEND_ALLOWED_CHAIN_IDS: ReadonlySet<number> = new Set([31337, 133, 177, 84532, 11155111]);

/** Known mainnets (read-only `eth_call`s are fine; sends are refused). */
export const KNOWN_MAINNETS: ReadonlySet<number> = new Set([1, 10, 56, 137, 177, 8453, 42161, 43114]);

export class ChainGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChainGuardError";
  }
}

/** Refuses unless `expected` is allowlisted AND the RPC reports exactly `expected`. */
export function assertSendAllowed(rpcChainId: number, expected: number, what = "tx"): void {
  if (!SEND_ALLOWED_CHAIN_IDS.has(expected)) {
    throw new ChainGuardError(`${what}: chain ${expected} is not in the send allowlist {${[...SEND_ALLOWED_CHAIN_IDS].join(", ")}}`);
  }
  if (rpcChainId !== expected) throw new ChainGuardError(`${what}: RPC reports chainId ${rpcChainId}, expected ${expected} — refusing to sign`);
}

/** Reads `eth_chainId` with a plain JSON-RPC POST (no client caching) and applies `assertSendAllowed`. */
export async function checkRpcChainId(rpcUrl: string, expected: number, what = "tx", timeoutMs = 8000): Promise<void> {
  const got = await rpcChainIdOf(rpcUrl, timeoutMs);
  assertSendAllowed(got, expected, what);
}

export async function rpcChainIdOf(rpcUrl: string, timeoutMs = 8000): Promise<number> {
  const r = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j = (await r.json()) as { result?: string; error?: { message?: string } };
  if (!j.result) throw new ChainGuardError(`eth_chainId failed: ${j.error?.message ?? r.status}`);
  return Number(BigInt(j.result));
}

export function isLoopbackUrl(u: string): boolean {
  try {
    return ["127.0.0.1", "localhost", "[::1]", "::1"].includes(new URL(u).hostname);
  } catch {
    return false;
  }
}

/**
 * Part C2 mainnet-FORK rehearsal (ADR-020 D7): chain 177 may be SENT to only when (1) CHAINPE_MAINNET_FORK=1, (2) the RPC is
 * loopback, (3) it answers eth_chainId 177 AND hardhat_metadata says it is a Hardhat node FORKED from chain 177. The real
 * mainnet RPC can never pass (2) or (3). The allowlist itself is unchanged (177 is unlocked only by the Phase 7 patch).
 */
export async function assertMainnetForkRpc(rpcUrl: string, timeoutMs = 8000): Promise<{ forkBlockNumber: number }> {
  if (process.env.CHAINPE_MAINNET_FORK !== "1") throw new ChainGuardError("chain 177: not in the send allowlist (mainnet-fork mode needs CHAINPE_MAINNET_FORK=1)");
  if (!isLoopbackUrl(rpcUrl)) throw new ChainGuardError(`mainnet-fork rehearsal: the sender RPC ${new URL(rpcUrl).host} is not loopback — refusing (nothing is ever broadcast to the real 177)`);
  const call = async (method: string) => {
    const r = await fetch(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }), signal: AbortSignal.timeout(timeoutMs) });
    return (await r.json()) as { result?: unknown };
  };
  const id = await call("eth_chainId");
  if (typeof id.result !== "string" || Number(BigInt(id.result)) !== 177) throw new ChainGuardError("mainnet-fork rehearsal: the loopback RPC does not report chain 177");
  const meta = (await call("hardhat_metadata")).result as { forkedNetwork?: { chainId?: number; forkBlockNumber?: number } } | undefined;
  if (!meta?.forkedNetwork || Number(meta.forkedNetwork.chainId) !== 177) throw new ChainGuardError("mainnet-fork rehearsal: the loopback RPC is not a Hardhat fork of chain 177 — refusing");
  return { forkBlockNumber: Number(meta.forkedNetwork.forkBlockNumber ?? 0) };
}
