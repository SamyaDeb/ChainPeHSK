import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { cartHash, paymentHash, decodeTransferWithAuthorization, newCheckoutId } from "@chainpe/core";
import { startHspMock, type RunningHspMock } from "@chainpe/hsp-mock";
import { LiveGuard,
  HspClient, HspError, HspBlockedError, HspModeError, HspUnavailableError, matchesTool, loadHspConfig, isSafeStatus, HSP_TOOL_NAMES, MOCK_META_KEY,
  type HspToolName,
} from "../src/index.js";
import { MOCK_META_KEY as SERVER_META_KEY } from "@chainpe/hsp-mock";
import { cart, newPayer, signEip712, sleep, SELLER } from "../../hsp-mock/test/helpers.js";

// live-mode tests must never touch the repo's real guard files (.data/hsp-*.json)
process.env.HSP_GUARD_DIR = (await import("node:fs")).mkdtempSync((await import("node:path")).join((await import("node:os")).tmpdir(), "hsp-client-guard-"));
process.env.HSP_MIN_INTERVAL_MS = "0";

let m: RunningHspMock;
let now: number;
let snaps: { tool: HspToolName; ok: boolean; mock: boolean; output: unknown }[];
let c: HspClient;

beforeEach(async () => {
  now = Date.now();
  m = await startHspMock({ port: 0, stepMs: 10, clock: () => now });
  snaps = [];
  c = new HspClient({ mode: "mock", mockUrl: m.url, merchantName: "ChainPe", onResult: (tool, _in, output, _at, info) => void snaps.push({ tool, output, ...info }) });
});
afterEach(async () => {
  await c.close();
  await m.close();
});

async function payFlow(opts: { inject30043?: boolean } = {}) {
  const payer = newPayer();
  const cfg = await c.getChainConfig();
  const base = cfg.tokens!.find((t) => t.chain_id === 84532 && t.payment_protocol === "eip3009")!;
  const checkoutId = newCheckoutId();
  const order = await c.createOrder({ pay_to: SELLER, cart_mandate: cart({ id: checkoutId }) as any });
  expect(order.payment_request_id).toBe(checkoutId);
  const o = await c.getOrder(order.flow_id);
  const p = await c.preparePayment({ flow_id: order.flow_id, payer: payer.address, protocol: "eip3009" });
  const d = decodeTransferWithAuthorization(p.eip712);
  expect(d.to).toBe(SELLER);
  expect(d.from).toBe(payer.address);
  expect(d.value.toString()).toBe(p.token_total_raw);
  expect(d.domain.verifyingContract).toBe(base.address);
  expect(cartHash(o.cartmandate.contents)).toBe(p.cart_hash);
  const signature = await signEip712(payer, p.eip712);
  const f = await c.finalizePayment({ signature, payment_payload: p.payment_payload, payment_mandate_contents: p.payment_mandate_contents, cart_hash: p.cart_hash });
  expect(paymentHash(JSON.parse(f.payment_mandate_json).payment_mandate.payment_mandate_contents)).toBe(f.payment_hash);
  if (opts.inject30043) m.setFaults({ force30043Next: true });
  return { order, p, f, payer };
}

