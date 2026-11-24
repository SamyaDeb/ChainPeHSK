/**
 * Cloudflare Turnstile, verified SERVER-SIDE (T21; docs/reference/turnstile/get-started_server-side-validation.md):
 *   POST https://challenges.cloudflare.com/turnstile/v0/siteverify  {secret, response, remoteip, idempotency_key}
 *   → {success, "error-codes", challenge_ts, hostname, action, cdata}
 * Tokens are single-use and valid 300 s; a replay answers `timeout-or-duplicate`. The official TEST keys
 * (docs/reference/turnstile/troubleshooting_testing.md) accept only the dummy token `XXXX.DUMMY.TOKEN.XXXX`; the
 * sandbox labels itself "Turnstile test keys" whenever one of them is configured.
 */
import { randomUUID } from "node:crypto";

export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** Official Turnstile test keys (verbatim from Cloudflare's testing page). */
export const TURNSTILE_TEST = {
  siteKeyPass: "1x00000000000000000000AA",
  siteKeyFail: "2x00000000000000000000AB",
  secretPass: "1x0000000000000000000000000000000AA",
  secretFail: "2x0000000000000000000000000000000AA",
  secretSpent: "3x0000000000000000000000000000000AA",
  dummyToken: "XXXX.DUMMY.TOKEN.XXXX",
} as const;

export const isTestSecret = (s: string): boolean => [TURNSTILE_TEST.secretPass, TURNSTILE_TEST.secretFail, TURNSTILE_TEST.secretSpent].includes(s as never);

export interface CaptchaResult {
  ok: boolean;
  codes: string[];
  hostname?: string;
}

export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * Verifies one token. Fails CLOSED: a network error, a non-200, a malformed answer, a token over 2048 chars or an
 * unexpected hostname is a refusal. `expectedHostname` (optional) pins the widget's host (the /try page origin).
 */
export async function verifyTurnstile(p: { secret: string; token: unknown; remoteIp?: string; expectedHostname?: string; fetch?: Fetch; timeoutMs?: number; attempts?: number }): Promise<CaptchaResult> {
  if (typeof p.token !== "string" || !p.token || p.token.length > 2048) return { ok: false, codes: ["missing-input-response"] };
  const f: Fetch = p.fetch ?? ((u, i) => fetch(u, i) as unknown as ReturnType<Fetch>);
  // the same idempotency_key on every attempt: Cloudflare treats retries of one validation as one (no "duplicate")
  const body = JSON.stringify({ secret: p.secret, response: p.token, ...(p.remoteIp ? { remoteip: p.remoteIp } : {}), idempotency_key: randomUUID() });
  try {
    let r: Awaited<ReturnType<Fetch>> | undefined;
    let lastErr: unknown;
    for (let attempt = 0; attempt < (p.attempts ?? 3); attempt++) {
      try {
        r = await f(SITEVERIFY_URL, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(p.timeoutMs ?? 8000) });
        if (r.status < 500) break; // 5xx → retry
      } catch (e) {
        lastErr = e;
        r = undefined;
      }
      await new Promise((res) => setTimeout(res, 400 * (attempt + 1)));
    }
    if (!r) throw lastErr ?? new Error("unreachable");
    if (!r.ok) return { ok: false, codes: [`http-${r.status}`] };
    const j = (await r.json()) as { success?: unknown; "error-codes"?: unknown; hostname?: unknown };
    const codes = Array.isArray(j["error-codes"]) ? j["error-codes"].filter((c): c is string => typeof c === "string").slice(0, 5) : [];
    if (j.success !== true) return { ok: false, codes: codes.length ? codes : ["not-success"] };
    const hostname = typeof j.hostname === "string" ? j.hostname : undefined;
    // the test keys answer hostname "example.com"; the pin applies to real keys only
    if (p.expectedHostname && !isTestSecret(p.secret) && hostname !== p.expectedHostname) return { ok: false, codes: ["hostname-mismatch"] };
    return { ok: true, codes, ...(hostname ? { hostname } : {}) };
  } catch (e) {
    return { ok: false, codes: [(e as Error).name === "TimeoutError" ? "siteverify-timeout" : "siteverify-unreachable"] };
  }
}
