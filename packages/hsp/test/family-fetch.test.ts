/** ADR-010 B18: the family-pinned fetch (used for HSP_IP_FAMILY and the gate's egress check). */
import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { familyFetch, parseIpFamily, parseEgressProxy, loadHspConfig, HspClient } from "../src/index.js";
import { createServer as createTcpServer, connect as tcpConnect } from "node:net";

describe("familyFetch", () => {
  it("connects over the pinned family only, streams the body and sends the request body", async () => {
    const srv = createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => {
        res.setHeader("content-type", "text/plain");
        res.setHeader("x-remote", req.socket.remoteAddress ?? "");
        res.end(`${req.method} ${b}`);
      });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as AddressInfo).port;
    try {
      const r = await familyFetch(4)(`http://localhost:${port}/x`, { method: "POST", body: "hello", headers: { "content-type": "text/plain" } });
      expect(r.status).toBe(200);
      expect(await r.text()).toBe("POST hello");
      expect(r.headers.get("x-remote")).toMatch(/127\.0\.0\.1/);
      // the server listens on IPv4 only → a v6-pinned request to "localhost" cannot reach it
      await expect(familyFetch(6)(`http://localhost:${port}/x`)).rejects.toThrow();
    } finally {
      srv.close();
    }
  });
  it("config: HSP_IP_FAMILY parses 4|6, rejects anything else; the client pins only in live mode", () => {
    expect(parseIpFamily(undefined)).toBeUndefined();
    expect(parseIpFamily(" 6 ")).toBe(6);
    expect(() => parseIpFamily("v4")).toThrow();
    expect(loadHspConfig({ HSP_IP_FAMILY: "4" }).ipFamily).toBe(4);
    expect(loadHspConfig({}).ipFamily).toBeUndefined();
    const mock = new HspClient({ mode: "mock", ipFamily: 4 }) as unknown as { fetchImpl?: unknown };
    expect(mock.fetchImpl).toBeUndefined();
    const live = new HspClient({ mode: "live", ipFamily: 4, liveGuard: {} as never }) as unknown as { fetchImpl?: unknown };
    expect(typeof live.fetchImpl).toBe("function");
  });

  it("ADR-026: HSP_EGRESS_PROXY parses socks5://host:port only", () => {
    expect(parseEgressProxy(undefined)).toBeUndefined();
    expect(parseEgressProxy("socks5://127.0.0.1:1080")).toEqual({ host: "127.0.0.1", port: 1080 });
    expect(() => parseEgressProxy("http://127.0.0.1:1080")).toThrow();
    expect(() => parseEgressProxy("socks5://u:p@127.0.0.1:1080")).toThrow();
    expect(() => parseEgressProxy("socks5://127.0.0.1")).toThrow();
    expect(loadHspConfig({ HSP_EGRESS_PROXY: "socks5://127.0.0.1:1080" }).egressProxy).toEqual({ host: "127.0.0.1", port: 1080 });
    const mock = new HspClient({ mode: "mock", egressProxy: { host: "127.0.0.1", port: 1 } }) as unknown as { fetchImpl?: unknown };
    expect(mock.fetchImpl).toBeUndefined();
    const live = new HspClient({ mode: "live", egressProxy: { host: "127.0.0.1", port: 1 }, liveGuard: {} as never }) as unknown as { fetchImpl?: unknown };
    expect(typeof live.fetchImpl).toBe("function");
  });
  it("ADR-026: routes through a SOCKS5 proxy; a pinned family sends the resolved address (atyp 1), unpinned the name (atyp 3)", async () => {
    const srv = createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => res.end(`${req.method} ${req.url} ${b}`));
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as AddressInfo).port;
    const seen: number[] = [];
    // minimal SOCKS5 server: no-auth, CONNECT to atyp 1 or 3 → reply success → pipe
    const socks = createTcpServer((c) => {
      c.once("data", () => {
        c.write(Buffer.from([5, 0]));
        c.once("data", (req: Buffer) => {
          const atyp = req[3]!;
          seen.push(atyp);
          const host = atyp === 1 ? [...req.subarray(4, 8)].join(".") : req.subarray(5, 5 + req[4]!).toString();
          const p = req.readUInt16BE(req.length - 2);
          const up = tcpConnect({ host: host === "localhost" ? "127.0.0.1" : host, port: p }, () => {
            c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
            c.pipe(up).pipe(c);
          });
          up.on("error", () => c.destroy());
        });
      });
    });
    await new Promise<void>((r) => socks.listen(0, "127.0.0.1", r));
    const proxy = { host: "127.0.0.1", port: (socks.address() as AddressInfo).port };
    try {
      const r = await familyFetch(4, proxy)(`http://localhost:${port}/a`, { method: "POST", body: "hi" });
      expect(await r.text()).toBe("POST /a hi");
      const r2 = await familyFetch(undefined, proxy)(`http://localhost:${port}/b`);
      expect(await r2.text()).toBe("GET /b ");
      expect(seen).toEqual([1, 3]);
      // proxy down → a clear error, never a direct connection
      await expect(familyFetch(4, { host: "127.0.0.1", port: 1 })(`http://localhost:${port}/c`)).rejects.toThrow(/egress proxy/);
    } finally {
      srv.close();
      socks.close();
    }
  });
});
