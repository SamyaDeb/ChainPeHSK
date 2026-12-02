/**
 * `npm run ledger:cron` — the ledger snapshot writer (Phase 4 §3.2). One run = one generation of static JSON under
 * apps/web/public/data/<network>/ (network.json + latest.json + content-addressed per-kind files, ADR-011 D4):
 *   payments · findings · refusals · reputation · counters · attacks · hsp   (+ meta: head blocks, generated-at, mode)
 * /proof uses these ONLY as acceleration and re-verifies every row from public RPCs.
 *
 *   npm run ledger:cron                     once (active profile: testnet, or rehearsal with CHAINPE_REHEARSAL=1)
 *   npm run ledger:cron -- --loop 30        every 30 s (systemd: ops/systemd/chainpe-ledger-cron.service)
 *   npm run ledger:cron -- --config-only    only network.json (the static build needs it; no chain reads)
 * Read-only on every chain. Incremental: payment-chain cursors + accumulated logs in .data/<profile>/ledger-state.json.
 */
import { readRegistrations } from "./lib/open-registry.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, getAddress, http, type Address, type PublicClient } from "viem";
import { blockAtOrBefore, getEventsChunked, IDENTITY_REGISTRY_ABI, RECEIPT_REGISTRY_ABI } from "@chainpe/core";
import { chainTiming } from "@chainpe/node-kit";
import {
  auditExport, collectCard, collectMandateExport, type AccountabilityCard, type CosignApproval, type VerifyResult,
  buildRows, countersOf, labelOf, paymentVerifier, RpcPool, toReceipt, verifyReceiptRetrying, emptyHskIndex, indexHsk, indexPaymentChain, mergeRefusals, reconcile, reputationOf, reservationRecords, summarizeHsp, watchedPayers,
  type AttackEvidence, type CosignerRefusal, type LedgerNetwork, type PaymentChainIndex,
} from "@chainpe/ledger";
import { newGenerationId, readSnapshotStore, writeFileAtomic, writeSnapshotGeneration } from "@chainpe/ledger/node";
import { readDisputeReasons } from "@chainpe/buyer";
import { ENV_FILE, ROOT, rehearsal } from "./lib/profile.js";
import { hspSnapshotFile, paths, profileName } from "./lib/stack.js";
import { buildLedgerNetwork } from "./lib/ledger-net.js";

const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const LOOP_S = arg("--loop") ? Number(arg("--loop")) : undefined;
const CONFIG_ONLY = process.argv.includes("--config-only");

export function webDataDir(net: LedgerNetwork): string {
  // VPS: LEDGER_OUT_DIR=/var/lib/chainpe/web/data (next to the served static build); default: the web app's public/data
  return join(process.env.LEDGER_OUT_DIR || join(ROOT, "apps/web/public/data"), net.name);
}

interface State {
  pay: Record<string, { next: string; start: string; payers?: string[]; transfers: unknown[]; used: unknown[]; canceled: unknown[] }>;
  txFrom: Record<string, Address>;
}
const big = (_k: string, v: unknown) => (typeof v === "bigint" ? `${v}n` : v);
const unbig = (_k: string, v: unknown) => (typeof v === "string" && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v);

