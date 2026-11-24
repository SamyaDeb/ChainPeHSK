/**
 * A2A transport for `BuyerSdk.hire` (P1-4; ADR-020 D6; A2A v0.3.0): sends the route request as JSON-RPC `message/send`
 * (a DataPart {path, body}) and maps the seller's Task back onto the seller HTTP protocol the SDK already verifies:
 *   Task input-required + io.chainpe.payment.status "payment-required" → 402 + the signed checkout (the quote)
 *   Task input-required "payment-pending"                               → 402 not_paid (the SDK keeps retrying)
 *   Task completed → 200 with the EXACT delivery bytes (artifact metadata io.chainpe.bodyBase64) + X-ChainPe-Delivery
 *   Task failed / rejected → 409 / 410
 * The X-ChainPe-Payment claim travels as message.metadata["io.chainpe.payment"]. Every check in hire()/collect()
 * (checkout signature vs ERC-8004, requestHash, deliveryHash, delivery signature) runs unchanged. Seller data is untrusted.
 */
import { randomUUID } from "node:crypto";

export function a2aTransport(p: { rpcUrl: string; path: string; body: string; timeoutMs?: number }): (headers?: Record<string, string>) => Promise<Response> {
  const data = { path: p.path, body: JSON.parse(p.body) as unknown };
  const contextId = randomUUID();
  return async (headers = {}) => {
    const payment = headers["x-chainpe-payment"];
    const rpc = { jsonrpc: "2.0", id: randomUUID(), method: "message/send", params: { message: { kind: "message", role: "user", messageId: randomUUID(), contextId, parts: [{ kind: "data", data }], ...(payment ? { metadata: { "io.chainpe.payment": payment } } : {}) } } };
    const r = await fetch(p.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(rpc), signal: AbortSignal.timeout(p.timeoutMs ?? 120_000) });
    const j = (await r.json()) as { result?: { status?: { state?: string; message?: { metadata?: Record<string, unknown> } }; artifacts?: { metadata?: Record<string, unknown> }[] }; error?: { code: number; message: string } };
    const json = (status: number, o: unknown) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
    if (j.error || !j.result?.status) return json(400, { error: "a2a_error", detail: j.error?.message ?? "no task" });
    const st = j.result.status;
    const md = st.message?.metadata ?? {};
    if (st.state === "input-required" && md["io.chainpe.payment.status"] === "payment-required") return json(402, md["io.chainpe.payment.required"]);
    if (st.state === "input-required") return json(402, { error: "not_paid", detail: String(md["io.chainpe.payment.error"] ?? "") });
    if (st.state === "completed") {
      const a = j.result.artifacts?.[0]?.metadata ?? {};
      const bytes = Buffer.from(String(a["io.chainpe.bodyBase64"] ?? ""), "base64");
      const delivery = Buffer.from(JSON.stringify({ deliveryHash: md["io.chainpe.deliveryHash"], sellerSig: md["io.chainpe.sellerSig"] })).toString("base64");
      return new Response(bytes, { status: 200, headers: { "content-type": String(a.contentType ?? "application/octet-stream"), "x-chainpe-delivery": delivery } });
    }
    const err = String(md["io.chainpe.payment.error"] ?? st.state);
    return json(st.state === "rejected" ? 410 : 409, { error: err });
  };
}
