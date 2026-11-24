/**
 * Guardian HTTP API (DATA-FORMATS §7), bearer `GUARDIAN_API_TOKEN` on every route except /health.
 *   POST /v1/pay                              {mandateId, settlement, checkout, checkoutSig, closedMandate, agentSig} → 202
 *   GET  /v1/payments/:checkoutHash           ?waitFor=SETTLED,REFUSED&timeoutMs=60000  (long-poll)
 *   GET  /v1/payments/:checkoutHash/events    SSE stream of every persisted transition (reused by /try in Phase 6)
 *   GET  /v1/payments/:checkoutHash/approval  the approval card (payTo, payer, amount, authNonce) to sign
 *   POST /v1/approvals                        {checkoutHash, approvalSig}
 *   POST /v1/receipts                         {checkoutHash, deliveryHash, sellerSig} → {receiptHash, anchorTx}
 * PUBLIC, read-only, no token (Phase 4 §3.5) — CORS only for GUARDIAN_WEB_ORIGIN:
 *   GET  /v1/public/payments?limit=50            public-safe payment records (no signatures, no failure texts)
 *   GET  /v1/public/payments/:checkoutHash/events SSE of state transitions (state + time only), then the record
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Hex } from "viem";
import { bearerOk, HttpError, readJson, sendJson, jsonReplacer, type Logger } from "@chainpe/node-kit";
import { CHAINPE_TYPES, mandateDomain } from "@chainpe/core";
import { Engine, publicView } from "./engine.js";
import { GuardianRefusal } from "./checks.js";
import { StoreConflictError } from "./store.js";

const H32 = /^0x[0-9a-fA-F]{64}$/;
const SIG = /^0x[0-9a-fA-F]{130}$/;

export interface RunningApi {
  url: string;
  server: Server;
  close(): Promise<void>;
}

/** The public projection: drops free-text failure messages (may contain internal RPC errors) — only codes + tx hashes. */
export function publicSafeView(row: Parameters<typeof publicView>[0]): Record<string, unknown> {
  const v = { ...(publicView(row) as Record<string, unknown>) };
  delete v.failure;
  // ADR-012 B1: free-text details (HSP/RPC/transport error messages) never leave on the public route — codes only
  const r = v.refusal as { code?: unknown; hspCode?: unknown } | undefined;
  if (r) v.refusal = { code: r.code, ...(r.hspCode !== undefined ? { hspCode: r.hspCode } : {}) };
  const c = v.cosignRefusal as { rule?: unknown } | undefined;
  if (c) v.cosignRefusal = { rule: c.rule };
  return v;
}

/** ADR-012 B2: public SSE limits (the engine shares this event loop). */
export const PUBLIC_SSE_LIMITS = { global: 50, perIp: 4, maxMs: 5 * 60_000 };

