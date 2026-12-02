/**
 * Phase 7 A2 — the final evidence batch (ROADMAP §4) as data: PURE plan logic for `npm run evidence:batch`
 * (scripts/evidence-batch.ts). No I/O here — unit-tested in scripts/test/evidence-plan.test.ts.
 *
 *   loadPlan / validatePlan   ops/phase7/evidence-plan.json → a checked plan (unknown kinds, mandates, tiers refused)
 *   expandPlan                tier + scale → the ordered list of UNITS (`<item>#<n>`); every item with count ≥ 1 keeps
 *                             ≥ 1 unit under --scale, so a scaled run still covers every §4 item
 *   countEvidence             journal rows → the §4 counters (HSP payments by network / seller, direct, reviews per seller,
 *                             disputes, attacks, refusals, rogue, /try, approvals, cancels, outside sellers) — HSP MOCK
 *                             rows are counted SEPARATELY and never as HSP payments (honesty rule)
 *   requirementGaps           counters vs the plan's requirements → what is still missing
 *   budget                    units × measured gas per (kind, role) × base fee × headroom → HSK per role
 */

export type Tier = "minimum" | "target" | "reduced" | "lean";
export const TIERS: readonly Tier[] = ["minimum", "target", "reduced", "lean"];
export type ItemKind = "hsp" | "direct" | "outside" | "script";
export const KINDS: readonly ItemKind[] = ["hsp", "direct", "outside", "script"];

export interface PlanMandate { id: string; rail: "hsp" | "direct"; chain: number | "hsk"; payees: "hsp-sellers" | "outside" | "direct-seller"; budgetUsdc: string; maxPerPaymentUsdc: string; thresholdUsdc: string }
export interface PlanItem {
  id: string;
  kind: ItemKind;
  count: Record<Tier, number>;
  mandate?: string;
  seller?: string;
  /** how many of this item's units leave an ERC-8004 review (feedback) after the receipt */
  reviews?: Record<Tier, number>;
  approval?: boolean;
  cancel?: boolean;
  dispute?: boolean;
  gate?: boolean;
  script?: string;
  proves?: { refusals?: number; attack?: string; rogue?: number; try?: number; /** an on-chain release of a never-signed reservation */ release?: number };
  needsSigner?: "mpc";
  fallbackItem?: string;
  about?: string;
}
export interface Requirements {
  hspPayments: number; hspNetworks: number[]; sellers: string[]; outsideSellers: number; aboveThreshold: number; cancelRelease: number;
  directPayments: number; disputes: number; reviewsPerSeller: number; attacks: string[]; refusals: number; rogueViolations: number; tryRuns: number;
}
export interface Plan {
  schema: 1;
  requirements: Requirements;
  tiers: Record<Tier, {
    about: string;
    judgeTryHeadroom: number;
    drops?: string;
    /** live-HSP payments reserved in the budget only (D4) */
    liveHspReserve?: number;
    /** budget multipliers (default ×1.5 every role, ×2 the deployer). ADR-027: the lean tier funds ×1.0 + an explicit margin.
     *  ADR-031: an optional per-role override for the Guardian HSK writer */
    headroom?: Headroom;
    /** this tier's own §4 targets (ADR-027): merged over `requirements`, so the report's gaps match what the tier plans */
    requirements?: Partial<Requirements>;
  }>;
  mandates: PlanMandate[];
  items: PlanItem[];
}

const USDC = /^\d+(\.\d{1,6})?$/;
const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;

