/** ADR-010 B19: finalize_payment's PaymentMandate must be what we prepared + our signature, nothing else. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { HspClient, type PreparePaymentOutput } from "@chainpe/hsp";
import { startHspMock, hs256, type RunningHspMock } from "@chainpe/hsp-mock";
import { canonicalJson, newCheckoutId, paymentHash } from "@chainpe/core";
import { checkFinalized } from "../src/checks.js";

let m: RunningHspMock;
let hsp: HspClient;
const payer = privateKeyToAccount(generatePrivateKey());
const canonical = { asciiEscape: false };

async function flow() {
  const id = newCheckoutId();
  const o = await hsp.createOrder({
    merchant_name: "ChainPe", pay_to: "0x0000000000000000000000000000000000000077",
    cart_mandate: { contents: { id: `o-${id}`, user_cart_confirmation_required: false, cart_expiry: new Date(Date.now() + 15 * 60_000).toISOString(), merchant_name: "x", payment_request: {
      method_data: [{ supported_methods: "https://www.x402.org/", data: { x402Version: 2, network: "base-sepolia", chain_id: 84532, contract_address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", pay_to: "0x000000000000000000000000000000000000dEaD", coin: "USDC" } }],
      details: { id, display_items: [{ label: "영한 번역 · B19", amount: { currency: "USD", value: "0.01" } }], total: { label: "Total", amount: { currency: "USD", value: "0.01" } } },
    } } },
  } as never);
  const prep = (await hsp.preparePayment({ flow_id: o.flow_id, payer: payer.address, protocol: "eip3009" })) as PreparePaymentOutput;
  const types = { ...(prep.eip712.types as Record<string, unknown>) };
  delete types.EIP712Domain;
  const signature = (await payer.signTypedData({ domain: { ...(prep.eip712.domain as object), chainId: BigInt((prep.eip712.domain as { chainId: string | number }).chainId) }, types, primaryType: prep.eip712.primaryType, message: prep.eip712.message } as never)) as Hex;
  const fin = await hsp.finalizePayment({ signature, payment_payload: prep.payment_payload, payment_mandate_contents: prep.payment_mandate_contents, cart_hash: prep.cart_hash });
  return { prep, fin, signature };
}

/** Rebuilds a finalize result from tampered contents with consistent hashes (so only the cross-check can catch it). */
function rebuild(fin: { payment_mandate_json: string; cart_hash: string }, mutate: (contents: Record<string, any>) => void) {
  const top = JSON.parse(fin.payment_mandate_json);
  mutate(top.payment_mandate.payment_mandate_contents);
  const ph = paymentHash(top.payment_mandate.payment_mandate_contents, canonical);
  top.payment_mandate.user_authorization = hs256({ transaction_data: [fin.cart_hash, ph] }, payer.address);
  return { payment_mandate_json: JSON.stringify(top), payment_hash: ph, cart_hash: fin.cart_hash };
}
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");
const unb64 = (s: string) => JSON.parse(Buffer.from(s, "base64").toString("utf8"));

beforeAll(async () => {
  m = await startHspMock({ port: 0, stepMs: 15 });
  hsp = new HspClient({ mode: "mock", mockUrl: m.url, merchantName: "ChainPe" });
});
afterAll(async () => {
  await m.close();
});

describe("checkFinalized (ADR-010 B19)", () => {
  it("accepts the untampered mock output", async () => {
    const { prep, fin, signature } = await flow();
    expect(checkFinalized({ prep, fin, signature, canonical })).toBeUndefined();
  });

  it("refuses a changed cart_hash, a foreign signature, a swapped payee inside the payload, changed contents, a bad payment_hash and a JWT over other hashes", async () => {
    const { prep, fin, signature } = await flow();
    expect(checkFinalized({ prep, fin: { ...fin, cart_hash: "ab".repeat(32) }, signature, canonical })).toMatch(/cart_hash/);
    expect(checkFinalized({ prep, fin, signature: `0x${"11".repeat(65)}`, canonical })).toMatch(/our signature/);
    const swapPayee = rebuild(fin, (c) => {
      const p = unb64(c.payment_response.details.payment_payload);
      p.accepted.payTo = "0x000000000000000000000000000000000000bEEF";
      c.payment_response.details.payment_payload = b64(p);
    });
    expect(checkFinalized({ prep, fin: swapPayee, signature, canonical })).toMatch(/differs from prepare/);
    const changed = rebuild(fin, (c) => (c.payment_details_total = { currency: "USD", value: "99" }));
    expect(checkFinalized({ prep, fin: changed, signature, canonical })).toMatch(/beyond the signed payload/);
    expect(checkFinalized({ prep, fin: { ...fin, payment_hash: "cd".repeat(32) }, signature, canonical })).toMatch(/payment_hash|transaction_data/);
    const top = JSON.parse(fin.payment_mandate_json);
    top.payment_mandate.user_authorization = hs256({ transaction_data: [fin.cart_hash, "00".repeat(32)] }, payer.address);
    expect(checkFinalized({ prep, fin: { ...fin, payment_mandate_json: JSON.stringify(top) }, signature, canonical })).toMatch(/transaction_data/);
    delete top.payment_mandate.user_authorization;
    expect(checkFinalized({ prep, fin: { ...fin, payment_mandate_json: JSON.stringify(top) }, signature, canonical })).toMatch(/user_authorization/);
    expect(checkFinalized({ prep, fin: { ...fin, payment_mandate_json: "{" }, signature, canonical })).toMatch(/not JSON/);
    // sanity: canonical equality is key-order independent
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });
});
