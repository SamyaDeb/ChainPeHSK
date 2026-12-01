/**
 * `npm run evidence:batch -- [--tier minimum|target|reduced|lean] [--scale 0.25] [--dry-run] [--budget] [--only <item>]
 *                            [--hsp-mock all|smoke|none] [--write-gas-table] [--base-fee-gwei 500]`
 *
 * Phase 7 A2 — the FINAL EVIDENCE BATCH (ROADMAP §4) on the running stack (`testnet:up`; rehearsal, testnet or, after the
 * gate, mainnet). The plan is DATA (ops/phase7/evidence-plan.json, checked by scripts/lib/evidence-plan.ts); this script
 * executes it idempotently with a resumable journal (.data/<profile>/evidence-batch.jsonl): a re-run skips every unit
 * already done or skipped, and re-tries a failed one.
 *
 * Units: mandates (registered lazily, ONE per plan mandate, reused by every payment under it), HSP-rail payments (Base
 * Sepolia + Eth Sepolia; reviews; the above-threshold approval signed with the principal key — the mandate page's flow;
 * the 30043 cancel/release path), the outside seller (if one is bound), direct-rail payments (one disputed), and the
 * existing self-checking e2e scripts for A1–A5, the co-signer refusals, the rogue alarm and /try.
 *
 * Every tx is sent by TxSender (scripts, Guardian, relayer: chain-id allowlist + the session spend ledger). This script
 * sends nothing itself except through the buyer SDK / registerMandate (both TxSender).
 *
 * STOP conditions (§2; the batch halts with a report and never retries past them):
 *   - the tier's HSK cap (mainnet: the budget table with headroom, ≤ 50 HSK) or any SpendCapError;
 *   - two consecutive failed units of the same kind;
 *   - a reconciliation VIOLATION (alarms.jsonl) during a unit that did not cause one on purpose;
 *   - an honesty-label mismatch (the Guardian's record vs the running stack's HSP mode);
 *   - the co-signer refusing an honest payment;
 *   - mainnet fee guard: base fee > 2 × the session-start base fee or > 1000 gwei → pause, re-measure (10 × 60 s), stop.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatEther, getAddress, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAINPE_TYPES, MOCK_USDC_ABI, mandateDomain } from "@chainpe/core";
import { saveDisputeReason } from "@chainpe/buyer";
import { LiveGuard } from "@chainpe/hsp";
import { ROOT, BASE_SEPOLIA, ETH_SEPOLIA, HSK_TESTNET, ROLES, loadEnv, mainnet, rehearsal, roleAddress, roleKey } from "./lib/profile.js";
import { mpcAddress, paths, profileName } from "./lib/stack.js";
import { batchSessionStart, budget, directRailBlocked, directRailReport, headroomOf, ledgerGasSince, tierCapReached, tierCapWei, tierRequirements, countEvidence, expandPlan, latestByUnit, measureGas, requirementGaps, TIERS, validatePlan, costKey, type GasTable, type JournalRow, type JournalTx, type Label, type Plan, type PlanMandate, type Tier, type Unit } from "./lib/evidence-plan.js";

const arg = (k: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined);
const PLAN_FILE = arg("--plan") ?? join(ROOT, "ops/phase7/evidence-plan.json");
const GAS_FILE = join(ROOT, "ops/phase7/gas-table.json");
const TIER = (arg("--tier") ?? process.env.EVIDENCE_TIER ?? "minimum") as Tier;
const SCALE = Number(arg("--scale") ?? "1");
const ONLY = arg("--only");
/** D2 (ADR-023): under the HSP MOCK the HSP-rail units are labelled rows that never count; `smoke` keeps only the gate units */
const HSP_MOCK = (arg("--hsp-mock") ?? process.env.EVIDENCE_HSP_MOCK ?? (mainnet() ? "smoke" : "all")) as "all" | "smoke" | "none";
if (!TIERS.includes(TIER)) throw new Error(`--tier must be one of ${TIERS.join(", ")}`);
if (!["all", "smoke", "none"].includes(HSP_MOCK)) throw new Error("--hsp-mock must be all | smoke | none");

const plan: Plan = validatePlan(JSON.parse(readFileSync(PLAN_FILE, "utf8")));
const journalFile = () => join(paths().shared, "evidence-batch.jsonl");
const readJournal = (): JournalRow[] => (existsSync(journalFile()) ? readFileSync(journalFile(), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as JournalRow) : []);
const write = (r: JournalRow) => {
  mkdirSync(paths().shared, { recursive: true });
  appendFileSync(journalFile(), JSON.stringify(r) + "\n");
};

class Stop extends Error {}

// ------------------------------------------------------------------ the roles (for per-unit gas attribution)
function roleOfAddress(): (a: string) => string | undefined {
  const env = loadEnv();
  const m = new Map<string, string>();
  for (const r of ROLES) {
    const a = roleAddress(env, r);
    if (a) m.set(a.toLowerCase(), r.role);
  }
  const mpc = mpcAddress();
  if (mpc) m.set(mpc.toLowerCase(), "mpcPayer");
  return (a) => m.get(a.toLowerCase());
}

interface SpendRow { id: string; kind: string; chainId: number; label: string; txHash?: string; at: string; phase: string }
function spendTxsBetween(since: number, until: number): { chainId: number; tx: Hex; sender: string; label: string }[] {
  const f = paths().spendFile;
  if (!existsSync(f)) return [];
  const eff = new Map<string, SpendRow>();
  for (const l of readFileSync(f, "utf8").split("\n").filter(Boolean)) {
    const r = JSON.parse(l) as SpendRow;
    eff.set(`${r.kind}:${r.id}`, r);
  }
  const out: { chainId: number; tx: Hex; sender: string; label: string }[] = [];
  for (const r of eff.values()) {
    const t = Date.parse(r.at);
    if (r.kind !== "gas" || r.phase !== "actual" || !r.txHash || t < since || t > until || /^fund /.test(r.label)) continue;
    out.push({ chainId: r.chainId, tx: r.txHash as Hex, sender: r.id.split(":")[1] ?? "", label: r.label });
  }
  return out;
}