/** Throws on anything the executor could misread: the plan is data, so it is checked like untrusted input. */
export function validatePlan(raw: unknown): Plan {
  const p = raw as Plan;
  const bad = (m: string): never => {
    throw new Error(`evidence plan: ${m}`);
  };
  if (!p || p.schema !== 1) bad("schema must be 1");
  for (const t of TIERS) if (!p.tiers?.[t] || !Number.isInteger(p.tiers[t].judgeTryHeadroom) || p.tiers[t].judgeTryHeadroom < 0) bad(`tier ${t} missing or bad judgeTryHeadroom`);
  for (const t of TIERS) {
    const h = p.tiers[t].headroom;
    const inRange = (x: number | undefined) => x === undefined || (x >= 1 && x <= 3);
    if (h && !(h.all >= 1 && h.all <= 3 && h.deployer >= 1 && h.deployer <= 3 && inRange(h.guardianHskWriter))) bad(`tier ${t}: headroom multipliers must be within 1…3`);
    for (const k of Object.keys(p.tiers[t].requirements ?? {})) if (!(k in (p.requirements ?? {}))) bad(`tier ${t}: unknown requirement ${k}`);
  }
  const mids = new Set<string>();
  for (const m of p.mandates ?? []) {
    if (!ID.test(m.id) || mids.has(m.id)) bad(`mandate id ${m.id} invalid or duplicated`);
    mids.add(m.id);
    if (m.rail !== "hsp" && m.rail !== "direct") bad(`mandate ${m.id}: rail`);
    if (m.rail === "hsp" && ![84532, 11155111].includes(m.chain as number)) bad(`mandate ${m.id}: HSP chain must be 84532 or 11155111`);
    if (m.rail === "direct" && m.chain !== "hsk") bad(`mandate ${m.id}: the direct rail pays on the HSK chain ("hsk")`);
    for (const k of ["budgetUsdc", "maxPerPaymentUsdc", "thresholdUsdc"] as const) if (!USDC.test(m[k])) bad(`mandate ${m.id}: ${k} must be a decimal USDC amount`);
    if (Number(m.maxPerPaymentUsdc) > 1) bad(`mandate ${m.id}: maxPerPaymentUsdc above the 1 USDC per-payment cap`);
    // MandateRegistry.register reverts InvalidMandate() when maxPerPayment > budget (found by the rehearsal batch)
    if (Number(m.maxPerPaymentUsdc) > Number(m.budgetUsdc)) bad(`mandate ${m.id}: maxPerPaymentUsdc above budgetUsdc (the contract refuses it)`);
  }
  const ids = new Set<string>();
  for (const it of p.items ?? []) {
    if (!ID.test(it.id) || ids.has(it.id)) bad(`item id ${it.id} invalid or duplicated`);
    ids.add(it.id);
    if (!KINDS.includes(it.kind)) bad(`item ${it.id}: unknown kind ${String(it.kind)}`);
    for (const t of TIERS) {
      const n = it.count?.[t];
      if (!Number.isInteger(n) || n! < 0 || n! > 50) bad(`item ${it.id}: count.${t} must be an integer 0…50`);
      const r = it.reviews?.[t] ?? 0;
      if (!Number.isInteger(r) || r < 0 || r > n!) bad(`item ${it.id}: reviews.${t} must be 0…count`);
    }
    if (it.kind === "script") {
      if (!it.script || !/^e2e\/[a-z0-9/_-]+\.ts$/.test(it.script)) bad(`item ${it.id}: script must be an e2e/*.ts path`);
      if (!it.proves) bad(`item ${it.id}: script items say what they prove`);
    } else {
      if (!it.mandate || !mids.has(it.mandate)) bad(`item ${it.id}: unknown mandate ${String(it.mandate)}`);
      const m = p.mandates.find((x) => x.id === it.mandate)!;
      if (it.kind === "hsp" && (m.rail !== "hsp" || !it.seller || !p.requirements.sellers.includes(it.seller))) bad(`item ${it.id}: an hsp item needs an HSP mandate and one of the 3 sellers`);
      if (it.kind === "direct" && (m.rail !== "direct" || !it.seller || !p.requirements.sellers.includes(it.seller))) bad(`item ${it.id}: a direct item needs a direct mandate and one of the 3 sellers`);
      if (it.kind === "outside" && m.payees !== "outside") bad(`item ${it.id}: an outside item needs the outside mandate`);
      if (it.approval && Number(m.thresholdUsdc) >= 0.2) bad(`item ${it.id}: an approval item needs a mandate threshold below the cheapest price (0.20)`);
    }
    if (it.fallbackItem && !p.items.some((x) => x.id === it.fallbackItem)) bad(`item ${it.id}: unknown fallbackItem`);
  }
  return p;
}