describe("HspClient vs hsp-mock", () => {
  it("discovers all 8 tools", async () => {
    await c.connect();
    expect([...c.tools.keys()].sort()).toEqual([...HSP_TOOL_NAMES].sort());
    expect(MOCK_META_KEY).toBe(SERVER_META_KEY);
  });

  it("happy path through all 8 tools; snapshot hook fires on every call", async () => {
    const { order, p } = await payFlow();
    const q0 = await c.estimateFee({
      payment_request_id: order.payment_request_id,
      payment_payload: Buffer.from(JSON.stringify({ ...p.payment_payload, payload: { ...(p.payment_payload as any).payload, signature: "" } })).toString("base64"),
    });
    expect(q0.token_total_raw).toBe(p.token_total_raw);
    // estimate_fee re-locked the same amount, so the earlier signature stays valid
    const sub = await c.submitPayment(JSON.parse(JSON.stringify((snaps.find((s) => s.tool === "finalize_payment")!.output as any).payment_mandate_json)));
    expect((sub.data as any).metadata.status).toBe("payment-submitted");
    let q = await c.queryPayment({ flow_id: order.flow_id });
    for (let i = 0; i < 100 && !isSafeStatus(q.status); i++) {
      await sleep(10);
      q = await c.queryPayment({ flow_id: order.flow_id });
    }
    expect(q.status).toBe("payment-safe");
    expect(q.attribution_verified).toBe(true);
    expect(q.payment.tx_signature).toMatch(/^0x/);
    const tools = new Set(snaps.map((s) => s.tool));
    expect([...tools].sort()).toEqual([...HSP_TOOL_NAMES].sort());
    expect(snaps.every((s) => s.ok && s.mock)).toBe(true);
  });

  it("30043 surfaces as HspError with code 30043 (no retry) and is snapshotted", async () => {
    const { f } = await payFlow({ inject30043: true });
    const err = await c.submitPayment(f.payment_mandate_json).catch((e) => e);
    expect(err).toBeInstanceOf(HspError);
    expect(err.code).toBe(30043);
    expect(err.isQuoteExpired).toBe(true);
    const last = snaps.at(-1)!;
    expect(last.tool).toBe("submit_payment");
    expect(last.ok).toBe(false);
    expect(snaps.filter((s) => s.tool === "submit_payment")).toHaveLength(1); // no retry loop
  });

  it("30043 after the 5-minute quote lock, then a fresh prepare + sign succeeds", async () => {
    const { order, f, payer } = await payFlow();
    now += 5 * 60_000 + 1000;
    expect((await c.submitPayment(f.payment_mandate_json).catch((e) => e)).code).toBe(30043);
    const p2 = await c.preparePayment({ flow_id: order.flow_id, payer: payer.address, protocol: "eip3009" });
    const s2 = await signEip712(payer, p2.eip712);
    const f2 = await c.finalizePayment({ signature: s2, payment_payload: p2.payment_payload, payment_mandate_contents: p2.payment_mandate_contents, cart_hash: p2.cart_hash });
    expect(((await c.submitPayment(f2.payment_mandate_json)).data as any).metadata.status).toBe("payment-submitted");
  });

  it("payer == pay_to is refused (10001)", async () => {
    const order = await c.createOrder({ pay_to: SELLER, cart_mandate: cart() as any });
    expect((await c.preparePayment({ flow_id: order.flow_id, payer: SELLER, protocol: "eip3009" }).catch((e) => e)).code).toBe(10001);
  });

  it("display_items mismatch is refused (10001)", async () => {
    const bad = cart({ value: "0.50", items: [{ label: "a", value: "0.10" }] });
    expect((await c.createOrder({ pay_to: SELLER, cart_mandate: bad as any }).catch((e) => e)).code).toBe(10001);
  });

  it("unknown id → 10003", async () => {
    expect((await c.getOrder("missing").catch((e) => e)).code).toBe(10003);
    expect((await c.queryPayment({ payment_request_id: "cp-missing" }).catch((e) => e)).code).toBe(10003);
  });

  it("expiry quirks: 10003 'payment timeout' after cart_expiry", async () => {
    const order = await c.createOrder({ pay_to: SELLER, cart_mandate: cart({ expiryMs: now + 60_000 }) as any });
    expect((await c.queryPayment({ flow_id: order.flow_id })).status).toBe("payment-required");
    now += 61_000;
    const e = await c.queryPayment({ flow_id: order.flow_id }).catch((x) => x);
    expect(e.code).toBe(10003);
    expect(e.message).toContain("payment timeout");
  });

  it("attribution quirk: true on unpaid orders, false for another name", async () => {
    const order = await c.createOrder({ pay_to: SELLER, cart_mandate: cart() as any });
    const q = await c.queryPayment({ flow_id: order.flow_id });
    expect(q.status).toBe("payment-required");
    expect(q.attribution_verified).toBe(true);
    expect((await c.queryPayment({ flow_id: order.flow_id, expected_merchant_name: "Someone else" })).attribution_verified).toBe(false);
  });

  it("query_payment requires an id", async () => {
    await expect(c.queryPayment({})).rejects.toThrow(/flow_id or payment_request_id/);
  });

  it("parses the plain-text error style too", async () => {
    m.setFaults({ errorStyle: "text" });
    const e = await c.getOrder("missing").catch((x) => x);
    expect(e.code).toBe(10003);
  });

  it("HSP_MODE=live refuses a mock-marked response", async () => {
    const live = new HspClient({ mode: "live", liveUrl: m.url, merchantName: "ChainPe" });
    await expect(live.getChainConfig()).rejects.toBeInstanceOf(HspModeError);
    await live.close();
  });
});

