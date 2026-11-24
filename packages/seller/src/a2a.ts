/**
 * A2A surface of a ChainPe seller (P1-4; ADR-020 D6) — A2A protocol v0.3.0 (docs/reference/a2a/, the normative draft-07
 * JSON schema is saved there and the Agent Card is validated against it in tests).
 *   GET  /.well-known/agent-card.json   the Agent Card: skills = the seller's routes; capabilities.extensions carries the
 *                                       ChainPe payment extension (price, rail, payment networks, the 402 flow) and the
 *                                       ERC-8004 identity (agentId + registry)
 *   POST /a2a                           JSON-RPC 2.0, method "message/send" mapped onto the SAME paid route:
 *     unpaid → Task{status.state: "input-required"}, status.message.metadata["io.chainpe.payment.status"] =
 *              "payment-required" + the 402 body (seller-signed checkout) in a DataPart and in metadata
 *     paid   → (message.metadata["io.chainpe.payment"] = the X-ChainPe-Payment claim) → Task{completed} with the delivery
 *              as an artifact and metadata {deliveryHash, sellerSig}; not yet paid → input-required again
 * The message's first DataPart `{path?, body}` (or a TextPart holding the JSON body) becomes the route request; the
 * requestHash binds exactly those bytes (method POST, path, JSON.stringify(body)). No x402 claim: buyers must use the
 * ChainPe/HSP flow (the io.chainpe.* keys mirror x402.* names but do not interoperate).
 */
import { randomUUID } from "node:crypto";
import type { SellerFile } from "./route-config.js";

export const A2A_PROTOCOL_VERSION = "0.3.0";
export const CHAINPE_A2A_EXTENSION = "https://github.com/chainpe/chainpe-hsp/blob/main/docs/runbooks/outside-seller.md#a2a-payment-extension-v1";

export function agentCard(p: { file: SellerFile; baseUrl: string; agentId?: string; identityRegistry: string; hskChainId: number; merchantName: string; paymentNetwork: string }) {
  const f = p.file;
  return {
    protocolVersion: A2A_PROTOCOL_VERSION,
    name: f.name,
    description: f.description || `${f.name}. Paid per request through ${f.settlement === "hsp" ? "HSP" : "the direct HSK rail (not HSP)"}.`,
    url: `${p.baseUrl}/a2a`,
    preferredTransport: "JSONRPC",
    version: "0.1.0",
    documentationUrl: `${p.baseUrl}/.well-known/agent-registration.json`,
    capabilities: {
      streaming: false,
      pushNotifications: false,
      stateTransitionHistory: false,
      extensions: [
        {
          uri: CHAINPE_A2A_EXTENSION,
          description: "ChainPe payment: every task is paid first. An unpaid message/send answers input-required with a seller-signed checkout (the 402 body); pay it through a ChainPe Guardian, then resend with metadata io.chainpe.payment. Not x402.",
          required: true,
          params: {
            settlement: f.settlement,
            merchantName: p.merchantName,
            paymentNetworks: [p.paymentNetwork],
            routes: f.routes.map((r) => ({ method: r.method, path: r.path, priceUsd: r.priceUsd })),
            erc8004: p.agentId ? { agentId: p.agentId, agentRegistry: `eip155:${p.hskChainId}:${p.identityRegistry}` } : null,
            x402Compatible: false,
          },
        },
      ],
    },
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    skills: f.routes.map((r) => ({
      id: r.path.replace(/^\//, "").replace(/[^a-z0-9-]/gi, "-") || "default",
      name: r.label ?? `${f.name} ${r.path}`,
      description: `${r.method} ${r.path} — ${r.priceUsd} USD per request (${f.settlement === "hsp" ? "HSP" : "direct HSK rail"}). Send a DataPart {"path": "${r.path}", "body": {…}}.`,
      tags: [f.tag, f.settlement],
      inputModes: ["application/json"],
      outputModes: ["application/json"],
    })),
  };
}

export interface RpcRequest {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: { message?: { role?: unknown; parts?: unknown; messageId?: unknown; contextId?: unknown; taskId?: unknown; metadata?: Record<string, unknown>; kind?: unknown } };
}

export const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id: typeof id === "string" || typeof id === "number" ? id : null, error: { code, message } });