export interface Unit { unit: string; item: PlanItem; n: number; review: boolean }

/**
 * The ordered units of a tier. `scale` (0 < scale ≤ 1) multiplies every count, rounding UP, so an item present in the
 * tier keeps ≥ 1 unit (a scaled run still touches every §4 item); reviews scale the same way and stay ≤ the count.
 */
export function expandPlan(p: Plan, tier: Tier, scale = 1): Unit[] {
  if (!(scale > 0 && scale <= 1)) throw new Error("--scale must be in (0, 1]");
  const out: Unit[] = [];
  for (const it of p.items) {
    const full = it.count[tier];
    if (!full) continue;
    const n = Math.max(1, Math.ceil(full * scale));
    const r = Math.min(n, it.reviews?.[tier] ? Math.max(1, Math.ceil(it.reviews[tier] * scale)) : 0);
    for (let i = 1; i <= n; i++) out.push({ unit: `${it.id}#${i}`, item: it, n: i, review: i <= r });
  }
  return out;
}

// ------------------------------------------------------------------ the journal and the §4 counters
export type Label = "HSP live" | "HSP mock" | "direct HSK rail (not HSP)" | "HSK (no payment)" | "rogue demo (single-key, no reservation)";
export interface JournalTx { chainId: number; tx: string; purpose: string }
export interface JournalRow {
  unit: string;
  item: string;
  kind: ItemKind;
  status: "done" | "failed" | "skipped";
  at: string;
  startedAt?: string;
  profile: string;
  tier: Tier;
  label?: Label;
  signer?: string;
  paymentChainId?: number;
  seller?: string;
  sellerAgentId?: string;
  outside?: boolean;
  receiptHash?: string;
  checkoutHash?: string;
  mandateId?: string;
  reviewed?: boolean;
  disputed?: boolean;
  approval?: boolean;
  cancelled?: boolean;
  proves?: PlanItem["proves"];
  txs?: JournalTx[];
  /** gas per `role@chainId` (gasUsed, from the receipts of the txs our TxSenders sent during the unit) */
  gas?: Record<string, string>;
  error?: string;
  note?: string;
  /** a skip that a later run retries (the running stack lacked the network / the sandbox) */
  retry?: boolean;
  /** ADR-036: the owner dropped this unit to fit the current balances (a non-retry skip whose PLANNED cost leaves the floor) */
  dropped?: string;
}

/** Latest row per unit wins (a failed unit that later succeeds counts once). */
export function latestByUnit(rows: JournalRow[]): Map<string, JournalRow> {
  const m = new Map<string, JournalRow>();
  for (const r of rows) m.set(r.unit, r);
  return m;
}

export interface Counters {
  hsp: number;
  hspMock: number;
  hspByNetwork: Record<string, number>;
  hspBySeller: Record<string, number>;
  outside: number;
  /** above-threshold payments approved by the principal: HSP live / direct rail (shown apart) */
  aboveThreshold: number;
  aboveThresholdDirect: number;
  /** HSP-live 30043 cancel + release */
  cancelRelease: number;
  /** on-chain releases of never-signed reservations (the refusal script) — a release, never a payment */
  releases: number;
  direct: number;
  disputes: number;
  reviewsBySeller: Record<string, number>;
  attacks: string[];
  refusals: number;
  rogue: number;
  tryRuns: number;
}

/**
 * §4 counters from the journal. HONESTY: a payment counts as an HSP payment only with label "HSP live"; "HSP mock" rows
 * are counted in `hspMock` (shown, never added to `hsp`). Reviews count per seller and only on a receipted payment.
 */
