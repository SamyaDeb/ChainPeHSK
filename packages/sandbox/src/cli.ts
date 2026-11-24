#!/usr/bin/env node
/** `chainpe-sandbox serve --env <file>` — the /try sandbox backend (one process; see server.ts). */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { createLogger } from "@chainpe/node-kit";
import { loadSandboxConfig } from "./config.js";
import { killSwitch, RateLimiter } from "./limits.js";
import { buyerRunner } from "./runner.js";
import { RunStore } from "./runs.js";
import { startSandbox } from "./server.js";

const args = process.argv.slice(2);
const ei = args.indexOf("--env");
if (ei >= 0 && existsSync(args[ei + 1]!)) process.loadEnvFile(args[ei + 1]!);
const log = createLogger("sandbox");

async function main(): Promise<void> {
  if (args[0] !== "serve") {
    console.error("usage: chainpe-sandbox serve --env <file>");
    process.exit(2);
  }
  const c = loadSandboxConfig();
  const dir = resolve(c.SANDBOX_DATA_DIR);
  const runs = new RunStore(join(dir, "runs.jsonl"));
  const pauseFile = join(dir, "PAUSED");
  const runner = buyerRunner({
    hskRpcUrl: c.HSK_RPC_URL, hskChainId: c.HSK_CHAIN_ID, agentKey: c.SANDBOX_AGENT_KEY as Hex, mandateId: c.SANDBOX_MANDATE_ID as Hex,
    registries: { identity: c.IDENTITY_REGISTRY as `0x${string}`, reputation: c.REPUTATION_REGISTRY as `0x${string}`, receipts: c.RECEIPT_REGISTRY as `0x${string}`, mandates: c.MANDATE_REGISTRY as `0x${string}`, fromBlock: BigInt(c.HSK_FROM_BLOCK), trustedGuardians: c.trustedGuardians },
    guardianUrl: c.GUARDIAN_URL, guardianToken: c.GUARDIAN_API_TOKEN, sellers: c.SANDBOX_SELLERS, local: c.SANDBOX_LOCAL, signerLabel: c.SANDBOX_SIGNER_LABEL, runs, hspLive: c.HSP_MODE === "live",
  });
  const s = await startSandbox({
    host: c.SANDBOX_HOST, port: c.SANDBOX_PORT, runner, runs,
    limiter: new RateLimiter({ perIpHour: c.SANDBOX_LIMIT_IP_HOUR, perIpDay: c.SANDBOX_LIMIT_IP_DAY, globalHour: c.SANDBOX_LIMIT_GLOBAL_HOUR, globalDay: c.SANDBOX_LIMIT_GLOBAL_DAY, maxInFlight: c.SANDBOX_MAX_IN_FLIGHT }, join(dir, "rate-limits.db")),
    turnstileSecret: c.turnstileSecret, turnstileSiteKey: c.turnstileSiteKey, ...(c.TURNSTILE_HOSTNAME ? { turnstileHostname: c.TURNSTILE_HOSTNAME } : {}),
    ...(c.SANDBOX_WEB_ORIGIN ? { webOrigin: c.SANDBOX_WEB_ORIGIN } : {}),
    paused: () => killSwitch(c, pauseFile).paused, trustProxy: c.SANDBOX_TRUST_PROXY, network: c.SANDBOX_NETWORK,
    hspLabel: c.HSP_MODE === "live" ? "HSP live" : "HSP mock", signerLabel: c.SANDBOX_SIGNER_LABEL, log,
  });
  log.info("sandbox ready", { url: s.url, agent: privateKeyToAccount(c.SANDBOX_AGENT_KEY as Hex).address, mandateId: c.SANDBOX_MANDATE_ID, pauseFile });
  const stop = () => void s.close().then(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((e) => {
  log.error("fatal", { error: (e as Error).message });
  process.exit(1);
});