describe("Cloudflare block", () => {
  it("403 HTML → HspBlockedError, then no further network requests", async () => {
    let hits = 0;
    const srv = createServer((_req, res) => {
      hits++;
      res.writeHead(403, { "content-type": "text/html" }).end("<html><title>Attention Required! | Cloudflare</title>Sorry, you have been blocked</html>");
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`;
    const blocked = new HspClient({ mode: "live", liveUrl: url, merchantName: "ChainPe", liveGuard: new LiveGuard({ dir: (await import("node:fs")).mkdtempSync((await import("node:path")).join((await import("node:os")).tmpdir(), "hsp-cf-")), minIntervalMs: 0 }) });
    await expect(blocked.getChainConfig()).rejects.toBeInstanceOf(HspBlockedError);
    const before = hits;
    await expect(blocked.getChainConfig()).rejects.toBeInstanceOf(HspBlockedError);
    expect(hits).toBe(before);
    srv.close();
  });
});

describe("HSP backend outage (live QA server, 2026-11-25)", () => {
  for (const [status, body] of [[503, "no healthy upstream"], [503, "fault filter abort"], [503, "upstream connect error or disconnect/reset before headers. reset reason: connection timeout"]] as const) {
    it(`${status} "${body.slice(0, 24)}…" → HspUnavailableError, NOT a block: no latch, the next call is still sent`, async () => {
      let hits = 0;
      const srv = createServer((_req, res) => {
        hits++;
        res.writeHead(status, { "content-type": "text/plain" }).end(body);
      });
      await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
      const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`;
      const dir = (await import("node:fs")).mkdtempSync((await import("node:path")).join((await import("node:os")).tmpdir(), "hsp-down-"));
      const guard = new LiveGuard({ dir, minIntervalMs: 0 });
      const cl = new HspClient({ mode: "live", liveUrl: url, merchantName: "ChainPe", liveGuard: guard });
      const err = await cl.getChainConfig().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HspUnavailableError);
      expect(err).not.toBeInstanceOf(HspBlockedError);
      const before = hits;
      await expect(cl.getChainConfig()).rejects.toBeInstanceOf(HspUnavailableError);
      expect(hits).toBeGreaterThan(before); // not latched
      expect(() => guard.assertNotLatched()).not.toThrow();
      srv.close();
    });
  }
});

describe("config + helpers", () => {
  it("loadHspConfig defaults and validation", () => {
    expect(loadHspConfig({})).toEqual({ mode: "mock", liveUrl: "https://mcp-qa.hashkeymerchant.com/", mockUrl: "http://127.0.0.1:8787/", merchantName: "ChainPe" });
    expect(loadHspConfig({ HSP_MODE: "live", HSP_MERCHANT_NAME: "X" })).toMatchObject({ mode: "live", merchantName: "X" });
    expect(() => loadHspConfig({ HSP_MODE: "prod" })).toThrow();
  });
  it("matchesTool by suffix", () => {
    expect(matchesTool("create_order", "create_order")).toBe(true);
    expect(matchesTool("hsp-agentic-payment__create_order", "create_order")).toBe(true);
    expect(matchesTool("mcp:create_order", "create_order")).toBe(true);
    expect(matchesTool("create_order_v2", "create_order")).toBe(false);
  });
});

describe("review fix: results the SDK's strict output validation would reject", () => {
  async function customServer(result: (name: string) => Record<string, unknown>) {
    const { Server } = await import("@modelcontextprotocol/sdk/server/index.js");
    const { StreamableHTTPServerTransport } = await import("@modelcontextprotocol/sdk/server/streamableHttp.js");
    const { CallToolRequestSchema, ListToolsRequestSchema } = await import("@modelcontextprotocol/sdk/types.js");
    const { LIVE_TOOLS } = await import("@chainpe/hsp-mock");
    const http = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const s = new Server({ name: "custom", version: "0" }, { capabilities: { tools: {} } });
      s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: LIVE_TOOLS }));
      s.setRequestHandler(CallToolRequestSchema, async (r) => result(r.params.name) as never);
      const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      await s.connect(t);
      await t.handleRequest(req, res, chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined);
    });
    await new Promise<void>((r) => http.listen(0, "127.0.0.1", () => r()));
    return { url: `http://127.0.0.1:${(http.address() as AddressInfo).port}/`, close: () => http.close() };
  }
  const cfg = { networks: [], tokens: [] };

  it("text-only result (no structuredContent) is parsed and snapshotted", async () => {
    const srv = await customServer(() => ({ content: [{ type: "text", text: JSON.stringify(cfg) }] }));
    const got: unknown[] = [];
    const cl = new HspClient({ mode: "live", liveUrl: srv.url, merchantName: "ChainPe", onResult: (_t, _i, o) => void got.push(o) });
    expect(await cl.getChainConfig()).toEqual(cfg);
    expect(got).toEqual([cfg]);
    await cl.close();
    srv.close();
  });

  it("structuredContent with an extra (undocumented) key is accepted, not thrown away", async () => {
    const extra = { ...cfg, new_field: 1 };
    const srv = await customServer(() => ({ content: [{ type: "text", text: JSON.stringify(extra) }], structuredContent: extra }));
    const got: unknown[] = [];
    const cl = new HspClient({ mode: "live", liveUrl: srv.url, merchantName: "ChainPe", onResult: (_t, _i, o) => void got.push(o) });
    expect(await cl.getChainConfig()).toEqual(extra);
    expect(got).toEqual([extra]);
    await cl.close();
    srv.close();
  });
});