export function countEvidence(rows: JournalRow[]): Counters {
  const c: Counters = { hsp: 0, hspMock: 0, hspByNetwork: {}, hspBySeller: {}, outside: 0, aboveThreshold: 0, aboveThresholdDirect: 0, cancelRelease: 0, releases: 0, direct: 0, disputes: 0, reviewsBySeller: {}, attacks: [], refusals: 0, rogue: 0, tryRuns: 0 };
  const inc = (o: Record<string, number>, k: string) => (o[k] = (o[k] ?? 0) + 1);
  for (const r of latestByUnit(rows).values()) {
    if (r.status !== "done") continue;
    if (r.kind === "hsp" || r.kind === "outside") {
      if (!r.receiptHash) continue;
      if (r.label === "HSP live") {
        c.hsp++;
        inc(c.hspByNetwork, String(r.paymentChainId));
        if (r.seller) inc(c.hspBySeller, r.seller);
        if (r.outside) c.outside++;
        if (r.approval) c.aboveThreshold++;
        if (r.cancelled) c.cancelRelease++;
      } else if (r.label === "HSP mock") c.hspMock++;
    }
    if (r.kind === "direct" && r.receiptHash && r.label === "direct HSK rail (not HSP)") {
      c.direct++;
      if (r.approval) c.aboveThresholdDirect++;
    }
    if (r.reviewed && r.receiptHash && r.seller && !r.outside) inc(c.reviewsBySeller, r.seller);
    if (r.disputed) c.disputes++;
    if (r.kind === "script" && r.proves) {
      if (r.proves.attack && !c.attacks.includes(r.proves.attack)) c.attacks.push(r.proves.attack);
      c.refusals += r.proves.refusals ?? 0;
      c.rogue += r.proves.rogue ?? 0;
      c.tryRuns += r.proves.try ?? 0;
      c.releases += r.proves.release ?? 0;
    }
  }
  c.attacks.sort();
  return c;
}

/**
 * What ROADMAP §4 still misses. `mockVariants`: under the HSP MOCK, the approval / cancel / per-network variants are
 * reported from the mock rows as "exercised (mock)" — still never as HSP payments.
 */
export function requirementGaps(req: Requirements, c: Counters, journal: JournalRow[] = []): string[] {
  const gaps: string[] = [];
  if (c.hsp < req.hspPayments) gaps.push(`HSP payments ${c.hsp}/${req.hspPayments} (HSP live only; ${c.hspMock} HSP mock rows are never counted)`);
  for (const n of req.hspNetworks) if (!c.hspByNetwork[String(n)]) gaps.push(`no HSP payment on ${n}`);
  for (const s of req.sellers) if (!c.hspBySeller[s]) gaps.push(`no HSP payment to ${s}`);
  if (c.outside < req.outsideSellers) gaps.push(`outside-seller HSP payments ${c.outside}/${req.outsideSellers}`);
  if (c.aboveThreshold < req.aboveThreshold) gaps.push(`above-threshold HSP payments ${c.aboveThreshold}/${req.aboveThreshold}${c.aboveThresholdDirect ? ` (the approval flow ran ${c.aboveThresholdDirect}× on the direct rail)` : ""}`);
  if (c.cancelRelease < req.cancelRelease) gaps.push(`HSP cancel/release ${c.cancelRelease}/${req.cancelRelease}${c.releases ? ` (${c.releases} on-chain release(s) of never-signed reservations — not an HSP cancel)` : ""}`);
  if (c.direct < req.directPayments) gaps.push(`direct payments ${c.direct}/${req.directPayments}`);
  if (c.disputes < req.disputes) gaps.push(`disputes ${c.disputes}/${req.disputes}`);
  for (const s of req.sellers) if ((c.reviewsBySeller[s] ?? 0) < req.reviewsPerSeller) gaps.push(`reviews for ${s} ${c.reviewsBySeller[s] ?? 0}/${req.reviewsPerSeller}`);
  for (const a of req.attacks) if (!c.attacks.includes(a)) gaps.push(`attack ${a} not run`);
  if (c.refusals < req.refusals) gaps.push(`co-signer refusals ${c.refusals}/${req.refusals}`);
  if (c.rogue < req.rogueViolations) gaps.push(`rogue violations ${c.rogue}/${req.rogueViolations}`);
  if (c.tryRuns < req.tryRuns) gaps.push(`/try runs ${c.tryRuns}/${req.tryRuns}`);
  void journal;
  return gaps;
}