/** mandate-registration txs: journalled (and measured) on their own `mandate:<id>` row, never inside a payment unit */
const mandateTxs = new Set<string>();
async function unitGas(hsk: PublicClient, since: number, until: number): Promise<{ gas: Record<string, string>; txs: JournalTx[] }> {
  const roleOf = roleOfAddress();
  const gas: Record<string, bigint> = {};
  const txs: JournalTx[] = [];
  for (const s of spendTxsBetween(since, until)) {
    if (mandateTxs.has(s.tx.toLowerCase())) continue;
    txs.push({ chainId: s.chainId, tx: s.tx, purpose: s.label });
    if (s.chainId !== HSK_TESTNET) continue;
    const rc = await hsk.getTransactionReceipt({ hash: s.tx }).catch(() => undefined);
    if (!rc) continue;
    const k = `${roleOf(s.sender) ?? s.sender}@${s.chainId}`;
    gas[k] = (gas[k] ?? 0n) + rc.gasUsed;
  }
  return { gas: Object.fromEntries(Object.entries(gas).map(([k, v]) => [k, v.toString()])), txs };
}

// ------------------------------------------------------------------ dry run / budget / gas table (no stack needed)
const unitKeyOf = (r: JournalRow): string | undefined => {
  const it = plan.items.find((x) => x.id === r.item);
  return it ? costKey({ item: it, review: !!r.reviewed }) : undefined;
};
function setupKeys(units: Unit[]): string[] {
  const ms = new Set(units.map((u) => u.item.mandate).filter((x): x is string => !!x));
  // ADR-027: an outside unit also needs the outside seller's registration (our gas, the deployer)
  const outside = units.some((u) => u.item.kind === "outside") ? ["outsideSeller"] : [];
  return ["deploy", "sellers", "sandboxMandate", ...outside, ...[...ms].map((m) => `mandate:${m}`)];
}
function filterUnits(units: Unit[], hspMode: "mock" | "live"): Unit[] {
  return units.filter((u) => (!ONLY || u.item.id === ONLY) && !(hspMode === "mock" && (u.item.kind === "hsp" || u.item.kind === "outside") && (HSP_MOCK === "none" || (HSP_MOCK === "smoke" && !u.item.gate))));
}
function printBudget(units: Unit[], baseFeeGwei: bigint): void {
  if (!existsSync(GAS_FILE)) return console.log(`no ${GAS_FILE} yet — run the batch on rehearsal, then --write-gas-table`);
  const gas = JSON.parse(readFileSync(GAS_FILE, "utf8")) as GasTable;
  const b = budget({ plan, tier: TIER, units, gas, baseFeeWei: baseFeeGwei * 10n ** 9n, setupKeys: setupKeys(units) });
  console.log(`\nHSK budget — tier ${TIER}${SCALE < 1 ? ` × scale ${SCALE}` : ""}, ${units.length} units, base fee ${baseFeeGwei} gwei (gas: ${gas.source})`);
  const h = headroomOf(plan, TIER);
  console.log(`  role                  gas          HSK      with headroom (×${h.all}; deployer ×${h.deployer}${h.guardianHskWriter !== undefined ? `; writer ×${h.guardianHskWriter}` : ""})`);
  for (const r of b.rows) console.log(`  ${r.role.padEnd(20)} ${r.gas.toString().padStart(11)} ${Number(formatEther(r.hsk)).toFixed(3).padStart(9)} ${Number(formatEther(r.withHeadroom)).toFixed(3).padStart(10)}`);
  console.log(`  ${"TOTAL".padEnd(20)} ${"".padStart(11)} ${Number(formatEther(b.total)).toFixed(3).padStart(9)} ${Number(formatEther(b.totalWithHeadroom)).toFixed(3).padStart(10)}`);
  if (b.unmeasured.length) console.log(`  UNMEASURED (not in the total): ${b.unmeasured.join(", ")}`);
  // the Phase 7 unlock caps 177 at 50 HSK per session ledger (ops/phase7/mainnet-unlock.patch) — cumulative over every run
  const cap = 50n * 10n ** 18n;
  if (b.totalWithHeadroom > cap) console.log(`  ⚠ ${Number(formatEther(b.totalWithHeadroom)).toFixed(1)} HSK with headroom EXCEEDS the 50 HSK session cap of the unlock patch: run this tier as two sessions (a new session ledger needs your decision) or pick a lower tier`);
  if (plan.tiers[TIER].judgeTryHeadroom || plan.tiers[TIER].liveHspReserve) console.log(`  (includes budget-only reserves: ${plan.tiers[TIER].judgeTryHeadroom} judge /try runs${plan.tiers[TIER].liveHspReserve ? `, ${plan.tiers[TIER].liveHspReserve} live-HSP payments` : ""})`);
}

