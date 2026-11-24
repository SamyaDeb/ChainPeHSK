/**
 * Phase 2 e2e harness. LOCAL ONLY: two Hardhat nodes, hsp-mock (chain settlement on the local 84532 node), no public
 * chain, no real HSP, no LLM. Co-signer and Guardian run as SEPARATE processes with their own env files and data dirs
 * (share isolation); hsp-mock, the example backend, the seller and the buyer run in this process.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import type { ChildProcess } from "node:child_process";
import { getAddress, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { MOCK_USDC_ABI, RECEIPT_REGISTRY_ABI, receiptDomain, hashReceipt, MANDATE_REGISTRY_ABI, explorerTxUrl, type Receipt } from "@chainpe/core";
import { startHspMock, chainSettlement, type RunningHspMock } from "@chainpe/hsp-mock";
import { loadSellerFile, startSeller, type RunningSeller } from "@chainpe/seller";
import { BuyerSdk } from "@chainpe/buyer";
import { verifyPaymentTx } from "@chainpe/guardian";
import { silentLogger } from "@chainpe/node-kit";
import {
  clients, devUp, keyOf, registerMandate, ROLE, ROOT, startCosignerProcess, startGuardianProcess, stopProcess, HSK_CHAIN_ID, PAY_CHAIN_ID, type DevPorts, type LocalEnv,
} from "../../scripts/devenv.js";
// @ts-expect-error — plain .mjs example backend without types
import { startBackend } from "../../examples/sellers/translate-en-kr/server.mjs";

export { registerMandate, ROLE, keyOf, HSK_CHAIN_ID, PAY_CHAIN_ID };

// ------------------------------------------------------------------ output
const rows: [string, string, boolean][] = [];
export function step(name: string, detail: string, ok = true): void {
  rows.push([name, detail, ok]);
  console.log(`  ${ok ? "✓" : "✗"} ${name.padEnd(36)} ${detail}`);
}
export function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}
export function summary(title: string): void {
  console.log(`\n=== ${title} ===`);
  for (const [s, d, ok] of rows) console.log(`${ok ? "PASS" : "FAIL"}  ${s.padEnd(36)} ${d}`);
  const passed = rows.filter((r) => r[2]).length;
  console.log(`\n${passed}/${rows.length} steps passed`);
  if (passed !== rows.length) process.exitCode = 1;
}
export const short = (h: string | undefined) => (h ? `${h.slice(0, 10)}…${h.slice(-4)}` : "—");

// ------------------------------------------------------------------ harness
export interface Harness {
  env: LocalEnv;
  mock: RunningHspMock;
  buyer: BuyerSdk;
  hsk: PublicClient;
  pay: PublicClient;
  cosigner?: ChildProcess;
  guardian?: ChildProcess;
  sellers: Record<string, RunningSeller>;
  startGuardian(extra?: Record<string, string>): Promise<ChildProcess>;
  stopGuardian(signal?: NodeJS.Signals): Promise<void>;
  stop(): Promise<void>;
}

export async function startHarness(o: { name: string; portBase: number; signer?: "mpc" | "local"; cosigner?: boolean; guardianEnv?: Record<string, string>; sellers?: ("hsp" | "direct-hsk")[] }): Promise<Harness> {
  const b = o.portBase;
  const ports: DevPorts = { hsk: b, pay: b + 1, mock: b + 2, cosigner: b + 3, cosignerPublic: b + 4, keygen: b + 5, guardian: b + 6, sellerHsp: b + 7, sellerDirect: b + 8, backend: b + 9 };
  // fresh run state (the chains are fresh): Guardian DB, co-signer state, seller state, dev bookkeeping. Shares are kept.
  for (const p of [`packages/guardian/.data/${o.name}/db`, `packages/cosigner/.data/${o.name}/state`, `.data/${o.name}/sellers`, `.data/${o.name}/deployments-hsk.json`, `.data/${o.name}/payment-chain.json`, `packages/guardian/.data/${o.name}/logs`, `packages/cosigner/.data/${o.name}/logs`]) {
    rmSync(join(ROOT, p), { recursive: true, force: true });
  }
  const { env, nodes } = await devUp({ name: o.name, ports, log: (m) => console.log(`  · ${m}`) });
  const hsk = clients(HSK_CHAIN_ID, env.hsk.rpcUrl).pub;
  const pay = clients(PAY_CHAIN_ID, env.payment.rpcUrl).pub;
  const mock = await startHspMock({
    port: ports.mock, stepMs: 150,
    settlement: chainSettlement({ rpcUrl: env.payment.rpcUrl, relayerPrivateKey: keyOf(ROLE.mockRelayer), chainId: PAY_CHAIN_ID }),
    tokenOverrides: [{ chainId: PAY_CHAIN_ID, address: env.payment.usdc }],
  });
  const backend = await startBackend(ports.backend);
  const cosigner = o.cosigner === false ? undefined : await startCosignerProcess(env);
  let guardian: ChildProcess | undefined;
  const startGuardian = async (extra: Record<string, string> = {}) => {
    guardian = await startGuardianProcess(env, { SIGNER_BACKEND: o.signer ?? "mpc", ...(o.guardianEnv ?? {}), ...extra });
    return guardian;
  };
  await startGuardian();
  const sellers: Record<string, RunningSeller> = {};
  for (const s of env.sellers.filter((x) => (o.sellers ?? ["hsp", "direct-hsk"]).includes(x.settlement))) {
    sellers[s.settlement] = await startSeller({
      file: loadSellerFile(s.config), sellerKey: s.key, dataDir: s.dataDir, log: silentLogger,
      hsk: { rpcUrl: env.hsk.rpcUrl, chainId: env.hsk.chainId, identityRegistry: env.hsk.contracts.IdentityRegistry!, mandateRegistry: env.hsk.contracts.MandateRegistry!, receiptRegistry: env.hsk.contracts.ReceiptRegistry!, usdc: env.hsk.contracts.BridgedUSDC! },
      paymentRpcs: new Map([[PAY_CHAIN_ID, env.payment.rpcUrl]]), hsp: { mode: "mock", mockUrl: mock.url, merchantName: "ChainPe" }, retryWaitMs: 15_000, pollMs: 250,
    });
  }
  const buyer = new BuyerSdk({
    hskRpcUrl: env.hsk.rpcUrl, hskChainId: HSK_CHAIN_ID, agentKey: keyOf(ROLE.agent), guardianUrl: env.guardian.url, guardianToken: env.guardian.apiToken, local: true,
    registries: { identity: env.hsk.contracts.IdentityRegistry!, reputation: env.hsk.contracts.ReputationRegistry!, receipts: env.hsk.contracts.ReceiptRegistry!, mandates: env.hsk.contracts.MandateRegistry!, trustedGuardians: [privateKeyToAccount(keyOf(ROLE.guardianWriter)).address] },
  });
  return {
    env, mock, buyer, hsk, pay, cosigner, sellers,
    get guardian() {
      return guardian;
    },
    startGuardian,
    stopGuardian: async (signal = "SIGTERM") => {
      await stopProcess(guardian, signal);
      guardian = undefined;
    },
    stop: async () => {
      for (const s of Object.values(sellers)) await s.close().catch(() => undefined);
      await stopProcess(guardian);
      await stopProcess(cosigner);
      await mock.close().catch(() => undefined);
      (backend as { close: (cb: () => void) => void }).close(() => undefined);
      for (const n of nodes) await stopProcess(n);
    },
  } as Harness;
}

// ------------------------------------------------------------------ guardian helpers
export async function guardianGet(h: Harness, path: string): Promise<Record<string, unknown>> {
  const r = await fetch(new URL(path, h.env.guardian.url), { headers: { authorization: `Bearer ${h.env.guardian.apiToken}` } });
  return (await r.json()) as Record<string, unknown>;
}

export async function waitState(h: Harness, checkoutHash: string, states: string[], timeoutMs = 120_000): Promise<Record<string, unknown>> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const p = await guardianGet(h, `/v1/payments/${checkoutHash}?waitFor=${states.join(",")}&timeoutMs=10000`).catch(() => undefined);
    if (p && states.includes(String(p.state))) return p;
    if (Date.now() > end) throw new Error(`payment ${checkoutHash} not in ${states.join("|")} after ${timeoutMs} ms (last ${String(p?.state)})`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

/** Reads the Guardian's persisted transition log (SSE stream source) for a payment. */
export async function events(h: Harness, checkoutHash: string): Promise<{ state: string; detail: Record<string, unknown> }[]> {
  const r = await fetch(new URL(`/v1/payments/${checkoutHash}/events`, h.env.guardian.url), { headers: { authorization: `Bearer ${h.env.guardian.apiToken}` } });
  const text = await r.text();
  return text
    .split("\n\n")
    .filter((b) => b.includes("event: state"))
    .map((b) => JSON.parse(b.split("\n").find((l) => l.startsWith("data: "))!.slice(6)) as { state: string; detail: Record<string, unknown> });
}