// ------------------------------------------------------------------ budget
/** Measured gas per unit kind and paying role on the HSK chain (`ops/phase7/gas-table.json`). */
export interface GasTable {
  source: string;
  /** e.g. "hsp" → { guardianHskWriter: 958061 }, "hsp+review" → { …, agent: 140000 } */
  perUnit: Record<string, Record<string, number>>;
  /** one-off setup steps (deploy, sellers, mandates, sandbox mandate, outside registration) per role */
  setup: Record<string, Record<string, number>>;
}

/** The gas-table key of a unit: kind + its variants (each variant is measured separately). */
export function costKey(u: { item: PlanItem; review: boolean }): string {
  const it = u.item;
  if (it.kind === "script") return `script:${it.id}`;
  return [it.kind, it.approval ? "approval" : "", it.cancel ? "cancel" : "", it.dispute ? "dispute" : "", u.review ? "review" : ""].filter(Boolean).join("+");
}

/** The tier's budget multipliers: ×1.5 every role and ×2 the deployer unless the tier sets its own (ADR-027). */
export interface Headroom { all: number; deployer: number; guardianHskWriter?: number }
export function headroomOf(p: Plan, tier: Tier): Headroom {
  return p.tiers[tier].headroom ?? { all: 1.5, deployer: 2 };
}
/** The multiplier one role's budget row uses: the deployer's, the writer's override (ADR-031), else `all`. */
export function headroomFor(h: Headroom, role: string): number {
  if (role === "deployer") return h.deployer;
  if (role === "guardianHskWriter" && h.guardianHskWriter !== undefined) return h.guardianHskWriter;
  return h.all;
}

/** The §4 targets a tier is measured against: the plan's requirements with the tier's own overrides (ADR-027). */
export function tierRequirements(p: Plan, tier: Tier): Requirements {
  return { ...p.requirements, ...(p.tiers[tier].requirements ?? {}) };
}

export interface BudgetRow { role: string; gas: bigint; hsk: bigint; withHeadroom: bigint }
export interface Budget { tier: Tier; baseFeeWei: bigint; rows: BudgetRow[]; total: bigint; totalWithHeadroom: bigint; unmeasured: string[] }

/**
 * HSK per role for a tier: Σ units' measured gas + the setup steps (+ judges' /try headroom) × base fee, then headroom
 * (×1.5 for every role, ×2 for the deployer — the §3A A2 rule). Unmeasured keys are listed, never guessed as zero
 * silently. `setupKeys` picks the one-off steps that apply (e.g. mandates the tier uses).
 */
export function budget(p: { plan: Plan; tier: Tier; units: Unit[]; gas: GasTable; baseFeeWei: bigint; setupKeys: string[] }): Budget {
  const per = new Map<string, bigint>();
  const unmeasured = new Set<string>();
  const add = (row: Record<string, number> | undefined, key: string, times = 1n) => {
    if (!row) return void unmeasured.add(key);
    for (const [role, g] of Object.entries(row)) per.set(role, (per.get(role) ?? 0n) + BigInt(g) * times);
  };
  for (const u of p.units) add(p.gas.perUnit[costKey(u)], costKey(u));
  for (const k of p.setupKeys) add(p.gas.setup[k], `setup:${k}`);
  const head = BigInt(p.plan.tiers[p.tier].judgeTryHeadroom);
  if (head > 0n) add(p.gas.perUnit["script:try"], "script:try", head);
  // D4 (ADR-023): the target tier reserves a live-HSP segment (budget only; it runs only if the allowlist lands)
  const live = BigInt(p.plan.tiers[p.tier].liveHspReserve ?? 0);
  if (live > 0n) add(p.gas.perUnit.hsp, "hsp (live reserve)", live);
  const h = headroomOf(p.plan, p.tier);
  const pct = (x: number) => BigInt(Math.round(x * 100));
  const rows: BudgetRow[] = [...per].map(([role, gas]) => {
    const hsk = gas * p.baseFeeWei;
    return { role, gas, hsk, withHeadroom: (hsk * pct(headroomFor(h, role))) / 100n };
  }).sort((a, b) => a.role.localeCompare(b.role));
  return { tier: p.tier, baseFeeWei: p.baseFeeWei, rows, total: rows.reduce((a, r) => a + r.hsk, 0n), totalWithHeadroom: rows.reduce((a, r) => a + r.withHeadroom, 0n), unmeasured: [...unmeasured].sort() };
}

