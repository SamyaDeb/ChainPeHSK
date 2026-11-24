/**
 * ADR-010 B18: a `fetch` that pins the IP family (4 or 6) of every connection. The HSP QA allowlist is per IP, and a
 * dual-stack host (the VPS has IPv4 and IPv6) may leave over either family. With `HSP_IP_FAMILY=4|6` every HSP call
 * — and the gate's egress check — uses exactly that family, so the address on the allowlist line is the address HSP sees.
 *
 * Node-only (node:http / node:https). Streams the response body (MCP Streamable HTTP uses SSE).
 */
import { request as httpsRequest } from "node:https";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { Readable } from "node:stream";

export type IpFamily = 4 | 6;

export function parseIpFamily(v: string | undefined): IpFamily | undefined {
  const t = (v ?? "").trim();
  if (t === "") return undefined;
  if (t === "4" || t === "6") return Number(t) as IpFamily;
  throw new Error(`HSP_IP_FAMILY must be 4 or 6 (or unset), got "${t}"`);
}

export function familyFetch(family: IpFamily): typeof fetch {
  const f = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const req = input instanceof Request ? input : undefined;
    const url = new URL(req ? req.url : String(input));
    const method = init?.method ?? req?.method ?? "GET";
    const headers = new Headers(init?.headers ?? req?.headers);
    let body: Buffer | undefined;
    const rawBody = init?.body ?? (req && method !== "GET" && method !== "HEAD" ? await req.arrayBuffer() : undefined);
    if (rawBody !== undefined && rawBody !== null) body = Buffer.from(await new Response(rawBody as ConstructorParameters<typeof Response>[0]).arrayBuffer());
    const signal = init?.signal ?? req?.signal;
    const doReq = url.protocol === "https:" ? httpsRequest : url.protocol === "http:" ? httpRequest : undefined;
    if (!doReq) throw new TypeError(`familyFetch: unsupported protocol ${url.protocol}`);
    const hdrs: Record<string, string> = {};
    headers.forEach((v, k) => (hdrs[k] = v));
    if (body) hdrs["content-length"] = String(body.length);
    return await new Promise<Response>((resolve, reject) => {
      const r = doReq(url, { method, headers: hdrs, family, ...(signal ? { signal } : {}) }, (res: IncomingMessage) => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (Array.isArray(v)) for (const x of v) h.append(k, x);
          else if (v !== undefined) h.set(k, v);
        }
        const status = res.statusCode ?? 0;
        const nullBody = status === 204 || status === 304 || method === "HEAD";
        if (nullBody) res.resume();
        resolve(new Response(nullBody ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), { status, statusText: res.statusMessage ?? "", headers: h }));
      });
      r.on("error", reject);
      if (body) r.write(body);
      r.end();
    });
  };
  return f as typeof fetch;
}
