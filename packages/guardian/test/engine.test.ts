/**
 * Guardian state machine against REAL local chains (two Hardhat nodes, 133 + 84532) and the in-process HSP mock (chain
 * settlement). `local` signer in-process (the MPC path is covered by packages/cosigner integration tests and e2e).
 * Covers every lifecycle branch and a crash + restart at every persisted state. Local only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { join } from "node:path";
import type { ChildProcess } from "node:child_process";
import { createWalletClient, encodeFunctionData, getAddress, http, keccak256, stringToBytes, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  CHAINPE_TYPES, hashCheckout, mandateDomain, MANDATE_REGISTRY_ABI, MOCK_USDC_ABI, newCheckoutId, randomBytes32, receiptDomain, RECEIPT_REGISTRY_ABI, RELEASE_UNSIGNED,
  requestHash, deliveryHash, tokensFromChainConfig, type Checkout, type ClosedMandate,
} from "@chainpe/core";
import { HspClient } from "@chainpe/hsp";
import { startHspMock, chainSettlement, type RunningHspMock } from "@chainpe/hsp-mock";
import { silentLogger } from "@chainpe/node-kit";
import { devUp, keyOf, registerMandate, ROLE, ROOT, stopProcess, account, HSK_CHAIN_ID, PAY_CHAIN_ID, type LocalEnv } from "../../../scripts/devenv.js";
import { Engine, hskChain, paymentChain, readTokenDomain, localSigner, SqliteStore, CosignRefusedError, type PayerSigner, type PaymentRow, type State, type Store } from "../src/index.js";

const NAME = "vt-engine";
let env: LocalEnv;
let nodes: ChildProcess[] = [];
let mock: RunningHspMock;
let hsp: { mandateId: Hex };
let direct: { mandateId: Hex };
let tight: { mandateId: Hex };
let approval: { mandateId: Hex };
const payerKey = keyOf(ROLE.localPayer);
const payer = privateKeyToAccount(payerKey).address;
let sellerHsp: { agentId: string; wallet: Address; key: Hex };
let sellerDirect: { agentId: string; wallet: Address; key: Hex };
let tmp = 0;

beforeAll(async () => {
  rmSync(join(ROOT, ".data", NAME), { recursive: true, force: true });
  ({ env, nodes } = await devUp({ name: NAME, ports: { hsk: 19200, pay: 19201, mock: 19202, cosigner: 19203, cosignerPublic: 19204, keygen: 19205, guardian: 19206, sellerHsp: 19207, sellerDirect: 19208, backend: 19209 }, mpc: false, log: () => undefined }));
  mock = await startHspMock({ port: 19202, stepMs: 40, settlement: chainSettlement({ rpcUrl: env.payment.rpcUrl, relayerPrivateKey: keyOf(ROLE.mockRelayer), chainId: PAY_CHAIN_ID }), tokenOverrides: [{ chainId: PAY_CHAIN_ID, address: env.payment.usdc }] });
  const s = env.sellers.find((x) => x.settlement === "hsp")!;
  const d = env.sellers.find((x) => x.settlement === "direct-hsk")!;
  sellerHsp = { agentId: s.agentId, wallet: s.wallet, key: s.key };
  sellerDirect = { agentId: d.agentId, wallet: d.wallet, key: d.key };
  const base = { payer, paymentChainId: BigInt(PAY_CHAIN_ID), token: env.payment.usdc, allowedPayeeAgentIds: [BigInt(s.agentId)], budget: 50_000_000n, maxPerPayment: 1_000_000n, approvalThreshold: 1_000_000n };
  hsp = await registerMandate(env, base);
  tight = await registerMandate(env, { ...base, budget: 600_000n, maxPerPayment: 600_000n, approvalThreshold: 600_000n });
  approval = await registerMandate(env, { ...base, approvalThreshold: 400_000n });
  direct = await registerMandate(env, { payer, paymentChainId: BigInt(HSK_CHAIN_ID), token: env.hsk.contracts.BridgedUSDC!, allowedPayeeAgentIds: [BigInt(d.agentId)] });
}, 240_000);

afterAll(async () => {
  await mock?.close();
  for (const n of nodes) await stopProcess(n);
});

// ------------------------------------------------------------------ helpers
function engine(store: Store, o: { signer?: PayerSigner; afterTransition?: (r: PaymentRow, from: State) => void; hspMode?: "mock" | "live" } = {}): Promise<Engine> {
  const hsk = hskChain({ rpc: env.hsk.rpcUrl, chainId: HSK_CHAIN_ID, writerKey: keyOf(ROLE.guardianWriter), mandateRegistry: env.hsk.contracts.MandateRegistry!, receiptRegistry: env.hsk.contracts.ReceiptRegistry!, identityRegistry: env.hsk.contracts.IdentityRegistry! });
  return readTokenDomain(hsk.pub, env.hsk.contracts.BridgedUSDC!).then((directToken) => new Engine({
    store, hsk, signer: o.signer ?? localSigner(payerKey), directToken, log: silentLogger,
    paymentChains: new Map([[PAY_CHAIN_ID, paymentChain({ rpc: env.payment.rpcUrl, chainId: PAY_CHAIN_ID, writerKey: keyOf(ROLE.paymentWriter) })]]),
    hsp: (onResult) => new HspClient({ mode: "mock", mockUrl: mock.url, merchantName: "ChainPe", onResult: (t, i, out, _a, info) => onResult(t, i, out, info.ok, info.mock) }),
    config: { pollMs: 40, quoteMarginS: 10, safeTimeoutMs: 20_000, receiptAckTimeoutMs: 1500 },
    ...(o.afterTransition ? { afterTransition: o.afterTransition } : {}),
    ...(o.hspMode ? { hspMode: o.hspMode } : {}),
  }));
}
const newStore = () => new SqliteStore(join(ROOT, ".data", NAME, `db-${process.pid}-${tmp++}.db`));
const ser = (o: object) => JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));

/** What a buyer + seller produce for /v1/pay: an HSP order (or direct quote), a seller-signed checkout, agent-signed closed mandates. */
async function payRequest(p: { mandateId: Hex; rail?: "hsp" | "direct-hsk"; price?: bigint; retries?: number; payee?: string }) {
  const rail = p.rail ?? "hsp";
  const seller = rail === "hsp" ? sellerHsp : sellerDirect;
  const price = p.price ?? 500_000n;
  const id = newCheckoutId();
  let flowId = "";
  let token: Address = env.hsk.contracts.BridgedUSDC!;
  let chainId = HSK_CHAIN_ID;
  if (rail === "hsp") {
    const c = new HspClient({ mode: "mock", mockUrl: mock.url, merchantName: "ChainPe" });
    const tok = tokensFromChainConfig(await c.getChainConfig(), { chainIds: [PAY_CHAIN_ID] })[0]!;
    const usd = (Number(price) / 1e6).toFixed(2);
    const o = await c.createOrder({ pay_to: seller.wallet, cart_mandate: { contents: { id: `order-${id}`, user_cart_confirmation_required: false, cart_expiry: new Date(Date.now() + 900_000).toISOString().replace(/\.\d{3}Z$/, "Z"), merchant_name: "ChainPe", payment_request: { method_data: [{ supported_methods: "https://www.x402.org/", data: { x402Version: 2, network: tok.network, chain_id: tok.chainId, contract_address: tok.address, pay_to: seller.wallet, coin: "USDC" } }], details: { id, display_items: [{ label: "t", amount: { currency: "USD", value: usd } }], total: { label: "Total", amount: { currency: "USD", value: usd } } } } } } });
    await c.close();
    flowId = o.flow_id;
    token = tok.address;
    chainId = PAY_CHAIN_ID;
  }
  const dom = mandateDomain(HSK_CHAIN_ID, env.hsk.contracts.MandateRegistry!);
  const now = BigInt(Math.floor(Date.now() / 1000));
  const checkout: Checkout = { sellerAgentId: BigInt(p.payee ?? seller.agentId), payTo: seller.wallet, flowId, paymentRequestId: id, merchantName: "ChainPe", priceUsdMicros: price, paymentChainId: BigInt(chainId), token, requestHash: requestHash("POST", "/t", "{}"), expiresAt: now + 900n };
  const checkoutSig = await privateKeyToAccount(seller.key).signTypedData({ domain: dom, types: { Checkout: CHAINPE_TYPES.Checkout }, primaryType: "Checkout", message: checkout });
  const checkoutHash = hashCheckout(dom, checkout);
  const closed: ClosedMandate = { mandateId: p.mandateId, checkoutHash, payeeAgentId: checkout.sellerAgentId, maxAmount: (price * 10_300n) / 10_000n, expiresAt: now + 900n, nonce: randomBytes32() };
  const sign = (c: ClosedMandate) => account(ROLE.agent).signTypedData({ domain: dom, types: { ClosedMandate: CHAINPE_TYPES.ClosedMandate }, primaryType: "ClosedMandate", message: c });
  const retries = [];
  for (let i = 0; i < (p.retries ?? 1); i++) {
    const r = { ...closed, nonce: randomBytes32() };
    retries.push({ closedMandate: r, agentSig: await sign(r) });
  }
  return { body: ser({ mandateId: p.mandateId, settlement: rail, checkout, checkoutSig, closedMandate: closed, agentSig: await sign(closed), retries }), checkoutHash, seller };
}

