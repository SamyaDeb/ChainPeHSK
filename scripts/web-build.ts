/**
 * `npm run web:build [-- --network rehearsal|testnet]` — the static /proof site for ONE network:
 *   1. network.json for that network (ledger:cron --config-only; snapshots are optional acceleration),
 *   2. `vite build` with VITE_NETWORK,
 *   3. other networks' data removed from dist/,
 *   4. FAIL if dist/ contains (ADR-012 B5): any secret-named value (≥ 12 chars, raw / without 0x / base64) from .env,
 *      .env.cosigner, every .env.bak-*, apps/web/.env*, the rehearsal env files and the running stack's Guardian token; any
 *      URL value that carries credentials or a query string (keyed RPCs); or an "apiToken" field
 *      (public static site: no keys, no tokens — Phase 4 §2). Snapshots written later by the VPS cron are produced by the
 *      same code from public chain data + public-safe records only.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib/profile.js";
import { collectSecretValues, findSecrets } from "./lib/secret-scan.js";
import { buildEnvFromHosts } from "./lib/hosts.js";

const i = process.argv.indexOf("--network");
// ADR-021 F14: the default follows the profile (CHAINPE_NETWORK=mainnet → mainnet), never silently the testnet build
// Since the mainnet deploy (2026-11-30) the default is mainnet; testnet must be asked for (--network testnet or CHAINPE_NETWORK=testnet)
const network = i > 0 ? process.argv[i + 1]! : process.env.CHAINPE_REHEARSAL === "1" ? "rehearsal" : process.env.CHAINPE_NETWORK === "testnet" ? "testnet" : "mainnet";
const web = join(ROOT, "apps/web");
// G9 (ADR-029): VITE_SANDBOX_API_URL = https://TRY_HOST from ops/vps/hosts.env unless set; no hosts file → unchanged
let hostVars: Record<string, string> = {};
try {
  hostVars = buildEnvFromHosts().vars;
} catch (e) {
  console.error(`web:build REFUSED — ${(e as Error).message}`);
  process.exit(1);
}
// L10: only the public networks point at the real /try host — a rehearsal build never does
const sandboxVar = hostVars.VITE_SANDBOX_API_URL && network !== "rehearsal" ? { VITE_SANDBOX_API_URL: hostVars.VITE_SANDBOX_API_URL } : {};
const landingVar = hostVars.VITE_LANDING_URL && network !== "rehearsal" ? { VITE_LANDING_URL: hostVars.VITE_LANDING_URL } : {};
// the config step (ledger-cron --config-only) must build the SAME network's network.json the bundle pins
const profileVar = network === "mainnet" ? { CHAINPE_NETWORK: "mainnet" } : network === "testnet" ? { CHAINPE_NETWORK: "testnet" } : {};
const env = { ...process.env, ...profileVar, ...sandboxVar, ...landingVar, ...(network === "rehearsal" ? { CHAINPE_REHEARSAL: "1" } : {}), VITE_NETWORK: network };
execFileSync(join(ROOT, "node_modules/.bin/tsx"), [join(ROOT, "scripts/ledger-cron.ts"), "--config-only"], { cwd: ROOT, env, stdio: "inherit" });
// ADR-012 B4: pin network.json into the bundle (the page refuses a swapped file)
const netText = readFileSync(join(web, "public/data", network, "network.json"));
const pinned = createHash("sha256").update(netText).digest("hex");
execFileSync("npx", ["vite", "build"], { cwd: web, env: { ...env, VITE_NETWORK_SHA256: pinned }, stdio: "inherit" });
const dataDir = join(web, "dist/data");
if (existsSync(dataDir)) for (const d of readdirSync(dataDir)) if (d !== network) rmSync(join(dataDir, d), { recursive: true, force: true });

const { raw, forms: secretValues, envFiles } = collectSecretValues(ROOT);
const hits = findSecrets(join(web, "dist"), [...new Set(secretValues)]);
if (hits.length) {
  console.error(`web:build REFUSED — secrets in the public build:\n${hits.join("\n")}`);
  rmSync(join(web, "dist"), { recursive: true, force: true });
  process.exit(1);
}
console.log(`web:build (${network}) → apps/web/dist · network.json pinned (sha256 ${pinned.slice(0, 12)}…) · secret scan: ${raw.length} secret values (${secretValues.length} forms) from ${envFiles.length} env files checked, 0 found · /try API ${env.VITE_SANDBOX_API_URL ?? "(unset: recorded runs only)"}`);