// ------------------------------------------------------------------ main
async function main(): Promise<void> {
  const allUnits = expandPlan(plan, TIER, SCALE);
  if (process.argv.includes("--write-gas-table")) {
    // a unit row journalled before the mandateTxs fix may include the lazy mandate registration made inside its window:
    // subtract that mandate row's own (journalled) gas so it is counted once, as setup
    const rows = readJournal().map((r) => {
      if (r.unit.startsWith("mandate:") || !r.gas || !r.startedAt) return r;
      const inside = readJournal().filter((m) => m.unit.startsWith("mandate:") && m.gas && Date.parse(m.at) >= Date.parse(r.startedAt!) && Date.parse(m.at) <= Date.parse(r.at));
      if (!inside.length) return r;
      const gas = { ...r.gas };
      for (const m of inside) for (const [k, v] of Object.entries(m.gas!)) if (gas[k]) gas[k] = (BigInt(gas[k]!) - BigInt(v)).toString();
      for (const k of Object.keys(gas)) if (gas[k] === "0") delete gas[k];
      return { ...r, gas };
    });
    const perUnit = measureGas(rows, HSK_TESTNET, unitKeyOf);
    const prev = existsSync(GAS_FILE) ? (JSON.parse(readFileSync(GAS_FILE, "utf8")) as GasTable) : { source: "", perUnit: {}, setup: {} };
    // setup steps: ADR-017 fork measurements (deploy, sellers) + the batch's own mandate rows
    const setup: GasTable["setup"] = { ...prev.setup };
    for (const r of latestByUnit(rows).values()) if (r.unit.startsWith("mandate:") && r.status === "done" && r.gas) setup[r.unit] = Object.fromEntries(Object.entries(r.gas).filter(([k]) => k.endsWith(`@${HSK_TESTNET}`)).map(([k, v]) => [k.split("@")[0]!, Number(v)]));
    const out: GasTable = { source: `measured by evidence:batch on ${profileName()} (${new Date().toISOString().slice(0, 10)}) + ADR-017 fork (deploy, sellers)`, perUnit: { ...prev.perUnit, ...perUnit }, setup };
    writeFileSync(GAS_FILE, JSON.stringify(out, null, 2) + "\n");
    return console.log(`wrote ${GAS_FILE}: ${Object.keys(perUnit).length} measured unit kinds`);
  }
  if (process.argv.includes("--reconcile")) {
    // §2: /proof's counters == the script-computed count. Reads the cron's LATEST published snapshot (rows rebuilt from
    // chain data and 5-step verified by ledger:cron) — run `npm run ledger:cron` first
    const { createHash } = await import("node:crypto");
    const { reconcileProof } = await import("./lib/proof-reconcile.js");
    const dir = join(ROOT, "apps/web/public/data", profileName());
    const latest = JSON.parse(readFileSync(join(dir, "latest.json"), "utf8")) as { generationId: string; files: Record<string, { file: string; sha256: string }> };
    const load = (k: string) => {
      const f = latest.files[k]!;
      const bytes = readFileSync(join(dir, f.file));
      if (createHash("sha256").update(bytes).digest("hex") !== f.sha256) throw new Error(`${f.file}: sha256 does not match latest.json`);
      return (JSON.parse(bytes.toString("utf8")) as { data: unknown }).data;
    };
    const r = reconcileProof(readJournal(), load("payments") as never, load("counters") as never, { local: rehearsal() });
    console.log(`reconcile (${profileName()}, snapshot ${latest.generationId}): the batch's /proof rows — HSP live ${r.batch.hspLive} · direct ${r.batch.direct} · HSP mock ${r.batch.mock}`);
    if (!r.ok) {
      console.log(`MISMATCH:\n${r.problems.map((x) => `  - ${x}`).join("\n")}`);
      process.exit(2);
    }
    return console.log("  ✓ every journal receipt is a verified /proof row of the same category; the published counters equal the rows");
  }
  if (process.argv.includes("--dry-run") || process.argv.includes("--budget")) {
    const mode = (arg("--assume-hsp") ?? "mock") as "mock" | "live";
    const units = filterUnits(allUnits, mode);
    console.log(`evidence:batch DRY RUN — tier ${TIER} (${plan.tiers[TIER].about})${SCALE < 1 ? ` · scale ${SCALE}` : ""} · HSP ${mode}${mode === "mock" ? ` (--hsp-mock ${HSP_MOCK})` : ""} · ${units.length} units`);
    for (const u of units) console.log(`  ${u.unit.padEnd(28)} ${u.item.kind.padEnd(7)} ${u.item.seller ?? u.item.script ?? u.item.mandate ?? ""}${u.review ? " + review" : ""}${u.item.approval ? " (approval)" : ""}${u.item.cancel ? " (30043 cancel/release)" : ""}${u.item.dispute ? " (disputed)" : ""}`);
    printBudget(units, BigInt(arg("--base-fee-gwei") ?? "500"));
    return;
  }

  // the running stack (refuses unless testnet:up ran); readiness is checked per unit kind below
  const { setup, registerMandate, guardianPayment, guardianEvents, waitPayment } = await import("../e2e/lib/testnet.js");
  const { REQUESTS } = await import("../e2e/attacks/lib.js");
  const c = await setup([]);
  const env = c.env;
  const units = filterUnits(allUnits, c.stack.hspMode);
  const stackLabel: Label = c.stack.hspMode === "live" ? "HSP live" : "HSP mock";
  const signer = loadEnv().CHAINPE_SIGNER === "local" || process.env.CHAINPE_SIGNER === "local" ? "local" : "mpc";
  console.log(`evidence:batch — ${profileName()} · tier ${TIER}${SCALE < 1 ? ` × ${SCALE}` : ""} · HSP ${c.stack.hspMode}${c.stack.hspMode === "mock" ? ` (labelled "HSP mock", never counted; --hsp-mock ${HSP_MOCK})` : ""} · signer ${signer}${signer === "local" ? " (DETECTION ONLY)" : " (Prevention)"} · ${units.length} units · journal ${journalFile()}`);
  // ADR-025: the LiveGuard counter (shared with the Guardian / sellers, cwd ROOT) refuses at submit_payment — i.e. AFTER the
  // HSK reserve and the co-signature (≈ 0.48 HSK on 177). Check it BEFORE each live HSP unit instead and stop cleanly.
  const liveGuard = c.stack.hspMode === "live" ? new LiveGuard({}, { ...env, ...process.env, HSP_GUARD_DIR: process.env.HSP_GUARD_DIR ?? env.HSP_GUARD_DIR ?? join(ROOT, ".data") }) : undefined;
  if (liveGuard) console.log(`  live HSP: ${liveGuard.livePayments()}/${liveGuard.paymentCap} live payments used this session (${join(liveGuard.dir, "hsp-live-payments.json")})`);

  // ---------------------------------------------------------------- fee guard (mainnet) + the tier cap
  const hsk = c.hsk;
  const startBase = (await hsk.getBlock({ blockTag: "latest" })).baseFeePerGas ?? 0n;
  const feeGuard = async () => {
    if (!mainnet()) return;
    for (let i = 0; ; i++) {
      const b = (await hsk.getBlock({ blockTag: "latest" })).baseFeePerGas ?? 0n;
      if (b <= startBase * 2n && b <= 1000n * 10n ** 9n) return;
      if (i >= 10) throw new Stop(`fee guard: base fee ${b / 10n ** 9n} gwei > 2 × ${startBase / 10n ** 9n} gwei (session start) or > 1000 gwei for 10 minutes — stopping (never chase the fee)`);
      console.log(`  fee guard: base fee ${b / 10n ** 9n} gwei — pausing 60 s, then re-measuring (${i + 1}/10)`);
      await new Promise((res) => setTimeout(res, 60_000));
    }
  };
  // ADR-033: the same cap as before (min(50 HSK, the tier's budget with headroom)), now in a tested pure helper; the
  // preflight floors (ADR-032/033) never feed into it
  const capWei = tierCapWei(mainnet(), mainnet() && existsSync(GAS_FILE) ? budget({ plan, tier: TIER, units, gas: JSON.parse(readFileSync(GAS_FILE, "utf8")) as GasTable, baseFeeWei: startBase, setupKeys: [] }).totalWithHeadroom : undefined);
  // ADR-025: the tier cap spans the whole batch SESSION (every resumed run of this tier on this profile), not one process —
  // a Stop + resume must not grant the tier's budget again. The session starts at this tier's first journal row.
  const batchStart = batchSessionStart(readJournal(), TIER, profileName()) ?? Date.now();
  // the session ledger's HSK gas since the batch session started — the SAME function preflight prints per role (ADR-033)
  const spentWei = (): bigint => (existsSync(paths().spendFile) ? ledgerGasSince(readFileSync(paths().spendFile, "utf8").split("\n"), batchStart, HSK_TESTNET).total : 0n);
  if (mainnet()) console.log(`  fee guard: start base fee ${startBase / 10n ** 9n} gwei · tier cap ${formatEther(capWei)} HSK for the batch session since ${new Date(batchStart).toISOString()} (already spent ${formatEther(spentWei())} HSK)`);

  // ---------------------------------------------------------------- mandates (lazy, journalled, reused)
  const hspSellers = c.stack.sellers.filter((s) => s.settlement === "hsp");
  const directSellers = c.stack.sellers.filter((s) => s.settlement === "direct-hsk");
  const outsideIds = (): string[] => {
    const f = join(paths().shared, "external-registrations.jsonl");
    if (!existsSync(f)) return [];
    const ours = new Set([...ROLES.map((x) => roleAddress(env, x)?.toLowerCase()), mpcAddress()?.toLowerCase()].filter(Boolean));
    const latest = new Map<string, { agentId?: string; agentWallet: string; status: string; selfTest?: boolean }>();
    for (const l of readFileSync(f, "utf8").split("\n").filter(Boolean)) {
      const x = JSON.parse(l) as { agentId?: string; agentWallet: string; status: string; selfTest?: boolean };
      if (!x.agentId || x.status === "refused" || x.status === "bind-refused") continue;
      const prev = latest.get(x.agentId);
      latest.set(x.agentId, { ...prev, ...x, selfTest: Boolean(prev?.selfTest || x.selfTest) });
    }
    return [...latest.values()].filter((x) => x.status === "bound" && !x.selfTest && !ours.has(x.agentWallet.toLowerCase())).map((x) => x.agentId!);
  };
  const mandates = new Map<string, Hex>();
  for (const row of latestByUnit(readJournal()).values()) if (row.unit.startsWith("mandate:") && row.status === "done" && row.mandateId) mandates.set(row.unit.slice(8), row.mandateId as Hex);
  const usdcOf = (m: PlanMandate): { chain: number; token: Address } => {
    if (m.rail === "direct") return { chain: HSK_TESTNET, token: getAddress(c.manifest.contracts.BridgedUSDC!.address) };
    if (m.chain === ETH_SEPOLIA) {
      if (!c.stack.sepoliaUsdc) throw new Error("the running stack does not serve Eth Sepolia (no Sepolia USDC / RPC, or CHAINPE_SEPOLIA=off)");
      return { chain: ETH_SEPOLIA, token: getAddress(c.stack.sepoliaUsdc) };
    }
    return { chain: BASE_SEPOLIA, token: getAddress(c.stack.paymentUsdc) };
  };
  const micros = (x: string) => BigInt(Math.round(Number(x) * 1e6));
  const mandateFor = async (id: string): Promise<Hex> => {
    const have = mandates.get(id);
    if (have) return have;
    const m = plan.mandates.find((x) => x.id === id)!;
    const { chain, token } = usdcOf(m);
    const payees = m.payees === "hsp-sellers" ? hspSellers.map((s) => BigInt(s.agentId)) : m.payees === "direct-seller" ? [...new Set(directSellers.map((s) => s.agentId))].map(BigInt) : outsideIds().map(BigInt);
    if (!payees.length) throw new Error(`mandate ${id}: no payees`);
    const t0 = Date.now();
    // the payer the Guardian signs for: the MPC 2-of-2 address (Prevention) or, with CHAINPE_SIGNER=local (detection
    // only), the single local payer key — a mandate naming the other one could never reserve
    const payer = signer === "local" ? roleAddress(env, ROLES.find((x) => x.role === "localPayer")!)! : getAddress(c.stack.mpcPayer);
    const res = await registerMandate(c, { payer, paymentChainId: BigInt(chain), token, allowedPayeeAgentIds: payees, budget: micros(m.budgetUsdc), maxPerPayment: micros(m.maxPerPaymentUsdc), approvalThreshold: micros(m.thresholdUsdc) });
    const g = await unitGas(hsk, t0, Date.now() + 1);
    mandateTxs.add(res.txHash.toLowerCase());
    write({ unit: `mandate:${id}`, item: id, kind: "hsp", status: "done", at: new Date().toISOString(), profile: profileName(), tier: TIER, label: "HSK (no payment)", mandateId: res.mandateId, txs: [{ chainId: HSK_TESTNET, tx: res.txHash, purpose: "MandateRegistry.register" }], gas: g.gas, note: `${m.rail} on ${chain}, payees ${payees.join(",")}, budget ${m.budgetUsdc}` });
    console.log(`  ✓ mandate ${id.padEnd(12)} ${res.mandateId.slice(0, 12)}… (${m.rail}, chain ${chain}, budget ${m.budgetUsdc} USDC, approval above ${m.thresholdUsdc})`);
    mandates.set(id, res.mandateId);
    return res.mandateId;
  };

  // ---------------------------------------------------------------- one payment (HSP rail / direct rail / outside)
  const principal = privateKeyToAccount(roleKey(env, "PRINCIPAL_KEY"));
  const authed = { authorization: `Bearer ${c.stack.guardian.apiToken}`, "content-type": "application/json" };
  const onApproval = async (checkoutHash: Hex) => {
    // the mandate page's flow (apps/web/src/pages/Mandate.tsx ApprovalForm): the EXACT Approval typed data the Guardian shows
    const a = (await (await fetch(new URL(`/v1/payments/${checkoutHash}/approval`, c.stack.guardian.url), { headers: authed })).json()) as { typedData: { domain: Record<string, unknown>; message: Record<string, string> } };
    const msg = a.typedData.message;
    const message = { mandateId: msg.mandateId as Hex, checkoutHash: msg.checkoutHash as Hex, payTo: getAddress(msg.payTo!), payer: getAddress(msg.payer!), amount: BigInt(msg.amount!), authNonce: msg.authNonce as Hex };
    const dom = mandateDomain(HSK_TESTNET, c.manifest.contracts.MandateRegistry!.address);
    const approvalSig = await principal.signTypedData({ domain: dom, types: { Approval: CHAINPE_TYPES.Approval }, primaryType: "Approval", message });
    const res = await fetch(new URL("/v1/approvals", c.stack.guardian.url), { method: "POST", headers: authed, body: JSON.stringify({ checkoutHash, approvalSig }) });
    if (res.status !== 200) throw new Error(`POST /v1/approvals answered ${res.status}: ${(await res.text()).slice(0, 160)}`);
    console.log(`     approval signed by the principal ${principal.address} for ${message.amount} raw to ${message.payTo}`);
  };

  const pay = async (u: Unit): Promise<Partial<JournalRow>> => {
    const it = u.item;
    // a network the running stack does not serve (e.g. no Eth Sepolia funds yet) is SKIPPED with the reason — never a failure
    const pm = plan.mandates.find((x) => x.id === it.mandate)!;
    if (pm.chain === ETH_SEPOLIA && !c.stack.sepoliaSellers?.length) return { status: "skipped", retry: true, note: "Eth Sepolia is not served by the running stack (no Sepolia USDC / RPC, or CHAINPE_SEPOLIA=off) — fund it (npm run fund:roles -- --send --sepolia) and re-run" };
    // ADR-033: on mainnet a direct unit needs the payer's USDC.e on 177 — checked BEFORE the mandate registration or any
    // reservation (nothing spent); short → a `retry` skip (pending, never counted, never a failure that stops the batch)
    if (it.kind === "direct" && mainnet()) {
      const payer = signer === "local" ? roleAddress(env, ROLES.find((x) => x.role === "localPayer")!)! : getAddress(c.stack.mpcPayer);
      const bal = (await hsk.readContract({ address: getAddress(c.manifest.contracts.BridgedUSDC!.address), abi: MOCK_USDC_ABI, functionName: "balanceOf", args: [payer] }).catch(() => undefined)) as bigint | undefined;
      const blocked = directRailBlocked({ isMainnet: true, balanceRaw: bal, needRaw: micros(pm.maxPerPaymentUsdc) });
      if (blocked) return { status: "skipped", retry: true, note: blocked };
    }
    if (liveGuard && it.kind === "hsp" && liveGuard.livePayments() >= liveGuard.paymentCap) throw new Stop(`live HSP payment cap reached (${liveGuard.livePayments()}/${liveGuard.paymentCap}) — stopping BEFORE reserving (nothing spent). Start the next session on purpose (mainnet-day.md "HSP"), then re-run: finished units are skipped`);
    const mandateId = await mandateFor(it.mandate!);
    const m = plan.mandates.find((x) => x.id === it.mandate)!;
    const { chain } = usdcOf(m);
    let seller: { agentId: string; url: string; slug: string; base: string };
    if (it.kind === "direct") {
      const s = directSellers.find((x) => x.slug === `${it.seller}-direct`);
      if (!s) throw new Error(`no direct-rail instance of ${it.seller} in the running stack (testnet:up starts ${it.seller}-direct)`);
      seller = { agentId: s.agentId, url: s.url, slug: s.slug, base: it.seller! };
    }
    else if (it.kind === "outside") throw new Error("outside sellers are handled by the caller");
    else if (chain === ETH_SEPOLIA) {
      const s = c.stack.sepoliaSellers?.find((x) => x.base === it.seller);
      if (!s) throw new Error(`no Eth Sepolia instance of ${it.seller} in the running stack`);
      seller = { agentId: s.agentId, url: s.url, slug: s.slug, base: s.base };
    } else {
      const s = hspSellers.find((x) => x.slug === it.seller)!;
      seller = { agentId: s.agentId, url: s.url, slug: s.slug, base: s.slug };
    }
    const { sellers } = await c.buyer.discover();
    const reg = sellers.find((x) => x.agentId.toString() === seller.agentId);
    if (!reg) throw new Error(`seller #${seller.agentId} not discovered on ERC-8004`);
    const cand = { ...reg, settlement: it.kind === "direct" ? ("direct-hsk" as const) : ("hsp" as const), baseUrl: seller.url, endpoint: seller.url };
    if (it.cancel) {
      if (c.stack.hspMode !== "mock" || !c.stack.hspMockUrl) return { status: "skipped", note: "the 30043 cancel/release path is injected into the HSP MOCK only; HSP is live" };
      const f = await fetch(new URL("/__mock/faults", c.stack.hspMockUrl), { method: "POST", body: JSON.stringify({ force30043Next: true }) });
      if (!f.ok) throw new Error(`hsp-mock fault injection answered ${f.status}`);
    }
    const req = REQUESTS[seller.base]!;
    const res = await c.buyer.hire({ seller: cand, mandateId, ...req, waitMs: 900_000, ...(it.approval ? { onApproval } : {}) });
    const p = await guardianPayment(c, res.checkoutHash);
    if (res.status !== "delivered") {
      const ref = p.refusal as { code?: string; detail?: string } | undefined;
      if (ref?.code && /COSIGN|cosign/i.test(`${ref.code} ${ref.detail ?? ""}`)) throw new Stop(`the co-signer refused an HONEST payment (${ref.code}: ${ref.detail ?? ""}) — stopping`);
      throw new Error(`hire ${res.status} (state ${String(p.state)}${ref?.code ? `, ${ref.code}` : ""})`);
    }
    const done = await waitPayment(c, res.checkoutHash, ["RECEIPTED"]);
    const evs = await guardianEvents(c, res.checkoutHash);
    // honesty: the Guardian's label must match the running stack's HSP mode / the rail
    const label: Label = it.kind === "direct" ? "direct HSK rail (not HSP)" : stackLabel;
    if (it.kind === "direct" ? !String(done.label ?? "").includes("direct HSK rail") : (done.mock === true) !== (stackLabel === "HSP mock")) throw new Stop(`honesty-label mismatch on ${res.checkoutHash}: Guardian record ${JSON.stringify({ mock: done.mock, label: done.label })} vs ${label} — stopping`);
    const out: Partial<JournalRow> = {
      status: "done", label, signer: String((done.signer as { kind?: string } | undefined)?.kind ?? signer), paymentChainId: chain, seller: seller.base, sellerAgentId: seller.agentId,
      receiptHash: res.receipt!.receiptHash, checkoutHash: res.checkoutHash, mandateId,
    };
    if (it.approval) {
      if (!evs.some((e) => e.state === "AWAITING_APPROVAL")) throw new Error("the approval unit never reached AWAITING_APPROVAL (threshold not crossed)");
      out.approval = true;
    }
    if (it.cancel) {
      const failed = evs.find((e) => e.state === "FAILED");
      const released = evs.find((e) => e.state === "RELEASED");
      const cancel = evs.find((e) => e.state === "RELEASING" && e.detail.cancelTx);
      if (!(failed?.detail.hspCode === 30043 && released && cancel)) throw new Error(`the 30043 path did not cancel + release (states ${evs.map((e) => e.state).join(" → ")})`);
      out.cancelled = true;
      out.note = `30043 → cancelAuthorization ${String(cancel.detail.cancelTx).slice(0, 12)}… → release ${String(released.detail.releaseTx).slice(0, 12)}… → retry paid`;
    }
    if (u.review) {
      await c.buyer.feedback({ agentId: BigInt(seller.agentId), receiptHash: res.receipt!.receiptHash, value: 90, paymentRequestId: String(done.paymentRequestId ?? ""), tag2: reg.tag ?? "chainpe", endpoint: seller.url });
      out.reviewed = true;
    }
    if (it.dispute) {
      const d = await c.buyer.dispute({ receiptHash: res.receipt!.receiptHash, code: "other", note: "Phase 7 evidence batch: a deliberate dispute by the buyer (ROADMAP §4)" });
      saveDisputeReason(join(paths().shared, "disputes"), { receiptHash: res.receipt!.receiptHash, reasonHash: d.reasonHash, reasonJson: d.reason, disputeTx: d.txHash });
      out.disputed = true;
    }
    console.log(`     ${label} · ${seller.slug} #${seller.agentId} · chain ${chain} · receipt ${res.receipt!.receiptHash.slice(0, 12)}…${out.reviewed ? " · reviewed" : ""}${out.disputed ? " · DISPUTED" : ""}${out.approval ? " · approved above threshold" : ""}${out.cancelled ? " · 30043 cancel/release" : ""}`);
    return out;
  };

  const outside = async (u: Unit): Promise<Partial<JournalRow>> => {
    const ids = outsideIds();
    if (!ids.length) return { status: "skipped", note: "no bound outside seller (not ours, not self-test) — the fallback item keeps the HSP count" };
    if (liveGuard && liveGuard.livePayments() >= liveGuard.paymentCap) throw new Stop(`live HSP payment cap reached (${liveGuard.livePayments()}/${liveGuard.paymentCap}) before the outside-seller payment — stopping BEFORE reserving (nothing spent)`);
    const mandateId = await mandateFor(u.item.mandate!);
    const { sellers } = await c.buyer.discover();
    const reg = sellers.find((x) => ids.includes(x.agentId.toString()) && x.settlement === "hsp");
    if (!reg) return { status: "skipped", note: `outside seller(s) #${ids.join(",")} not discoverable as HSP sellers` };
    const route = reg.routes[0]!;
    const res = await c.buyer.hire({ seller: reg, mandateId, path: route.path, body: "{}", waitMs: 900_000 });
    if (res.status !== "delivered") throw new Error(`outside hire ${res.status}`);
    const done = await waitPayment(c, res.checkoutHash, ["RECEIPTED"]);
    if ((done.mock === true) !== (stackLabel === "HSP mock")) throw new Stop("honesty-label mismatch on the outside-seller payment — stopping");
    return { status: "done", label: stackLabel, outside: true, seller: `outside #${reg.agentId}`, sellerAgentId: reg.agentId.toString(), paymentChainId: BASE_SEPOLIA, receiptHash: res.receipt!.receiptHash, checkoutHash: res.checkoutHash, mandateId };
  };

  // ---------------------------------------------------------------- script units (the existing self-checking e2e)
  const evidenceLines = () => (existsSync(paths().evidenceFile) ? readFileSync(paths().evidenceFile, "utf8").split("\n").filter(Boolean).length : 0);
  const refusalCount = async () => ((await (await fetch(`${c.stack.cosigner.publicUrl}/v1/refusals`).catch(() => undefined))?.json().catch(() => ({}))) as { refusals?: unknown[] } | undefined)?.refusals?.length;
  const script = async (u: Unit): Promise<Partial<JournalRow>> => {
    const it = u.item;
    if (it.needsSigner === "mpc" && signer !== "mpc") return { status: "skipped", note: "needs the MPC co-signer (signer local = detection only: no refusals to prove)" };
    if (it.proves?.try && !c.stack.sandbox) return { status: "skipped", retry: true, note: "no /try sandbox in the running stack (npm run sandbox:mandate -- register, then testnet:up)" };
    const ev0 = evidenceLines();
    const ref0 = it.proves?.refusals ? await refusalCount() : undefined;
    const rr = spawnSync(join(ROOT, "node_modules/.bin/tsx"), [join(ROOT, it.script!)], { cwd: ROOT, env: process.env, stdio: "inherit" });
    if (rr.status !== 0) throw new Error(`${it.script} exited ${rr.status}`);
    const rows = existsSync(paths().evidenceFile) ? readFileSync(paths().evidenceFile, "utf8").split("\n").filter(Boolean).slice(ev0).map((l) => JSON.parse(l) as { chainId: number; tx: string; purpose: string }) : [];
    if (it.proves?.refusals && ref0 !== undefined) {
      const ref1 = await refusalCount();
      if (ref1 === undefined || ref1 - ref0 < it.proves.refusals) throw new Error(`expected ≥ ${it.proves.refusals} new co-signer refusals, the public feed shows ${ref1 === undefined ? "?" : ref1 - ref0}`);
    }
    // the refusal script restarts the Guardian itself; wait for it before the next unit
    for (let i = 0; i < 120; i++) if ((await fetch(new URL("/health", c.stack.guardian.url)).catch(() => undefined))?.ok) break; else await new Promise((res) => setTimeout(res, 1000));
    return { status: "done", proves: it.proves!, txs: rows.map((x) => ({ chainId: x.chainId, tx: x.tx, purpose: x.purpose })) };
  };

  // ---------------------------------------------------------------- the loop
  const alarmsFile = join(paths().shared, "alarms.jsonl");
  const violations = () => (existsSync(alarmsFile) ? readFileSync(alarmsFile, "utf8").split("\n").filter((l) => l.includes('"VIOLATION"')).length : 0);
  const journal = latestByUnit(readJournal());
  const queue: Unit[] = [...units];
  let lastFailKind: string | undefined;
  let fails = 0;
  let ran = 0;
  for (let qi = 0; qi < queue.length; qi++) {
    const u = queue[qi]!;
    const prev = journal.get(u.unit);
    // a `retry` skip (the stack lacked a network / the sandbox) runs again once the stack serves it
    if (prev && (prev.status === "done" || (prev.status === "skipped" && !prev.retry))) {
      if (prev.status === "skipped" && u.item.fallbackItem) queueFallback(u);
      continue;
    }
    if (mainnet()) {
      await feeGuard();
      if (tierCapReached(true, spentWei(), capWei)) throw new Stop(`tier cap reached: ${formatEther(spentWei())} HSK spent ≥ ${formatEther(capWei)} HSK — stopping`);
    }
    // public TESTNET only: the ADR-013 A2 pre-flight top-up before every unit (the attack scripts register their own
    // mandates and drain the principal's small testnet floor). Mainnet never funds (§2: by hand, from the budget).
    if (!rehearsal() && !mainnet()) {
      const f = spawnSync(join(ROOT, "node_modules/.bin/tsx"), [join(ROOT, "scripts/fund-roles.ts"), "--auto"], { cwd: ROOT, env: process.env, encoding: "utf8" });
      if (f.status === 3) throw new Stop(`the testnet funder is short — ${(f.stdout.split("\n").find((l) => /short/.test(l)) ?? "see npm run fund:roles").trim()}`);
      if (f.status !== 0) console.log(`  (pre-flight top-up exited ${f.status}; continuing — the unit refuses itself if a role is short)`);
    }
    console.log(`\n━━ ${u.unit} (${u.item.kind}${u.item.about ? ` — ${u.item.about}` : ""})`);
    const t0 = Date.now();
    const v0 = violations();
    let row: Partial<JournalRow>;
    try {
      row = u.item.kind === "script" ? await script(u) : u.item.kind === "outside" ? await outside(u) : await pay(u);
    } catch (e) {
      if (e instanceof Stop || /SpendCapError|session cap|per-payment cap/.test(String((e as Error).message))) {
        write({ unit: u.unit, item: u.item.id, kind: u.item.kind, status: "failed", at: new Date().toISOString(), startedAt: new Date(t0).toISOString(), profile: profileName(), tier: TIER, error: (e as Error).message.slice(0, 400) });
        throw e instanceof Stop ? e : new Stop(`spend cap: ${(e as Error).message.split("\n")[0]}`);
      }
      row = { status: "failed", error: (e as Error).message.split("\n")[0]!.slice(0, 400) };
    }
    const g = await unitGas(hsk, t0, Date.now() + 1);
    const full: JournalRow = { unit: u.unit, item: u.item.id, kind: u.item.kind, at: new Date().toISOString(), startedAt: new Date(t0).toISOString(), profile: profileName(), tier: TIER, reviewed: false, ...row, txs: [...(row.txs ?? []), ...g.txs.filter((x) => !(row.txs ?? []).some((y) => y.tx === x.tx))], gas: g.gas } as JournalRow;
    write(full);
    journal.set(u.unit, full);
    ran++;
    if (full.status === "skipped") {
      console.log(`  · skipped: ${full.note}`);
      if (u.item.fallbackItem) queueFallback(u);
    } else if (full.status === "failed") {
      console.log(`  ✗ failed: ${full.error}`);
      fails = lastFailKind === u.item.kind ? fails + 1 : 1;
      lastFailKind = u.item.kind;
      if (fails >= 2) throw new Stop(`two consecutive failed ${u.item.kind} units — stopping (nothing is retried past this; fix, then re-run: finished units are skipped)`);
    } else {
      fails = 0;
      console.log(`  ✓ ${u.unit} · ${full.txs?.length ?? 0} txs · gas ${Object.entries(full.gas ?? {}).map(([k, v]) => `${k}=${v}`).join(" ") || "—"}`);
    }
    const v1 = violations();
    if (v1 > v0 && !u.item.proves?.rogue) throw new Stop(`${v1 - v0} reconciliation VIOLATION(s) appeared during ${u.unit}, which did not cause one on purpose — stopping`);
  }

  function queueFallback(u: Unit) {
    const fb = plan.items.find((x) => x.id === u.item.fallbackItem)!;
    const unit = `${u.unit}:fallback`;
    if (!queue.some((x) => x.unit === unit)) queue.push({ unit, item: fb, n: 0, review: false });
  }

  report(ran);
}