async function deliver(e: Engine, checkoutHash: Hex, sellerKey: Hex) {
  const dh = deliveryHash("안녕하세요");
  const sig = await privateKeyToAccount(sellerKey).signTypedData({ domain: receiptDomain(HSK_CHAIN_ID, env.hsk.contracts.ReceiptRegistry!), types: { Delivery: CHAINPE_TYPES.Delivery }, primaryType: "Delivery", message: { checkoutHash, deliveryHash: dh } });
  return e.deliver(checkoutHash, dh, sig);
}

async function until(e: Engine, h: string, pred: (r: PaymentRow) => boolean, ms = 60_000): Promise<PaymentRow> {
  const end = Date.now() + ms;
  for (;;) {
    const r = e.store.getPayment(h)!;
    if (pred(r)) return r;
    if (Date.now() > end) throw new Error(`timeout; state ${r.state}`);
    await new Promise((x) => setTimeout(x, 50));
  }
}
const reservation = async (key: Hex) => (await engineHsk().pub.readContract({ address: env.hsk.contracts.MandateRegistry!, abi: MANDATE_REGISTRY_ABI, functionName: "getReservation", args: [key] })) as unknown as { status: number; cancelTxHash: Hex; paymentTxHash: Hex };
const engineHsk = () => hskChain({ rpc: env.hsk.rpcUrl, chainId: HSK_CHAIN_ID, writerKey: keyOf(ROLE.guardianWriter), mandateRegistry: env.hsk.contracts.MandateRegistry!, receiptRegistry: env.hsk.contracts.ReceiptRegistry!, identityRegistry: env.hsk.contracts.IdentityRegistry! });
const states = (s: Store, h: string) => s.events(h).map((e) => e.state);

