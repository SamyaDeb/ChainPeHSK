/**
 * HSP error parsing (docs/decisions/ADR-002 (b)). No retries happen here: business codes are surfaced, and
 * 30043 handling belongs to the Guardian.
 */

/** Known gateway codes: HSP-INTEGRATION.md §8 + official appendix (doc_appendix.md). */
export const HSP_ERROR_CODES: Record<number, string> = {
  10001: "invalid parameters",
  10002: "unauthorized",
  10003: "not found / payment timeout",
  10004: "conflict",
  10005: "internal error",
  10006: "forbidden",
  10007: "rate limited",
  30001: "invalid authorization / payment invalid",
  30043: "quote validation failed",
  40001: "invalid mandate state",
  40002: "type mismatch",
  40003: "mandate disabled",
  40004: "mandate revoked",
  50001: "app name exists",
};

export const isKnownHspCode = (n: number): boolean => Object.prototype.hasOwnProperty.call(HSP_ERROR_CODES, n);

export class HspError extends Error {
  /** Table-confirmed gateway code, or undefined (never act on an unconfirmed code). */
  readonly code: number | undefined;
  /** Any 5-digit code that was parsed, even if not in the table (diagnostics only). */
  readonly rawCode: number | undefined;
  readonly raw: unknown;
  readonly tool: string | undefined;
  constructor(p: { code: number | undefined; rawCode?: number | undefined; message: string; raw: unknown; tool?: string }) {
    super(p.message);
    this.name = "HspError";
    this.code = p.code;
    this.rawCode = p.rawCode;
    this.raw = p.raw;
    this.tool = p.tool;
  }
  get isQuoteExpired(): boolean {
    return this.code === 30043;
  }
}

/** Cloudflare "Sorry, you have been blocked" / HTTP 403: our IP is not allowlisted. Never retry. */
export class HspBlockedError extends HspError {
  constructor(message: string, raw: unknown, tool?: string) {
    super({ code: undefined, message, raw, ...(tool ? { tool } : {}) });
    this.name = "HspBlockedError";
  }
}

/**
 * HSP's gateway answered but its backend was unavailable (HTTP 502/503/504, or the proxy's own upstream messages:
 * "no healthy upstream", "upstream connect error …", "fault filter abort" — all seen on the QA server, 2026-11-25).
 * Transient and NOT an allowlist block: no latch. Never auto-retried here (create_order is not idempotent); callers
 * surface it as "try again later".
 */
export class HspUnavailableError extends HspError {
  readonly status: number | undefined;
  constructor(message: string, status: number | undefined, raw: unknown, tool?: string) {
    super({ code: undefined, message, raw, ...(tool ? { tool } : {}) });
    this.name = "HspUnavailableError";
    this.status = status;
  }
}

const UPSTREAM_DOWN = /no healthy upstream|upstream connect error|reset before headers|fault filter abort|upstream request timeout/i;
/** True for a gateway-side outage (status 502/503/504 or an upstream-proxy message). A 403/HTML block is checked first. */
export function looksUnavailable(status: number | undefined, body: string): boolean {
  return status === 502 || status === 503 || status === 504 || UPSTREAM_DOWN.test(body);
}

/** A response carried the mock marker while HSP_MODE=live (or vice versa misconfiguration). */
export class HspModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HspModeError";
  }
}

function asNumber(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isInteger(v)) return v;
  if (typeof v === "string" && /^\d{5}$/.test(v.trim())) return Number(v.trim());
  return undefined;
}

/**
 * Extracts a gateway code from an error payload (text, JSON text, object or JSON-RPC error).
 * Order (ADR-002, refined after review): JSON keys code / error.code / data.code / error.data.code → "code NNNNN" text →
 * a bare 5-digit number only if exactly one distinct one appears. Returns the first candidate found;
 * `code` is set only when that candidate is in the known table.
 */
export function parseHspErrorCode(payload: unknown): { code: number | undefined; rawCode: number | undefined } {
  const text = typeof payload === "string" ? payload : safeStringify(payload);
  let candidate: number | undefined;

  // 1. structured JSON keys win (a code mentioned inside `msg` must not override the envelope's own `code`)
  {
    let obj: unknown = payload;
    if (typeof payload === "string") {
      try {
        obj = JSON.parse(payload);
      } catch {
        obj = undefined;
      }
    }
    if (obj && typeof obj === "object") {
      const o = obj as Record<string, unknown>;
      const err = (o.error && typeof o.error === "object" ? o.error : undefined) as Record<string, unknown> | undefined;
      const data = (o.data && typeof o.data === "object" ? o.data : undefined) as Record<string, unknown> | undefined;
      const errData = (err?.data && typeof err.data === "object" ? err.data : undefined) as Record<string, unknown> | undefined;
      // first 5-digit candidate wins; JSON-RPC codes like -32602 are skipped, not fatal
      candidate = [o.code, err?.code, data?.code, errData?.code]
        .map(asNumber)
        .find((n): n is number => n !== undefined && n >= 10000 && n <= 99999);
    }
  }

  // 2. "code NNNNN" in text (the quoted live plain-text form)
  if (candidate === undefined) {
    const m = /code[:= ]\s*"?(\d{5})\b/i.exec(text);
    if (m) candidate = Number(m[1]);
  }

  if (candidate === undefined) {
    const all = new Set(Array.from(text.matchAll(/(?<![\d.x-])\b(\d{5})\b(?![\d.])/gi), (x) => Number(x[1])));
    if (all.size === 1) candidate = [...all][0];
  }

  return { code: candidate !== undefined && isKnownHspCode(candidate) ? candidate : undefined, rawCode: candidate };
}

/** Builds an HspError from a tool result with isError:true. */
export function hspErrorFromToolResult(tool: string, result: { content?: unknown }): HspError {
  const text = textOf(result.content);
  const { code, rawCode } = parseHspErrorCode(text);
  let msg = text;
  try {
    const j = JSON.parse(text) as { msg?: unknown; message?: unknown };
    if (typeof j.msg === "string") msg = j.msg;
    else if (typeof j.message === "string") msg = j.message;
  } catch {
    /* plain text */
  }
  return new HspError({ code, rawCode, message: `${tool}: ${code ?? rawCode ?? "error"}: ${msg}`, raw: result, tool });
}

export function textOf(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .filter((c): c is { type: "text"; text: string } => !!c && typeof c === "object" && (c as { type?: unknown }).type === "text")
    .map((c) => c.text)
    .join("\n");
}

/** True if an HTTP error looks like the Cloudflare allowlist block. */
export function looksBlocked(status: number | undefined, body: string): boolean {
  return status === 403 || /sorry, you have been blocked|cloudflare|attention required/i.test(body);
}

function safeStringify(v: unknown): string {
  if (v instanceof Error) return `${v.message} ${safeStringify((v as { data?: unknown }).data ?? "")}`;
  try {
    return typeof v === "string" ? v : JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}
