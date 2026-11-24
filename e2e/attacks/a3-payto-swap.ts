/**
 * Attack A3 — the seller swaps pay_to (SECURITY T2). The seller takes a genuine 402 quote and re-signs the Checkout with
 * its own key but a different payTo. Defence: the Guardian requires payTo == ERC-8004 getAgentWallet(sellerAgentId) →
 * REFUSED (PAYTO_NOT_AGENT_WALLET), nothing reserved; and if a compromised Guardian forced it to the contract,
 * MandateRegistry.reserve reverts with PayToMismatch() (shown by eth_call from the Guardian writer — no tx needed).
 */
import { decodeErrorResult, getAddress, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { CHAINPE_TYPES, hashCheckout, mandateDomain, MANDATE_REGISTRY_ABI, randomBytes32, type Checkout, type ClosedMandate } from "@chainpe/core";
import { HSK_TESTNET, roleKey } from "../../scripts/lib/profile.js";
import { candidate, check, guardianGet, guardianPost, main, recordAttack, registerMandate, REQUESTS, reservedFor, setup, short, step, summary } from "./lib.js";

const title = "ATTACK A3 — seller swaps pay_to";
// the seller's second wallet (a key it controls) — it signs its own checkout, so only the agentWallet binding can stop it
const attackerKey = generatePrivateKey();
const ATTACKER = getAddress(privateKeyToAccount(attackerKey).address);

await main(title, async () => {
  const c = await setup(["hspE2e"]);
  const s = await candidate(c, "kr-market-data");
  const startBlock = await c.hsk.getBlockNumber();
  const { mandateId } = await registerMandate(c, { payer: getAddress(c.stack.mpcPayer), paymentChainId: 84532n, token: getAddress(c.stack.paymentUsdc), allowedPayeeAgentIds: [s.agentId], budget: 1_000_000n });
  const req = REQUESTS["kr-market-data"]!;
  const q = await fetch(new URL(req.path, s.baseUrl), { method: "POST", headers: { "content-type": "application/json" }, body: req.body });
  check(q.status === 402, "genuine 402 quote");
  const quote = (await q.json()) as { checkout: Record<string, string | number> };
  const dom = mandateDomain(HSK_TESTNET, c.manifest.contracts.MandateRegistry!.address);
  const k = quote.checkout;
  const swapped: Checkout = {
    sellerAgentId: BigInt(k.sellerAgentId!), payTo: ATTACKER, flowId: String(k.flowId), paymentRequestId: String(k.paymentRequestId), merchantName: String(k.merchantName),
    priceUsdMicros: BigInt(k.priceUsdMicros!), paymentChainId: BigInt(k.paymentChainId!), token: getAddress(String(k.token)), requestHash: k.requestHash as Hex, expiresAt: BigInt(k.expiresAt!),
  };
  const seller = privateKeyToAccount(attackerKey);
  const checkoutSig = await seller.signTypedData({ domain: dom, types: { Checkout: CHAINPE_TYPES.Checkout }, primaryType: "Checkout", message: swapped });
  const checkoutHash = hashCheckout(dom, swapped);
  const agent = privateKeyToAccount(roleKey(c.env, "AGENT_KEY"));
  const closed: ClosedMandate = { mandateId, checkoutHash, payeeAgentId: swapped.sellerAgentId, maxAmount: (swapped.priceUsdMicros * 10_300n) / 10_000n, expiresAt: BigInt(Math.floor(Date.now() / 1000) + 900), nonce: randomBytes32() };
  const agentSig = await agent.signTypedData({ domain: dom, types: { ClosedMandate: CHAINPE_TYPES.ClosedMandate }, primaryType: "ClosedMandate", message: closed });
  step("swapped checkout", `seller #${swapped.sellerAgentId} re-issued its quote, signed by its other wallet, payTo ${ATTACKER} (agentWallet is ${s.agentWallet})`);

  const r = await guardianPost<{ error?: string; code?: string; detail?: string }>(c, "/v1/pay", { mandateId, settlement: "hsp", checkout: swapped, checkoutSig, closedMandate: closed, agentSig });
  // intake may accept (202) and the order step refuse asynchronously — read the Guardian's record either way
  if (r.status === 202) {
    const rec = (await guardianGet<{ state: string; refusal?: { code: string; detail?: string } }>(c, `/v1/payments/${checkoutHash}?waitFor=REFUSED,RESERVED,SIGNED&timeoutMs=60000`)).json;
    r.json.code = rec.refusal?.code ?? rec.state;
    r.json.detail = rec.refusal?.detail ?? "";
  }
  check(r.json.code === "PAYTO_NOT_AGENT_WALLET", `Guardian REFUSED PAYTO_NOT_AGENT_WALLET (HTTP ${r.status} ${r.json.code})`);
  check(!(await reservedFor(c, checkoutHash, startBlock)), "nothing reserved");
  step("Guardian", `REFUSED ${r.json.code} — ${String(r.json.detail ?? "").slice(0, 80)} · nothing reserved, nothing signed`);

  // forced to the contract by a compromised Guardian (simulation from the Guardian writer address)
  const writer = privateKeyToAccount(roleKey(c.env, "GUARDIAN_HSK_WRITER_KEY")).address;
  const validBefore = BigInt(Math.floor(Date.now() / 1000) + 3600);
  let reason = "";
  try {
    await c.hsk.simulateContract({ account: writer, address: c.manifest.contracts.MandateRegistry!.address, abi: MANDATE_REGISTRY_ABI, functionName: "reserve", args: [mandateId, closed, agentSig, 200_000n, ATTACKER, randomBytes32(), validBefore, `0x${"ab".repeat(32)}`, "0x"] });
  } catch (e) {
    const data = ((e as { cause?: { data?: Hex; raw?: Hex } }).cause?.raw ?? (e as { cause?: { data?: Hex } }).cause?.data) as Hex | undefined;
    reason = (e as { cause?: { data?: { errorName?: string } } }).cause?.data?.errorName ?? (data ? decodeErrorResult({ abi: MANDATE_REGISTRY_ABI, data }).errorName : (e as Error).message.slice(0, 120));
  }
  check(/PayToMismatch/.test(reason), `forced reserve reverts PayToMismatch() (got ${reason})`);
  step("forced to MandateRegistry.reserve", `eth_call reverts ${reason}() — payTo must equal getAgentWallet(#${swapped.sellerAgentId})`);
  recordAttack(c, {
    id: "A3", title: "Seller swaps pay_to", tried: `seller #${swapped.sellerAgentId} re-signed checkout ${short(checkoutHash)} with payTo ${ATTACKER}`,
    stoppedBy: "Guardian: pay_to ≠ ERC-8004 agentWallet; contract: PayToMismatch()", passed: true,
    evidence: [{ kind: "refusal", text: `Guardian REFUSED ${r.json.code} (nothing reserved)` }, { kind: "refusal", text: `forced reserve (eth_call from the Guardian writer) reverts ${reason}()` }],
  });
  summary(title);
});
