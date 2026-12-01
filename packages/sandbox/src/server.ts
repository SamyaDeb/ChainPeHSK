/**
 * /try sandbox API (P0-13, DEMO §4, T21; ADR-020 D1: a thin SEPARATE service — the Guardian never holds an agent key):
 *   GET  /health
 *   GET  /v1/sandbox/tasks                    the fixed task list (+ price, seller agentId)
 *   GET  /v1/sandbox/status                   remaining sandbox budget (from chain), rate-limit headroom, kill switch, labels
 *   POST /v1/sandbox/hire {taskId, input?, captchaToken} → 202 {checkoutHash}
 *   GET  /v1/sandbox/runs/:checkoutHash       the run (public-safe events)
 *   GET  /v1/sandbox/runs/:checkoutHash/events SSE: every event, then `end`
 *   GET  /v1/sandbox/recorded                 the latest delivered run (for a static /try without a live backend)
 * Order on hire: kill switch → body shape (unknown fields refused: no pay_to / amount / network can be passed) → task +
 * input → per-IP + global rate limits (atomic take) → Turnstile server-side → budget pre-check → hire. CORS only for
 * SANDBOX_WEB_ORIGIN.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { HttpError, readJson, remoteIp, sendJson, type Logger } from "@chainpe/node-kit";
import { verifyTurnstile, isTestSecret, type Fetch } from "./captcha.js";
import { killSwitch, RateLimiter } from "./limits.js";
import type { Runner } from "./runner.js";
import type { RunStore } from "./runs.js";
import { HIRE_FIELDS, InputError, sanitizeInput, taskById, TASKS } from "./tasks.js";

export interface SandboxOptions {
  host: string;
  port: number;
  runner: Runner;
  runs: RunStore;
  limiter: RateLimiter;
  turnstileSecret: string;
  turnstileSiteKey: string;
  turnstileHostname?: string;
  webOrigin?: string;
  paused: () => boolean;
  /** trust X-Forwarded-For's LAST hop (only behind our own reverse proxy) */
  trustProxy: boolean;
  network: string;
  hspLabel: "HSP mock" | "HSP live";
  signerLabel: string;
  log: Logger;
  fetch?: Fetch;
  /** minimum budget left for a hire = price × (1 + MAX_FEE_BPS); default 300 bps */
  maxFeeBps?: number;
}

const H32 = /^0x[0-9a-fA-F]{64}$/;
export const SSE_LIMITS = { global: 50, perIp: 4, maxMs: 15 * 60_000 };
const usdMicros = (s: string) => BigInt(Math.round(Number(s) * 1e6));