export async function runCron(): Promise<{ dir: string; counters: unknown }> {
  const net = buildLedgerNetwork();
  const dir = webDataDir(net);
  mkdirSync(dir, { recursive: true });
  // ADR-012 B4: network.json is pinned into the web build by hash — rewrite it only when the configuration really changed
  const netFile = join(dir, "network.json");
  const strip = (n: LedgerNetwork) => JSON.stringify({ ...n, generatedAt: "" });
  const prevNet = existsSync(netFile) ? (JSON.parse(readFileSync(netFile, "utf8")) as LedgerNetwork) : undefined;
  // G7: a fresh clone has no env file, so no role addresses (they derive from keys) — keep the committed network.json
  // instead of overwriting it with empty payers/guardians (the published snapshot needs them to label its rows)
  const envFile = rehearsal() ? join(ROOT, ".data/rehearsal/env") : ENV_FILE;
  if (prevNet && !existsSync(envFile)) console.log(`ledger:cron: no ${rehearsal() ? ".data/rehearsal/env" : ".env"} — keeping the committed ${net.name}/network.json`);
  else if (!prevNet || strip(prevNet) !== strip(net)) writeFileAtomic(netFile, JSON.stringify(net, null, 1));
  if (CONFIG_ONLY) return { dir, counters: null };

  const client = (rpc: string) => createPublicClient({ transport: http(rpc, { timeout: 15_000 }) }) as PublicClient;
  const hsk = client(net.hsk.rpcs[0]!);
  // ADR-012 D5: the cron is the record of truth — scan only to the confirmed depth of the shared table (reorg-safe cursor)
  const depth = (id: number) => (rehearsal() ? 1 : chainTiming(id).confirmations);
  const ix = await indexHsk(hsk, { mandates: net.hsk.mandates, receipts: net.hsk.receipts, index: emptyHskIndex(BigInt(net.hsk.fromBlock)), confirmations: depth(net.hsk.chainId) });
  const hskHead = ix.next - 1n;
  const now = (await hsk.getBlock({ blockNumber: hskHead })).timestamp;

  const stateFile = join(paths().shared, "ledger-state.json");
  const st: State = existsSync(stateFile) ? (JSON.parse(readFileSync(stateFile, "utf8"), unbig) as State) : { pay: {}, txFrom: {} };
  const chains = [...net.paymentChains.map((c) => ({ chainId: c.chainId, token: c.token, rpc: c.rpcs[0]!, maxRange: c.maxRange })), ...(net.hsk.directToken ? [{ chainId: net.hsk.chainId, token: net.hsk.directToken, rpc: net.hsk.rpcs[0]!, maxRange: 5000 }] : [])];
  const pays: PaymentChainIndex[] = [];
  const heads: Record<string, string> = { [String(net.hsk.chainId)]: hskHead.toString() };
  for (const c of chains) {
    const pub = client(c.rpc);
    const payers = watchedPayers(ix, net.guardians, c.chainId, net.payers.map((x) => x.address), net.principals);
    const key = `${c.chainId}:${c.token.toLowerCase()}`;
    const prev = st.pay[key] ? { ...st.pay[key]!, start: st.pay[key]!.start ?? st.pay[key]!.next } : undefined; // pre-ADR-012 state had no `start`
    let from: bigint;
    if (prev) from = BigInt(prev.next);
    else if (rehearsal() || c.chainId === net.hsk.chainId) from = c.chainId === net.hsk.chainId ? BigInt(net.hsk.fromBlock) : 0n;
    else {
      // first run on a public payment chain: start 1 h before the first mandate (Base Sepolia getLogs ≤ 200 blocks)
      const first = [...ix.mandates.values()][0];
      const t0 = first ? (await hsk.getBlock({ blockHash: (await hsk.getTransactionReceipt({ hash: first.registerTx })).blockHash })).timestamp : now;
      from = await blockAtOrBefore(pub, t0 - 3600n);
    }
    // ADR-012 D1: a payer that joined the watched set since the last run gets its history (from the first scanned block
    // up to the shared cursor) scanned once, so nothing it did before its mandate was indexed is missed
    const known = new Set((prev?.payers ?? []).map((a) => a.toLowerCase()));
    const fresh = prev ? payers.filter((a) => !known.has(a.toLowerCase())) : [];
    let base = prev ? { chainId: c.chainId, token: c.token, transfers: prev.transfers as never, used: prev.used as never, canceled: prev.canceled as never, next: from } : undefined;
    if (prev && fresh.length && BigInt(prev.start) < from) {
      const back = await indexPaymentChain(pub, { chainId: c.chainId, token: c.token, payers: fresh, fromBlock: BigInt(prev.start), toBlock: from - 1n, maxRange: c.maxRange, seenAtMs: 0, confirmations: depth(c.chainId) });
      base = { ...base!, transfers: [...base!.transfers, ...back.transfers] as never, used: [...base!.used, ...back.used] as never, canceled: [...base!.canceled, ...back.canceled] as never };
    }
    const p = await indexPaymentChain(pub, {
      chainId: c.chainId, token: c.token, payers, fromBlock: from, maxRange: c.maxRange, seenAtMs: Date.now(), confirmations: depth(c.chainId), ...(base ? { prev: base } : {}),
      // ADR-013 Part A review (MED): the direct-token scan on HSK stops at the registry index's head (the as-of block), so a
      // direct payment whose reserve landed after it is never reconciled against an index that cannot contain it
      ...(c.chainId === net.hsk.chainId ? { toBlock: hskHead } : {}),
    });
    st.pay[key] = { next: p.next.toString(), start: prev?.start ?? from.toString(), payers: payers.map((a) => a.toLowerCase()), transfers: p.transfers, used: p.used, canceled: p.canceled };
    // the HSK head stays the registry index's (the export's as-of block — ADR-014 D2); the direct-token scan must not move it
    if (c.chainId !== net.hsk.chainId) heads[String(c.chainId)] = (p.next - 1n).toString();
    pays.push(p);
    // who sent each settled payment tx (ADR-011 D7: a mock relayer ⇒ HSP mock)
    for (const r of ix.reservations.values()) {
      if (r.status !== "Settled" || !r.paymentTxHash || st.txFrom[r.paymentTxHash.toLowerCase()]) continue;
      const m = ix.mandates.get(r.mandateId.toLowerCase());
      if (m?.paymentChainId !== c.chainId) continue;
      const tx = await pub.getTransaction({ hash: r.paymentTxHash }).catch(() => undefined);
      if (tx) st.txFrom[r.paymentTxHash.toLowerCase()] = getAddress(tx.from);
    }
  }
  writeFileSync(stateFile, JSON.stringify(st, big));

  // HSP status snapshot store (the Guardian's), refusals (co-signer feed, optional), attacks (e2e evidence)
  // ADR-012 C1: the path the stack configures (HSP_SNAPSHOT_FILE) + the Guardian's earlier default (next to its DB)
  // + the OKX Guardian's own stores (e2e/okx.ts runs it with its own HSP_SNAPSHOT_FILE; labels stay downgrade-only)
  const hspRecords = [hspSnapshotFile(), join(paths().g, "db", "hsp-snapshots.jsonl"), join(paths().g, "okx", "hsp-snapshots-cli.jsonl"), join(paths().g, "okx", "hsp-snapshots.jsonl")].filter((f, i, a) => a.indexOf(f) === i).flatMap((f) => readSnapshotStore(f));
  const hsp = summarizeHsp(hspRecords);
  let refusals: CosignerRefusal[] = [];
  if (net.cosignerRefusalsUrl) {
    try {
      const r = await fetch(net.cosignerRefusalsUrl, { signal: AbortSignal.timeout(3000) });
      const j = (await r.json()) as { refusals?: CosignerRefusal[] } | CosignerRefusal[];
      refusals = Array.isArray(j) ? j : (j.refusals ?? []);
    } catch {
      /* co-signer not running: keep the last generation's feed? no — an honest empty feed with a note */
    }
  }
  const attacksFile = join(paths().shared, "attacks.jsonl");
  const attacks = existsSync(attacksFile) ? readFileSync(attacksFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as AttackEvidence) : [];

  const findings = pays.flatMap((p) => reconcile({
    transfers: p.transfers, usedAuthorizations: p.used, canceledAuthorizations: p.canceled, payers: watchedPayers(ix, net.guardians, p.chainId, net.payers.map((x) => x.address), net.principals),
    reservations: reservationRecords(ix, net.guardians, net.principals).filter((r) => r.paymentChainId === p.chainId), now, hskChainId: net.hsk.chainId,
  }));
  // STALE / released checks are per reservation — keep one copy each (reconcile runs per chain)
  const txFrom = new Map(Object.entries(st.txFrom));
  const pools = new Map(net.paymentChains.map((c) => [c.chainId, new RpcPool(c.chainId, c.rpcs)]));
  const registered = (await getEventsChunked(hsk, { address: net.hsk.identity, abi: IDENTITY_REGISTRY_ABI as never, eventName: "Registered", fromBlock: BigInt(net.hsk.fromBlock) })).map((l) => String((l.args as { agentId: bigint }).agentId));
  // ADR-012: the cron runs the same 5 verification steps as the browser, so the snapshot's labels and counters only count
  // verified rows (the browser still re-verifies; a snapshot row is never trusted as verified)
  const rows0 = buildRows(net, ix, hsp, { paymentTxFrom: txFrom });
  const tokens = [...net.paymentChains.map((c) => c.token), ...(net.hsk.directToken ? [net.hsk.directToken] : [])];
  const vctx = { hskChainId: net.hsk.chainId, receiptRegistry: net.hsk.receipts, mandateRegistry: net.hsk.mandates, identityRegistry: net.hsk.identity, hsk: new RpcPool(net.hsk.chainId, net.hsk.rpcs), payment: (id: number) => pools.get(id), expect: { guardians: net.guardians, tokens } };
  const rows = [];
  const verifiedBy = new Map<string, VerifyResult>(); // Phase 5: the Card / export reuse this run's 5-step results
  for (const r of rows0) {
    if (!r.receiptHash || !r.anchorTx) {
      rows.push(r);
      continue;
    }
    try {
      const [raw] = (await hsk.readContract({ address: net.hsk.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [r.receiptHash] })) as unknown as readonly [Record<string, unknown>];
      const v = await verifyReceiptRetrying(vctx, { receiptHash: r.receiptHash, receipt: toReceipt(raw), anchorTx: r.anchorTx }, { retries: 2, baseMs: 1_000 }); // ADR-025
      verifiedBy.set(r.receiptHash.toLowerCase(), v);
      const l = labelOf({ network: net.name, rail: r.rail, ...(r.hsp ? { hsp: r.hsp } : {}), ...(v.facts.paymentTxFrom ? { paymentTxFrom: v.facts.paymentTxFrom } : {}), mockRelayers: net.mockRelayers, ...(v.facts.hspStatus !== undefined && v.facts.cartHash && v.facts.paymentHash ? { anchored: { hspStatus: v.facts.hspStatus, cartHash: v.facts.cartHash, paymentHash: v.facts.paymentHash } } : {}), verified: v.ok });
      rows.push({ ...r, label: l.label, countsAs: l.countsAs, verified: v.ok, ...(v.facts.paymentTxFrom ? { paymentTxFrom: v.facts.paymentTxFrom } : {}) });
    } catch {
      rows.push(r);
    }
  }
  const reputation: Record<string, unknown> = {};
  const payVerifier = paymentVerifier({ hskChainId: net.hsk.chainId, mandateRegistry: net.hsk.mandates, hsk: new RpcPool(net.hsk.chainId, net.hsk.rpcs), payment: (id) => pools.get(id) });
  for (const id of registered) {
    try {
      const wallet = (await hsk.readContract({ address: net.hsk.identity, abi: IDENTITY_REGISTRY_ABI, functionName: "getAgentWallet", args: [BigInt(id)] })) as Address;
      reputation[id] = await reputationOf(hsk, {
        identity: net.hsk.identity, reputation: net.hsk.reputation, receipts: net.hsk.receipts, mandates: net.hsk.mandates, fromBlock: BigInt(net.hsk.fromBlock),
        // ADR-012 R1: only our Guardian's (and our principals') receipts, and only with a verified payment, back a review
        trustedGuardians: net.guardians, ...(net.principals?.length ? { trustedPrincipals: net.principals } : {}), verifyPayment: payVerifier,
      }, BigInt(id), wallet);
    } catch (e) {
      reputation[id] = { error: (e as Error).message.split("\n")[0] };
    }
  }
  const chainName = (id: number) => net.paymentChains.find((c) => c.chainId === id)?.name ?? (id === net.hsk.chainId ? net.label : `chain ${id}`);
  // P1-2: the open-registry log, public-safe (no keys; addresses, ids, tx hashes, labels) — /proof counts from it
  // ADR-019 a-minor: refusals (attacker-chosen) and in-progress rows are never published — bound / unbound only
  const registry = readRegistrations().filter((r): r is typeof r & { status: "unbound" | "bound" } => r.status === "unbound" || r.status === "bound").map((r) => ({ at: r.at, network: r.network, status: r.status, agentWallet: r.agentWallet, ...(r.agentId ? { agentId: r.agentId } : {}), ...(r.name ? { name: r.name.slice(0, 80) } : {}), ...(r.registerTx ? { registerTx: r.registerTx } : {}), ...(r.bindTx ? { bindTx: r.bindTx } : {}), ...(r.selfTest ? { selfTest: true } : {}) }));
  const counters = countersOf({ rows, findings, refusals, attacks, registry, ourAddresses: net.ourAddresses ?? [], chainName });
  const modes = new Set(hspRecords.map((r) => r.mode));
  const mode = modes.size > 1 ? "mixed" : modes.has("live") ? "live" : "mock";

  // ---- Phase 5: co-signer approval feed (ADR-014 D1), dispute reasons (D3), Accountability Cards, audit exports (D2)
  let approvals: CosignApproval[] = [];
  if (net.cosignerRefusalsUrl) {
    try {
      const r = await fetch(net.cosignerRefusalsUrl.replace(/\/v1\/refusals$/, "/v1/approvals?limit=500"), { signal: AbortSignal.timeout(3000) });
      approvals = ((await r.json()) as { approvals?: CosignApproval[] }).approvals ?? [];
    } catch {
      /* co-signer not reachable: rulesPassed stays "unknown" on the Cards */
    }
  }
  const onchainReason = new Map([...ix.anchors.values()].filter((a) => a.disputed && a.reasonHash).map((a) => [a.receiptHash.toLowerCase(), a.reasonHash!.toLowerCase()]));
  const disputes = readDisputeReasons(join(paths().shared, "disputes")).filter((d) => onchainReason.get(d.receiptHash.toLowerCase()) === d.reasonHash.toLowerCase());
  const generationId = newGenerationId();
  const ctx = { client: hsk, net, ix, hsp, paymentTxFrom: txFrom, verify: async (r: { receiptHash?: string }) => (r.receiptHash ? verifiedBy.get(r.receiptHash.toLowerCase()) : undefined) };
  const cards: Record<string, AccountabilityCard> = {};
  for (const r of rows) {
    if (!r.receiptHash) continue;
    try {
      cards[r.receiptHash.toLowerCase()] = (await collectCard({ ...ctx, approvals, ...(net.cosignerScope ? { cosignerScope: net.cosignerScope } : {}), ...(net.payers.find((x) => x.mode === "mpc") ? { cosigner: net.payers.find((x) => x.mode === "mpc")!.address } : {}) }, r.receiptHash)).card;
    } catch (e) {
      console.error(`card ${r.receiptHash}: ${(e as Error).message.split("\n")[0]}`);
    }
  }
  const paymentBlocks = Object.fromEntries(Object.entries(heads).filter(([k]) => k !== String(net.hsk.chainId)));
  const exports = [];
  for (const mid of new Set(rows.filter((r) => r.receiptHash).map((r) => r.mandateId.toLowerCase()))) {
    try {
      const inp = await collectMandateExport(ctx, { mandateId: mid as `0x${string}`, asOf: { hskBlock: hskHead, paymentBlocks }, generationId });
      const e = auditExport(inp);
      exports.push({ mandateId: mid, json: e.json, csv: e.csv, jsonSha256: e.jsonSha256, csvSha256: e.csvSha256, fileBase: e.fileBase, rows: inp.rows.length });
    } catch (e) {
      console.error(`export ${mid}: ${(e as Error).message.split("\n")[0]}`);
    }
  }
  const latest = writeSnapshotGeneration(dir, {
    network: net.name, headBlocks: heads, generatedAt: new Date().toISOString(), mode,
    labels: [net.label, ...(mode !== "live" ? ["HSP mock rows are labelled and never counted as HSP payments"] : [])],
  }, {
    payments: rows, findings: findings.filter((f) => f.kind !== "OK"), refusals: mergeRefusals(refusals, ix), reputation, counters, attacks,
    hsp: [...hsp.values()],
    cards, approvals, disputes, registry,
  }, { generationId, exports });
  return { dir, counters: { ...counters, generationId: latest.generationId, mode, cards: Object.keys(cards).length, exports: exports.length, approvals: approvals.length, disputes: disputes.length } };
}

async function main(): Promise<void> {
  for (;;) {
    const t = Date.now();
    try {
      const r = await runCron();
      console.log(`ledger:cron (${profileName()}) → ${r.dir} ${r.counters ? JSON.stringify(r.counters) : "(network.json only)"} · ${Date.now() - t} ms`);
    } catch (e) {
      console.error(`ledger:cron failed: ${(e as Error).message.split("\n").slice(0, 6).join(" | ")}`);
      if (!LOOP_S) process.exit(1);
    }
    if (!LOOP_S) return;
    await new Promise((r) => setTimeout(r, LOOP_S * 1000));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) void main();