/** Gas per (costKey, role@chain) averaged over the journal's done units — the measured input of `budget`. */
export function measureGas(rows: JournalRow[], hskChainId: number, unitKey: (r: JournalRow) => string | undefined): Record<string, Record<string, number>> {
  const sum = new Map<string, Map<string, bigint>>();
  const n = new Map<string, number>();
  for (const r of latestByUnit(rows).values()) {
    if (r.status !== "done" || !r.gas) continue;
    const k = unitKey(r);
    if (!k) continue;
    n.set(k, (n.get(k) ?? 0) + 1);
    const m = sum.get(k) ?? new Map<string, bigint>();
    for (const [rc, g] of Object.entries(r.gas)) {
      const [role, chain] = rc.split("@");
      if (Number(chain) !== hskChainId) continue;
      m.set(role!, (m.get(role!) ?? 0n) + BigInt(g));
    }
    sum.set(k, m);
  }
  const out: Record<string, Record<string, number>> = {};
  for (const [k, m] of sum) out[k] = Object.fromEntries([...m].map(([role, g]) => [role, Number(g / BigInt(n.get(k)!))]));
  return out;
}

// ------------------------------------------------------------------ ADR-032: mainnet floors = what is still to do
/** The base fee the mainnet floors were sized at (ADR-019 c-M1 / ADR-027: `--budget --base-fee-gwei 500`). */
export const FLOOR_BASE_FEE_WEI = 500n * 10n ** 9n;

/**
 * ADR-032: the part of a tier's mainnet floors the journal shows is used up, per role (wei, with the tier's headroom): the
 * BUDGETED cost (gas table × FLOOR_BASE_FEE_WEI × headroom) of each unit and each `mandate:<id>` setup row the journal
 * records as `done` for this tier on this profile (latest row per unit). Never the actual spend: subtracting the actual
 * spend from a floor would make `balance ≥ floor − spent` always true. Subtracting the PLANNED cost of FINISHED work keeps
 * the guard: a role that spent more than planned, or lost gas on failed units, still falls below its floor.
 * Failed / skipped units subtract nothing; work the journal does not record (deploy, sellers) neither. A `setup:<key>` row
 * (one-off setup done outside the batch, e.g. the /try sandbox mandate) subtracts `gas.setup[<key>]`; it counts no evidence.
 */
export function doneBudget(p: { plan: Plan; tier: Tier; journal: JournalRow[]; gas: GasTable; profile: string; baseFeeWei?: bigint; setupDone?: string[] }): Map<string, bigint> {
  const fee = p.baseFeeWei ?? FLOOR_BASE_FEE_WEI;
  const gas = new Map<string, bigint>();
  const add = (row: Record<string, number> | undefined) => {
    for (const [role, g] of Object.entries(row ?? {})) gas.set(role, (gas.get(role) ?? 0n) + BigInt(g));
  };
  // ADR-033: one-off setup the deployment manifest shows as done (`deploy`, `sellers`; Nov 30) — part of the deployer's
  // lean floor, never a journal row. Its PLANNED cost counts as done, exactly like a journal unit's.
  for (const k of new Set(p.setupDone ?? [])) add(p.gas.setup[k]);
  for (const r of latestByUnit(p.journal.filter((x) => x.tier === p.tier && x.profile === p.profile)).values()) {
    // ADR-036: an owner-dropped unit (skip, never retried) frees its planned cost exactly like a finished one
    const dropped = r.status === "skipped" && !!r.dropped && !r.retry;
    if (r.status !== "done" && !dropped) continue;
    if (r.unit.startsWith("mandate:")) { add(p.gas.setup[r.unit]); continue; }
    // one-off setup done outside the batch (e.g. `setup:sandboxMandate`, S0-2), journalled by hand with its real tx
    if (r.unit.startsWith("setup:")) { add(p.gas.setup[r.unit.slice("setup:".length)]); continue; }
    const item = p.plan.items.find((x) => x.id === r.item);
    if (item) add(p.gas.perUnit[costKey({ item, review: !!r.reviewed })]);
  }
  const h = headroomOf(p.plan, p.tier);
  const out = new Map<string, bigint>();
  for (const [role, g] of gas) out.set(role, (g * fee * BigInt(Math.round(headroomFor(h, role) * 100))) / 100n);
  return out;
}

