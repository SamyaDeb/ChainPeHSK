/**
 * The public-site secret scan (ADR-012 B5), shared by `web:build` (scans apps/web/dist) and anything else that is about
 * to publish static data (e.g. the committed ledger snapshot under apps/web/public/data/<network>/, G7).
 * Values are never printed: a hit names the file and the first 4 characters of the matched form only.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isSecretKey } from "@chainpe/node-kit";
import { parseEnvFile } from "./envfile.js";

/** Every file under `dir` that contains one of `secrets` verbatim, or an "apiToken" field. */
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

/** The env files whose secret values must never reach a public file: .env, .env.cosigner, every .env.bak-*, apps/web/.env*, the rehearsal env files. */
export function secretEnvFiles(root: string): string[] {
  const web = join(root, "apps/web");
  return [join(root, ".env"), join(root, ".env.cosigner"), join(root, ".data/rehearsal/env"), join(root, ".data/rehearsal/env.cosigner"),
    ...readdirSync(root).filter((f) => /^\.env(\.cosigner)?\.bak-/.test(f)).map((f) => join(root, f)),
    ...(existsSync(web) ? readdirSync(web).filter((f) => f.startsWith(".env")).map((f) => join(web, f)) : [])];
}

/** A URL value that carries credentials or a query string (keyed RPCs). */
export const keyedUrl = (v: string): boolean =>
  /^https?:\/\//.test(v) && (() => { try { const u = new URL(v); return !!(u.username || u.password || u.search); } catch { return false; } })();

/**
 * The raw secret values (secret-named env values and keyed URLs ≥ 12 chars, the running stacks' Guardian tokens, the OKX
 * mock TEST key, the self-test seller key) and their search forms (raw / without 0x / base64, each ≥ 12 chars; may repeat —
 * dedupe before scanning).
 */
export function collectSecretValues(root: string, envFiles: string[] = secretEnvFiles(root)): { raw: string[]; forms: string[]; envFiles: string[] } {
  const raw = envFiles.flatMap((f) => Object.entries(parseEnvFile(f))).filter(([k, v]) => (isSecretKey(k) || keyedUrl(v)) && v.length >= 12).map(([, v]) => v);
  for (const st of ["testnet", "rehearsal"]) {
    const f = join(root, ".data", st, "stack.json");
    if (existsSync(f)) {
      const tok = (JSON.parse(readFileSync(f, "utf8")) as { guardian?: { apiToken?: string } }).guardian?.apiToken;
      if (tok) raw.push(tok);
    }
  }
  // Phase 6: the OKX recorded-contract mock's TEST key and the self-test outside seller's key (never in the bundle either)
  for (const st of ["testnet", "rehearsal"]) {
    const okx = join(root, ".data", st, "okx-mock.json");
    if (existsSync(okx)) raw.push(String((JSON.parse(readFileSync(okx, "utf8")) as { key?: string }).key ?? ""));
    const sk = join(root, ".data", st, "sellers/selftest-outside/seller.key");
    if (existsSync(sk)) raw.push(readFileSync(sk, "utf8").trim());
  }
  const forms = raw.filter((v) => v.length >= 12).flatMap((v) => [v, v.replace(/^0x/, ""), Buffer.from(v).toString("base64")]).filter((v) => v.length >= 12);
  return { raw, forms, envFiles };
}