// ------------------------------------------------------------------ receipt verification (5-step, minimal)
export async function verifyReceipt(h: Harness, receiptHash: Hex): Promise<{ receipt: Receipt; acknowledged: boolean }> {
  const reg = h.env.hsk.contracts;
  const [r, acknowledged] = (await h.hsk.readContract({ address: reg.ReceiptRegistry!, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [receiptHash] })) as unknown as [Receipt, boolean, boolean, bigint];
  const mine = hashReceipt(receiptDomain(HSK_CHAIN_ID, reg.ReceiptRegistry!), r);
  check(mine === receiptHash, "1. recomputed EIP-712 receipt digest == anchored receiptHash");
  const res = (await h.hsk.readContract({ address: reg.MandateRegistry!, abi: MANDATE_REGISTRY_ABI, functionName: "getReservation", args: [r.reservationKey] })) as unknown as { status: number; paymentTxHash: Hex; amount: bigint; payTo: Address };
  check(Number(res.status) === 2 && res.paymentTxHash === r.paymentTxHash, "2. reservation is Settled with the same paymentTxHash");
  check(res.amount === r.amount && getAddress(res.payTo) === getAddress(r.payTo), "3. reservation amount/payTo == receipt");
  const pub = Number(r.paymentChainId) === HSK_CHAIN_ID ? h.hsk : h.pay;
  const token = Number(r.paymentChainId) === HSK_CHAIN_ID ? reg.BridgedUSDC! : h.env.payment.usdc;
  const nonce = (await h.hsk.readContract({ address: reg.MandateRegistry!, abi: MANDATE_REGISTRY_ABI, functionName: "getReservation", args: [r.reservationKey] }) as unknown as { authNonce: Hex }).authNonce;
  await verifyPaymentTx(pub, { txHash: r.paymentTxHash, token, payer: r.payer, payTo: r.payTo, value: r.amount, nonce });
  check(true, "4. payment-chain Transfer + AuthorizationUsed verified on our RPC");
  return { receipt: r, acknowledged };
}

export async function balance(pub: PublicClient, token: Address, who: Address): Promise<bigint> {
  return (await pub.readContract({ address: token, abi: MOCK_USDC_ABI, functionName: "balanceOf", args: [who] })) as bigint;
}

export const txLink = (chainId: number, tx: string) => `${short(tx)}${explorerTxUrl(chainId, tx) ? "" : ""}`;

export async function main(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    console.error(`\n${name} FAILED:`, e);
    process.exitCode = 1;
  }
  // ADR-010 R4: the script is done once fn settles. A request it deliberately abandoned (the restart drill's original
  // hire() long-poll, up to 15 min) must not keep the process alive; the stack it talks to is detached anyway.
  if (process.env.CHAINPE_E2E_NO_EXIT !== "1") process.stdout.write("", () => process.exit(process.exitCode ?? 0));
}
