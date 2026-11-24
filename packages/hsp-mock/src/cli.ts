#!/usr/bin/env node
/**
 * chainpe-hsp-mock — runs the LOCAL HSP mock (never real HSP).
 * Env:
 *   HSP_MOCK_HOST=127.0.0.1  HSP_MOCK_PORT=8787  HSP_MOCK_STEP_MS=2000  HSP_MOCK_ERROR_STYLE=json|text
 *   HSP_MOCK_SETTLEMENT=simulate|chain
 *   chain mode: HSP_MOCK_RPC_URL (loopback only unless HSP_MOCK_ALLOW_REMOTE_RPC=yes), HSP_MOCK_RELAYER_KEY,
 *               HSP_MOCK_CHAIN_ID, HSP_MOCK_TOKEN (replaces the eip3009 token address for that chain id)
 *   multi-chain (Phase 7 A3): HSP_MOCK_CHAINS="84532=<rpc>[@0xToken],11155111=<rpc>[@0xToken]" instead of the three above
 */
import type { Hex } from "viem";
import { startHspMock } from "./server.js";
import { chainSettlement, parseMockChains, routedSettlement, simulateSettlement } from "./settlement.js";
import { spendLedgerFromEnv } from "@chainpe/node-kit";

const env = process.env;
const mode = env.HSP_MOCK_SETTLEMENT ?? "simulate";
let settlement = simulateSettlement();
const tokenOverrides: { chainId: number; address: string }[] = [];
if (mode === "chain") {
  const key = env.HSP_MOCK_RELAYER_KEY as Hex | undefined;
  if (!key) throw new Error("HSP_MOCK_RELAYER_KEY is required in chain mode");
  const spend = spendLedgerFromEnv(env);
  // Phase 7 (A3): HSP_MOCK_CHAINS="84532=<rpc>[@token],11155111=<rpc>[@token]" settles on several payment chains (one
  // relayer key, one TxSender per chain, routed by the accepted network); else the single-chain HSP_MOCK_RPC_URL form
  const chains = env.HSP_MOCK_CHAINS
    ? parseMockChains(env.HSP_MOCK_CHAINS)
    : [{ chainId: Number(env.HSP_MOCK_CHAIN_ID ?? "84532"), rpcUrl: env.HSP_MOCK_RPC_URL ?? "http://127.0.0.1:8545", ...(env.HSP_MOCK_TOKEN ? { token: env.HSP_MOCK_TOKEN as `0x${string}` } : {}) }];
  const byChain = new Map<number, ReturnType<typeof chainSettlement>>();
  for (const [i, c] of chains.entries()) {
    // the FIRST chain keeps the configured pending file (a restart resumes its in-flight relayer txs); others get -<chainId>
    const pendingFile = env.HSP_MOCK_PENDING_FILE ? (i > 0 ? env.HSP_MOCK_PENDING_FILE.replace(/(\.json)?$/, `-${c.chainId}.json`) : env.HSP_MOCK_PENDING_FILE) : undefined;
    byChain.set(c.chainId, chainSettlement({ rpcUrl: c.rpcUrl, relayerPrivateKey: key, chainId: c.chainId, allowRemoteRpc: env.HSP_MOCK_ALLOW_REMOTE_RPC === "yes", ...(spend ? { spend } : {}), ...(pendingFile ? { pendingFile } : {}) }));
    if (c.token) tokenOverrides.push({ chainId: c.chainId, address: c.token });
  }
  settlement = routedSettlement(byChain);
} else if (mode !== "simulate") {
  throw new Error("HSP_MOCK_SETTLEMENT must be simulate | chain");
}

const running = await startHspMock({
  host: env.HSP_MOCK_HOST ?? "127.0.0.1",
  port: Number(env.HSP_MOCK_PORT ?? "8787"),
  stepMs: Number(env.HSP_MOCK_STEP_MS ?? "2000"),
  settlement,
  tokenOverrides,
  faults: { errorStyle: env.HSP_MOCK_ERROR_STYLE === "text" ? "text" : "json" },
  log: (l) => console.log(`[hsp-mock] ${new Date().toISOString()} ${l}`),
});
console.log(`HSP MOCK (local, not real HSP) listening on ${running.url}  settlement=${mode}`);
const stop = () => void running.close().then(() => process.exit(0));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
