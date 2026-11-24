#!/usr/bin/env node
/**
 * chainpe-guardian — Payment Agent.
 *   chainpe-guardian serve  [--env .env]
 *   chainpe-guardian keygen --cosigner wss://127.0.0.1:8550 [--env .env]   one-time ceremony (writes share A only)
 */
import { existsSync } from "node:fs";
import { createLogger } from "@chainpe/node-kit";
import { loadGuardianConfig } from "./config.js";
import { startGuardian } from "./service.js";
import { guardianKeygen } from "./signers/mpc.js";

const args = process.argv.slice(2);
const opt = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const envFile = opt("env") ?? ".env";
if (existsSync(envFile)) process.loadEnvFile(envFile);
else if (opt("env")) {
  console.error(`env file ${envFile} not found (refusing to fall back to the inherited environment)`);
  process.exit(2);
}
const log = createLogger("guardian");

async function main(): Promise<void> {
  if (args[0] === "keygen") {
    const e = process.env;
    for (const k of ["MPC_SHARE_A_PATH", "MPC_SHARE_A_PASSPHRASE", "GUARDIAN_TLS_CERT", "GUARDIAN_TLS_KEY", "GUARDIAN_TLS_CA"]) if (!e[k]) throw new Error(`${k} is required for keygen`);
    if (e.COSIGNER_MPC_SHARE_B_PASSPHRASE || e.COSIGNER_MPC_SHARE_B_PATH || e.COSIGNER_TLS_KEY) throw new Error("co-signer material visible in the Guardian environment — refusing");
    const r = await guardianKeygen({
      url: opt("cosigner") ?? "wss://127.0.0.1:8550",
      tls: { cert: e.GUARDIAN_TLS_CERT!, key: e.GUARDIAN_TLS_KEY!, ca: e.GUARDIAN_TLS_CA!, ...(e.COSIGNER_CERT_SHA256 ? { serverFingerprint: e.COSIGNER_CERT_SHA256 } : {}) },
      sharePath: e.MPC_SHARE_A_PATH!, passphrase: e.MPC_SHARE_A_PASSPHRASE!, weakKdf: e.MPC_TEST_WEAK_KDF === "true",
    });
    log.info("keygen complete — MPC payer address", r);
    return;
  }
  if (args[0] !== "serve") {
    console.error("usage: chainpe-guardian serve|keygen [--env .env] [--cosigner wss://…]");
    process.exit(2);
  }
  const g = await startGuardian(loadGuardianConfig(), { log });
  const stop = () => void g.close().then(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((e) => {
  log.error("fatal", { error: (e as Error).message });
  process.exit(1);
});
