/**
 * Phase 3 testnet e2e harness. Talks to the processes `npm run testnet:up` started (stack.json) on HSK testnet 133 +
 * Base Sepolia (CHAINPE_REHEARSAL=1: the local rehearsal nodes). Every script REFUSES to run unless preflight is green
 * for what it needs. Every public tx goes into the evidence log with its label (HSP live | HSP mock | direct HSK rail
 * (not HSP)) and, on the real testnet, into docs/evidence/phase3.md.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, encodeFunctionData, http, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAINPE_TYPES, hashOpenMandate, mandateDomain, MANDATE_REGISTRY_ABI, randomBytes32, type OpenMandate } from "@chainpe/core";
import { BuyerSdk } from "@chainpe/buyer";
import { SpendLedger, TxSender } from "@chainpe/node-kit";
import { ROOT, BASE_SEPOLIA, HSK_TESTNET, EXPLORER, loadEnv, rpcs, roleKey, readManifest, rehearsal, type Manifest } from "../../scripts/lib/profile.js";
import { paths } from "../../scripts/lib/stack.js";
import { runPreflight, type Preflight } from "../../scripts/preflight.js";
import type { StackInfo } from "../../scripts/testnet-up.js";

export { step, check, summary, main, short } from "./harness.js";

export type Label = "HSP live" | "HSP mock" | "direct HSK rail (not HSP)" | "HSK testnet (no payment)" | "rogue demo (single-key, no reservation)";

export interface Ctx {
  stack: StackInfo;
  manifest: Manifest;
  env: Record<string, string>;
  hsk: PublicClient;
  base: PublicClient;
  /** an INDEPENDENT public RPC for the final verification (not the Guardian's) */
  basePublic: PublicClient;
  spend: SpendLedger;
  buyer: BuyerSdk;
  preflight: Preflight;
}

export async function setup(need: (keyof Preflight["ready"])[], opts: { unitFloors?: Partial<Record<string, bigint>> } = {}): Promise<Ctx> {
  const pf = await runPreflight(opts);
  const missing = need.filter((k) => !pf.ready[k]);
  if (missing.length) {
    console.error(`REFUSING: preflight is not green for ${missing.join(", ")} (npm run preflight shows why).`);
    if (pf.fundingTasks.length) console.error(`Funding needed:\n${pf.fundingTasks.map((t) => `  - ${t}`).join("\n")}`);
    process.exit(3);
  }
  const p = paths();
  if (!existsSync(join(p.shared, "stack.json"))) {
    console.error("REFUSING: the testnet stack is not running (npm run testnet:up)");
    process.exit(3);
  }
  const stack = JSON.parse(readFileSync(join(p.shared, "stack.json"), "utf8")) as StackInfo;
  // Phase 4 §3.1: `--hsp live|mock` (default: HSP_MODE from the environment, else whatever the stack runs). Labels always
  // follow the RUNNING stack's mode; the flag only states the expectation — a mismatch refuses (no silent mock-as-live).
  const hi = process.argv.indexOf("--hsp");
  const want = (hi > 0 ? process.argv[hi + 1] : process.env.HSP_MODE) as "live" | "mock" | undefined;
  if (want && want !== "live" && want !== "mock") throw new Error("--hsp must be live | mock");
  if (want && want !== stack.hspMode) {
    console.error(`REFUSING: --hsp ${want} requested, but the running stack is HSP ${stack.hspMode} (${stack.hspMode === "mock" ? "the live gate is closed" : "restart with HSP_MODE=mock"}) — labels would not match`);
    process.exit(3);
  }
  const manifest = readManifest()!;
  const env = loadEnv();
  const r = rpcs(env);
  const mk = (u: string) => createPublicClient({ transport: http(u, { timeout: 15_000 }) }) as PublicClient;
  const spend = new SpendLedger(p.spendFile);
  const buyer = new BuyerSdk({
    hskRpcUrl: r.hsk[0]!, hskChainId: HSK_TESTNET, agentKey: roleKey(env, "AGENT_KEY"), guardianUrl: stack.guardian.url, guardianToken: stack.guardian.apiToken, local: rehearsal(), spend,
    registries: {
      identity: manifest.contracts.IdentityRegistry!.address, reputation: manifest.contracts.ReputationRegistry!.address, receipts: manifest.contracts.ReceiptRegistry!.address,
      mandates: manifest.contracts.MandateRegistry!.address, fromBlock: BigInt(manifest.contracts.IdentityRegistry!.block ?? 0),
      trustedGuardians: [privateKeyToAccount(roleKey(env, "GUARDIAN_HSK_WRITER_KEY")).address], // ADR-012 R1
    },
  });
  // the "independent" verification RPC must not be one the Guardian uses (ADR-009)
  if (!rehearsal() && r.base.includes(r.cosignerBase)) throw new Error("the independent Base Sepolia RPC is also a Guardian RPC — set COSIGNER_BASE_SEPOLIA_RPC_URL / BASE_SEPOLIA_RPC_FALLBACK_URL apart");
  return { stack, manifest, env, hsk: mk(r.hsk[0]!), base: mk(r.base[0]!), basePublic: mk(r.cosignerBase), spend, buyer, preflight: pf };
}

