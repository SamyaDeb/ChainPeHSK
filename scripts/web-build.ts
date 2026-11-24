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
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { COSIGNER_ENV_FILE, ENV_FILE, ROOT } from "./lib/profile.js";
import { parseEnvFile } from "./lib/envfile.js";
import { isSecretKey } from "@chainpe/node-kit";

const i = process.argv.indexOf("--network");
// ADR-021 F14: the default follows the profile (CHAINPE_NETWORK=mainnet → mainnet), never silently the testnet build
const network = i > 0 ? process.argv[i + 1]! : process.env.CHAINPE_REHEARSAL === "1" ? "rehearsal" : process.env.CHAINPE_NETWORK === "mainnet" ? "mainnet" : "testnet";
const web = join(ROOT, "apps/web");
const env = { ...process.env, ...(network === "rehearsal" ? { CHAINPE_REHEARSAL: "1" } : {}), VITE_NETWORK: network };
execFileSync(join(ROOT, "node_modules/.bin/tsx"), [join(ROOT, "scripts/ledger-cron.ts"), "--config-only"], { cwd: ROOT, env, stdio: "inherit" });
// ADR-012 B4: pin network.json into the bundle (the page refuses a swapped file)
const netText = readFileSync(join(web, "public/data", network, "network.json"));
const pinned = createHash("sha256").update(netText).digest("hex");
execFileSync("npx", ["vite", "build"], { cwd: web, env: { ...env, VITE_NETWORK_SHA256: pinned }, stdio: "inherit" });
const dataDir = join(web, "dist/data");
if (existsSync(dataDir)) for (const d of readdirSync(dataDir)) if (d !== network) rmSync(join(dataDir, d), { recursive: true, force: true });

export function findSecrets(dir: string, secrets: string[]): string[] {
  const hits: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else {
        const text = readFileSync(p, "utf8");
        for (const s of secrets) if (text.includes(s)) hits.push(`${p}: contains a secret value (${s.slice(0, 4)}…)`);
        if (/"apiToken"\s*:/.test(text)) hits.push(`${p}: contains an "apiToken" field`);
      }
    }
  };
  walk(dir);
  return hits;
}

const envFiles = [ENV_FILE, COSIGNER_ENV_FILE, join(ROOT, ".data/rehearsal/env"), join(ROOT, ".data/rehearsal/env.cosigner"),
  ...readdirSync(ROOT).filter((f) => /^\.env(\.cosigner)?\.bak-/.test(f)).map((f) => join(ROOT, f)),
  ...readdirSync(web).filter((f) => f.startsWith(".env")).map((f) => join(web, f))];
const keyedUrl = (v: string) => /^https?:\/\//.test(v) && (() => { try { const u = new URL(v); return !!(u.username || u.password || u.search); } catch { return false; } })();
const raw = envFiles.flatMap((f) => Object.entries(parseEnvFile(f))).filter(([k, v]) => (isSecretKey(k) || keyedUrl(v)) && v.length >= 12).map(([, v]) => v);
for (const st of ["testnet", "rehearsal"]) {
  const f = join(ROOT, ".data", st, "stack.json");
  if (existsSync(f)) {
    const tok = (JSON.parse(readFileSync(f, "utf8")) as { guardian?: { apiToken?: string } }).guardian?.apiToken;
    if (tok) raw.push(tok);
  }
}
// Phase 6: the OKX recorded-contract mock's TEST key and the self-test outside seller's key (never in the bundle either)
for (const st of ["testnet", "rehearsal"]) {
  const okx = join(ROOT, ".data", st, "okx-mock.json");
  if (existsSync(okx)) raw.push(String((JSON.parse(readFileSync(okx, "utf8")) as { key?: string }).key ?? ""));
  const sk = join(ROOT, ".data", st, "sellers/selftest-outside/seller.key");
  if (existsSync(sk)) raw.push(readFileSync(sk, "utf8").trim());
}
const secretValues = raw.filter((v) => v.length >= 12).flatMap((v) => [v, v.replace(/^0x/, ""), Buffer.from(v).toString("base64")]).filter((v) => v.length >= 12);
const hits = findSecrets(join(web, "dist"), [...new Set(secretValues)]);
if (hits.length) {
  console.error(`web:build REFUSED — secrets in the public build:\n${hits.join("\n")}`);
  rmSync(join(web, "dist"), { recursive: true, force: true });
  process.exit(1);
}
console.log(`web:build (${network}) → apps/web/dist · network.json pinned (sha256 ${pinned.slice(0, 12)}…) · secret scan: ${raw.length} secret values (${secretValues.length} forms) from ${envFiles.length} env files checked, 0 found`);
