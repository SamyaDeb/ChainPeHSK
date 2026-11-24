/**
 * Secret redaction for logs and any record that leaves a process (refusal feeds, snapshots, e2e output).
 * Redaction is by KEY NAME (values like tx hashes and private keys are both 32-byte hex, so values cannot be told
 * apart), plus the explicit `Secret` wrapper whose JSON form is always "[REDACTED]".
 */
export const REDACTED = "[REDACTED]";

const SECRET_PARTS = ["privatekey", "secret", "passphrase", "password", "mnemonic", "authorization", "cookie", "bearer", "apikey", "apitoken", "seed"];

/** True if a field with this name must never be logged. `token` alone is a token ADDRESS and stays visible. */
export function isSecretKey(key: string): boolean {
  // ADR-010 A16: env-style names by pattern — *_KEY, *_PASSPHRASE, *_TOKEN, *SECRET* (GUARDIAN_HSK_WRITER_KEY,
  // MAINNET_SMOKE_KEY, MPC_SHARE_A_PASSPHRASE, …). Separator-delimited only: camelCase `reservationKey`/`agentKey`
  // (public hashes / addresses) stay visible.
  if (/[_\-.](key|passphrase|token)$/i.test(key) || /secret/i.test(key)) return !/[_\-.](path|file|dir|id|url)$/i.test(key);
  const k = key.toLowerCase().replace(/[_\-.\s]/g, "");
  if (SECRET_PARTS.some((p) => k.includes(p))) return true;
  if (k !== "token" && k.endsWith("token") && !k.endsWith("addresstoken")) return true; // cosignerToken, GUARDIAN_API_TOKEN
  // key shares: share, shareA, shareB, shareBytes, keyshare — but not paths/files/dirs/ids that merely mention them
  if (/(^|key)share(a|b|bytes)?$/.test(k) || /^share(a|b|bytes)/.test(k)) return !/(path|file|dir|id|exists)$/.test(k);
  return false;
}

/** Wraps a secret so it can be passed around without ever being serialised. */
export class Secret<T = string> {
  readonly #v: T;
  constructor(v: T) {
    this.#v = v;
  }
  reveal(): T {
    return this.#v;
  }
  toJSON(): string {
    return REDACTED;
  }
  toString(): string {
    return REDACTED;
  }
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return REDACTED;
  }
}

/** Deep copy with secret-named fields replaced. Handles bigint, Error, cycles, Uint8Array (rendered as length only). */
export function redact(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value !== "object") return value;
  if (value instanceof Secret) return REDACTED;
  if (value instanceof Uint8Array) return `<${value.length} bytes>`;
  if (value instanceof Date) return value.toISOString();
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  if (value instanceof Error) {
    return { name: value.name, message: value.message, ...(redact({ ...(value as unknown as Record<string, unknown>) }, seen) as object) };
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, seen));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = isSecretKey(k) ? REDACTED : redact(v, seen);
  return out;
}

/** Removes any occurrence of the given secret strings from free text (last line of defence for error messages). */
export function scrubText(text: string, secrets: (string | undefined)[]): string {
  let t = text;
  for (const s of secrets) if (s && s.length >= 8) t = t.split(s).join(REDACTED);
  return t;
}