/** Principal signs an OpenMandate; the principal key submits register() through the guarded sender. */
export async function registerMandate(c: Ctx, p: Partial<OpenMandate> & { payer: Address; paymentChainId: bigint; token: Address; allowedPayeeAgentIds: bigint[] }): Promise<{ mandateId: Hex; txHash: Hex; mandate: OpenMandate }> {
  const principal = privateKeyToAccount(roleKey(c.env, "PRINCIPAL_KEY"));
  const now = (await c.hsk.getBlock({ blockTag: "latest" })).timestamp;
  const m: OpenMandate = {
    principal: principal.address, agentKey: privateKeyToAccount(roleKey(c.env, "AGENT_KEY")).address, guardian: privateKeyToAccount(roleKey(c.env, "GUARDIAN_HSK_WRITER_KEY")).address,
    budget: 3_000_000n, maxPerPayment: 1_000_000n, approvalThreshold: 1_000_000n, minReputation: 0, validAfter: now - 60n, validUntil: now + 86_400n * 7n, maxPayments: 0, salt: randomBytes32(),
    ...p,
  };
  const dom = mandateDomain(HSK_TESTNET, c.manifest.contracts.MandateRegistry!.address);
  const sig = await principal.signTypedData({ domain: dom, types: { OpenMandate: CHAINPE_TYPES.OpenMandate }, primaryType: "OpenMandate", message: m });
  const sender = new TxSender({ key: roleKey(c.env, "PRINCIPAL_KEY"), chainId: HSK_TESTNET, rpcUrls: rpcs(c.env).hsk, spend: c.spend, name: "principal" });
  const r = await sender.send({ to: c.manifest.contracts.MandateRegistry!.address, data: encodeFunctionData({ abi: MANDATE_REGISTRY_ABI, functionName: "register", args: [m, sig] }), label: "MandateRegistry.register" });
  if (r.status !== "success") throw new Error(`mandate register reverted (${r.txHash})`);
  return { mandateId: hashOpenMandate(dom, m), txHash: r.txHash, mandate: m };
}

// ------------------------------------------------------------------ evidence
export interface EvidenceRow {
  at: string;
  script: string;
  chainId: number;
  tx: string;
  purpose: string;
  label: Label;
  profile: string;
}

const payments = (rows: EvidenceRow[], label: Label) => new Set(rows.filter((r) => r.label === label && /transferWithAuthorization|EIP-3009 payment/.test(r.purpose)).map((r) => r.tx)).size;

export function explorerTx(chainId: number, tx: string): string {
  if (rehearsal()) return `(rehearsal, local chain ${chainId})`;
  return EXPLORER[chainId]?.tx(tx) ?? tx;
}

export function evidence(script: string, chainId: number, tx: string | undefined, purpose: string, label: Label): void {
  if (!tx || !/^0x[0-9a-fA-F]{64}$/.test(tx)) return;
  const p = paths();
  mkdirSync(p.shared, { recursive: true });
  const row: EvidenceRow = { at: new Date().toISOString(), script, chainId, tx, purpose, label, profile: rehearsal() ? "rehearsal" : "testnet" };
  appendFileSync(p.evidenceFile, JSON.stringify(row) + "\n");
  console.log(`     ${String(chainId).padEnd(8)} ${label.padEnd(26)} ${purpose.padEnd(34)} ${explorerTx(chainId, tx)}`);
}

/** Regenerates docs/evidence/phase3.md from the evidence log (real testnet only; rehearsal writes .data/rehearsal/evidence.md). */
/** ADR-010 R1: "sourcify" = the explorer refused the request size (413), exact match on Sourcify instead. */
function verifiedCell(address: string, v: unknown, impl?: string, implV?: unknown): string {
  const one = (a: string, x: unknown) => (x === true ? "✓ Blockscout" : x === "sourcify" || x === "sourcify-partial" ? `✓ [Sourcify${x === "sourcify-partial" ? " partial" : ""}](https://repo.sourcify.dev/${HSK_TESTNET}/${a})` : x === false ? "✗ (pending)" : "—");
  return impl && implV !== undefined ? `proxy ${one(address, v)} · impl ${one(impl, implV)}` : one(address, v);
}

