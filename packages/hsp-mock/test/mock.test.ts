import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { cartHash, paymentHash, decodeTransferWithAuthorization } from "@chainpe/core";
import { startHspMock, MOCK_META_KEY, MOCK_SERVER_NAME, usdToTokenRaw, verifyHs256, type RunningHspMock } from "../src/index.js";
import { cart, newPayer, signEip712, sleep, SELLER } from "./helpers.js";

const ref = (f: string) =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../../docs/reference/hsp-mcp-live-fixtures/${f}`, import.meta.url)), "utf8"));

let m: RunningHspMock;
let client: Client;
let now: number;

async function call(name: string, args: Record<string, unknown> = {}) {
  const r = (await client.callTool({ name, arguments: args })) as any;
  expect(r._meta?.[MOCK_META_KEY]).toBe(true);
  if (r.isError) {
    expect(r.structuredContent).toBeUndefined();
    const e = JSON.parse(r.content[0].text);
    return { error: e as { code: number; msg: string } };
  }
  return { ok: r.structuredContent as any };
}

async function order(o: Parameters<typeof cart>[0] = {}) {
  const c = await call("create_order", { merchant_name: "ChainPe", pay_to: SELLER, cart_mandate: cart(o) });
  return c.ok as { flow_id: string; payment_request_id: string };
}

async function prepared(payer = newPayer(), o: Parameters<typeof cart>[0] = {}) {
  const { flow_id } = await order(o);
  const p = (await call("prepare_payment", { flow_id, payer: payer.address, protocol: "eip3009" })).ok;
  return { flow_id, p, payer };
}

async function finalized(payer = newPayer(), o: Parameters<typeof cart>[0] = {}) {
  const x = await prepared(payer, o);
  const signature = await signEip712(payer, x.p.eip712);
  const f = (await call("finalize_payment", {
    signature, payment_payload: x.p.payment_payload, payment_mandate_contents: x.p.payment_mandate_contents, cart_hash: x.p.cart_hash,
  })).ok;
  return { ...x, f, signature };
}

beforeEach(async () => {
  now = Date.now();
  m = await startHspMock({ port: 0, stepMs: 15, clock: () => now });
  client = new Client({ name: "test", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(m.url)));
  await client.listTools(); // enables output-schema validation of every result below
});
afterEach(async () => {
  await client.close();
  await m.close();
});

describe("surface identical to the live server", () => {
  it("bundled fixtures equal docs/reference", () => {
    for (const f of ["tools-list.json", "initialize.json", "get-chain-config.json"]) {
      const local = JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/${f}`, import.meta.url)), "utf8"));
      expect(local).toEqual(ref(f));
    }
  });
  it("tools/list deep-equals the live tools-list.json (names, descriptions, input + output schemas)", async () => {
    const { tools } = await client.listTools();
    expect(tools).toEqual(ref("tools-list.json").result.tools);
  });
  it("initialize: live capabilities + instructions, server name says MOCK", () => {
    const live = ref("initialize.json").result;
    expect(client.getServerVersion()?.name).toBe(MOCK_SERVER_NAME);
    expect(client.getServerVersion()?.name).toMatch(/mock/i);
    expect(client.getServerCapabilities()).toMatchObject(live.capabilities);
    expect(client.getInstructions()).toContain(live.instructions);
    expect(client.getInstructions()).toMatch(/^\[LOCAL MOCK/);
  });
  it("GET /health → {status: ok}", async () => {
    expect(await (await fetch(new URL("/health", m.url))).json()).toEqual({ status: "ok" });
  });
  it("get_chain_config returns the live config (duplicate base-sepolia row kept); tokenOverrides replace addresses", async () => {
    expect((await call("get_chain_config")).ok).toEqual(ref("get-chain-config.json").result.structuredContent);
    const m2 = await startHspMock({ port: 0, tokenOverrides: [{ chainId: 84532, address: "0x5FbDB2315678afecb367f032d93F642f64180aa3" }] });
    const cfg = m2.mock.getChainConfig() as any;
    expect(cfg.tokens.filter((t: any) => t.chain_id === 84532 && t.payment_protocol === "eip3009").every((t: any) => t.address === "0x5FbDB2315678afecb367f032d93F642f64180aa3")).toBe(true);
    await m2.close();
  });
});

