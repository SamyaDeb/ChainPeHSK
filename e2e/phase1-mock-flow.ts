/**
 * Phase 1 end-to-end: all 8 HSP tools against the LOCAL HSP mock, settling a real EIP-3009 transfer on a local
 * Hardhat chain. Nothing here touches a public chain or the real HSP server.
 *
 *   npm run e2e:phase1        (builds first)
 *
 * 1. Starts `hardhat node` on 127.0.0.1 with chainId 84532 (so the token's EIP-712 domain matches Base Sepolia's).
 * 2. Deploys MockUSDC("USDC","2"), mints to the payer.
 * 3. Starts hsp-mock in `chain` settlement mode (a relayer calls transferWithAuthorization), token address overridden.
 * 4. Runs get_chain_config → create_order → get_order → prepare_payment → local checks → sign → finalize_payment →
 *    payment_hash check → submit_payment → query_payment until payment-safe → on-chain Transfer + AuthorizationUsed check.
 * 5. Scenario 2: injected 30043 at submit → surfaced as HspError 30043 → query first (no payment) → re-prepare,
 *    re-sign the NEW token_total_raw → submit → payment-safe.
 * The old signature in scenario 2 is never resubmitted.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createPublicClient, createWalletClient, http, parseEventLogs, getAddress, recoverTypedDataAddress, type Abi, type Address, type Hex,
} from "viem";
import { mnemonicToAccount } from "viem/accounts";
import {
  cartHash, paymentHash, decodeTransferWithAuthorization, newCheckoutId, tokensFromChainConfig, microsToUsd,
} from "@chainpe/core";
import { HspClient, HspError, isSafeStatus, type PreparePaymentOutput, type HspToolName } from "@chainpe/hsp";
import { startHspMock, chainSettlement } from "@chainpe/hsp-mock";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const RPC_PORT = Number(process.env.E2E_RPC_PORT ?? 8546);
const RPC = `http://127.0.0.1:${RPC_PORT}`;
const CHAIN_ID = 84532;
// Hardhat's well-known public test mnemonic (not a secret; local chain only).
const MNEMONIC = "test test test test test test test test test test test junk";
const deployer = mnemonicToAccount(MNEMONIC, { addressIndex: 0 });
const payer = mnemonicToAccount(MNEMONIC, { addressIndex: 1 });
const seller = mnemonicToAccount(MNEMONIC, { addressIndex: 2 });
const relayer = mnemonicToAccount(MNEMONIC, { addressIndex: 3 });
const relayerKey = `0x${Buffer.from(relayer.getHdKey().privateKey!).toString("hex")}` as Hex;

const chain = {
  id: CHAIN_ID, name: "local-base-sepolia", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
} as const;
const pub = createPublicClient({ chain, transport: http(RPC) });
const wallet = createWalletClient({ account: deployer, chain, transport: http(RPC) });

const rows: [string, string, string][] = [];
const row = (step: string, detail: string, ok = true) => {
  rows.push([step, detail, ok ? "PASS" : "FAIL"]);
  console.log(`  ${ok ? "✓" : "✗"} ${step.padEnd(34)} ${detail}`);
};
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function startNode(): Promise<ChildProcess> {
  const child = spawn("npx", ["hardhat", "node", "--hostname", "127.0.0.1", "--port", String(RPC_PORT)], {
    cwd: `${ROOT}contracts`,
    env: { ...process.env, HARDHAT_CHAIN_ID: String(CHAIN_ID) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("hardhat node did not start within 60 s")), 60_000);
    child.stdout!.on("data", (d: Buffer) => {
      if (d.toString().includes("Started HTTP")) {
        clearTimeout(t);
        resolve();
      }
    });
    child.on("exit", (c) => reject(new Error(`hardhat node exited (${c})`)));
  });
  return child;
}

function artifact(name: string): { abi: Abi; bytecode: Hex } {
  const p = `${ROOT}contracts/artifacts/contracts/mocks/${name}.sol/${name}.json`;
  return JSON.parse(readFileSync(p, "utf8")) as { abi: Abi; bytecode: Hex };
}

async function signHsp(eip712: PreparePaymentOutput["eip712"]): Promise<Hex> {
  // Sign exactly HSP's eip712; chainId is a hex string there — viem's TS types want a bigint (same digest).
  const types = { ...eip712.types };
  delete types.EIP712Domain;
  const typed = {
    domain: { ...eip712.domain, chainId: BigInt(eip712.domain.chainId), verifyingContract: eip712.domain.verifyingContract as Address },
    types,
    primaryType: eip712.primaryType,
    message: eip712.message,
  } as Parameters<typeof payer.signTypedData>[0];
  const sig = await payer.signTypedData(typed);
  assert((await recoverTypedDataAddress({ ...typed, signature: sig } as Parameters<typeof recoverTypedDataAddress>[0])) === payer.address, "signature recovers to payer");
  return sig;
}

async function waitSafe(hsp: HspClient, flowId: string, timeoutMs = 60_000) {
  const t0 = Date.now();
  const seen: string[] = [];
  for (;;) {
    const q = await hsp.queryPayment({ flow_id: flowId });
    if (seen.at(-1) !== q.status) seen.push(q.status);
    if (isSafeStatus(q.status)) return { q, seen };
    if (q.status === "payment-failed") throw new Error(`payment-failed: ${q.payment.status_reason}`);
    if (Date.now() - t0 > timeoutMs) throw new Error(`not safe after ${timeoutMs} ms (last ${q.status})`);
    await new Promise((r) => setTimeout(r, 200)); // live guidance is every 15 s; the mock steps fast
  }
}

async function main(): Promise<void> {
  console.log("Phase 1 e2e — HSP MOCK (local) + local Hardhat chain. No public chain, no real HSP.\n");
  const node = await startNode();
  let mock: Awaited<ReturnType<typeof startHspMock>> | undefined;
  let hsp: HspClient | undefined;
  try {
    // ---------------------------------------------------------------- chain setup
    const usdcArt = artifact("MockUSDC");
    const deployTx = await wallet.deployContract({ abi: usdcArt.abi, bytecode: usdcArt.bytecode, args: ["USDC", "2", "USDC"] });
    const usdc = getAddress((await pub.waitForTransactionReceipt({ hash: deployTx })).contractAddress!);
    await pub.waitForTransactionReceipt({
      hash: await wallet.writeContract({ address: usdc, abi: usdcArt.abi, functionName: "mint", args: [payer.address, 5_000_000n] }),
    });
    const bal = (a: Address) => pub.readContract({ address: usdc, abi: usdcArt.abi, functionName: "balanceOf", args: [a] }) as Promise<bigint>;
    row("local chain", `hardhat node ${RPC} chainId ${CHAIN_ID}; MockUSDC("USDC","2") ${usdc}`);

    // ---------------------------------------------------------------- HSP mock (chain settlement)
    mock = await startHspMock({
      port: 0,
      stepMs: 150,
      settlement: chainSettlement({ rpcUrl: RPC, relayerPrivateKey: relayerKey, chainId: CHAIN_ID }),
      tokenOverrides: [{ chainId: CHAIN_ID, address: usdc }],
    });
    const snapshots: HspToolName[] = [];
    hsp = new HspClient({ mode: "mock", mockUrl: mock.url, merchantName: "ChainPe", onResult: (tool) => void snapshots.push(tool) });
    row("hsp-mock", `${mock.url} (settlement=chain, mock: true on every result)`);

    // ================================================================ scenario 1: happy path, 8 tools
    console.log("\nScenario 1 — happy path (all 8 tools)");
    const cfg = await hsp.getChainConfig();
    const token = tokensFromChainConfig(cfg, { chainIds: [CHAIN_ID] })[0]!;
    assert(token.address === usdc, "chain config points at the local MockUSDC");
    row("1 get_chain_config", `${token.network} ${token.symbol} ${token.address} ("${token.eip712Name}"/"${token.eip712Version}")`);

    const checkoutId = newCheckoutId();
    const price = "0.50";
    const cartMandate = {
      contents: {
        id: `order-${checkoutId}`,
        user_cart_confirmation_required: false,
        cart_expiry: new Date(Date.now() + 15 * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z"),
        merchant_name: "ChainPe",
        payment_request: {
          method_data: [{
            supported_methods: "https://www.x402.org/",
            data: { x402Version: 2, network: token.network, chain_id: token.chainId, contract_address: token.address, pay_to: seller.address, coin: token.symbol },
          }],
          details: {
            id: checkoutId,
            display_items: [{ label: "영→한 번역 (EN→KR translation) · seller agentId 1", amount: { currency: "USD", value: price } }],
            total: { label: "Total", amount: { currency: "USD", value: price } },
          },
        },
      },
    };
    const order = await hsp.createOrder({ pay_to: seller.address, cart_mandate: cartMandate });
    assert(order.payment_request_id === checkoutId, "payment_request_id = details.id = checkoutId");
    row("2 create_order", `flow_id ${order.flow_id.slice(0, 8)}… payment_request_id ${order.payment_request_id}`);

    const o = await hsp.getOrder(order.flow_id);
    assert((o.method_data?.[0] as { pay_to?: string } | undefined)?.pay_to === seller.address, "get_order pay_to == seller");
    row("3 get_order", `status ${o.status}, gas_fee_advanced ${o.gas_fee_configs?.[0]?.gas_fee_advanced}`);

    const fee = await hsp.estimateFee({
      payment_request_id: order.payment_request_id,
      payment_payload: Buffer.from(JSON.stringify({
        x402Version: 2,
        accepted: { scheme: "exact", network: `eip155:${CHAIN_ID}`, asset: usdc, payTo: seller.address, amount: "0", maxTimeoutSeconds: 3600, extra: { protocol: "eip3009" } },
        payload: { signature: "", authorization: { from: payer.address, to: seller.address, value: "0", validAfter: "0", validBefore: "0", nonce: `0x${"00".repeat(32)}` } },
      })).toString("base64"),
    });
    row("4 estimate_fee", `token_total_raw ${fee.token_total_raw}, token_usd ${fee.token_usd}, quote until ${fee.quote_expires_at}`);

    const p = await hsp.preparePayment({ flow_id: order.flow_id, payer: payer.address, protocol: "eip3009" });
    row("5 prepare_payment", `eip712 chainId ${String(p.eip712.domain.chainId)} (hex), value ${p.token_total_raw}`);

    // local verification (what the Guardian will do before signing)
    const d = decodeTransferWithAuthorization(p.eip712);
    assert(d.to === seller.address && getAddress(p.pay_to) === seller.address, "eip712.message.to == pay_to");
    assert(d.from === payer.address, "eip712.message.from == payer");
    assert(d.value.toString() === p.token_total_raw, "eip712.message.value == token_total_raw");
    assert(d.domain.verifyingContract === usdc && d.domain.chainId === CHAIN_ID, "domain = token on payment chain");
    const recomputedCart = cartHash(o.cartmandate.contents);
    assert(recomputedCart === p.cart_hash, "cart_hash recomputed with @chainpe/core");
    row("  local checks", `to/from/value/domain ok; cart_hash ${p.cart_hash.slice(0, 12)}… recomputed ✓`);

    const signature = await signHsp(p.eip712);
    row("  sign eip712 (payer wallet)", `65-byte signature ${signature.slice(0, 12)}…`);

    const f = await hsp.finalizePayment({ signature, payment_payload: p.payment_payload, payment_mandate_contents: p.payment_mandate_contents, cart_hash: p.cart_hash });
    const contents = (JSON.parse(f.payment_mandate_json) as { payment_mandate: { payment_mandate_contents: unknown } }).payment_mandate.payment_mandate_contents;
    assert(paymentHash(contents) === f.payment_hash, "payment_hash recomputed");
    row("6 finalize_payment", `payment_hash ${f.payment_hash.slice(0, 12)}… recomputed ✓`);

    const before = { payer: await bal(payer.address), seller: await bal(seller.address) };
    const sub = await hsp.submitPayment(f.payment_mandate_json);
    row("7 submit_payment", `${(sub.data as { status: string }).status}`);

    const { q, seen } = await waitSafe(hsp, order.flow_id);
    assert(q.attribution_verified, "attribution_verified");
    row("8 query_payment", `${seen.join(" → ")}; attribution_verified ${q.attribution_verified}`);

    // on-chain proof (our own RPC check — attribution_verified alone proves nothing)
    const txHash = q.payment.tx_signature as Hex;
    const rcpt = await pub.getTransactionReceipt({ hash: txHash });
    assert(rcpt.status === "success", "tx status success");
    const logs = parseEventLogs({ abi: usdcArt.abi, logs: rcpt.logs.filter((l) => getAddress(l.address) === usdc) }) as unknown as {
      eventName: string; args: Record<string, unknown>;
    }[];
    const transfers = logs.filter((l) => l.eventName === "Transfer");
    assert(transfers.length === 1, "exactly one Transfer");
    assert(getAddress(transfers[0]!.args.from as string) === payer.address && getAddress(transfers[0]!.args.to as string) === seller.address, "Transfer payer → seller");
    assert(String(transfers[0]!.args.value) === p.token_total_raw, "Transfer value == token_total_raw");
    const used = logs.find((l) => l.eventName === "AuthorizationUsed");
    assert(used && getAddress(used.args.authorizer as string) === payer.address && used.args.nonce === d.nonce, "AuthorizationUsed(payer, nonce)");
    const after = { payer: await bal(payer.address), seller: await bal(seller.address) };
    assert(before.payer - after.payer === BigInt(p.token_total_raw) && after.seller - before.seller === BigInt(p.token_total_raw), "balances moved");
    row("  on-chain check", `tx ${txHash.slice(0, 12)}… Transfer ${microsToUsd(BigInt(p.token_total_raw))} USDC payer→seller + AuthorizationUsed ✓`);
    const allTools = new Set(snapshots);
    assert(allTools.size === 8, `all 8 tools called (got ${[...allTools].join(",")})`);
    row("  snapshot hook", `${snapshots.length} responses captured across ${allTools.size}/8 tools`);

    // ================================================================ scenario 2: 30043
    console.log("\nScenario 2 — quote rejected at submit (30043, injected)");
    const checkout2 = newCheckoutId();
    const cart2 = structuredClone(cartMandate);
    cart2.contents.id = `order-${checkout2}`;
    cart2.contents.payment_request.details.id = checkout2;
    const order2 = await hsp.createOrder({ pay_to: seller.address, cart_mandate: cart2 });
    await hsp.getOrder(order2.flow_id);
    const p2 = await hsp.preparePayment({ flow_id: order2.flow_id, payer: payer.address, protocol: "eip3009" });
    const s2 = await signHsp(p2.eip712);
    const f2 = await hsp.finalizePayment({ signature: s2, payment_payload: p2.payment_payload, payment_mandate_contents: p2.payment_mandate_contents, cart_hash: p2.cart_hash });
    await fetch(new URL("/__mock/faults", mock.url), { method: "POST", body: JSON.stringify({ force30043Next: true, usdAmountRate: "0.9990" }) });
    const err = await hsp.submitPayment(f2.payment_mandate_json).then(() => undefined, (e: unknown) => e);
    assert(err instanceof HspError && err.code === 30043, "submit surfaced HspError 30043");
    row("submit_payment", `HspError code ${err.code} "${err.message}" (no automatic retry)`);
    const q2 = await hsp.queryPayment({ flow_id: order2.flow_id });
    assert(q2.status === "payment-required", "query first: HSP has no payment");
    row("query first", `status ${q2.status} → safe to re-prepare (old signature never resubmitted)`);
    const p3 = await hsp.preparePayment({ flow_id: order2.flow_id, payer: payer.address, protocol: "eip3009" });
    assert(p3.token_total_raw !== p2.token_total_raw, "new quote has a new token_total_raw");
    const s3 = await signHsp(p3.eip712);
    const f3 = await hsp.finalizePayment({ signature: s3, payment_payload: p3.payment_payload, payment_mandate_contents: p3.payment_mandate_contents, cart_hash: p3.cart_hash });
    await hsp.submitPayment(f3.payment_mandate_json);
    const r3 = await waitSafe(hsp, order2.flow_id);
    row("re-prepare + re-sign + submit", `new token_total_raw ${p3.token_total_raw} (was ${p2.token_total_raw}) → ${r3.q.status}, tx ${String(r3.q.payment.tx_signature).slice(0, 12)}…`);
    // the first (stale) authorization was never used on-chain
    const staleNonce = decodeTransferWithAuthorization(p2.eip712).nonce;
    const used2 = await pub.readContract({ address: usdc, abi: usdcArt.abi, functionName: "authorizationState", args: [payer.address, staleNonce] });
    assert(used2 === false, "stale authorization unused");
    row("stale authorization", `nonce ${staleNonce.slice(0, 12)}… authorizationState = false (unused; Guardian would cancel it)`);
  } finally {
    await hsp?.close();
    await mock?.close();
    node.kill("SIGTERM");
  }

  console.log("\n=== PHASE 1 E2E SUMMARY (HSP MOCK — not real HSP) ===");
  for (const [s, d, r] of rows) console.log(`${r.padEnd(5)} ${s.padEnd(34)} ${d}`);
  console.log(`\n${rows.filter((r) => r[2] === "PASS").length}/${rows.length} steps passed`);
}

main().catch((e) => {
  console.error("\nE2E FAILED:", e);
  process.exitCode = 1;
});
