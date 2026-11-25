/**
 * T14 golden hashes. For every captured LIVE fixture set (docs/reference/hsp-mcp-live-fixtures/live-<date>/snapshots.json,
 * written by `npm run go-live`), our canonicalisation must recompute HSP's cart_hash and payment_hash exactly — fail
 * closed otherwise. Until the first live run, the suite proves the checker itself on a mock purchase (self-consistency
 * only: the mock uses our own canonicalisation, so this is NOT evidence about HSP) and that tokens are stripped.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { goldenCheck, observeAssumptions, stripTokens, type Snapshot } from "../src/index.js";

const FIX = fileURLToPath(new URL("../../../docs/reference/hsp-mcp-live-fixtures", import.meta.url));
const liveSets = existsSync(FIX) ? readdirSync(FIX).filter((d) => d.startsWith("live-") && existsSync(join(FIX, d, "snapshots.json"))) : [];

describe("golden hashes vs LIVE HSP fixtures (T14)", () => {
  if (!liveSets.length) it.skip("no live fixtures captured yet — run `npm run go-live` once the allowlist is confirmed", () => undefined);
  for (const d of liveSets) {
    it(`${d}: cart_hash and payment_hash recompute exactly`, () => {
      const f = JSON.parse(readFileSync(join(FIX, d, "snapshots.json"), "utf8")) as { label: string; snapshots: Snapshot[] };
      expect(f.label).toBe("HSP LIVE");
      const g = goldenCheck(f.snapshots);
      expect(g.cart?.match, JSON.stringify(g.cart)).not.toBe("none");
      expect(g.payment?.match, JSON.stringify(g.payment)).not.toBe("none");
      expect(g.ok).toBe(true);
    });
  }
});

describe("golden checker (self-test on synthetic snapshots — not HSP evidence)", () => {
  const contents = { id: "order-1", payment_request: { details: { id: "cp-1", display_items: [{ label: "영→한 번역 · seller agentId 1", amount: { currency: "USD", value: "0.50" } }], total: { label: "Total", amount: { currency: "USD", value: "0.50" } } } }, merchant_name: "ChainPe" };
  const pmc = { payment_details_id: "pd-1", payment_details_total: { amount: { currency: "USD", value: "0.50" } } };
  const mk = (cart: string, pay: string): Snapshot[] => [
    { tool: "create_order", at: "t0", ok: true, mock: true, input: {}, output: { flow_id: "3f2c1e8a-1111-4222-8333-944455556666", payment_request_id: "cp-1", merchant_name: "ChainPe", payment_url: "mock://x" } },
    { tool: "get_order", at: "t1", ok: true, mock: true, input: {}, output: { cart_mandate_id: "order-1", payment_amount: { currency: "USD", value: "0.50" }, base_fee: "0", gas_fee_configs: [{ network: "base-sepolia", gas_fee_advanced: true }], cartmandate: { contents, merchant_authorization: "eyJhbGciOiJFUzI1NksifQ.eyJpc3MiOiJoc3AifQ.c2ln" } } },
    { tool: "prepare_payment", at: "t2", ok: true, mock: true, input: {}, output: { cart_hash: cart, payment_mandate_contents: pmc, token_total_raw: "500150", payment_details_total: { amount: { currency: "USD", value: "0.5" } } } }, // live M11: trailing zeros stripped
    { tool: "finalize_payment", at: "t3", ok: true, mock: true, input: {}, output: { payment_hash: pay, payment_mandate_json: JSON.stringify({ payment_mandate: { payment_mandate_contents: pmc, user_authorization: "eyJhbGciOiJIUzI1NiJ9.eyJ0cmFuc2FjdGlvbl9kYXRhIjpbXX0.c2ln" } }) } },
    { tool: "query_payment", at: "t4", ok: true, mock: true, input: {}, output: { status: "payment-safe", merchant_name: "ChainPe", attribution_verified: true, payment: { tx_signature: `0x${"ab".repeat(32)}`, to_pay_address: "0x00000000000000000000000000000000000000aA" } } },
  ];
  it("matches when HSP's hashes are ours; fails closed otherwise; detects the ascii-escaped variant", async () => {
    const { cartHash, paymentHash } = await import("@chainpe/core");
    expect(goldenCheck(mk(cartHash(contents), paymentHash(pmc))).ok).toBe(true);
    const bad = goldenCheck(mk("00".repeat(32), paymentHash(pmc)));
    expect(bad.ok).toBe(false);
    expect(bad.notes.join(" ")).toMatch(/FAIL CLOSED/);
    const ascii = goldenCheck(mk(cartHash(contents, { asciiEscape: true }), paymentHash(pmc)));
    expect(ascii.cart?.match).toBe("ascii-escaped");
  });
  it("strips JWT-shaped tokens (also inside JSON strings) and observes assumptions", async () => {
    const { cartHash, paymentHash } = await import("@chainpe/core");
    const s = mk(cartHash(contents), paymentHash(pmc));
    const clean = JSON.stringify(stripTokens(s));
    expect(clean).not.toMatch(/c2ln/); // signatures removed
    expect(clean).toMatch(/STRIPPED:jwt/);
    const obs = observeAssumptions(s, { merchantName: "ChainPe", detailsId: "cp-1", payTo: "0x00000000000000000000000000000000000000aA" });
    const by = Object.fromEntries(obs.map((o) => [o.id, o.status]));
    expect(by).toMatchObject({ M4: "confirmed", M6: "confirmed", M11: "confirmed", M13: "confirmed", M22: "confirmed", M23: "confirmed", merchant_name: "confirmed", attribution_verified: "confirmed", M2: "unobservable" });
    expect(obs.length).toBeGreaterThanOrEqual(24);
  });
});
