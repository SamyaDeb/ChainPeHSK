#!/usr/bin/env node
/**
 * chainpe-cosigner — Reservation Co-signer (holds MPC share B).
 *   chainpe-cosigner serve  [--env .env.cosigner]
 *   chainpe-cosigner keygen [--env .env.cosigner] [--port 8550]      one-time ceremony; refuses if a share exists
 * Config comes only from the co-signer's own env file / environment (never the Guardian's .env).
 */
import { existsSync } from "node:fs";
import { createLogger } from "@chainpe/node-kit";
import { loadCosignerConfig } from "./config.js";
import { chainReader } from "./reader.js";
import { startCosigner } from "./server.js";
import { runKeygenCeremony } from "./keygen.js";

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const envFile = opt("env") ?? ".env.cosigner";
if (existsSync(envFile)) process.loadEnvFile(envFile);
else if (opt("env")) {
  console.error(`env file ${envFile} not found (refusing to fall back to the inherited environment)`);
  process.exit(2);
}
const log = createLogger("cosigner");

async function main(): Promise<void> {
  const cfg = loadCosignerConfig();
  if (cmd === "serve") {
    const running = await startCosigner(cfg, { reader: chainReader({ rpcUrls: cfg.rpcUrls, mandateRegistry: cfg.mandateRegistry, paymentRpcs: cfg.paymentRpcs, ...(cfg.hskChainId ? { hskChainId: cfg.hskChainId } : {}) }), log });
    const stop = () => void running.close().then(() => process.exit(0));
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  } else if (cmd === "keygen") {
    const r = await runKeygenCeremony(cfg, { port: Number(opt("port") ?? 8550), log });
    log.info("keygen complete", r);
    process.exit(0);
  } else {
    console.error("usage: chainpe-cosigner serve|keygen [--env .env.cosigner] [--port N]");
    process.exit(2);
  }
}

main().catch((e) => {
  log.error("fatal", { error: (e as Error).message });
  process.exit(1);
});