export function writeEvidenceMarkdown(): string {
  const p = paths();
  const rows = existsSync(p.evidenceFile) ? readFileSync(p.evidenceFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as EvidenceRow) : [];
  const chainName: Record<number, string> = { [HSK_TESTNET]: "HSK testnet (133)", [BASE_SEPOLIA]: "Base Sepolia (84532)", 11155111: "Ethereum Sepolia" };
  const lines = [
    `# Phase 3 evidence — every public tx (${rehearsal() ? "REHEARSAL on local chains — not public" : "HSK testnet + Base Sepolia"})`,
    "",
    "Generated by the e2e scripts (`e2e/lib/testnet.ts`). Labels: **HSP live** (real HSP QA server), **HSP mock** (`packages/hsp-mock`",
    "settling a real EIP-3009 transfer on Base Sepolia — *not* a real HSP payment), **direct HSK rail (not HSP)**, and HSK testnet",
    "txs that move no payment. A mock payment is never described as live.",
    "",
    "| When (UTC) | Chain | Label | Purpose | Tx | Script |",
    "|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.at.slice(0, 19).replace("T", " ")} | ${chainName[r.chainId] ?? r.chainId} | ${r.label} | ${r.purpose} | ${rehearsal() ? `\`${r.tx.slice(0, 18)}…\`` : `[\`${r.tx.slice(0, 10)}…${r.tx.slice(-6)}\`](${explorerTx(r.chainId, r.tx)})`} | ${r.script} |`),
    "",
    // PAYMENTS are counted once each (the payment-chain transfer row), not per tx row (ADR-009 B7)
    `Payments: ${payments(rows, "HSP live")} HSP live · ${payments(rows, "HSP mock")} HSP mock · ${payments(rows, "direct HSK rail (not HSP)")} direct-rail · ${payments(rows, "rogue demo (single-key, no reservation)")} rogue demo. Tx rows: ${rows.length}.`,
    "",
  ];
  const out = rehearsal() ? join(p.shared, "evidence.md") : join(ROOT, "docs/evidence/phase3.md");
  mkdirSync(join(out, ".."), { recursive: true });
  // the deployment section is appended from the manifest (addresses + explorer links)
  const m = readManifest();
  if (m) {
    lines.push("## Contracts (HSK testnet 133)", "", "| Contract | Address | Verified | Deploy tx |", "|---|---|---|---|");
    for (const [k, v] of Object.entries(m.contracts)) if (v) lines.push(`| ${k} | ${rehearsal() ? `\`${v.address}\`` : `[\`${v.address}\`](${EXPLORER[HSK_TESTNET]!.address(v.address)})`} | ${verifiedCell(v.address, v.verified as unknown, (v as { implementation?: string; implementationVerified?: unknown }).implementation, (v as { implementationVerified?: unknown }).implementationVerified)} | ${v.tx ? (rehearsal() ? "" : `[tx](${explorerTx(HSK_TESTNET, v.tx)})`) : ""} |`);
    lines.push("", "## Seller agents (ERC-8004 on 133)", "", "| Slug | agentId | agentWallet | agentURI |", "|---|---|---|---|");
    for (const [k, v] of Object.entries(m.sellers)) lines.push(`| ${k} | ${v.agentId} | \`${v.agentWallet}\` | ${v.agentURI.startsWith("data:") ? "data: URI (on-chain registration file, ADR-007 D5)" : v.agentURI} |`);
    lines.push("");
  }
  writeFileSync(out, lines.join("\n"));
  return out;
}

export async function guardianPayment(c: Ctx, checkoutHash: string): Promise<Record<string, unknown>> {
  const r = await fetch(new URL(`/v1/payments/${checkoutHash}`, c.stack.guardian.url), { headers: { authorization: `Bearer ${c.stack.guardian.apiToken}` } });
  return (await r.json()) as Record<string, unknown>;
}

export async function guardianEvents(c: Ctx, checkoutHash: string): Promise<{ state: string; at?: string; detail: Record<string, unknown> }[]> {
  const r = await fetch(new URL(`/v1/payments/${checkoutHash}/events`, c.stack.guardian.url), { headers: { authorization: `Bearer ${c.stack.guardian.apiToken}` } });
  return (await r.text()).split("\n\n").filter((b) => b.includes("event: state")).map((b) => JSON.parse(b.split("\n").find((l) => l.startsWith("data: "))!.slice(6)));
}

export async function waitPayment(c: Ctx, checkoutHash: string, states: string[], timeoutMs = 600_000): Promise<Record<string, unknown>> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const p = await guardianPayment(c, checkoutHash).catch(() => undefined);
    if (p && states.includes(String(p.state))) return p;
    if (Date.now() > end) throw new Error(`payment ${checkoutHash} not in ${states.join("|")} after ${timeoutMs} ms (last ${String(p?.state)})`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}