// ------------------------------------------------------------------ tests
describe("Guardian engine on local chains", () => {
  it("hsp rail happy path: RECEIVED → … → SETTLED → (delivery) → RECEIPTED, mock: true, snapshots kept", async () => {
    const store = newStore();
    const e = await engine(store);
    const { body, checkoutHash, seller } = await payRequest({ mandateId: hsp.mandateId });
    await e.submit(body);
    await e.idle(checkoutHash);
    expect(store.getPayment(checkoutHash)!.state).toBe("SETTLED");
    const r = await deliver(e, checkoutHash, seller.key);
    expect(r.state).toBe("RECEIPTED");
    expect(r.mock).toBe(true); // §3.1 audit: labelled mock from creation by the CONFIGURED mode (not only by the mock's marker)
    expect((r.data as { mock: boolean; label: string }).mock).toBe(true);
    expect(states(store, checkoutHash)).toEqual(["RECEIVED", "ORDER_LOADED", "PREPARED", "CHECKED", "RESERVING", "RESERVED", "SIGNING", "SIGNED", "SUBMITTING", "SUBMITTED", "SAFE", "SETTLING", "SETTLED", "ANCHORING", "RECEIPTED"]);
    expect(store.snapshots(checkoutHash).length).toBeGreaterThan(5);
    expect((await reservation((r.data as { reservationKey: Hex }).reservationKey)).status).toBe(2);
    await expect(e.submit(body)).rejects.toThrow(/already exists/); // one record per checkout
    e.stop();
  }, 90_000);

  it("Phase 5: RECEIPTED → DISPUTED from the on-chain dispute — idempotent, survives a restart; a stranger's dispute reverts", async () => {
    const path = join(ROOT, ".data", NAME, `db-dispute-${process.pid}.db`);
    const store = new SqliteStore(path);
    const e = await engine(store);
    const { body, checkoutHash, seller } = await payRequest({ mandateId: hsp.mandateId });
    await e.submit(body);
    await e.idle(checkoutHash);
    const r = await deliver(e, checkoutHash, seller.key);
    expect(r.state).toBe("RECEIPTED");
    expect(await e.syncDisputes()).toEqual([]); // nothing disputed yet
    const receiptHash = (r.data as { receiptHash: Hex }).receiptHash;
    const reason = JSON.stringify({ code: "wrong_content", note: "test", receiptHash });
    const reasonHash = keccak256(stringToBytes(reason));
    const dom = receiptDomain(HSK_CHAIN_ID, env.hsk.contracts.ReceiptRegistry!);
    const chain = { id: HSK_CHAIN_ID, name: "hsk", nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 }, rpcUrls: { default: { http: [env.hsk.rpcUrl] } } } as const;
    const send = async (signerKey: Hex) => {
      const sig = await privateKeyToAccount(signerKey).signTypedData({ domain: dom, types: { Dispute: CHAINPE_TYPES.Dispute }, primaryType: "Dispute", message: { receiptHash, reasonHash } });
      const w = createWalletClient({ account: account(ROLE.agent), chain, transport: http(env.hsk.rpcUrl) });
      const hash = await w.sendTransaction({ to: env.hsk.contracts.ReceiptRegistry!, data: encodeFunctionData({ abi: RECEIPT_REGISTRY_ABI, functionName: "dispute", args: [receiptHash, reasonHash, sig] }), gas: 300_000n });
      return (await engineHsk().pub.waitForTransactionReceipt({ hash })).status;
    };
    expect(await send(keyOf(ROLE.localPayer))).toBe("reverted"); // T22: a key other than the mandate's agent key
    expect(await e.syncDisputes()).toEqual([]);
    expect(await send(keyOf(ROLE.agent))).toBe("success");
    // ADR-015 b-M1: the sweep skips rows anchored > 25 h ago (window closed for good); a FULL (boot) pass never does
    expect(await e.syncDisputes({ nowMs: Date.now() + 26 * 3_600_000 })).toEqual([]);
    expect(await e.syncDisputes()).toEqual([checkoutHash]);
    expect(await e.syncDisputes()).toEqual([]); // idempotent
    const d = store.getPayment(checkoutHash)!;
    expect(d.state).toBe("DISPUTED");
    expect(d.data).toMatchObject({ disputed: true, reasonHash });
    expect((d.data as { disputeTx: Hex }).disputeTx).toMatch(/^0x[0-9a-f]{64}$/);
    e.stop();
    store.close();
    // restart over the same DB: still DISPUTED, boot recovery does not move it again
    const store2 = new SqliteStore(path);
    const e2 = await engine(store2);
    await e2.recover();
    expect(store2.getPayment(checkoutHash)!.state).toBe("DISPUTED");
    expect(await e2.syncDisputes()).toEqual([]);
    e2.stop();
    store2.close();
  }, 120_000);

  it("direct-hsk rail: Guardian-built message, HSK writer submits, rail-1 receipt with zeroed HSP fields", async () => {
    const store = newStore();
    const e = await engine(store);
    const { body, checkoutHash, seller } = await payRequest({ mandateId: direct.mandateId, rail: "direct-hsk" });
    await e.submit(body);
    await e.idle(checkoutHash);
    const r = await deliver(e, checkoutHash, seller.key);
    expect(r.state).toBe("RECEIPTED");
    const receipt = (r.data as { receipt: { rail: number; cartHash: Hex; flowIdHash: Hex; hspStatus: number } }).receipt;
    expect(receipt).toMatchObject({ rail: 1, cartHash: `0x${"00".repeat(32)}`, flowIdHash: `0x${"00".repeat(32)}`, hspStatus: 0 });
    expect((r.data as { label: string }).label).toBe("direct HSK rail (not HSP)");
    expect(states(store, checkoutHash)).not.toContain("ORDER_LOADED");
    e.stop();
  }, 90_000);

  it("unacknowledged receipt is anchored after the ack window when no delivery evidence arrives", async () => {
    const store = newStore();
    const e = await engine(store);
    const { body, checkoutHash } = await payRequest({ mandateId: hsp.mandateId });
    await e.submit(body);
    const r = await until(e, checkoutHash, (x) => x.state === "RECEIPTED", 60_000);
    expect((r.data as { acknowledged: boolean }).acknowledged).toBe(false);
    e.stop();
  }, 90_000);

  it("REFUSED before anything is reserved (payee not in the mandate)", async () => {
    const store = newStore();
    const e = await engine(store);
    const { body, checkoutHash } = await payRequest({ mandateId: direct.mandateId, rail: "direct-hsk", payee: sellerHsp.agentId });
    await e.submit(body);
    const r = (await e.idle(checkoutHash))!;
    expect(r.state).toBe("REFUSED");
    expect(store.attemptsOf(checkoutHash)).toHaveLength(0);
    e.stop();
  }, 60_000);

  it("RESERVE_REVERTED → REFUSED with the reverted HSK tx as evidence (OverBudget)", async () => {
    const store = newStore();
    const e = await engine(store);
    const a = await payRequest({ mandateId: tight.mandateId });
    await e.submit(a.body);
    await e.idle(a.checkoutHash);
    expect(store.getPayment(a.checkoutHash)!.state).toBe("SETTLED");
    const b = await payRequest({ mandateId: tight.mandateId });
    await e.submit(b.body);
    const r = (await e.idle(b.checkoutHash))!;
    expect(r.state).toBe("REFUSED");
    expect(states(store, b.checkoutHash)).toContain("RESERVE_REVERTED");
    const d = r.data as { reserveTx: Hex; reserveError: string };
    expect(d.reserveError).toBe("OverBudget");
    const rc = await engineHsk().pub.getTransactionReceipt({ hash: d.reserveTx });
    expect(rc.status).toBe("reverted"); // on-chain evidence
    e.stop();
  }, 120_000);

  it("AWAITING_APPROVAL → principal signs the approval card (payTo, payer, token_total_raw) → completes", async () => {
    const store = newStore();
    const e = await engine(store);
    const { body, checkoutHash } = await payRequest({ mandateId: approval.mandateId });
    await e.submit(body);
    let r = (await e.idle(checkoutHash))!;
    expect(r.state).toBe("AWAITING_APPROVAL");
    const msg = e.approvalOf(r);
    expect(msg.payTo).toBe(getAddress(sellerHsp.wallet));
    expect(msg.payer).toBe(payer);
    const bad = await account(ROLE.agent).signTypedData({ domain: mandateDomain(HSK_CHAIN_ID, env.hsk.contracts.MandateRegistry!), types: { Approval: CHAINPE_TYPES.Approval }, primaryType: "Approval", message: msg });
    await expect(e.approve(checkoutHash, bad)).rejects.toThrow(/principal/);
    const sig = await account(ROLE.principal).signTypedData({ domain: mandateDomain(HSK_CHAIN_ID, env.hsk.contracts.MandateRegistry!), types: { Approval: CHAINPE_TYPES.Approval }, primaryType: "Approval", message: msg });
    await e.approve(checkoutHash, sig);
    r = await until(e, checkoutHash, (x) => x.state === "SETTLED");
    expect(states(store, checkoutHash)).toContain("AWAITING_APPROVAL");
    e.stop();
  }, 90_000);

  it("COSIGN_REFUSED → release with RELEASE_UNSIGNED (no signature exists)", async () => {
    const store = newStore();
    const inner = localSigner(payerKey);
    const refusing: PayerSigner = { ...inner, kind: "mpc", prevention: true, signTransfer: async () => { throw new CosignRefusedError("NO_RESERVATION", { rule: "NO_RESERVATION" }); } };
    const e = await engine(store, { signer: refusing });
    const { body, checkoutHash } = await payRequest({ mandateId: hsp.mandateId });
    await e.submit(body);
    const r = (await e.idle(checkoutHash))!;
    expect(r.state).toBe("RELEASED");
    expect(states(store, checkoutHash)).toEqual(expect.arrayContaining(["COSIGN_REFUSED", "RELEASING", "RELEASED"]));
    expect((await reservation((r.data as { reservationKey: Hex }).reservationKey)).cancelTxHash).toBe(RELEASE_UNSIGNED);
    e.stop();
  }, 60_000);

  it("signing transport failure → FAILED (maybe signed) → cancelAuthorization → RELEASED", async () => {
    const store = newStore();
    const inner = localSigner(payerKey);
    const flaky: PayerSigner = { ...inner, signTransfer: async () => { throw new Error("socket closed"); } };
    const e = await engine(store, { signer: flaky });
    const { body, checkoutHash } = await payRequest({ mandateId: hsp.mandateId });
    await e.submit(body);
    const r = (await e.idle(checkoutHash))!;
    expect(r.state).toBe("RELEASED");
    expect(states(store, checkoutHash)).toEqual(expect.arrayContaining(["FAILED", "CANCELLING", "RELEASING"]));
    const res = await reservation((r.data as { reservationKey: Hex }).reservationKey);
    expect(res.cancelTxHash).toBe((r.data as { cancelTx: Hex }).cancelTx);
    e.stop();
  }, 60_000);

  it("payment-failed → cancel the unused authorization → release (lifecycle rule 3)", async () => {
    const store = newStore();
    const e = await engine(store);
    await fetch(new URL("/__mock/faults", mock.url), { method: "POST", body: JSON.stringify({ failNext: "insufficient allowance (injected)" }) });
    const { body, checkoutHash } = await payRequest({ mandateId: hsp.mandateId });
    await e.submit(body);
    const r = (await e.idle(checkoutHash))!;
    expect(r.state).toBe("RELEASED");
    const st = states(store, checkoutHash);
    expect(st).toEqual(expect.arrayContaining(["SUBMITTED", "FAILED", "CANCELLING", "RELEASED"]));
    expect(st.filter((s) => s === "SIGNING")).toHaveLength(1); // no re-sign after a payment-failed
    e.stop();
  }, 60_000);

  it("30043 at finalize → query first → cancel → release → new attempt with the pre-signed retry → SETTLED", async () => {
    const store = newStore();
    const e = await engine(store);
    await fetch(new URL("/__mock/faults", mock.url), { method: "POST", body: JSON.stringify({ force30043AtNext: "finalize" }) });
    const { body, checkoutHash } = await payRequest({ mandateId: hsp.mandateId });
    await e.submit(body);
    const r = await until(e, checkoutHash, (x) => x.state === "SETTLED");
    expect((r.data as { attempt: number }).attempt).toBe(2);
    expect(store.attemptsOf(checkoutHash).map((a) => [a.state, a.active, a.settled])).toEqual([["RELEASED", false, false], ["SETTLED", false, true]]);
    e.stop();
  }, 90_000);

  it("§3.1 audit: the configured mode labels at creation; the mock marker can only DOWNGRADE a live-configured payment", async () => {
    const store = newStore();
    const e = await engine(store, { hspMode: "live" }); // configured live, but talking to the mock (which carries the marker)
    const { body, checkoutHash } = await payRequest({ mandateId: hsp.mandateId });
    const created = await e.submit(body);
    expect(created.mock).toBe(false);
    expect((created.data as { label: string }).label).toBe("HSP");
    const r = await until(e, checkoutHash, (x) => (x.data as { mock: boolean }).mock === true);
    expect((r.data as { label: string }).label).toMatch(/mock/i);
    e.stop();
  }, 60_000);

  it("ADR-012 C3 (M23 corrected): tx_signature is not a tx hash → the Guardian finds the payment by its reserved nonce → SETTLED", async () => {
    const store = newStore();
    const e = await engine(store);
    await fetch(new URL("/__mock/faults", mock.url), { method: "POST", body: JSON.stringify({ txSignatureOverride: "sig-123-not-a-hash" }) });
    try {
      const { body, checkoutHash } = await payRequest({ mandateId: hsp.mandateId });
      await e.submit(body);
      const r = await until(e, checkoutHash, (x) => x.state === "SETTLED");
      const d = r.data as { paymentTx: string; hspTxSignature?: string };
      expect(d.paymentTx).toMatch(/^0x[0-9a-f]{64}$/);
      expect(d.hspTxSignature).toBe("sig-123-not-a-hash");
    } finally {
      await fetch(new URL("/__mock/faults", mock.url), { method: "POST", body: JSON.stringify({ txSignatureOverride: false }) });
      e.stop();
    }
  }, 90_000);

  it("ADR-010 B17: 30043 at prepare → query first → re-prepare (same attempt, nothing reserved) → SETTLED", async () => {
    const store = newStore();
    const e = await engine(store);
    await fetch(new URL("/__mock/faults", mock.url), { method: "POST", body: JSON.stringify({ force30043AtNext: "prepare" }) });
    const { body, checkoutHash } = await payRequest({ mandateId: hsp.mandateId, retries: 0 });
    await e.submit(body);
    const r = await until(e, checkoutHash, (x) => x.state === "SETTLED");
    const d = r.data as { attempt: number; prepare30043?: number };
    expect(d.attempt).toBe(1); // no reservation was consumed: the same closed mandate is used
    expect(d.prepare30043).toBe(1);
    expect(store.attemptsOf(checkoutHash)).toHaveLength(1);
    const states = store.events(checkoutHash).map((x) => x.state).filter((s) => s !== "RECEIVED");
    expect(states.slice(0, 3)).toEqual(["ORDER_LOADED", "ORDER_LOADED", "PREPARED"]);
    e.stop();
  }, 90_000);

  it("HSP gateway outage at prepare (503 no healthy upstream ×2) → back off → re-prepare → SETTLED, nothing extra reserved", async () => {
    const store = newStore();
    const e = await engine(store);
    await fetch(new URL("/__mock/faults", mock.url), { method: "POST", body: JSON.stringify({ unavailableNext: { tool: "prepare_payment", count: 2 } }) });
    const { body, checkoutHash } = await payRequest({ mandateId: hsp.mandateId, retries: 0 });
    await e.submit(body);
    const r = await until(e, checkoutHash, (x) => x.state === "SETTLED");
    expect((r.data as { prepareUnavailable?: number }).prepareUnavailable).toBe(2);
    expect(store.attemptsOf(checkoutHash)).toHaveLength(1);
    const states = store.events(checkoutHash).map((x) => x.state).filter((s) => s !== "RECEIVED");
    expect(states.slice(0, 4)).toEqual(["ORDER_LOADED", "ORDER_LOADED", "ORDER_LOADED", "PREPARED"]);
    e.stop();
  }, 120_000);

  it("HSP gateway outage that outlasts the retries → REFUSED code HSP before anything is reserved", async () => {
    const store = newStore();
    const e = await engine(store);
    await fetch(new URL("/__mock/faults", mock.url), { method: "POST", body: JSON.stringify({ unavailableNext: { tool: "prepare_payment", count: 4 } }) });
    const { body, checkoutHash } = await payRequest({ mandateId: hsp.mandateId, retries: 0 });
    await e.submit(body);
    const r = await until(e, checkoutHash, (x) => x.state === "REFUSED");
    expect((r.data as { refusal?: { code: string; detail: string } }).refusal?.code).toBe("HSP");
    expect((r.data as { refusal?: { detail: string } }).refusal?.detail).toMatch(/temporarily unavailable/);
    const seen = store.events(checkoutHash).map((x) => x.state);
    expect(seen).not.toContain("RESERVING"); // refused before any reservation or signature
    expect(seen.filter((s) => s === "ORDER_LOADED")).toHaveLength(4); // first load + 3 bounded re-prepares
    await fetch(new URL("/__mock/faults", mock.url), { method: "POST", body: JSON.stringify({ unavailableNext: false }) });
    e.stop();
  }, 120_000);

  it("30043 without a pre-signed retry: cancel + release and stop (never re-sign the old checkout blindly)", async () => {
    const store = newStore();
    const e = await engine(store);
    await fetch(new URL("/__mock/faults", mock.url), { method: "POST", body: JSON.stringify({ force30043Next: true }) });
    const { body, checkoutHash } = await payRequest({ mandateId: hsp.mandateId, retries: 0 });
    await e.submit(body);
    const r = (await e.idle(checkoutHash))!;
    expect(r.state).toBe("RELEASED");
    expect(e.isDone(r)).toBe(true);
    e.stop();
  }, 60_000);

  // ---------------------------------------------------------------- crash + restart at every persisted state (rule 6)
  const CRASH_AT: State[] = ["RECEIVED", "ORDER_LOADED", "PREPARED", "CHECKED", "RESERVING", "RESERVED", "SIGNING", "SIGNED", "SUBMITTING", "SUBMITTED", "SAFE", "SETTLING", "SETTLED", "ANCHORING"];
  it.each(CRASH_AT)("crash after %s → restart → consistent terminal outcome, never paid twice", async (crashState) => {
    const store = newStore();
    const crash = class extends Error {};
    let crashed = false;
    const e1 = await engine(store, { afterTransition: (r) => { if (r.state === crashState && !crashed) { crashed = true; throw new crash("injected crash"); } } });
    const { body, checkoutHash, seller } = await payRequest({ mandateId: hsp.mandateId });
    if (crashState === "RECEIVED") {
      // RECEIVED is written by submit() itself; simulate a crash right after the write
      e1.stop();
      store.createPayment({ checkoutHash, rail: "hsp", state: "RECEIVED", mandateId: hsp.mandateId, mock: false, data: { req: body, rail: "hsp", label: "", attempt: 1, payer, payTo: seller.wallet, signerKind: "local", prevention: false, mock: false, paymentRequestId: body.checkout.paymentRequestId, flowId: body.checkout.flowId } });
    } else if (crashState === "ANCHORING") {
      // SETTLED → ANCHORING is written by deliver() outside the drive loop: persist it as deliver() would, then "crash"
      await e1.submit(body);
      await e1.idle(checkoutHash);
      e1.stop();
      const dh = deliveryHash("안녕하세요");
      const sellerSig = await privateKeyToAccount(seller.key).signTypedData({ domain: receiptDomain(HSK_CHAIN_ID, env.hsk.contracts.ReceiptRegistry!), types: { Delivery: CHAINPE_TYPES.Delivery }, primaryType: "Delivery", message: { checkoutHash, deliveryHash: dh } });
      store.transition(checkoutHash, "SETTLED", "ANCHORING", { deliveryHash: dh, sellerSig }, { acknowledged: true });
    } else {
      await e1.submit(body);
      await e1.idle(checkoutHash);
      e1.stop();
      expect(crashed).toBe(true);
    }
    expect(store.getPayment(checkoutHash)!.state).toBe(crashState);
    // restart: a fresh engine over the same store
    const e2 = await engine(store);
    await e2.recover();
    await e2.idle(checkoutHash);
    let r = store.getPayment(checkoutHash)!;
    if (r.state === "SETTLED") r = await deliver(e2, checkoutHash, seller.key);
    r = await until(e2, checkoutHash, (x) => ["RECEIPTED", "RELEASED", "REFUSED"].includes(x.state));
    const d = r.data as { reservationKey?: Hex; authNonce?: Hex };
    if (r.state === "RECEIPTED") expect((await reservation(d.reservationKey!)).status).toBe(2);
    if (r.state === "RELEASED") expect((await reservation(d.reservationKey!)).status).toBe(3);
    // never paid twice: at most one AuthorizationUsed for this checkout's nonces, and only if RECEIPTED
    const used = d.authNonce ? await engineHsk().pub.getContractEvents({ address: env.payment.usdc, abi: MOCK_USDC_ABI, eventName: "AuthorizationUsed", args: { authorizer: payer, nonce: d.authNonce }, fromBlock: 0n }).catch(() => []) : [];
    const usedOnPay = d.authNonce ? await (await import("viem")).createPublicClient({ transport: (await import("viem")).http(env.payment.rpcUrl) }).getContractEvents({ address: env.payment.usdc, abi: MOCK_USDC_ABI, eventName: "AuthorizationUsed", args: { authorizer: payer, nonce: d.authNonce }, fromBlock: 0n }) : [];
    expect(used.length).toBe(0);
    expect(usedOnPay.length).toBe(r.state === "RECEIPTED" ? 1 : 0);
    expect(store.events(checkoutHash).filter((x) => x.state === "SIGNING").length).toBeLessThanOrEqual(1);
    e2.stop();
  }, 120_000);
});

void RECEIPT_REGISTRY_ABI;