describe("create_order validation", () => {
  const bad = async (cm: unknown, payTo: string = SELLER) => (await call("create_order", { merchant_name: "ChainPe", pay_to: payTo, cart_mandate: cm })).error;

  it("returns ids, overwrites merchant_name and every data.pay_to, payment_request_id = details.id", async () => {
    const c = cart();
    const r = (await call("create_order", { merchant_name: "ChainPe", pay_to: SELLER, cart_mandate: c })).ok;
    expect(r.payment_request_id).toBe(c.contents.payment_request.details.id);
    expect(r.merchant_name).toBe("ChainPe");
    expect(r.payment_url).toMatch(/^mock:\/\//);
    const o = (await call("get_order", { flow_id: r.flow_id })).ok;
    expect(o.cartmandate.contents.merchant_name).toBe("ChainPe");
    expect((o.method_data[0] as { pay_to: string }).pay_to).toBe(SELLER); // live shape: flat row
    expect(o.status).toBe("payment-required");
    expect(o.gas_fee_configs).toEqual([{ network: "base-sepolia", gas_fee_advanced: true }]);
    expect(o.payment_amount).toEqual({ currency: "USD", value: "0.01" });
  });
  it("non-USD currency → 10001", async () => {
    expect((await bad(cart({ items: [{ label: "x", value: "0.01", currency: "KRW" }] })))?.code).toBe(10001);
  });
  it("display_items not summing to total → 10001; empty/absent display_items ok", async () => {
    expect((await bad(cart({ value: "0.50", items: [{ label: "a", value: "0.20" }, { label: "b", value: "0.20" }] })))?.code).toBe(10001);
    expect((await call("create_order", { merchant_name: "ChainPe", pay_to: SELLER, cart_mandate: cart({ items: null }) })).ok).toBeDefined();
    expect((await call("create_order", { merchant_name: "ChainPe", pay_to: SELLER, cart_mandate: cart({ items: [] }) })).ok).toBeDefined();
    // "10.0" == "10.00"
    expect((await call("create_order", { merchant_name: "ChainPe", pay_to: SELLER, cart_mandate: cart({ value: "0.50", items: [{ label: "a", value: "0.5" }] }) })).ok).toBeDefined();
  });
  it("modifier formula: details.total + additional = modifier.total; bad indexes rejected", async () => {
    const add = [{ label: "fee", amount: { currency: "USD", value: "0.01" } }];
    const ok = cart({ value: "0.05", modifiers: [{ supported_methods: "https://www.x402.org/", additional_display_items: add, total: { label: "T", amount: { currency: "USD", value: "0.06" } }, data: { method_data_indexes: [0] } }] });
    expect((await call("create_order", { merchant_name: "ChainPe", pay_to: SELLER, cart_mandate: ok })).ok).toBeDefined();
    const wrong = cart({ value: "0.05", modifiers: [{ supported_methods: "https://www.x402.org/", additional_display_items: add, total: { label: "T", amount: { currency: "USD", value: "0.07" } } }] });
    expect((await bad(wrong))?.code).toBe(10001);
    const empty = cart({ value: "0.05", modifiers: [{ supported_methods: "https://www.x402.org/", additional_display_items: [] }] });
    expect((await bad(empty))?.code).toBe(10001);
    const range = cart({ value: "0.05", modifiers: [{ supported_methods: "https://www.x402.org/", additional_display_items: add, data: { method_data_indexes: [3] } }] });
    expect((await bad(range))?.code).toBe(10001);
    const dup = cart({ value: "0.05", modifiers: [{ supported_methods: "https://www.x402.org/", additional_display_items: add, data: { method_data_indexes: [0, 0] } }] });
    expect((await bad(dup))?.code).toBe(10001);
  });
  it("prepare_payment charges modifier.total for a selected method", async () => {
    const add = [{ label: "fee", amount: { currency: "USD", value: "0.01" } }];
    const c = cart({ value: "0.05", modifiers: [{ supported_methods: "https://www.x402.org/", additional_display_items: add, total: { label: "T", amount: { currency: "USD", value: "0.06" } } }] });
    const { flow_id } = (await call("create_order", { merchant_name: "ChainPe", pay_to: SELLER, cart_mandate: c })).ok;
    const p = (await call("prepare_payment", { flow_id, payer: newPayer().address, protocol: "eip3009" })).ok;
    expect(p.payment_details_total).toBe("0.06");
    expect(p.token_total_raw).toBe(usdToTokenRaw(60_000_000_000_000_000n, "0.9997", 6));
  });
  it("bad pay_to, unknown token, wrong network name, merchant_authorization present → 10001", async () => {
    expect((await bad(cart(), "0x1234"))?.code).toBe(10001);
    const c1 = cart();
    (c1.contents.payment_request.method_data[0] as any).data.contract_address = "0x000000000000000000000000000000000000beef";
    expect((await bad(c1))?.code).toBe(10001);
    const c2 = cart();
    (c2.contents.payment_request.method_data[0] as any).data.network = "base";
    expect((await bad(c2))?.code).toBe(10001);
    expect((await bad({ ...cart(), merchant_authorization: "x" }))?.code).toBe(10001);
  });
  it("details.id must be unique per merchant (10004); another merchant may reuse it", async () => {
    await order({ id: "cp-aaaaaaaaaaaaaaaaaaaaaaaa" });
    expect((await call("create_order", { merchant_name: "ChainPe", pay_to: SELLER, cart_mandate: cart({ id: "cp-aaaaaaaaaaaaaaaaaaaaaaaa" }) })).error?.code).toBe(10004);
    expect((await call("create_order", { merchant_name: "Other", pay_to: SELLER, cart_mandate: cart({ id: "cp-aaaaaaaaaaaaaaaaaaaaaaaa" }) })).ok).toBeDefined();
  });
  it("get_order with an unknown flow_id → 10003", async () => {
    expect((await call("get_order", { flow_id: "nope" })).error?.code).toBe(10003);
  });
});

describe("prepare_payment / estimate_fee", () => {
  it("locks a 5-minute quote; eip712 has hex chainId and validBefore ≈ now + 1 h; 0.01 USD → 10003 raw", async () => {
    const payer = newPayer();
    const { p } = await prepared(payer);
    expect(p.token_total_raw).toBe("10003");
    expect(Date.parse(p.quote_expires_at) - now).toBeLessThanOrEqual(300_000);
    expect(Date.parse(p.quote_expires_at) - now).toBeGreaterThan(299_000);
    expect(p.eip712.domain.chainId).toBe("0x14a34");
    expect(p.eip712.domain).toMatchObject({ name: "USDC", version: "2", verifyingContract: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" });
    expect(p.eip712.message).toMatchObject({ from: payer.address, to: SELLER, value: "10003", validAfter: "0" });
    expect(Number(p.eip712.message.validBefore) - Math.floor(now / 1000)).toBe(3600);
    expect(p.payment_payload.payload.signature).toBe("");
    expect(p.payment_payload.accepted).toMatchObject({ scheme: "exact", network: "eip155:84532", payTo: SELLER, amount: "10003", maxTimeoutSeconds: 3600 });
    expect(p.payment_mandate_contents.payment_mandate_id).toBe(p.payment_request_id);
    expect(p.payment_mandate_contents.payment_response.method_name).toBe("https://www.x402.org");
    const decoded = decodeTransferWithAuthorization(p.eip712);
    expect(decoded.domain.chainId).toBe(84532);
  });
  it("cart_hash = sha256(canonical(get_order.cartmandate.contents)), incl. Korean display_items", async () => {
    const { flow_id, p } = await prepared();
    const o = (await call("get_order", { flow_id })).ok;
    expect(p.cart_hash).toBe(cartHash(o.cartmandate.contents));
  });
  it("payer == pay_to → 10001", async () => {
    const { flow_id } = await order();
    expect((await call("prepare_payment", { flow_id, payer: SELLER, protocol: "eip3009" })).error?.code).toBe(10001);
  });
  it("sepolia: payer pays gas → gas added to the total", async () => {
    const { p } = await prepared(newPayer(), { network: "sepolia" });
    expect(p.payment_details_total).toBe("0.02");
    expect(p.token_total_raw).toBe(usdToTokenRaw(20_000_000_000_000_000n, "0.9997", 6));
  });
  it("usd_amount_rate fault changes token_total_raw", async () => {
    m.setFaults({ usdAmountRate: "1" });
    expect((await prepared()).p.token_total_raw).toBe("10000");
  });
  it("estimate_fee locks a quote from a base64 x402 payload; validates payTo and from", async () => {
    const { flow_id, payment_request_id } = await order();
    const payer = newPayer();
    const payload = (extra: Record<string, unknown> = {}) =>
      Buffer.from(JSON.stringify({
        x402Version: 2,
        accepted: { scheme: "exact", network: "eip155:84532", asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", payTo: SELLER, amount: "0", maxTimeoutSeconds: 3600, extra: { protocol: "eip3009" }, ...extra },
        payload: { signature: "", authorization: { from: payer.address, to: SELLER, value: "0", validAfter: "0", validBefore: "0", nonce: "0x" + "00".repeat(32) } },
      })).toString("base64");
    const q = (await call("estimate_fee", { payment_request_id, payment_payload: payload(), merchant_name: "ChainPe" })).ok;
    expect(q).toMatchObject({ merchant_name: "ChainPe", token_total_raw: "10003", token_usd: "0.01", gas_fee: "0" });
    expect((await call("estimate_fee", { payment_request_id, payment_payload: payload({ payTo: payer.address }), merchant_name: "ChainPe" })).error?.code).toBe(10001);
    expect((await call("estimate_fee", { payment_request_id, payment_payload: payload(), merchant_name: "Other" })).error?.code).toBe(10003);
    void flow_id;
  });
});

describe("finalize_payment", () => {
  it("writes the signature, computes payment_hash, builds an HS256 JWT keyed by the payer address", async () => {
    const payer = newPayer();
    const { f, p, signature } = await finalized(payer);
    const pm = JSON.parse(f.payment_mandate_json);
    expect(Object.keys(pm)).toEqual(["payment_mandate"]);
    const contents = pm.payment_mandate.payment_mandate_contents;
    expect(f.payment_hash).toBe(paymentHash(contents));
    expect(f.cart_hash).toBe(p.cart_hash);
    const signed = JSON.parse(Buffer.from(contents.payment_response.details.payment_payload, "base64").toString());
    expect(signed.payload.signature).toBe(signature);
    const claims = verifyHs256(pm.payment_mandate.user_authorization, payer.address)!;
    expect(claims.iss).toBe(payer.address);
    expect(claims.transaction_data).toEqual([p.cart_hash, f.payment_hash]);
  });
  it("tampered payload, wrong signer, short signature → errors", async () => {
    const payer = newPayer();
    const { p } = await prepared(payer);
    const sig = await signEip712(payer, p.eip712);
    const tampered = structuredClone(p.payment_payload);
    tampered.accepted.payTo = payer.address;
    expect((await call("finalize_payment", { signature: sig, payment_payload: tampered, payment_mandate_contents: p.payment_mandate_contents, cart_hash: p.cart_hash })).error?.code).toBe(30001);
    const other = await signEip712(newPayer(), p.eip712);
    expect((await call("finalize_payment", { signature: other, payment_payload: p.payment_payload, payment_mandate_contents: p.payment_mandate_contents, cart_hash: p.cart_hash })).error?.code).toBe(30001);
    expect((await call("finalize_payment", { signature: "0x1234", payment_payload: p.payment_payload, payment_mandate_contents: p.payment_mandate_contents, cart_hash: p.cart_hash })).error?.code).toBe(10001);
    expect((await call("finalize_payment", { signature: sig, payment_payload: p.payment_payload, payment_mandate_contents: p.payment_mandate_contents, cart_hash: "00".repeat(32) })).error?.code).toBe(30001);
  });
});

describe("submit_payment + status progression", () => {
  async function until(flow_id: string, want: string, ms = 2000) {
    const t0 = Date.now();
    let last = "";
    while (Date.now() - t0 < ms) {
      last = (await call("query_payment", { flow_id, expected_merchant_name: "ChainPe" })).ok.status;
      if (last === want) return last;
      await sleep(10);
    }
    return last;
  }

  it("payment-submitted → … → payment-safe; never finalized by default; tx_signature set", async () => {
    const { f, flow_id } = await finalized();
    const s = (await call("submit_payment", { payment_mandate_json: f.payment_mandate_json })).ok;
    expect(s.data.metadata.status).toBe("payment-submitted"); // live shape (M15)
    expect(await until(flow_id, "payment-safe")).toBe("payment-safe");
    await sleep(80);
    const q = (await call("query_payment", { flow_id, expected_merchant_name: "ChainPe" })).ok;
    expect(q.status).toBe("payment-safe");
    expect(q.attribution_verified).toBe(true);
    expect(q.payment.tx_signature).toMatch(/^0x[0-9a-f]{64}$/);
    expect(q.payment).toMatchObject({ network: "base-sepolia", to_pay_address: SELLER, amount: "0.010003", chain: "eip155:84532", extra_protocol: "eip3009" });
    expect(m.mock.isSimulated(flow_id)).toBe(true);
  });
  it("reachFinalized fault → payment-finalized", async () => {
    m.setFaults({ reachFinalized: true });
    const { f, flow_id } = await finalized();
    await call("submit_payment", { payment_mandate_json: f.payment_mandate_json });
    expect(await until(flow_id, "payment-finalized")).toBe("payment-finalized");
  });
  it("30043 when the quote lock (5 min) expired", async () => {
    const { f } = await finalized();
    now += 301_000;
    expect((await call("submit_payment", { payment_mandate_json: f.payment_mandate_json })).error?.code).toBe(30043);
  });
  it("30043 when a newer quote replaced the signed one; a fresh prepare + sign then succeeds", async () => {
    const payer = newPayer();
    const { f, flow_id } = await finalized(payer);
    m.setFaults({ usdAmountRate: "0.9990" });
    const p2 = (await call("prepare_payment", { flow_id, payer: payer.address, protocol: "eip3009" })).ok; // re-lock
    expect((await call("submit_payment", { payment_mandate_json: f.payment_mandate_json })).error?.code).toBe(30043);
    const sig2 = await signEip712(payer, p2.eip712);
    const f2 = (await call("finalize_payment", { signature: sig2, payment_payload: p2.payment_payload, payment_mandate_contents: p2.payment_mandate_contents, cart_hash: p2.cart_hash })).ok;
    expect((await call("submit_payment", { payment_mandate_json: f2.payment_mandate_json })).ok.data.metadata.status).toBe("payment-submitted");
  });
  it("force30043Next fault → 30043 once", async () => {
    const { f } = await finalized();
    m.setFaults({ force30043Next: true });
    expect((await call("submit_payment", { payment_mandate_json: f.payment_mandate_json })).error?.code).toBe(30043);
    expect((await call("submit_payment", { payment_mandate_json: f.payment_mandate_json })).ok).toBeDefined();
  });
  it("same payment_details_id twice → 10004; extra top-level key → 10001; tampered JWT → 30001", async () => {
    const { f } = await finalized();
    const pm = JSON.parse(f.payment_mandate_json);
    expect((await call("submit_payment", { payment_mandate_json: JSON.stringify({ ...pm, extra: 1 }) })).error?.code).toBe(10001);
    const bad = structuredClone(pm);
    bad.payment_mandate.user_authorization += "x";
    expect((await call("submit_payment", { payment_mandate_json: JSON.stringify(bad) })).error?.code).toBe(30001);
    await call("submit_payment", { payment_mandate_json: f.payment_mandate_json });
    expect((await call("submit_payment", { payment_mandate_json: f.payment_mandate_json })).error?.code).toBe(10004);
  });
  it("failNext → payment-failed with status_reason", async () => {
    m.setFaults({ failNext: "insufficient balance" });
    const { f, flow_id } = await finalized();
    await call("submit_payment", { payment_mandate_json: f.payment_mandate_json });
    expect(await until(flow_id, "payment-failed")).toBe("payment-failed");
    expect((await call("query_payment", { flow_id, expected_merchant_name: "ChainPe" })).ok.payment.status_reason).toBe("insufficient balance");
  });
  it("timeoutNext → passes through payment-timeout (recoverable) and still reaches payment-safe", async () => {
    // Record every status the mock sets (polling over HTTP can miss a 15 ms step when the suite runs in parallel).
    const seen: string[] = [];
    const mock = m.mock as unknown as { set: (o: unknown, s: string, r?: string) => unknown };
    const orig = mock.set.bind(m.mock);
    mock.set = (o, st, r) => (seen.push(st), orig(o, st, r));
    try {
      m.setFaults({ timeoutNext: true });
      const { f, flow_id } = await finalized();
      await call("submit_payment", { payment_mandate_json: f.payment_mandate_json });
      expect(await until(flow_id, "payment-safe", 5000)).toBe("payment-safe");
      expect(seen).toContain("payment-timeout");
      expect(seen.indexOf("payment-timeout")).toBeLessThan(seen.indexOf("payment-safe"));
    } finally {
      mock.set = orig;
    }
  });
  it("freezeStatus holds the status", async () => {
    m.setFaults({ freezeStatus: true });
    const { f, flow_id } = await finalized();
    await call("submit_payment", { payment_mandate_json: f.payment_mandate_json });
    await sleep(100);
    expect((await call("query_payment", { flow_id, expected_merchant_name: "ChainPe" })).ok.status).toBe("payment-submitted");
    m.setFaults({ freezeStatus: false });
    expect(await until(flow_id, "payment-safe")).toBe("payment-safe");
  });
});

describe("query_payment quirks", () => {
  it("attribution_verified is true on an UNPAID order when the name matches; false otherwise", async () => {
    const { flow_id, payment_request_id } = await order();
    const q = (await call("query_payment", { flow_id, expected_merchant_name: "ChainPe" })).ok;
    expect(q.status).toBe("payment-required");
    expect(q.attribution_verified).toBe(true);
    expect((await call("query_payment", { payment_request_id, expected_merchant_name: "Someone" })).ok.attribution_verified).toBe(false);
  });
  it("unknown id → 10003 payment not found; neither id → 10001", async () => {
    expect((await call("query_payment", { flow_id: "x", expected_merchant_name: "ChainPe" })).error).toEqual({ code: 10003, msg: "payment not found" });
    expect((await call("query_payment", { expected_merchant_name: "ChainPe" })).error?.code).toBe(10001);
  });
  it("after cart_expiry → 10003 payment timeout (even for a paid order)", async () => {
    const { flow_id } = await order({ expiryMs: now + 60_000 });
    now += 61_000;
    expect((await call("query_payment", { flow_id, expected_merchant_name: "ChainPe" })).error).toEqual({ code: 10003, msg: "payment timeout" });
  });
  it("invalidAfterSubmitMs → 30001 payment invalid", async () => {
    await m.close();
    m = await startHspMock({ port: 0, stepMs: 5, clock: () => now, invalidAfterSubmitMs: 20 * 60_000, expireAfterCart: false });
    await client.close();
    client = new Client({ name: "t", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(m.url)));
    const { f, flow_id } = await finalized();
    await call("submit_payment", { payment_mandate_json: f.payment_mandate_json });
    now += 21 * 60_000;
    expect((await call("query_payment", { flow_id, expected_merchant_name: "ChainPe" })).error).toEqual({ code: 30001, msg: "payment invalid" });
  });
  it("prepare after cart expiry → 40001", async () => {
    const { flow_id } = await order({ expiryMs: now + 60_000 });
    now += 61_000;
    expect((await call("prepare_payment", { flow_id, payer: newPayer().address, protocol: "eip3009" })).error?.code).toBe(40001);
  });
});

describe("error style", () => {
  it("errorStyle text emits the quoted live plain-text form", async () => {
    m.setFaults({ errorStyle: "text" });
    const r = (await client.callTool({ name: "get_order", arguments: { flow_id: "nope" } })) as any;
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toBe("gateway status 404: code 10003: order not found");
  });
  it("admin endpoints return the mock flag", async () => {
    const r = await (await fetch(new URL("/__mock/faults", m.url), { method: "POST", body: JSON.stringify({ usdAmountRate: "1" }) })).json();
    expect(r).toMatchObject({ mock: true, faults: { usdAmountRate: "1" } });
    expect((await (await fetch(new URL("/__mock/state", m.url))).json()).mock).toBe(true);
  });
});

describe("review fixes", () => {
  it("a second payment on an order that already has a live payment is refused (10004)", async () => {
    const payer = newPayer();
    const a = await finalized(payer);
    await call("submit_payment", { payment_mandate_json: a.f.payment_mandate_json });
    // prepare again on the same order → refused while a payment exists
    expect((await call("prepare_payment", { flow_id: a.flow_id, payer: payer.address, protocol: "eip3009" })).error?.code).toBe(10004);
  });
  it("two preparations before submit: only the latest is submittable; the older one gets 30043", async () => {
    const payer = newPayer();
    const { flow_id } = await order();
    const p1 = (await call("prepare_payment", { flow_id, payer: payer.address, protocol: "eip3009" })).ok;
    const s1 = await signEip712(payer, p1.eip712);
    const f1 = (await call("finalize_payment", { signature: s1, payment_payload: p1.payment_payload, payment_mandate_contents: p1.payment_mandate_contents, cart_hash: p1.cart_hash })).ok;
    const p2 = (await call("prepare_payment", { flow_id, payer: payer.address, protocol: "eip3009" })).ok;
    expect((await call("submit_payment", { payment_mandate_json: f1.payment_mandate_json })).error?.code).toBe(30043);
    // finalize of the superseded preparation is refused too
    expect((await call("finalize_payment", { signature: s1, payment_payload: p1.payment_payload, payment_mandate_contents: p1.payment_mandate_contents, cart_hash: p1.cart_hash })).error?.code).toBe(30043);
    const s2 = await signEip712(payer, p2.eip712);
    const f2 = (await call("finalize_payment", { signature: s2, payment_payload: p2.payment_payload, payment_mandate_contents: p2.payment_mandate_contents, cart_hash: p2.cart_hash })).ok;
    expect((await call("submit_payment", { payment_mandate_json: f2.payment_mandate_json })).ok).toBeDefined();
    expect((await call("submit_payment", { payment_mandate_json: f1.payment_mandate_json })).error?.code).toBe(10004);
  });
  it("finalize after the quote lock expired → 30043", async () => {
    const payer = newPayer();
    const { p } = await prepared(payer);
    const sig = await signEip712(payer, p.eip712);
    now += 301_000;
    expect((await call("finalize_payment", { signature: sig, payment_payload: p.payment_payload, payment_mandate_contents: p.payment_mandate_contents, cart_hash: p.cart_hash })).error?.code).toBe(30043);
  });
  it("force30043AtNext: prepare / finalize", async () => {
    const payer = newPayer();
    const { flow_id } = await order();
    m.setFaults({ force30043AtNext: "prepare" });
    expect((await call("prepare_payment", { flow_id, payer: payer.address, protocol: "eip3009" })).error?.code).toBe(30043);
    const p = (await call("prepare_payment", { flow_id, payer: payer.address, protocol: "eip3009" })).ok;
    const sig = await signEip712(payer, p.eip712);
    m.setFaults({ force30043AtNext: "finalize" });
    const args = { signature: sig, payment_payload: p.payment_payload, payment_mandate_contents: p.payment_mandate_contents, cart_hash: p.cart_hash };
    expect((await call("finalize_payment", args)).error?.code).toBe(30043);
    expect((await call("finalize_payment", args)).ok).toBeDefined();
  });
});

describe("settlement guard", () => {
  it("chainSettlement refuses non-loopback RPCs", async () => {
    const { chainSettlement, isLoopbackUrl } = await import("../src/index.js");
    const key = ("0x" + "11".repeat(32)) as `0x${string}`;
    expect(() => chainSettlement({ rpcUrl: "https://sepolia.base.org", relayerPrivateKey: key, chainId: 84532 })).toThrow(/non-loopback/);
    expect(isLoopbackUrl("http://[::1]:8545")).toBe(true);
    expect(isLoopbackUrl("http://127.0.0.1:8545")).toBe(true);
    expect(() => chainSettlement({ rpcUrl: "http://127.0.0.1:8545", relayerPrivateKey: key, chainId: 84532 })).not.toThrow();
  });

  it("Phase 7 A3: HSP_MOCK_CHAINS parses; routedSettlement routes by the accepted chain and refuses an unknown one", async () => {
    const { parseMockChains, routedSettlement } = await import("../src/index.js");
    expect(parseMockChains("84532=http://127.0.0.1:8646@0x036CbD53842c5426634e7929541eC2318f3dCF7e, 11155111=https://rpc.example/x")).toEqual([
      { chainId: 84532, rpcUrl: "http://127.0.0.1:8646", token: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" },
      { chainId: 11155111, rpcUrl: "https://rpc.example/x" },
    ]);
    expect(() => parseMockChains("84532=http://a,84532=http://b")).toThrow(/twice/);
    expect(() => parseMockChains("base=http://a")).toThrow(/must be/);
    const seen: number[] = [];
    const fake = (id: number) => ({ mode: "chain" as const, broadcast: async () => (seen.push(id), { txHash: `0x${String(id).padStart(64, "0")}`, simulated: false, wait: async () => true }) });
    const r = routedSettlement(new Map([[84532, fake(84532)], [11155111, fake(11155111)]]));
    const i = { token: "0x0000000000000000000000000000000000000001" as const, authorization: {}, signature: "0x" as const };
    await r.broadcast({ ...i, chainId: 11155111 });
    await r.broadcast({ ...i, chainId: 84532 });
    expect(seen).toEqual([11155111, 84532]);
    await expect(r.broadcast({ ...i, chainId: 1 })).rejects.toThrow(/no settlement configured for payment chain 1/);
    await expect(r.broadcast(i)).rejects.toThrow(/unknown/); // two chains and no chain id: never guess
    expect(() => routedSettlement(new Map())).toThrow();
  });
});
