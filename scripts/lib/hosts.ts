/**
 * G6/G9 (ADR-029): ops/vps/hosts.env is the ONE source of ChainPe's public host names. It feeds
 *   - the Caddyfile (`npm run vps:caddy` renders ops/vps/caddy/Caddyfile.template),
 *   - the explorer build (VITE_SANDBOX_API_URL = https://TRY_HOST),
 *   - the landing build (NEXT_PUBLIC_APP_URL = https://PROOF_HOST).
 * The file holds host names and an ACME e-mail only (no secrets). `CHAINPE_HOSTS_ENV` points at another file (tests,
 * dry runs). Without the file the builds behave exactly as before.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnvFile } from "./envfile.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

export const HOST_KEYS = ["PROOF_HOST", "TRY_HOST", "SELLERS_HOST", "GUARDIAN_HOST", "LANDING_HOST"] as const;
export const HOSTS_KEYS = [...HOST_KEYS, "ACME_EMAIL"] as const;
export type Hosts = Record<(typeof HOSTS_KEYS)[number], string>;

export const DEFAULT_HOSTS_FILE = join(ROOT, "ops/vps/hosts.env");
export const TEMPLATE_FILE = join(ROOT, "ops/vps/caddy/Caddyfile.template");
export const RENDERED_FILE = join(ROOT, "ops/vps/caddy/Caddyfile");

/** The hosts file in use: $CHAINPE_HOSTS_ENV (relative to the repo root) or ops/vps/hosts.env. */
export function hostsFilePath(env: NodeJS.ProcessEnv = process.env): string {
  const p = env.CHAINPE_HOSTS_ENV?.trim();
  return p ? (p.startsWith("/") ? p : join(ROOT, p)) : DEFAULT_HOSTS_FILE;
}

/** Placeholder / documentation values that must never reach a rendered Caddyfile or a public build. */
const EXAMPLE = /(^|\.)(example\.(org|com|net)|example|localhost|invalid|test)$|[<>{}]|your-domain|changeme/i;
const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const EMAIL = /^[^\s@<>]+@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

/** Every problem with `h` (missing key, example value, not a bare host name, duplicate host); [] when usable. */
export function hostProblems(h: Partial<Record<string, string>>, keys: readonly string[] = HOSTS_KEYS): string[] {
  const out: string[] = [];
  for (const k of keys) {
    const v = (h[k] ?? "").trim();
    if (!v) { out.push(`${k} is missing`); continue; }
    if (k === "ACME_EMAIL") {
      if (!EMAIL.test(v)) out.push(`${k} is not an e-mail address`);
      else if (EXAMPLE.test(v.split("@")[1]!)) out.push(`${k} is still an example value (${v})`);
      continue;
    }
    if (EXAMPLE.test(v)) out.push(`${k} is still an example value (${v})`);
    else if (!HOSTNAME.test(v)) out.push(`${k} must be a bare DNS name (no scheme, path or port): ${v}`);
  }
  const hostVals = keys.filter((k) => k !== "ACME_EMAIL").map((k) => (h[k] ?? "").trim().toLowerCase()).filter(Boolean);
  const dup = hostVals.filter((v, i) => hostVals.indexOf(v) !== i);
  if (dup.length) out.push(`each host needs its own name; repeated: ${[...new Set(dup)].join(", ")}`);
  return out;
}

/** Reads the hosts file; null when it does not exist. */
export function readHosts(path = hostsFilePath()): Partial<Hosts> | null {
  if (!existsSync(path)) return null;
  const all = parseEnvFile(path);
  return Object.fromEntries(HOSTS_KEYS.filter((k) => all[k] !== undefined).map((k) => [k, all[k]!.trim()]));
}

/** Renders the Caddyfile template. Throws (lists every problem) on a missing / example host or a leftover placeholder. */
export function renderCaddyfile(template: string, h: Partial<Hosts>): string {
  const problems = hostProblems(h);
  if (problems.length) throw new Error(`refusing to render the Caddyfile:\n  - ${problems.join("\n  - ")}`);
  const out = template.replace(/\{\{([A-Z_]+)\}\}/g, (m, k: string) => {
    if (!(HOSTS_KEYS as readonly string[]).includes(k)) throw new Error(`unknown placeholder ${m} in the template`);
    return h[k as keyof Hosts]!.trim();
  });
  if (/\{\{|\}\}/.test(out)) throw new Error("a placeholder survived rendering");
  if (/example\.(org|com|net)/i.test(out)) throw new Error("the rendered Caddyfile still names an example.* host");
  return out;
}

/**
 * The build env derived from the hosts file: NEXT_PUBLIC_APP_URL (landing) and VITE_SANDBOX_API_URL (explorer /try).
 * A variable already set in `env` wins (explicit command line beats the file). Throws when the file exists but the
 * hosts a build needs are missing or still example values. Returns {} (builds unchanged) when there is no file.
 */
export function buildEnvFromHosts(env: NodeJS.ProcessEnv = process.env, path = hostsFilePath(env)): { vars: Record<string, string>; source: string | null } {
  const h = readHosts(path);
  if (!h) return { vars: {}, source: null };
  const problems = hostProblems(h, ["PROOF_HOST", "TRY_HOST"]);
  if (problems.length) throw new Error(`${path}: ${problems.join("; ")}`);
  const vars: Record<string, string> = {};
  if (!env.NEXT_PUBLIC_APP_URL) vars.NEXT_PUBLIC_APP_URL = `https://${h.PROOF_HOST}`;
  if (!env.VITE_SANDBOX_API_URL) vars.VITE_SANDBOX_API_URL = `https://${h.TRY_HOST}`;
  return { vars, source: path };
}
