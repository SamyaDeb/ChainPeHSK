/**
 * `npm run landing:build` — the Next.js static export (apps/landing/out) with NEXT_PUBLIC_APP_URL taken from
 * ops/vps/hosts.env (https://PROOF_HOST; ADR-029) unless it is already set. Without a hosts file it builds exactly as
 * before. The page's numbers come from apps/landing/lib/live-data.json (`npm run landing:refresh -- --network <net>`).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildEnvFromHosts } from "./lib/hosts.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
let vars: Record<string, string>, source: string | null;
try {
  ({ vars, source } = buildEnvFromHosts());
} catch (e) {
  console.error(`landing:build REFUSED — ${(e as Error).message}`);
  process.exit(1);
}
const env = { ...process.env, ...(vars.NEXT_PUBLIC_APP_URL ? { NEXT_PUBLIC_APP_URL: vars.NEXT_PUBLIC_APP_URL } : {}) };
execFileSync("npm", ["run", "build", "-w", "@chainpe/landing"], { cwd: ROOT, env, stdio: "inherit" });
const live = JSON.parse(readFileSync(join(ROOT, "apps/landing/lib/live-data.json"), "utf8")) as { network: string; generationId: string };
console.log(`landing:build → apps/landing/out · explorer ${env.NEXT_PUBLIC_APP_URL ?? "(default placeholder)"}${source ? " (from hosts file)" : ""} · numbers: ${live.network} snapshot ${live.generationId}`);