export async function startSandbox(o: SandboxOptions): Promise<{ url: string; server: Server; close(): Promise<void> }> {
  const sse = { total: 0, byIp: new Map<string, number>() };
  const ipOf = (req: IncomingMessage) => {
    let ip = remoteIp(req);
    if (o.trustProxy) {
      const xf = String(req.headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      if (xf.length) ip = xf[xf.length - 1]!;
    }
    return ipKey(ip);
  };
  // ADR-019 a-M2: a cheap per-IP throttle BEFORE the captcha (so bogus tokens cannot reach Cloudflare in bulk), and the
  // real per-IP + global limits are recorded only AFTER a passing captcha (bogus tokens cannot burn the global cap)
  const pre = new Map<string, number[]>();
  const preOk = (ip: string) => {
    const t = Date.now();
    const xs = (pre.get(ip) ?? []).filter((x) => x > t - 3_600_000);
    if (xs.length >= 30) return false;
    xs.push(t);
    pre.set(ip, xs);
    if (pre.size > 50_000) pre.clear();
    return true;
  };

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const u = new URL(req.url ?? "/", "http://x");
    if (o.webOrigin && req.headers.origin === o.webOrigin) {
      res.setHeader("access-control-allow-origin", o.webOrigin);
      res.setHeader("vary", "origin");
    }
    if (req.method === "OPTIONS") {
      res.setHeader("access-control-allow-methods", "GET, POST");
      res.setHeader("access-control-allow-headers", "content-type");
      res.setHeader("access-control-max-age", "600");
      return void res.writeHead(204).end();
    }
    if (req.method === "GET" && u.pathname === "/health") return sendJson(res, 200, { status: "ok" });
    if (req.method === "GET" && u.pathname === "/v1/sandbox/tasks") {
      const tasks = await Promise.all(TASKS.map(async (t) => ({ id: t.id, title: t.title, description: t.description, inputLabel: t.inputLabel, defaultInput: t.defaultInput, priceUsd: await Promise.race([o.runner.priceOf(t), new Promise<null>((res) => setTimeout(() => res(null), 8000).unref())]).catch(() => null) })));
      return sendJson(res, 200, { tasks, label: o.hspLabel, signer: o.signerLabel });
    }
    if (req.method === "GET" && u.pathname === "/v1/sandbox/status") {
      const budget = await o.runner.budget().catch(() => null);
      const ks = o.paused() ? true : false;
      return sendJson(res, 200, {
        network: o.network, paused: ks, label: o.hspLabel, signer: o.signerLabel, budget, limits: o.limiter.headroom(),
        captcha: { provider: "turnstile", siteKey: o.turnstileSiteKey, testKeys: isTestSecret(o.turnstileSecret) },
        note: `Every sandbox payment uses the sandbox mandate only. ${o.hspLabel === "HSP mock" ? "HSP mock: settled by our local HSP mock on the payment chain — not a real HSP payment, and never counted as one." : ""}`.trim(),
      });
    }
    if (req.method === "GET" && u.pathname === "/v1/sandbox/recorded") {
      const r = o.runs.lastDelivered();
      return r ? sendJson(res, 200, r) : sendJson(res, 404, { error: "no_recorded_run" });
    }
    const m = /^\/v1\/sandbox\/runs\/(0x[0-9a-fA-F]{64})(\/events)?$/.exec(u.pathname);
    if (req.method === "GET" && m) {
      const h = m[1]!.toLowerCase();
      const run = o.runs.get(h);
      if (!run) throw new HttpError(404, "not_found");
      if (!m[2]) return sendJson(res, 200, run);
      return stream(req, res, h);
    }
    if (req.method === "POST" && u.pathname === "/v1/sandbox/hire") return hire(req, res);
    throw new HttpError(404, "not_found");
  }

  async function hire(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (o.paused()) return sendJson(res, 503, { error: "sandbox_paused", detail: "The sandbox is paused by the operator. Try the recorded run below, or come back later." });
    const b = await readJson<Record<string, unknown>>(req, 4096);
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new HttpError(400, "bad_request");
    const extra = Object.keys(b).filter((k) => !(HIRE_FIELDS as readonly string[]).includes(k));
    if (extra.length) return sendJson(res, 400, { error: "unknown_field", detail: `only ${HIRE_FIELDS.join(", ")} are accepted — the payee, amount and network come from the seller-signed checkout`, fields: extra.slice(0, 5).map((k) => k.slice(0, 32)) });
    const task = taskById(b.taskId);
    if (!task) return sendJson(res, 400, { error: "unknown_task", detail: `taskId must be one of ${TASKS.map((t) => t.id).join(", ")}` });
    let body: string;
    try {
      body = task.body(sanitizeInput(b.input, task.defaultInput));
    } catch (e) {
      if (e instanceof InputError) return sendJson(res, 400, { error: "bad_input", detail: e.message });
      throw e;
    }
    const ip = ipOf(req);
    if (!preOk(ip)) return sendJson(res, 429, { error: "rate_limited_ip", retryAfterS: 600 }, { "retry-after": "600" });
    const cap = await verifyTurnstile({ secret: o.turnstileSecret, token: b.captchaToken, remoteIp: remoteIp(req), ...(o.turnstileHostname ? { expectedHostname: o.turnstileHostname } : {}), ...(o.fetch ? { fetch: o.fetch } : {}) });
    if (!cap.ok) return sendJson(res, 403, { error: "captcha_failed", codes: cap.codes });
    const slot = o.limiter.take(ip);
    if (!slot.ok) return sendJson(res, 429, { error: slot.code, retryAfterS: slot.retryAfterS }, { "retry-after": String(slot.retryAfterS) });
    let handedOff = false;
    try {
      const [budget, price] = await Promise.all([o.runner.budget(), o.runner.priceOf(task)]);
      const need = (usdMicros(price) * BigInt(10_000 + (o.maxFeeBps ?? 300))) / 10_000n;
      if (budget.revoked || BigInt(budget.remaining) < need || budget.validUntil * 1000 < Date.now()) {
        return sendJson(res, 409, { error: "budget_exhausted", detail: "The sandbox budget is used up (enforced on chain by the sandbox mandate). The operator tops it up with npm run sandbox:mandate.", budget });
      }
      const started = await o.runner.start(task, body, slot.release);
      handedOff = true;
      o.log.info("sandbox hire", { taskId: task.id, checkoutHash: started.checkoutHash });
      return sendJson(res, 202, { checkoutHash: started.checkoutHash, taskId: task.id, priceUsd: started.priceUsd, label: o.hspLabel, signer: o.signerLabel, events: `/v1/sandbox/runs/${started.checkoutHash}/events` });
    } catch (e) {
      o.log.warn("sandbox hire failed", { taskId: task.id, error: (e as Error).message.slice(0, 200) });
      return sendJson(res, 502, { error: "hire_failed", detail: "The seller or the Guardian could not start this payment. Nothing was paid." });
    } finally {
      if (!handedOff) slot.release();
    }
  }

  async function stream(req: IncomingMessage, res: ServerResponse, h: string): Promise<void> {
    const ip = ipOf(req);
    if (sse.total >= SSE_LIMITS.global || (sse.byIp.get(ip) ?? 0) >= SSE_LIMITS.perIp) throw new HttpError(429, "too_many_streams");
    sse.total++;
    sse.byIp.set(ip, (sse.byIp.get(ip) ?? 0) + 1);
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no" });
    let sent = 0;
    let open = true;
    let wake: () => void = () => undefined;
    const unsub = o.runs.subscribe(h, () => wake());
    req.on("close", () => {
      open = false;
      wake();
    });
    const until = Date.now() + SSE_LIMITS.maxMs;
    let lastBeat = Date.now();
    try {
      while (open && Date.now() < until) {
        const run = o.runs.get(h)!;
        for (; sent < run.events.length; sent++) res.write(`id: ${run.events[sent]!.id}\nevent: step\ndata: ${JSON.stringify(run.events[sent])}\n\n`);
        if (run.done) {
          res.write(`event: end\ndata: ${JSON.stringify({ outcome: run.outcome, receiptHash: run.receiptHash, seconds: run.seconds, label: run.label, signer: run.signer })}\n\n`);
          break;
        }
        await new Promise<void>((r) => {
          wake = r;
          setTimeout(r, 1000); // a notification that raced the flush above is picked up within 1 s
        });
        if (open && Date.now() - lastBeat > 15_000) {
          res.write(`: keep-alive\n\n`);
          lastBeat = Date.now();
        }
      }
    } finally {
      unsub();
      sse.total--;
      const n = (sse.byIp.get(ip) ?? 1) - 1;
      if (n <= 0) sse.byIp.delete(ip);
      else sse.byIp.set(ip, n);
      res.end();
    }
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      if (e instanceof HttpError) return sendJson(res, e.status, { error: e.code });
      o.log.error("sandbox error", { error: (e as Error).message.slice(0, 200) });
      sendJson(res, 500, { error: "internal" });
    });
  });
  await new Promise<void>((r) => server.listen(o.port, o.host, r));
  const url = `http://${o.host}:${(server.address() as AddressInfo).port}`;
  o.log.info("sandbox listening", { url, network: o.network, label: o.hspLabel, captchaTestKeys: isTestSecret(o.turnstileSecret) });
  return {
    url, server,
    close: async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}

/** ADR-019 a-L1: the rate-limit key — IPv4 as is (IPv4-mapped IPv6 normalised), IPv6 by its /64 (one host's range). */
export function ipKey(ip: string): string {
  const x = ip.toLowerCase().replace(/^\[|\]$/g, "");
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x);
  if (m) return m[1]!;
  if (!x.includes(":")) return x;
  const [head, tail = ""] = x.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const full = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return `${full.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