/** ADR-032: a role's mainnet floor once `done` of it is used up — never above the frozen floor, never below 0. */
export function remainingFloor(floor: bigint, done: bigint | undefined): bigint {
  const d = done ?? 0n;
  return d >= floor ? 0n : floor - d;
}

// ------------------------------------------------------------------ ADR-033: lean-only floors, the deployer, the ledger
/** ADR-033: the ADR-032 "budget − done" floors apply to HSK mainnet's lean tier ONLY; minimum, testnet, rehearsal: unchanged. */
export function remainingFloorsApply(network: "mainnet" | "testnet" | "rehearsal", tier: Tier): boolean {
  return network === "mainnet" && tier === "lean";
}

/** ADR-033: which one-off setup steps the deployment manifest shows as done (the deployer's planned work, Nov 30). */
export function manifestSetupDone(m: { contracts?: Record<string, unknown>; sellers?: Record<string, unknown> } | undefined, sellers: string[]): string[] {
  if (!m) return [];
  const out: string[] = [];
  if (["IdentityRegistry", "ReputationRegistry", "MandateRegistry", "ReceiptRegistry"].every((k) => m.contracts?.[k])) out.push("deploy");
  if (out.includes("deploy") && sellers.length && sellers.every((s) => m.sellers?.[s])) out.push("sellers");
  return out;
}

/** One role's ADR-032/033 floor, for an honest preflight line: `need = max(0, budget − done)`. */
export interface FloorLine { role: string; budget: bigint; done: bigint; need: bigint }
export function floorLines(floors: Record<string, bigint>, done: Map<string, bigint>): FloorLine[] {
  return Object.entries(floors).map(([role, b]) => ({ role, budget: b, done: done.get(role) ?? 0n, need: remainingFloor(b, done.get(role)) }));
}

/** ADR-025: a tier's batch SESSION starts at its first journal row on this profile (undefined = not started). */
export function batchSessionStart(journal: JournalRow[], tier: Tier, profile: string): number | undefined {
  const t = journal.filter((r) => r.tier === tier && r.profile === profile).map((r) => Date.parse(r.startedAt ?? r.at)).filter(Number.isFinite);
  return t.length ? Math.min(...t) : undefined;
}

/**
 * The HSK gas the session spend ledger records since `since` on `chainId` (latest row per id; void and `fund …` rows
 * excluded) — the number the batch's TIER CAP compares against (`evidence:batch` spentWei), and, per sender, the ACTUAL
 * spend preflight prints next to each planned floor. One function, so the two can never disagree.
 */
export function ledgerGasSince(lines: string[], since: number, chainId: number): { total: bigint; bySender: Map<string, bigint> } {
  const eff = new Map<string, { id: string; kind: string; chainId: number; amount: string; at: string; phase: string; label: string }>();
  for (const l of lines) {
    if (!l.trim()) continue;
    const x = JSON.parse(l) as { id: string; kind: string; chainId: number; amount: string; at: string; phase: string; label: string };
    eff.set(`${x.kind}:${x.id}`, x);
  }
  let total = 0n;
  const bySender = new Map<string, bigint>();
  for (const x of eff.values()) {
    if (x.kind !== "gas" || x.phase === "void" || x.chainId !== chainId || Date.parse(x.at) < since || /^fund /.test(x.label)) continue;
    total += BigInt(x.amount);
    const s = (x.id.split(":")[1] ?? "").toLowerCase();
    bySender.set(s, (bySender.get(s) ?? 0n) + BigInt(x.amount));
  }
  return { total, bySender };
}

