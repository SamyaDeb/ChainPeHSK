/**
 * Git-ignored env files (.env, .env.cosigner) — read without touching process.env, and append-only edits:
 * an existing non-empty value is NEVER overwritten, and the file is backed up to `<file>.bak-<ts>` before any change.
 * Values are never printed.
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { randomBytes } from "node:crypto";
import type { Hex } from "viem";

export function parseEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(path)) return out;
  for (const raw of readFileSync(path, "utf8").split("\n")) {
    const l = raw.trim();
    if (!l || l.startsWith("#")) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(l);
    if (!m) continue;
    let v = m[2]!;
    const hash = v.search(/\s+#/);
    if (hash >= 0 && !v.startsWith('"') && !v.startsWith("'")) v = v.slice(0, hash);
    v = v.trim().replace(/^(['"])(.*)\1$/, "$2");
    out[m[1]!] = v;
  }
  return out;
}

/** Adds `vars` whose key is missing or empty. Returns the keys that were written (never their values). */
export function addMissing(path: string, vars: Record<string, string>, header: string): string[] {
  const cur = parseEnvFile(path);
  const add = Object.entries(vars).filter(([k]) => !cur[k]);
  if (!add.length) return [];
  if (existsSync(path)) copyFileSync(path, `${path}.bak-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  // empty placeholders (KEY=) are filled in place; anything else is appended
  let next = text;
  const appended: string[] = [];
  for (const [k, v] of add) {
    const re = new RegExp(`^${k}\\s*=\\s*(#.*)?$`, "m");
    if (re.test(next)) next = next.replace(re, `${k}=${v}`);
    else appended.push(`${k}=${v}`);
  }
  if (appended.length) next = `${next.replace(/\n*$/, "\n")}\n# ---- ${header} (${new Date().toISOString()})\n${appended.join("\n")}\n`;
  writeFileSync(path, next, { mode: 0o600 });
  chmodSync(path, 0o600);
  return add.map(([k]) => k);
}

export const newKey = (): Hex => `0x${randomBytes(32).toString("hex")}`;
export const newSecret = (bytes = 32): string => randomBytes(bytes).toString("base64url");
