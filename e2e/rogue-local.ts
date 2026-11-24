/**
 * Phase 2 e2e — Detection (PAYMENT-LIFECYCLE §5): a SINGLE-KEY payer (the `local` backend's kind of wallet) pays a seller
 * through the HSP mock WITHOUT reserving. Nothing can stop it — the transfer lands. The minimal reconciler
 * (@chainpe/ledger reconcile) then reports "payment 0x… has no reservation → VIOLATION". A Guardian-made payment from the
 * same wallet reconciles OK. The full ledger + alarm is Phase 4. HSP MOCK + local chains only.
 */
import { getAddress, recoverTypedDataAddress, type Address, type Hex } from "viem";
import { cartHash as computeCartHash, newCheckoutId, tokensFromChainConfig } from "@chainpe/core";
import { HspClient, isSafeStatus, type PreparePaymentOutput } from "@chainpe/hsp";
import { offlinePlanner, planCheapestEligible } from "@chainpe/buyer";
import { reconcile, scanPayerTransfers, scanReservations, scanUsedAuthorizations } from "@chainpe/ledger";
import { account } from "../scripts/devenv.js";
import { check, main, registerMandate, ROLE, short, startHarness, step, summary, PAY_CHAIN_ID } from "./lib/harness.js";

const title = "PHASE 2 E2E — ROGUE SIGNER vs SINGLE-KEY WALLET (detection; HSP MOCK, local chains)";

await main(title, async () => {
  console.log(`${title}\n`);
  const h = await startHarness({ name: "e2e-rogue", portBase: 18900, signer: "local", cosigner: false, sellers: ["hsp"] });
  try {
    const seller = h.env.sellers.find((s) => s.settlement === "hsp")!;
    const payer = account(ROLE.localPayer);
    step("single-key payer (`local` backend)", `${payer.address} — detection only, no co-signer`);

    // 1 — a normal Guardian-made payment from the same wallet (reconciles OK)
    const { mandateId } = await registerMandate(h.env, { payer: payer.address, paymentChainId: BigInt(PAY_CHAIN_ID), token: h.env.payment.usdc, allowedPayeeAgentIds: [BigInt(seller.agentId)] });
    const { sellers } = await h.buyer.discover();
    const chosen = (await offlinePlanner.choose("translate", planCheapestEligible(sellers, { minReputation: 0, settlements: ["hsp"] })))!;
    const ok = await h.buyer.hire({ seller: chosen, mandateId, path: "/translate", body: JSON.stringify({ text: "hello" }) });
    check(ok.status === "delivered", "Guardian payment delivered");
    step("Guardian payment (reserved)", `paid + settled, tx ${short(String(ok.payment.paymentTx))}`);

    // 2 — the rogue path: the key holder pays through HSP directly, never calling reserve
    const hsp = new HspClient({ mode: "mock", mockUrl: h.mock.url, merchantName: "ChainPe" });
    const cfg = await hsp.getChainConfig();
    const tok = tokensFromChainConfig(cfg, { chainIds: [PAY_CHAIN_ID] })[0]!;
    const id = newCheckoutId();
    const order = await hsp.createOrder({
      pay_to: seller.wallet,
      cart_mandate: { contents: { id: `order-${id}`, user_cart_confirmation_required: false, cart_expiry: new Date(Date.now() + 900_000).toISOString().replace(/\.\d{3}Z$/, "Z"), merchant_name: "ChainPe", payment_request: { method_data: [{ supported_methods: "https://www.x402.org/", data: { x402Version: 2, network: tok.network, chain_id: tok.chainId, contract_address: tok.address, pay_to: seller.wallet, coin: tok.symbol } }], details: { id, display_items: [{ label: "rogue", amount: { currency: "USD", value: "0.25" } }], total: { label: "Total", amount: { currency: "USD", value: "0.25" } } } } } },
    });
    const o = await hsp.getOrder(order.flow_id);
    const prep = await hsp.preparePayment({ flow_id: order.flow_id, payer: payer.address, protocol: "eip3009" });
    check(computeCartHash(o.cartmandate.contents) === prep.cart_hash, "cart hash");
    const e = prep.eip712 as PreparePaymentOutput["eip712"];
    const types = { ...e.types } as Record<string, unknown>;
    delete types.EIP712Domain;
    const typed = { domain: { ...e.domain, chainId: BigInt(e.domain.chainId), verifyingContract: getAddress(e.domain.verifyingContract) }, types, primaryType: e.primaryType, message: e.message } as Parameters<typeof payer.signTypedData>[0];
    const sig = await payer.signTypedData(typed); // a single key signs alone — nothing checks a reservation
    check((await recoverTypedDataAddress({ ...typed, signature: sig } as Parameters<typeof recoverTypedDataAddress>[0])) === payer.address, "sig");
    const f = await hsp.finalizePayment({ signature: sig, payment_payload: prep.payment_payload, payment_mandate_contents: prep.payment_mandate_contents, cart_hash: prep.cart_hash });
    await hsp.submitPayment(f.payment_mandate_json);
    let tx: Hex | undefined;
    for (let i = 0; i < 200 && !tx; i++) {
      const q = await hsp.queryPayment({ flow_id: order.flow_id });
      if (isSafeStatus(q.status)) tx = q.payment.tx_signature as Hex;
      else await new Promise((r) => setTimeout(r, 150));
    }
    await hsp.close();
    check(tx, "rogue payment landed");
    step("rogue payment (NO reserve)", `single key signed alone → HSP mock → tx ${short(tx)} landed on 84532 (mock: true)`);

    // 3 — reconcile: payer-wallet transfers vs Settled reservations (pure function, packages/ledger)
    const payers: Address[] = [payer.address];
    const findings = reconcile({
      payers,
      transfers: await scanPayerTransfers(h.pay, { chainId: PAY_CHAIN_ID, token: h.env.payment.usdc, payers }),
      reservations: await scanReservations(h.hsk, h.env.hsk.contracts.MandateRegistry!),
      usedAuthorizations: await scanUsedAuthorizations(h.pay, { chainId: PAY_CHAIN_ID, token: h.env.payment.usdc, payers }),
      now: BigInt(Math.floor(Date.now() / 1000)),
    });
    for (const x of findings) console.log(`     ${x.kind.padEnd(10)} ${x.message}`);
    const v = findings.filter((x) => x.kind === "VIOLATION");
    check(v.length === 1 && v[0]!.txHash?.toLowerCase() === tx!.toLowerCase(), "exactly the rogue tx is a VIOLATION");
    check(findings.some((x) => x.kind === "OK" && x.txHash?.toLowerCase() === String(ok.payment.paymentTx).toLowerCase()), "the Guardian payment reconciles OK");
    step("reconciliation finding", `payment ${short(tx)} has no reservation → VIOLATION`);
    step("Guardian payment", "matches its Settled reservation → OK");
  } finally {
    await h.stop();
  }
  summary(title);
});