export async function startApi(engine: Engine, opts: { host: string; port: number; token: string; log: Logger; hskChainId: number; mandateRegistry: `0x${string}`; webOrigin?: string }): Promise<RunningApi> {
  if (!opts.token || opts.token.length < 32) throw new Error("GUARDIAN_API_TOKEN must be at least 32 characters");
  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      if (e instanceof HttpError) return sendJson(res, e.status, { error: e.code, ...(e.body ?? {}) });
      if (e instanceof GuardianRefusal) return sendJson(res, 422, { error: "refused", code: e.code, detail: e.detail });
      if (e instanceof StoreConflictError) return sendJson(res, 409, { error: "conflict", detail: e.message });
      opts.log.error("api error", { error: (e as Error).message });
      sendJson(res, 500, { error: "internal" });
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const u = new URL(req.url ?? "/", "http://x");
    if (req.method === "GET" && u.pathname === "/health") return sendJson(res, 200, { status: "ok" });
    if (u.pathname.startsWith("/v1/public/")) return publicRoute(req, res, u);
    if (!bearerOk(req, opts.token)) throw new HttpError(401, "unauthorized");
    const parts = u.pathname.split("/").filter(Boolean); // v1, payments, :h, events
    if (req.method === "POST" && u.pathname === "/v1/pay") {
      const row = await engine.submit(await readJson(req));
      return sendJson(res, 202, publicView(row));
    }
    if (parts[0] === "v1" && parts[1] === "payments" && parts[2]) {
      const h = parts[2].toLowerCase();
      if (!H32.test(h)) throw new HttpError(400, "bad_checkout_hash");
      const row = engine.store.getPayment(h);
      if (!row) throw new HttpError(404, "not_found");
      if (req.method === "GET" && parts.length === 3) {
        const waitFor = u.searchParams.get("waitFor")?.split(",").filter(Boolean);
        if (!waitFor?.length) return sendJson(res, 200, publicView(row));
        const deadline = Date.now() + Math.min(Number(u.searchParams.get("timeoutMs") ?? 60_000) || 60_000, 120_000);
        for (;;) {
          const cur = engine.store.getPayment(h)!;
          if (waitFor.includes(cur.state) || engine.isDone(cur) || Date.now() > deadline) return sendJson(res, 200, publicView(cur));
          await new Promise((r) => setTimeout(r, 150));
        }
      }
      if (req.method === "GET" && parts[3] === "snapshots") {
        // every raw HSP response for this payment (go-live fixture capture, golden-hash test); authenticated like the rest
        return sendJson(res, 200, { checkoutHash: h, snapshots: engine.store.snapshots(h) });
      }
      if (req.method === "GET" && parts[3] === "events") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
        let last = 0;
        let open = true;
        req.on("close", () => (open = false));
        while (open) {
          for (const ev of engine.store.events(h, last)) {
            last = ev.id;
            res.write(`id: ${ev.id}\nevent: state\ndata: ${JSON.stringify(ev, jsonReplacer)}\n\n`);
          }
          const cur = engine.store.getPayment(h)!;
          if (engine.isDone(cur)) {
            res.write(`event: end\ndata: ${JSON.stringify(publicView(cur), jsonReplacer)}\n\n`);
            break;
          }
          await new Promise((r) => setTimeout(r, 200));
        }
        return void res.end();
      }
      if (req.method === "GET" && parts[3] === "approval") {
        if (row.state !== "AWAITING_APPROVAL") throw new HttpError(409, "not_awaiting_approval");
        const message = engine.approvalOf(row);
        return sendJson(res, 200, {
          card: { payTo: message.payTo, payer: message.payer, amount: message.amount.toString(), authNonce: message.authNonce },
          typedData: { domain: mandateDomain(opts.hskChainId, opts.mandateRegistry), types: { Approval: CHAINPE_TYPES.Approval }, primaryType: "Approval", message },
        });
      }
    }
    if (req.method === "POST" && u.pathname === "/v1/approvals") {
      const b = await readJson<{ checkoutHash?: string; approvalSig?: string }>(req);
      if (!b.checkoutHash || !H32.test(b.checkoutHash) || !b.approvalSig || !SIG.test(b.approvalSig)) throw new HttpError(400, "bad_request");
      return sendJson(res, 200, publicView(await engine.approve(b.checkoutHash.toLowerCase(), b.approvalSig as Hex)));
    }
    if (req.method === "POST" && u.pathname === "/v1/receipts") {
      const b = await readJson<{ checkoutHash?: string; deliveryHash?: string; sellerSig?: string }>(req);
      if (!b.checkoutHash || !H32.test(b.checkoutHash) || !b.deliveryHash || !H32.test(b.deliveryHash) || !b.sellerSig || !SIG.test(b.sellerSig)) throw new HttpError(400, "bad_request");
      const row = await engine.deliver(b.checkoutHash.toLowerCase(), b.deliveryHash as Hex, b.sellerSig as Hex);
      const v = publicView(row);
      if (!v.receiptHash || !v.anchorTx) return sendJson(res, 502, { error: "not_anchored_yet", state: v.state }); // retried by the sweep
      return sendJson(res, 200, { receiptHash: v.receiptHash, anchorTx: v.anchorTx, state: v.state, acknowledged: v.acknowledged });
    }
    throw new HttpError(404, "not_found");
  }

  const sse = { total: 0, byIp: new Map<string, number>() };
  async function publicRoute(req: IncomingMessage, res: ServerResponse, u: URL): Promise<void> {
    const origin = req.headers.origin;
    if (opts.webOrigin && origin === opts.webOrigin) {
      res.setHeader("access-control-allow-origin", opts.webOrigin);
      res.setHeader("vary", "origin");
    }
    if (req.method === "OPTIONS") {
      res.setHeader("access-control-allow-methods", "GET");
      res.writeHead(204).end();
      return;
    }
    if (req.method !== "GET") throw new HttpError(405, "method_not_allowed");
    const parts = u.pathname.split("/").filter(Boolean); // v1, public, payments, :h, events
    if (parts.length === 3 && parts[2] === "payments") {
      const limit = Number(u.searchParams.get("limit") ?? 50) || 50;
      return sendJson(res, 200, { payments: engine.store.recent(limit).map(publicSafeView) });
    }
    if (parts.length === 5 && parts[2] === "payments" && parts[4] === "events") {
      const h = parts[3]!.toLowerCase();
      if (!H32.test(h)) throw new HttpError(400, "bad_checkout_hash");
      if (!engine.store.getPayment(h)) throw new HttpError(404, "not_found");
      const ip = req.socket.remoteAddress ?? "?";
      if (sse.total >= PUBLIC_SSE_LIMITS.global || (sse.byIp.get(ip) ?? 0) >= PUBLIC_SSE_LIMITS.perIp) throw new HttpError(429, "too_many_streams");
      sse.total++;
      sse.byIp.set(ip, (sse.byIp.get(ip) ?? 0) + 1);
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      let last = 0;
      let open = true;
      const until = Date.now() + PUBLIC_SSE_LIMITS.maxMs;
      req.on("close", () => (open = false));
      try {
      while (open && Date.now() < until) {
        for (const ev of engine.store.events(h, last)) {
          last = ev.id;
          res.write(`id: ${ev.id}\nevent: state\ndata: ${JSON.stringify({ id: ev.id, at: ev.at, state: ev.state })}\n\n`);
        }
        const cur = engine.store.getPayment(h)!;
        if (engine.isDone(cur)) {
          res.write(`event: end\ndata: ${JSON.stringify(publicSafeView(cur), jsonReplacer)}\n\n`);
          break;
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      } finally {
        sse.total--;
        const n = (sse.byIp.get(ip) ?? 1) - 1;
        if (n <= 0) sse.byIp.delete(ip);
        else sse.byIp.set(ip, n);
      }
      return void res.end();
    }
    throw new HttpError(404, "not_found");
  }

  await new Promise<void>((r) => server.listen(opts.port, opts.host, r));
  const url = `http://${opts.host}:${(server.address() as AddressInfo).port}`;
  opts.log.info("guardian API listening", { url });
  return {
    url,
    server,
    close: async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}
