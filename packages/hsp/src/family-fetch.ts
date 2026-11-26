/**
 * ADR-010 B18: a `fetch` that pins the IP family (4 or 6) of every connection. The HSP QA allowlist is per IP, and a
 * dual-stack host (the VPS has IPv4 and IPv6) may leave over either family. With `HSP_IP_FAMILY=4|6` every HSP call
 * — and the gate's egress check — uses exactly that family, so the address on the allowlist line is the address HSP sees.
 *
 * ADR-026: `HSP_EGRESS_PROXY=socks5://127.0.0.1:1080` sends every live HSP call (and the gate's egress check) through
 * a SOCKS5 proxy — in practice `ssh -N -D 127.0.0.1:1080 root@<VPS>` (scripts/hsp-tunnel.sh), so HSP sees the VPS's
 * fixed, allowlisted IP instead of a dynamic home IP. With a pinned family the target name is resolved HERE to an
 * address of that family and the proxy is given the address (SOCKS atyp 1/4): the proxy host must leave over exactly
 * that family, so the address HSP sees is the one on the allowlist line. Unpinned: the proxy resolves the name.
 *
 * Node-only (node:http / node:https). Streams the response body (MCP Streamable HTTP uses SSE).
 */
import { request as httpsRequest } from "node:https";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { connect as netConnect, isIP, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { lookup } from "node:dns/promises";
import { Readable } from "node:stream";

export type IpFamily = 4 | 6;

export function parseIpFamily(v: string | undefined): IpFamily | undefined {
  const t = (v ?? "").trim();
  if (t === "") return undefined;
  if (t === "4" || t === "6") return Number(t) as IpFamily;
  throw new Error(`HSP_IP_FAMILY must be 4 or 6 (or unset), got "${t}"`);
}

export interface EgressProxy {
  host: string;
  port: number;
}

/** `HSP_EGRESS_PROXY`: only `socks5://host:port` (no auth — an ssh -D listener on loopback). Unset/empty → undefined. */
export function parseEgressProxy(v: string | undefined): EgressProxy | undefined {
  const t = (v ?? "").trim();
  if (t === "") return undefined;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    throw new Error(`HSP_EGRESS_PROXY must be socks5://host:port, got "${t}"`);
  }
  if (u.protocol !== "socks5:" || !u.hostname || !u.port || u.username || u.password || (u.pathname && u.pathname !== "/")) {
    throw new Error(`HSP_EGRESS_PROXY must be socks5://host:port (no credentials, no path), got "${t}"`);
  }
  return { host: u.hostname.replace(/^\[|\]$/g, ""), port: Number(u.port) };
}

const SOCKS_REPLY: Record<number, string> = { 1: "general failure", 2: "not allowed", 3: "network unreachable", 4: "host unreachable", 5: "connection refused", 6: "TTL expired", 7: "command not supported", 8: "address type not supported" };

