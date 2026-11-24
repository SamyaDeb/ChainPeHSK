/**
 * Seller proxy (P0-4, PAYMENT-LIFECYCLE §4, DATA-FORMATS §6) on local chains + hsp-mock. Covers: 402 shape and signed
 * checkout, the registration file, delivery ONLY with both checks (own HSP query AND own RPC transfer check),
 * one delivery per payment_request_id (409 already_served, persisted across restarts), request binding, 410 expiry,
 * the direct rail's on-chain reservation check, and buyer discovery against the served file. Local only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { join } from "node:path";
import type { ChildProcess } from "node:child_process";
import type { Server } from "node:http";
import { getAddress, recoverTypedDataAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAINPE_TYPES, deliveryHash, hashCheckout, mandateDomain, receiptDomain } from "@chainpe/core";
import { HspClient, isSafeStatus } from "@chainpe/hsp";
import { startHspMock, chainSettlement, simulateSettlement, type RunningHspMock } from "@chainpe/hsp-mock";
import { silentLogger } from "@chainpe/node-kit";
import { discover, loadRegistration, planCheapestEligible } from "@chainpe/buyer";
import { devUp, keyOf, ROLE, ROOT, stopProcess, HSK_CHAIN_ID, PAY_CHAIN_ID, type LocalEnv } from "../../../scripts/devenv.js";
import { loadSellerFile, startSeller, type RunningSeller } from "../src/index.js";
// @ts-expect-error — plain .mjs example backend
import { startBackend } from "../../../examples/sellers/translate-en-kr/server.mjs";

const NAME = "vt-seller";
let env: LocalEnv;
let nodes: ChildProcess[] = [];
let chainMock: RunningHspMock;
let simMock: RunningHspMock;
let backend: Server;
let seller: RunningSeller;
let simSeller: RunningSeller;
let directSeller: RunningSeller;
const payer = privateKeyToAccount(keyOf(ROLE.localPayer));

function rt(p: { mockUrl: string; port: number; settlement?: "hsp" | "direct-hsk"; dataDir: string; quoteTtlS?: number; retryWaitMs?: number }) {
  const s = env.sellers.find((x) => x.settlement === (p.settlement ?? "hsp"))!;
  const file = { ...loadSellerFile(s.config), port: p.port, settlement: p.settlement ?? "hsp" };
  return {
    file, sellerKey: s.key, dataDir: p.dataDir, log: silentLogger, quoteTtlS: p.quoteTtlS ?? 900, retryWaitMs: p.retryWaitMs ?? 0, pollMs: 100,
    hsk: { rpcUrl: env.hsk.rpcUrl, chainId: HSK_CHAIN_ID, identityRegistry: env.hsk.contracts.IdentityRegistry!, mandateRegistry: env.hsk.contracts.MandateRegistry!, receiptRegistry: env.hsk.contracts.ReceiptRegistry!, usdc: env.hsk.contracts.BridgedUSDC! },
    paymentRpcs: new Map([[PAY_CHAIN_ID, env.payment.rpcUrl]]), hsp: { mode: "mock" as const, mockUrl: p.mockUrl, merchantName: "ChainPe" },
  };
}

beforeAll(async () => {
  rmSync(join(ROOT, ".data", NAME), { recursive: true, force: true });
  ({ env, nodes } = await devUp({ name: NAME, ports: { hsk: 19300, pay: 19301, mock: 19302, cosigner: 19303, cosignerPublic: 19304, keygen: 19305, guardian: 19306, sellerHsp: 19307, sellerDirect: 19308, backend: 19309 }, mpc: false, log: () => undefined }));
  chainMock = await startHspMock({ port: 19302, stepMs: 40, settlement: chainSettlement({ rpcUrl: env.payment.rpcUrl, relayerPrivateKey: keyOf(ROLE.mockRelayer), chainId: PAY_CHAIN_ID }), tokenOverrides: [{ chainId: PAY_CHAIN_ID, address: env.payment.usdc }] });
  simMock = await startHspMock({ port: 0, stepMs: 40, settlement: simulateSettlement(), tokenOverrides: [{ chainId: PAY_CHAIN_ID, address: env.payment.usdc }] });
  backend = await startBackend(19309);
  seller = await startSeller(rt({ mockUrl: chainMock.url, port: 19307, dataDir: join(ROOT, ".data", NAME, "s-chain") }));
  simSeller = await startSeller(rt({ mockUrl: simMock.url, port: 19310, dataDir: join(ROOT, ".data", NAME, "s-sim") }));
  directSeller = await startSeller(rt({ mockUrl: chainMock.url, port: 19308, settlement: "direct-hsk", dataDir: join(ROOT, ".data", NAME, "s-direct") }));
}, 240_000);

afterAll(async () => {
  for (const s of [seller, simSeller, directSeller]) await s?.close();
  backend?.close();
  await chainMock?.close();
  await simMock?.close();
  for (const n of nodes) await stopProcess(n);
});

const BODY = JSON.stringify({ text: "hello" });
const post = (base: string, headers: Record<string, string> = {}, body = BODY) => fetch(`${base}/translate`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });
const header = (q: { checkoutHash: Hex; checkout: { flowId: string; paymentRequestId: string } }) => ({ "x-chainpe-payment": Buffer.from(JSON.stringify({ checkoutHash: q.checkoutHash, flowId: q.checkout.flowId, paymentRequestId: q.checkout.paymentRequestId })).toString("base64") });

/** Pays an HSP order with a single local key straight through the mock (the seller does not care who paid). */
async function payViaHsp(mockUrl: string, flowId: string, opts: { freeze?: boolean } = {}): Promise<void> {
  const c = new HspClient({ mode: "mock", mockUrl, merchantName: "ChainPe" });
  await c.getOrder(flowId);
  const p = await c.preparePayment({ flow_id: flowId, payer: payer.address, protocol: "eip3009" });
  const e = p.eip712;
  const types = { ...e.types } as Record<string, unknown>;
  delete types.EIP712Domain;
  const sig = await payer.signTypedData({ domain: { ...e.domain, chainId: BigInt(e.domain.chainId), verifyingContract: getAddress(e.domain.verifyingContract) }, types, primaryType: e.primaryType, message: e.message } as Parameters<typeof payer.signTypedData>[0]);
  const f = await c.finalizePayment({ signature: sig, payment_payload: p.payment_payload, payment_mandate_contents: p.payment_mandate_contents, cart_hash: p.cart_hash });
  if (opts.freeze) await fetch(new URL("/__mock/faults", mockUrl), { method: "POST", body: JSON.stringify({ freezeStatus: true }) });
  await c.submitPayment(f.payment_mandate_json);
  if (!opts.freeze) {
    for (let i = 0; i < 200; i++) {
      if (isSafeStatus((await c.queryPayment({ flow_id: flowId })).status)) break;
      await new Promise((r) => setTimeout(r, 50));
    }
  } else await new Promise((r) => setTimeout(r, 300));
  await c.close();
}