/** The tier cap (ADR-025): mainnet = min(50 HSK session cap, the tier's budget with headroom); else none (0). */
export function tierCapWei(isMainnet: boolean, budgetWithHeadroom: bigint | undefined): bigint {
  const cap = isMainnet ? 50n * 10n ** 18n : 0n;
  return isMainnet && budgetWithHeadroom !== undefined && budgetWithHeadroom > 0n && budgetWithHeadroom < cap ? budgetWithHeadroom : cap;
}
export function tierCapReached(isMainnet: boolean, spentWei: bigint, capWei: bigint): boolean {
  return isMainnet && spentWei >= capWei;
}

// ------------------------------------------------------------------ ADR-033: the direct HSK rail on mainnet (USDC.e)
/**
 * The committed testnet evidence of the direct HSK rail (`apps/web/public/data/testnet/`, the /proof testnet tab): 10
 * direct-rail receipts (1 disputed) in a 33-receipt snapshot (3 HSP live, 20 HSP mock never counted). Checked against the
 * snapshot by scripts/test/direct-rail.test.ts.
 */
export const TESTNET_DIRECT_EVIDENCE = { receipts: 10, disputed: 1, snapshotReceipts: 33, dir: "apps/web/public/data/testnet/" } as const;
export const DIRECT_PENDING_LINE = `direct HSK rail: proven on testnet (${TESTNET_DIRECT_EVIDENCE.receipts} receipts, ${TESTNET_DIRECT_EVIDENCE.disputed} disputed), mainnet pending USDC.e`;

/**
 * ADR-033: on mainnet a direct unit runs only if the direct payer holds at least the mandate's per-payment maximum of
 * Bridged USDC (USDC.e) on 177 — checked BEFORE the mandate registration or any reservation, so nothing is spent. Returns
 * the skip note (a `retry` skip: the unit runs once USDC.e arrives), or undefined = go. Testnet / rehearsal: never blocks.
 */
export function directRailBlocked(o: { isMainnet: boolean; balanceRaw: bigint | undefined; needRaw: bigint }): string | undefined {
  if (!o.isMainnet) return undefined;
  if (o.balanceRaw !== undefined && o.balanceRaw >= o.needRaw) return undefined;
  return `${DIRECT_PENDING_LINE} — the direct payer holds ${o.balanceRaw === undefined ? "?" : (Number(o.balanceRaw) / 1e6).toString()} USDC.e (needs ≥ ${Number(o.needRaw) / 1e6}); skipped before any spend, re-run once USDC.e arrives (evidence: ${TESTNET_DIRECT_EVIDENCE.dir})`;
}

/**
 * ADR-033: the direct rail's line in the mainnet batch report. Pending units (planned for the tier, not done) are listed
 * and never counted. With no mainnet direct receipt it is exactly DIRECT_PENDING_LINE.
 */
export function directRailReport(o: { plan: Plan; tier: Tier; journal: JournalRow[]; profile: string }): { line: string; done: number; pending: string[] } | undefined {
  if (o.profile !== "mainnet") return undefined;
  const units = expandPlan(o.plan, o.tier).filter((u) => u.item.kind === "direct");
  if (!units.length) return undefined;
  const latest = latestByUnit(o.journal.filter((r) => r.tier === o.tier && r.profile === o.profile));
  const isDone = (u: Unit) => { const r = latest.get(u.unit); return r?.status === "done" && !!r.receiptHash && r.label === "direct HSK rail (not HSP)"; };
  const pending = units.filter((u) => !isDone(u)).map((u) => u.unit);
  const done = units.length - pending.length;
  if (!pending.length) return { line: `direct HSK rail on mainnet: ${done}/${units.length} receipts`, done, pending };
  return { line: done ? `direct HSK rail on mainnet: ${done}/${units.length} receipts, ${pending.length} pending USDC.e (testnet: ${TESTNET_DIRECT_EVIDENCE.receipts} receipts)` : DIRECT_PENDING_LINE, done, pending };
}
