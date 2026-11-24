/**
 * One validated, fail-closed config loader for every service. A schema failure throws `ConfigError` naming the
 * offending variables and the rule — never their values (they may be secrets).
 */
import { z } from "zod";

export class ConfigError extends Error {
  constructor(
    public readonly service: string,
    public readonly issues: { path: string; message: string }[],
  ) {
    super(`${service}: invalid configuration — ${issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
    this.name = "ConfigError";
  }
}

export function loadConfig<S extends z.ZodType>(service: string, schema: S, env: Record<string, string | undefined> = process.env): z.output<S> {
  // Empty strings mean "unset" (as in .env.example), so defaults and `optional()` apply.
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && v.trim() !== "") clean[k] = v.trim();
  const r = schema.safeParse(clean);
  if (!r.success) {
    throw new ConfigError(
      service,
      r.error.issues.map((i) => ({ path: i.path.join(".") || "(root)", message: i.message })),
    );
  }
  return r.data;
}

// ------------------------------------------------------------------ reusable field schemas
export const hex32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/, "must be 0x + 64 hex chars");
export const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "must be a 0x address");
export const url = z.string().url();
export const port = z.coerce.number().int().min(0).max(65535);
export const posInt = z.coerce.number().int().positive();
export const bool = z
  .string()
  .transform((s) => s.toLowerCase())
  .pipe(z.enum(["1", "0", "true", "false", "yes", "no"]))
  .transform((s) => s === "1" || s === "true" || s === "yes");
export const minSecret = (n: number) => z.string().min(n, `must be at least ${n} characters`);

export { z };