/** Extracts the route request from a message/send call (untrusted). */
export function routeRequest(file: SellerFile, req: RpcRequest): { ok: true; path: string; body: string; payment?: string; contextId: string; messageId: string } | { ok: false; code: number; message: string } {
  if (req.jsonrpc !== "2.0") return { ok: false, code: -32600, message: "jsonrpc must be 2.0" };
  if (req.method !== "message/send") return { ok: false, code: -32601, message: "method not found (this agent supports message/send)" };
  const m = req.params?.message;
  if (!m || m.kind !== "message" || m.role !== "user" || !Array.isArray(m.parts) || typeof m.messageId !== "string" || m.messageId.length > 100) return { ok: false, code: -32602, message: "params.message must be a user Message {kind, role, parts, messageId}" };
  const parts = m.parts as { kind?: unknown; data?: unknown; text?: unknown }[];
  let path = file.routes[0]!.path;
  let body: unknown;
  const dp = parts.find((p) => p?.kind === "data" && p.data && typeof p.data === "object");
  if (dp) {
    const d = dp.data as { path?: unknown; body?: unknown };
    if (d.path !== undefined) {
      if (typeof d.path !== "string" || !file.routes.some((r) => r.path === d.path && r.method === "POST")) return { ok: false, code: -32602, message: "data.path is not a POST route of this agent" };
      path = d.path;
    }
    body = d.body ?? {};
  } else {
    const tp = parts.find((p) => p?.kind === "text" && typeof p.text === "string");
    if (!tp) return { ok: false, code: -32602, message: "send a DataPart {path?, body} or a TextPart with the JSON body" };
    try {
      body = JSON.parse(String(tp.text));
    } catch {
      return { ok: false, code: -32602, message: "the TextPart must hold the JSON request body" };
    }
  }
  const text = JSON.stringify(body);
  if (text.length > 64 * 1024) return { ok: false, code: -32602, message: "body too large" };
  const pay = m.metadata?.["io.chainpe.payment"];
  const payment = typeof pay === "string" ? pay : pay && typeof pay === "object" ? Buffer.from(JSON.stringify(pay)).toString("base64") : undefined;
  if (payment !== undefined && payment.length > 4096) return { ok: false, code: -32602, message: "io.chainpe.payment too large" };
  const contextId = typeof m.contextId === "string" && /^[A-Za-z0-9_.:-]{1,100}$/.test(m.contextId) ? m.contextId : randomUUID();
  return { ok: true, path, body: text, ...(payment ? { payment } : {}), contextId, messageId: m.messageId };
}

/** Maps the seller's own HTTP answer for the route onto an A2A Task (v0.3.0 shapes). */
export function taskFromHttp(p: { status: number; json?: Record<string, unknown>; bodyText?: string; bodyBytes?: Buffer; contentType?: string; delivery?: { deliveryHash?: string; sellerSig?: string }; contextId: string; checkoutHash?: string }) {
  const taskId = p.checkoutHash ?? (p.json?.checkoutHash as string | undefined) ?? randomUUID();
  const agentMsg = (parts: unknown[], metadata: Record<string, unknown>) => ({ kind: "message", role: "agent", messageId: randomUUID(), taskId, contextId: p.contextId, parts, metadata });
  const now = new Date().toISOString();
  if (p.status === 402 && p.json?.checkout) {
    return {
      kind: "task", id: taskId, contextId: p.contextId,
      status: { state: "input-required", timestamp: now, message: agentMsg([{ kind: "text", text: "Payment is required: pay this seller-signed checkout through a ChainPe Guardian, then resend the same message with metadata io.chainpe.payment." }, { kind: "data", data: p.json }], { "io.chainpe.payment.status": "payment-required", "io.chainpe.payment.required": p.json }) },
    };
  }
  if (p.status === 402) {
    return { kind: "task", id: taskId, contextId: p.contextId, status: { state: "input-required", timestamp: now, message: agentMsg([{ kind: "text", text: "Not paid yet (the seller's own check of the payment has not passed)." }], { "io.chainpe.payment.status": "payment-pending", "io.chainpe.payment.error": String(p.json?.detail ?? p.json?.error ?? "not_paid").slice(0, 200) }) } };
  }
  if (p.status === 200) {
    const isJson = /json/.test(p.contentType ?? "");
    let data: unknown;
    if (isJson) {
      try {
        data = JSON.parse(p.bodyText ?? "");
      } catch {
        data = undefined;
      }
    }
    return {
      kind: "task", id: taskId, contextId: p.contextId,
      status: { state: "completed", timestamp: now, message: agentMsg([{ kind: "text", text: "Delivered. The deliveryHash is signed by this agent's ERC-8004 agentWallet." }], { "io.chainpe.payment.status": "payment-completed", "io.chainpe.deliveryHash": p.delivery?.deliveryHash, "io.chainpe.sellerSig": p.delivery?.sellerSig }) },
      artifacts: [{ artifactId: randomUUID(), name: "delivery", parts: [data !== undefined ? { kind: "data", data: data as Record<string, unknown> } : { kind: "text", text: p.bodyText ?? "" }], metadata: { "io.chainpe.deliveryHash": p.delivery?.deliveryHash, "io.chainpe.bodyBase64": (p.bodyBytes ?? Buffer.from(p.bodyText ?? "", "utf8")).toString("base64"), contentType: p.contentType ?? "application/octet-stream" } }],
    };
  }
  const err = String(p.json?.error ?? `http_${p.status}`).slice(0, 60);
  return { kind: "task", id: taskId, contextId: p.contextId, status: { state: p.status === 410 ? "rejected" : "failed", timestamp: now, message: agentMsg([{ kind: "text", text: `Not delivered: ${err}` }], { "io.chainpe.payment.status": "payment-failed", "io.chainpe.payment.error": err }) } };
}
