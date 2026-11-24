/** ADR-010 B18: the family-pinned fetch (used for HSP_IP_FAMILY and the gate's egress check). */
import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { familyFetch, parseIpFamily, loadHspConfig, HspClient } from "../src/index.js";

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
});