function report(ran: number): void {
  const rows = readJournal();
  const cnt = countEvidence(rows);
  const gaps = requirementGaps(tierRequirements(plan, TIER), cnt);
  console.log(`\n━━ evidence:batch report (${profileName()}, tier ${TIER}${SCALE < 1 ? ` × ${SCALE}` : ""}; ${ran} units run this time)`);
  console.log(`  HSP payments (live, counted): ${cnt.hsp} · HSP mock rows (labelled, never counted): ${cnt.hspMock} · direct-rail: ${cnt.direct}`);
  console.log(`  reviews per seller: ${JSON.stringify(cnt.reviewsBySeller)} · disputes ${cnt.disputes} · attacks ${cnt.attacks.join(",") || "—"} · refusals ${cnt.refusals} · rogue ${cnt.rogue} · /try ${cnt.tryRuns}`);
  const mockRows = [...latestByUnit(rows).values()].filter((r) => r.status === "done" && r.label === "HSP mock");
  if (mockRows.length) console.log(`  exercised under the HSP MOCK (not counted): networks ${[...new Set(mockRows.map((r) => r.paymentChainId))].join(", ")} · sellers ${[...new Set(mockRows.map((r) => r.seller))].join(", ")} · approval ${mockRows.filter((r) => r.approval).length} · cancel/release ${mockRows.filter((r) => r.cancelled).length}`);
  // ADR-033: the direct rail on mainnet — pending units are listed, never counted
  const dr = directRailReport({ plan, tier: TIER, journal: rows, profile: profileName() });
  if (dr) console.log(`  ${dr.line}${dr.pending.length ? ` — pending (not counted): ${dr.pending.join(", ")}` : ""}`);
  console.log(gaps.length ? `  ROADMAP §4 gaps (${gaps.length}):\n${gaps.map((g) => `    - ${g}`).join("\n")}` : "  ROADMAP §4: every item covered");
  writeFileSync(join(paths().shared, "evidence-batch-report.json"), JSON.stringify({ at: new Date().toISOString(), profile: profileName(), tier: TIER, scale: SCALE, counters: cnt, gaps, ...(dr ? { directRail: dr } : {}), rehearsal: rehearsal() }, null, 2));
}

main().catch((e) => {
  if (e instanceof Stop) {
    console.error(`\nSTOP — ${e.message}`);
    try {
      report(0);
    } catch {
      /* report best effort */
    }
    process.exit(2);
  }
  console.error(`evidence:batch failed: ${(e as Error).message.split("\n")[0]}`);
  process.exit(1);
});