/** SOCKS5 CONNECT (RFC 1928, no auth). Resolves to a raw TCP socket tunnelled to host:port. */
export async function socks5Connect(proxy: EgressProxy, host: string, port: number, family?: IpFamily, signal?: AbortSignal): Promise<Socket> {
  let addr: Buffer;
  const target = host.replace(/^\[|\]$/g, "");
  const literal = isIP(target);
  const ip = literal ? target : family ? (await lookup(target, { family })).address : undefined;
  if (family && ip && isIP(ip) !== family) throw new Error(`egress proxy: ${host} is not an IPv${family} address`);
  if (ip && isIP(ip) === 4) addr = Buffer.from([1, ...ip.split(".").map(Number)]);
  else if (ip) {
    const full = expandV6(ip);
    addr = Buffer.concat([Buffer.from([4]), Buffer.from(full, "hex")]);
  } else {
    const name = Buffer.from(target, "utf8");
    if (name.length > 255) throw new Error("egress proxy: host name too long");
    addr = Buffer.concat([Buffer.from([3, name.length]), name]);
  }
  const sock = netConnect({ host: proxy.host, port: proxy.port });
  const onAbort = () => sock.destroy(new Error("aborted"));
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    await new Promise<void>((res, rej) => {
      sock.once("connect", res);
      sock.once("error", (e) => rej(new Error(`egress proxy ${proxy.host}:${proxy.port} unreachable (is the tunnel up? scripts/hsp-tunnel.sh): ${e.message}`)));
    });
    const reader = socketReader(sock);
    const read = reader.read;
    sock.write(Buffer.from([5, 1, 0]));
    const hello = await read(2);
    if (hello[0] !== 5 || hello[1] !== 0) throw new Error("egress proxy: SOCKS5 no-auth method refused");
    sock.write(Buffer.concat([Buffer.from([5, 1, 0]), addr, Buffer.from([port >> 8, port & 0xff])]));
    const head = await read(4);
    if (head[0] !== 5) throw new Error("egress proxy: not a SOCKS5 reply");
    if (head[1] !== 0) throw new Error(`egress proxy: CONNECT ${host}:${port} failed (${SOCKS_REPLY[head[1]!] ?? `code ${head[1]}`})`);
    const atyp = head[3];
    const rest = atyp === 1 ? 4 : atyp === 4 ? 16 : atyp === 3 ? (await read(1))[0]! : -1;
    if (rest < 0) throw new Error("egress proxy: bad SOCKS5 reply address type");
    await read(rest + 2);
    reader.done();
    sock.removeAllListeners("error");
    return sock;
  } catch (e) {
    sock.destroy();
    throw e;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

function expandV6(ip: string): string {
  const [l, r = ""] = ip.split("::");
  const ls = l ? l.split(":") : [];
  const rs = ip.includes("::") ? (r ? r.split(":") : []) : [];
  const mid = ip.includes("::") ? Array(8 - ls.length - rs.length).fill("0") : [];
  return [...ls, ...mid, ...rs].map((h) => h.padStart(4, "0")).join("");
}

/** One reader for the whole handshake: a single 'data' listener and its own buffer (no unshift into a flowing stream). */
function socketReader(sock: Socket): { read: (n: number) => Promise<Buffer>; done: () => void } {
  let buf = Buffer.alloc(0);
  let want: { n: number; resolve: (b: Buffer) => void; reject: (e: Error) => void } | undefined;
  let failed: Error | undefined;
  const pump = () => {
    if (want && buf.length >= want.n) {
      const w = want;
      want = undefined;
      const out = buf.subarray(0, w.n);
      buf = buf.subarray(w.n);
      w.resolve(out);
    }
  };
  const fail = (e: Error) => {
    failed = e;
    if (want) (want.reject(e), (want = undefined));
  };
  const onData = (c: Buffer) => ((buf = Buffer.concat([buf, c])), pump());
  const onErr = (e: Error) => fail(e);
  const onEnd = () => fail(new Error("egress proxy closed the connection"));
  sock.on("data", onData);
  sock.on("error", onErr);
  sock.on("end", onEnd);
  return {
    read: (n) =>
      new Promise<Buffer>((resolve, reject) => {
        if (failed) return reject(failed);
        want = { n, resolve, reject };
        pump();
      }),
    done: () => {
      sock.off("data", onData);
      sock.off("error", onErr);
      sock.off("end", onEnd);
      // the proxy sends nothing after its reply until our request goes out; the stream stays flowing for http/tls
      if (buf.length) sock.unshift(buf);
    },
  };
}

export function familyFetch(family: IpFamily | undefined, proxy?: EgressProxy): typeof fetch {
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
      const https = url.protocol === "https:";
      const port = Number(url.port || (https ? 443 : 80));
      const via = proxy
        ? {
            createConnection: (_o: unknown, cb: (err: Error | null, s?: Socket) => void) => {
              socks5Connect(proxy, url.hostname, port, family, signal ?? undefined).then(
                (raw) => cb(null, https ? tlsConnect({ socket: raw, servername: isIP(url.hostname) ? undefined : url.hostname, ALPNProtocols: ["http/1.1"] }) : raw),
                (e: Error) => cb(e),
              );
              return undefined;
            },
          }
        : family
          ? { family }
          : {};
      const r = doReq(url, { method, headers: hdrs, ...via, ...(signal ? { signal } : {}) } as Parameters<typeof httpsRequest>[1], (res: IncomingMessage) => {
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