describe("seller proxy", () => {
  it("serves its ERC-8004 registration file (io.chainpe block, agentId) and the buyer discovers it over http (local mode)", async () => {
    const reg = (await (await fetch(`${seller.url}/.well-known/agent-registration.json`)).json()) as Record<string, unknown>;
    expect(reg).toMatchObject({ type: expect.stringContaining("eip-8004"), x402Support: false, "io.chainpe": { settlement: "hsp", merchantName: "ChainPe", priceUsd: "0.50" } });
    expect((reg.registrations as { agentId: number }[])[0]!.agentId).toBe(Number(env.sellers[0]!.agentId));
    await expect(loadRegistration(`${seller.url}/.well-known/agent-registration.json`, { allowLoopbackHttp: false })).rejects.toThrow(/loopback/);
    const pub = (await import("viem")).createPublicClient({ transport: (await import("viem")).http(env.hsk.rpcUrl) });
    const reg2 = { identity: env.hsk.contracts.IdentityRegistry!, reputation: env.hsk.contracts.ReputationRegistry!, receipts: env.hsk.contracts.ReceiptRegistry!, mandates: env.hsk.contracts.MandateRegistry! };
    const { sellers } = await discover(pub as never, reg2, { allowLoopbackHttp: true });
    expect(sellers.map((s) => s.settlement).sort()).toEqual(["direct-hsk", "hsp"]);
    expect(planCheapestEligible(sellers, { minReputation: 50 }).recommended).toBeUndefined(); // no backed reviews yet
    expect(planCheapestEligible(sellers, { minReputation: 0, settlements: ["hsp"] }).recommended!.settlement).toBe("hsp");
  });

  it("402 carries a checkout signed by the ERC-8004 agentWallet, bound to the request and the HSP order", async () => {
    const r = await post(seller.url);
    expect(r.status).toBe(402);
    const q = (await r.json()) as { chainpe: number; settlement: string; checkout: Record<string, string>; checkoutSig: Hex; checkoutHash: Hex; mock: boolean };
    expect(q).toMatchObject({ chainpe: 1, settlement: "hsp", mock: true });
    const checkout = { ...q.checkout, sellerAgentId: BigInt(q.checkout.sellerAgentId!), priceUsdMicros: BigInt(q.checkout.priceUsdMicros!), paymentChainId: BigInt(q.checkout.paymentChainId!), expiresAt: BigInt(q.checkout.expiresAt!) } as never;
    const dom = mandateDomain(HSK_CHAIN_ID, env.hsk.contracts.MandateRegistry!);
    expect(hashCheckout(dom, checkout)).toBe(q.checkoutHash);
    expect(await recoverTypedDataAddress({ domain: dom, types: { Checkout: CHAINPE_TYPES.Checkout }, primaryType: "Checkout", message: checkout, signature: q.checkoutSig })).toBe(getAddress(env.sellers[0]!.wallet));
    expect(q.checkout.paymentRequestId).toMatch(/^cp-[0-9a-f]{24}$/);
    expect(q.checkout.priceUsdMicros).toBe("500000");
    expect(r.headers.get("x-chainpe-agent-id")).toBe(env.sellers[0]!.agentId);
  });

  it("delivers only after BOTH its own HSP query (payment-safe) AND its own RPC transfer check; then 409 already_served", async () => {
    const q = (await (await post(seller.url)).json()) as { checkoutHash: Hex; checkout: { flowId: string; paymentRequestId: string } };
    // not paid yet → 402
    let r = await post(seller.url, header(q));
    expect(r.status).toBe(402);
    expect(((await r.json()) as { detail: string }).detail).toMatch(/payment-required/);
    // request binding: a different body cannot use this quote
    expect((await post(seller.url, header(q), JSON.stringify({ text: "something else" }))).status).toBe(400);
    await payViaHsp(chainMock.url, q.checkout.flowId);
    r = await post(seller.url, header(q));
    expect(r.status).toBe(200);
    const body = Buffer.from(await r.arrayBuffer());
    const d = JSON.parse(Buffer.from(r.headers.get("x-chainpe-delivery")!, "base64").toString()) as { deliveryHash: Hex; sellerSig: Hex };
    expect(d.deliveryHash).toBe(deliveryHash(body));
    expect(await recoverTypedDataAddress({ domain: receiptDomain(HSK_CHAIN_ID, env.hsk.contracts.ReceiptRegistry!), types: { Delivery: CHAINPE_TYPES.Delivery }, primaryType: "Delivery", message: { checkoutHash: q.checkoutHash, deliveryHash: d.deliveryHash }, signature: d.sellerSig })).toBe(getAddress(env.sellers[0]!.wallet));
    expect(JSON.parse(body.toString()).translation).toBe("안녕하세요");
    expect((await post(seller.url, header(q))).status).toBe(409);
    // persisted: a restarted seller still refuses the replay
    await seller.close();
    seller = await startSeller(rt({ mockUrl: chainMock.url, port: 19307, dataDir: join(ROOT, ".data", NAME, "s-chain") }));
    const again = await post(seller.url, header(q));
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "already_served" });
  }, 60_000);

  it("refuses to deliver when HSP says payment-safe but there is no transfer on-chain (simulated settlement, T8)", async () => {
    const q = (await (await post(simSeller.url)).json()) as { checkoutHash: Hex; checkout: { flowId: string; paymentRequestId: string } };
    await payViaHsp(simMock.url, q.checkout.flowId);
    const r = await post(simSeller.url, header(q));
    expect(r.status).toBe(402);
    expect(((await r.json()) as { detail: string }).detail).toMatch(/not found or reverted/);
  }, 60_000);

  it("refuses to deliver when the transfer is on-chain but HSP is not payment-safe yet", async () => {
    const q = (await (await post(seller.url)).json()) as { checkoutHash: Hex; checkout: { flowId: string; paymentRequestId: string } };
    await payViaHsp(chainMock.url, q.checkout.flowId, { freeze: true });
    const r = await post(seller.url, header(q));
    expect(r.status).toBe(402);
    expect(((await r.json()) as { detail: string }).detail).toMatch(/HSP status payment-(submitted|verified|processing|included)/);
    await fetch(new URL("/__mock/faults", chainMock.url), { method: "POST", body: JSON.stringify({ freezeStatus: false }) });
  }, 60_000);

  it("unknown checkout → 404; expired unpaid quote → 410 (never re-ordered automatically)", async () => {
    expect((await post(seller.url, header({ checkoutHash: `0x${"00".repeat(32)}`, checkout: { flowId: "x", paymentRequestId: "cp-000000000000000000000000" } }))).status).toBe(404);
    const short = await startSeller(rt({ mockUrl: chainMock.url, port: 19311, dataDir: join(ROOT, ".data", NAME, "s-ttl"), quoteTtlS: 1 }));
    const q = (await (await post(short.url)).json()) as { checkoutHash: Hex; checkout: { flowId: string; paymentRequestId: string } };
    await new Promise((r) => setTimeout(r, 2200));
    expect((await post(short.url, header(q))).status).toBe(410);
    const orders = ((await (await fetch(new URL("/__mock/state", chainMock.url))).json()) as { orders: { payment_request_id: string }[] }).orders;
    expect(orders.filter((o) => o.payment_request_id === q.checkout.paymentRequestId)).toHaveLength(1);
    await short.close();
  }, 30_000);

  it("direct rail: 402 without HSP (flowId empty, HSK chain + Bridged USDC); no Settled reservation → 402", async () => {
    const r = await post(directSeller.url);
    const q = (await r.json()) as { settlement: string; label: string; checkoutHash: Hex; checkout: { flowId: string; paymentRequestId: string; paymentChainId: string; token: Address } };
    expect(q).toMatchObject({ settlement: "direct-hsk", label: "direct HSK rail (not HSP)" });
    expect(q.checkout.flowId).toBe("");
    expect(Number(q.checkout.paymentChainId)).toBe(HSK_CHAIN_ID);
    expect(getAddress(q.checkout.token)).toBe(env.hsk.contracts.BridgedUSDC);
    const again = await post(directSeller.url, header(q));
    expect(again.status).toBe(402);
    expect(((await again.json()) as { detail: string }).detail).toMatch(/no Settled reservation/);
  });

  it("unknown routes are 404, health is public", async () => {
    expect((await fetch(`${seller.url}/nope`, { method: "POST" })).status).toBe(404);
    expect(await (await fetch(`${seller.url}/health`)).json()).toMatchObject({ status: "ok", settlement: "hsp" });
  });
});
