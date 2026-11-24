/**
 * `npm run sandbox:mandate -- register|show|rotate [--budget 1.00] [--per-payment 0.52]` — the /try SANDBOX mandate
 * (T21, ARCHITECTURE "sandbox agent key" row). The principal signs an OpenMandate bound to SANDBOX_AGENT_KEY with a tiny
 * budget (default 1.00 test-USDC total, ≤ 0.52 per payment = the dearest task + the 3 % fee cap), payable only to the
 * three fixed /try sellers, through the MPC payer on the HSP rail's payment chain. The on-chain `reserve` enforces the
 * budget, so concurrent hires can never overspend it. Writes .data/<profile>/sandbox-mandate.json (no secrets).
 * Re-run per network: Phase 7 runs it again on 177 (`rotate` revokes the old mandate and registers a fresh one).
 *   show    remaining / spent / reserved from chain (read-only)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, encodeFunctionData, getAddress, http, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAINPE_TYPES, hashOpenMandate, mandateDomain, MANDATE_REGISTRY_ABI, microsToUsd, randomBytes32, usdToMicros, type OpenMandate } from "@chainpe/core";
import { SpendLedger, TxSender } from "@chainpe/node-kit";
import { BASE_SEPOLIA, HSK_TESTNET, loadEnv, readManifest, rehearsal, roleKey, rpcs } from "./lib/profile.js";
import { defaultStackConfig, mpcAddress, paths, profileName } from "./lib/stack.js";

export const SANDBOX_TASK_SELLERS = ["kr-market-data", "translate-en-kr", "sanctions-screen"] as const;
export const SANDBOX_BUDGET_CAP_MICROS = 1_000_000n; // hard rule: ≤ 1 test-USDC per sandbox mandate by default

export interface SandboxMandateFile {
  profile: string;
  hskChainId: number;
  mandateId: Hex;
  registerTx: Hex;
  agentKey: Address;
  principal: Address;
  payer: Address;
  paymentChainId: number;
  token: Address;
  budget: string;
  maxPerPayment: string;
  allowedPayeeAgentIds: string[];
  validUntil: number;
  createdAt: string;
  revoked?: { mandateId: Hex; tx: Hex }[];
}

export const sandboxMandateFile = (): string => join(paths().shared, "sandbox-mandate.json");
export function readSandboxMandate(): SandboxMandateFile | undefined {
  const f = sandboxMandateFile();
  return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as SandboxMandateFile) : undefined;
}

async function state(pub: PublicClient, reg: Address, id: Hex) {
  const m = (await pub.readContract({ address: reg, abi: MANDATE_REGISTRY_ABI, functionName: "getMandate", args: [id] })) as { budget: bigint; spent: bigint; reserved: bigint; revoked: boolean; validUntil: bigint; settledCount: number; agentKey: Address };
  return { ...m, remaining: m.budget - m.spent - m.reserved };
}

export async function registerSandboxMandate(o: { budgetUsd?: string; perPaymentUsd?: string } = {}): Promise<SandboxMandateFile> {
  const manifest = readManifest();
  if (!manifest?.contracts.MandateRegistry) throw new Error("deploy first (npm run deploy:testnet)");
  const env = loadEnv();
  const r = rpcs(env);
  const budget = usdToMicros(o.budgetUsd ?? "1.00");
  const perPayment = usdToMicros(o.perPaymentUsd ?? "0.52");
  if (budget > SANDBOX_BUDGET_CAP_MICROS) throw new Error(`the sandbox budget is capped at ${microsToUsd(SANDBOX_BUDGET_CAP_MICROS)} test-USDC (T21) — refusing ${microsToUsd(budget)}`);
  if (perPayment > budget) throw new Error("per-payment cap exceeds the budget");
  const payees = SANDBOX_TASK_SELLERS.map((s) => manifest.sellers[s]?.agentId).filter((x): x is string => !!x);
  if (payees.length !== SANDBOX_TASK_SELLERS.length) throw new Error(`sellers missing from the manifest (${SANDBOX_TASK_SELLERS.join(", ")}) — npm run register:testnet`);
  const payer = mpcAddress();
  if (!payer) throw new Error("no MPC payer shares (npm run preflight -- --init)");
  const pub = createPublicClient({ transport: http(r.hsk[0]!) }) as PublicClient;
  const now = (await pub.getBlock({ blockTag: "latest" })).timestamp;
  const principal = privateKeyToAccount(roleKey(env, "PRINCIPAL_KEY"));
  const m: OpenMandate = {
    principal: principal.address, agentKey: privateKeyToAccount(roleKey(env, "SANDBOX_AGENT_KEY")).address, guardian: privateKeyToAccount(roleKey(env, "GUARDIAN_HSK_WRITER_KEY")).address,
    payer: getAddress(payer), paymentChainId: BigInt(BASE_SEPOLIA), token: defaultStackConfig().paymentUsdc, budget, maxPerPayment: perPayment, approvalThreshold: perPayment,
    allowedPayeeAgentIds: payees.map(BigInt), minReputation: 0, validAfter: now - 60n, validUntil: now + 86_400n * 14n, maxPayments: 0, salt: randomBytes32(),
  };
  const reg = manifest.contracts.MandateRegistry.address;
  const dom = mandateDomain(HSK_TESTNET, reg);
  const sig = await principal.signTypedData({ domain: dom, types: { OpenMandate: CHAINPE_TYPES.OpenMandate }, primaryType: "OpenMandate", message: m });
  const sender = new TxSender({ key: roleKey(env, "PRINCIPAL_KEY"), chainId: HSK_TESTNET, rpcUrls: r.hsk, spend: new SpendLedger(paths().spendFile), name: "principal" });
  const rc = await sender.send({ to: reg, data: encodeFunctionData({ abi: MANDATE_REGISTRY_ABI, functionName: "register", args: [m, sig] }), label: "MandateRegistry.register (sandbox)" });
  if (rc.status !== "success") throw new Error(`sandbox mandate register reverted (${rc.txHash})`);
  const prev = readSandboxMandate();
  const out: SandboxMandateFile = {
    profile: profileName(), hskChainId: HSK_TESTNET, mandateId: hashOpenMandate(dom, m), registerTx: rc.txHash, agentKey: m.agentKey, principal: m.principal, payer: m.payer,
    paymentChainId: BASE_SEPOLIA, token: m.token, budget: budget.toString(), maxPerPayment: perPayment.toString(), allowedPayeeAgentIds: payees, validUntil: Number(m.validUntil), createdAt: new Date().toISOString(),
    ...(prev?.revoked ? { revoked: prev.revoked } : {}),
  };
  mkdirSync(paths().shared, { recursive: true });
  writeFileSync(sandboxMandateFile(), JSON.stringify(out, null, 2) + "\n");
  return out;
}

async function revoke(id: Hex): Promise<Hex> {
  const env = loadEnv();
  const sender = new TxSender({ key: roleKey(env, "PRINCIPAL_KEY"), chainId: HSK_TESTNET, rpcUrls: rpcs(env).hsk, spend: new SpendLedger(paths().spendFile), name: "principal" });
  const rc = await sender.send({ to: readManifest()!.contracts.MandateRegistry!.address, data: encodeFunctionData({ abi: MANDATE_REGISTRY_ABI, functionName: "revoke", args: [id] }), label: "MandateRegistry.revoke (sandbox)" });
  if (rc.status !== "success") throw new Error(`revoke reverted (${rc.txHash})`);
  return rc.txHash;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const cmd = process.argv[2] ?? "show";
  const opt = (n: string) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : undefined);
  const run = async () => {
    const pub = createPublicClient({ transport: http(rpcs(loadEnv()).hsk[0]!) }) as PublicClient;
    const reg = readManifest()?.contracts.MandateRegistry?.address;
    const show = async (f: SandboxMandateFile) => {
      const s = await state(pub, reg!, f.mandateId);
      console.log(`sandbox mandate (${f.profile}${rehearsal() ? ", rehearsal" : ""}) ${f.mandateId}\n  agent key ${f.agentKey} · payer ${f.payer} (MPC) · payees #${f.allowedPayeeAgentIds.join(", #")}\n  budget ${microsToUsd(s.budget)} · spent ${microsToUsd(s.spent)} · reserved ${microsToUsd(s.reserved)} · remaining ${microsToUsd(s.remaining > 0n ? s.remaining : 0n)} test-USDC · ${s.settledCount} settled${s.revoked ? " · REVOKED" : ""} · valid until ${new Date(Number(s.validUntil) * 1000).toISOString()}`);
    };
    if (cmd === "show") {
      const f = readSandboxMandate();
      if (!f) return console.log("no sandbox mandate yet — npm run sandbox:mandate -- register");
      return show(f);
    }
    if (cmd === "register") {
      const cur = readSandboxMandate();
      if (cur) {
        const s = await state(pub, reg!, cur.mandateId).catch(() => undefined);
        if (s && !s.revoked && s.remaining > 0n) {
          // ADR-019 a-L6: never two live sandbox mandates for one key (that would double the exposure) — use rotate
          console.log("a live sandbox mandate exists (use rotate to replace it, or --force):");
          return show(cur);
        }
      }
      const f = await registerSandboxMandate({ ...(opt("budget") ? { budgetUsd: opt("budget")! } : {}), ...(opt("per-payment") ? { perPaymentUsd: opt("per-payment")! } : {}) });
      console.log(`registered → ${sandboxMandateFile()} (tx ${f.registerTx})`);
      return show(f);
    }
    if (cmd === "rotate") {
      const cur = readSandboxMandate();
      const revoked = cur ? [...(cur.revoked ?? [])] : [];
      if (cur) {
        const s = await state(pub, reg!, cur.mandateId).catch(() => undefined);
        if (s && !s.revoked) revoked.push({ mandateId: cur.mandateId, tx: await revoke(cur.mandateId) });
      }
      const f = await registerSandboxMandate({ ...(opt("budget") ? { budgetUsd: opt("budget")! } : {}), ...(opt("per-payment") ? { perPaymentUsd: opt("per-payment")! } : {}) });
      writeFileSync(sandboxMandateFile(), JSON.stringify({ ...f, revoked }, null, 2) + "\n");
      console.log(`rotated → new mandate (old one revoked${revoked.length ? `: ${revoked[revoked.length - 1]!.tx}` : ""}); restart the sandbox (npm run testnet:up) to pick it up`);
      return show(f);
    }
    console.error("usage: npm run sandbox:mandate -- register|show|rotate [--budget 1.00] [--per-payment 0.52] [--force]");
    process.exit(2);
  };
  run().catch((e) => {
    console.error(`sandbox:mandate failed: ${(e as Error).message}`);
    process.exit(1);
  });
}
