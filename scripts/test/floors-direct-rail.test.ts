/**
 * ADR-033 — (1) the ADR-032 "budget − done" floors: lean mainnet only, the deployer's real remaining need, the tier cap
 * untouched; (2) the direct HSK rail on mainnet: pending USDC.e, skipped before any spend, never blocking another unit.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  batchSessionStart, budget, countEvidence, DIRECT_PENDING_LINE, directRailBlocked, directRailReport, doneBudget, expandPlan, FLOOR_BASE_FEE_WEI,
  floorLines, ledgerGasSince, manifestSetupDone, remainingFloorsApply, TESTNET_DIRECT_EVIDENCE, tierCapReached, tierCapWei, validatePlan,
  type GasTable, type JournalRow,
} from "../lib/evidence-plan.js";
import { MAINNET_FLOORS } from "../lib/profile.js";

const ROOT = join(__dirname, "../..");
const plan = validatePlan(JSON.parse(readFileSync(join(ROOT, "ops/phase7/evidence-plan.json"), "utf8")));
const gas = JSON.parse(readFileSync(join(ROOT, "ops/phase7/gas-table.json"), "utf8")) as GasTable;
const manifest = JSON.parse(readFileSync(join(ROOT, "contracts/deployments/hsk-mainnet.json"), "utf8")) as { contracts: Record<string, unknown>; sellers: Record<string, unknown> };
const E = (x: number) => BigInt(Math.round(x * 1e6)) * 10n ** 12n;
const lean = (o: Partial<JournalRow>): JournalRow => ({ unit: "u", item: "i", kind: "script", status: "done", at: "2026-11-30T20:33:44.997Z", startedAt: "2026-11-30T20:18:52.122Z", profile: "mainnet", tier: "lean", ...o });
const a1 = lean({ unit: "a1#1", item: "a1", proves: { attack: "A1" }, gas: { "principal@177": "287882" } });
const LEAN = Object.fromEntries(Object.entries(MAINNET_FLOORS.lean).map(([k, v]) => [k, E(v)])) as Record<string, bigint>;
const setupDone = manifestSetupDone(manifest, plan.requirements.sellers);
const leanFloors = (journal: JournalRow[]) => floorLines(LEAN, doneBudget({ plan, tier: "lean", journal, gas, profile: "mainnet", setupDone }));
const need = (rows: ReturnType<typeof leanFloors>, role: string) => rows.find((x) => x.role === role)!.need;
// Dec 1 balances on 177 (phase-b-balances.jsonl, after a1)
const BAL = { deployer: E(0.738371), guardianHskWriter: E(12.269488), principal: E(2.036039), agent: E(0.77) };

describe("ADR-033 fix 1: lean mainnet floors = budget − done (planned)", () => {
  it("applies to HSK mainnet's lean tier only — minimum, testnet and rehearsal keep their floors", () => {
    expect(remainingFloorsApply("mainnet", "lean")).toBe(true);
    for (const t of ["minimum", "target", "reduced"] as const) expect(remainingFloorsApply("mainnet", t)).toBe(false);
    for (const n of ["testnet", "rehearsal"] as const) for (const t of ["minimum", "lean"] as const) expect(remainingFloorsApply(n, t)).toBe(false);
  });

  it("after a1 (principal spent 0.144) the 4 HSK roles are GO for the remaining units", () => {
    const f = leanFloors([a1]);
    expect(need(f, "principal")).toBeLessThanOrEqual(BAL.principal);
    expect(need(f, "guardianHskWriter")).toBeLessThanOrEqual(BAL.guardianHskWriter);
    expect(need(f, "agent")).toBeLessThanOrEqual(BAL.agent);
    expect(need(f, "deployer")).toBeLessThanOrEqual(BAL.deployer);
    // the writer and the agent spent nothing: their floor is the whole lean budget, untouched
    expect(need(f, "guardianHskWriter")).toBe(LEAN.guardianHskWriter);
    expect(need(f, "agent")).toBe(LEAN.agent);
  });

  it("the deployer's need is what is left of its lean budget once deploy + sellers (manifest) are done: the outside seller's registration", () => {
    expect(setupDone).toEqual(["deploy", "sellers"]);
    const left = need(leanFloors([]), "deployer");
    const outside = (BigInt(gas.setup.outsideSeller!.deployer!) * FLOOR_BASE_FEE_WEI * 102n) / 100n;
    expect(left).toBeGreaterThanOrEqual(outside); // never below what the remaining lean work charges it
    expect(left).toBeLessThan(outside + E(0.02)); // only the 0.01 rounding of the frozen floor on top
    // no manifest → nothing counts as done; a partial deploy does not count the sellers
    expect(manifestSetupDone(undefined, plan.requirements.sellers)).toEqual([]);
    expect(manifestSetupDone({ contracts: { IdentityRegistry: 1 }, sellers: manifest.sellers }, plan.requirements.sellers)).toEqual([]);
  });

  it("a role below budget − done is still NO-GO", () => {
    const f = leanFloors([a1]);
    expect(BAL.principal - E(0.1) < need(f, "principal")).toBe(true); // 0.1 HSK lost to a gas spike → refused
    expect(E(12.2) < need(f, "guardianHskWriter")).toBe(true);
    expect(E(0.2) < need(f, "deployer")).toBe(true);
    // a principal that overspent a1 3× does not get a lower floor: the floor moves by the PLAN only
    const overspent = lean({ ...a1, gas: { "principal@177": "863646" } });
    expect(need(leanFloors([overspent]), "principal")).toBe(need(f, "principal"));
  });

  it("the tier cap is unchanged by the floors and still halts the batch", () => {
    const units = expandPlan(plan, "lean");
    const b = budget({ plan, tier: "lean", units, gas, baseFeeWei: FLOOR_BASE_FEE_WEI, setupKeys: [] });
    const cap = tierCapWei(true, b.totalWithHeadroom);
    expect(cap).toBe(b.totalWithHeadroom);
    expect(cap).toBeLessThan(E(50));
    expect(tierCapWei(true, E(80))).toBe(E(50)); // never above the 50 HSK session cap
    expect(tierCapWei(false, b.totalWithHeadroom)).toBe(0n);
    expect(tierCapReached(true, cap, cap)).toBe(true);
    expect(tierCapReached(true, cap - 1n, cap)).toBe(false);
    expect(tierCapReached(false, E(100), 0n)).toBe(false); // testnet: no tier cap (as before)
  });

  it("the ledger spend the tier cap trusts is the same number preflight prints per role", () => {
    const P = "0x9D1fa9b9f5B5bE5dD7D1e6a1Af0c9a3f0F1b2C3d";
    const lines = [
      { id: `177:${P}:1:0`, kind: "gas", chainId: 177, amount: "999", label: "MandateRegistry.register", at: "2026-11-30T20:20:00Z", phase: "hold" },
      { id: `177:${P}:1:0`, kind: "gas", chainId: 177, amount: "144000000000000000", label: "MandateRegistry.register", at: "2026-11-30T20:20:05Z", phase: "actual" },
      { id: `177:${P}:0:0`, kind: "gas", chainId: 177, amount: "5", label: "deploy x", at: "2026-11-30T17:00:00Z", phase: "actual" }, // before the session
      { id: `177:${P}:2:0`, kind: "gas", chainId: 177, amount: "7", label: "fund principal", at: "2026-11-30T20:21:00Z", phase: "actual" },
      { id: `177:${P}:3:0`, kind: "gas", chainId: 177, amount: "9", label: "x", at: "2026-11-30T20:22:00Z", phase: "void" },
    ].map((x) => JSON.stringify(x));
    const since = batchSessionStart([a1, lean({ unit: "a3#1", item: "a3", status: "failed", startedAt: "2026-11-30T20:34:04.656Z" })], "lean", "mainnet")!;
    expect(new Date(since).toISOString()).toBe("2026-11-30T20:18:52.122Z");
    const l = ledgerGasSince(lines, since, 177);
    expect(l.total).toBe(144000000000000000n);
    expect(l.bySender.get(P.toLowerCase())).toBe(l.total);
    expect(batchSessionStart([a1], "minimum", "mainnet")).toBeUndefined();
  });
});

describe("ADR-033 fix 2: the direct HSK rail — proven on testnet, mainnet pending USDC.e", () => {
  it("the report wording is exact, and the testnet numbers match the committed /proof snapshot", () => {
    expect(DIRECT_PENDING_LINE).toBe("direct HSK rail: proven on testnet (10 receipts, 1 disputed), mainnet pending USDC.e");
    const dir = join(ROOT, TESTNET_DIRECT_EVIDENCE.dir);
    const latest = JSON.parse(readFileSync(join(dir, "latest.json"), "utf8")) as { files: Record<string, { file: string }> };
    const rows = (JSON.parse(readFileSync(join(dir, latest.files.payments!.file), "utf8")) as { data: { countsAs: string; receiptHash?: string; disputed?: boolean }[] }).data;
    const direct = rows.filter((r) => r.countsAs === "direct" && r.receiptHash);
    expect(direct.length).toBe(TESTNET_DIRECT_EVIDENCE.receipts);
    expect(direct.filter((r) => r.disputed).length).toBe(TESTNET_DIRECT_EVIDENCE.disputed);
    expect(rows.length).toBe(TESTNET_DIRECT_EVIDENCE.snapshotReceipts);
  });

  it("the mainnet lean report lists the 8 direct units as pending and counts none of them", () => {
    const skipped = expandPlan(plan, "lean").filter((u) => u.item.kind === "direct").map((u) => lean({ unit: u.unit, item: u.item.id, kind: "direct", status: "skipped", retry: true, note: DIRECT_PENDING_LINE }));
    expect(skipped.length).toBe(8);
    const r = directRailReport({ plan, tier: "lean", journal: [a1, ...skipped], profile: "mainnet" })!;
    expect(r.line).toBe(DIRECT_PENDING_LINE);
    expect(r.done).toBe(0);
    expect(r.pending).toContain("first-direct#1");
    expect(r.pending.length).toBe(8);
    expect(countEvidence([a1, ...skipped]).direct).toBe(0);
    expect(directRailReport({ plan, tier: "lean", journal: [], profile: "testnet" })).toBeUndefined();
    // once USDC.e arrives and some run, the line reports the real count — still never counting the pending ones
    const one = lean({ unit: "first-direct#1", item: "first-direct", kind: "direct", label: "direct HSK rail (not HSP)", receiptHash: "0xab" });
    const r2 = directRailReport({ plan, tier: "lean", journal: [...skipped, one], profile: "mainnet" })!;
    expect(r2.done).toBe(1);
    expect(r2.line).toMatch(/^direct HSK rail on mainnet: 1\/8 receipts, 7 pending USDC\.e/);
  });

  it("no non-direct unit depends on first-direct (no fallback, no shared mandate, no ordering gate)", () => {
    const direct = new Set(plan.items.filter((x) => x.kind === "direct").map((x) => x.id));
    const directMandates = new Set(plan.mandates.filter((m) => m.rail === "direct").map((m) => m.id));
    for (const it of plan.items.filter((x) => x.kind !== "direct")) {
      expect(it.fallbackItem === undefined || !direct.has(it.fallbackItem)).toBe(true);
      expect(it.mandate === undefined || !directMandates.has(it.mandate)).toBe(true);
    }
    // the batch has no gate ordering: a `retry` skip is not a failure (scripts/evidence-batch.ts counts only `failed`
    // towards the "two consecutive failures" stop), so every non-direct unit still runs after the 8 direct skips
    const src = readFileSync(join(ROOT, "scripts/evidence-batch.ts"), "utf8");
    expect(src).not.toMatch(/first-direct/);
    expect(src).toMatch(/full\.status === "failed"[\s\S]{0,200}fails >= 2/);
  });

  it("direct units still refuse without USDC.e on mainnet — before any spend — and never on testnet", () => {
    const need = 600_000n; // m-direct maxPerPayment 0.6
    expect(directRailBlocked({ isMainnet: true, balanceRaw: 0n, needRaw: need })).toMatch(/^direct HSK rail: proven on testnet \(10 receipts, 1 disputed\), mainnet pending USDC\.e/);
    expect(directRailBlocked({ isMainnet: true, balanceRaw: undefined, needRaw: need })).toBeDefined(); // unreadable → refused
    expect(directRailBlocked({ isMainnet: true, balanceRaw: need - 1n, needRaw: need })).toBeDefined();
    expect(directRailBlocked({ isMainnet: true, balanceRaw: need, needRaw: need })).toBeUndefined();
    expect(directRailBlocked({ isMainnet: false, balanceRaw: 0n, needRaw: need })).toBeUndefined();
    // the check sits before the mandate registration (mandateFor) in pay()
    const src = readFileSync(join(ROOT, "scripts/evidence-batch.ts"), "utf8");
    const pay = src.slice(src.indexOf("const pay = async"));
    expect(pay.indexOf("directRailBlocked")).toBeGreaterThan(0);
    expect(pay.indexOf("directRailBlocked")).toBeLessThan(pay.indexOf("await mandateFor("));
  });
});

describe("ADR-036: owner-dropped units free their planned cost", () => {
  const drop = (unit: string, item: string, kind: JournalRow["kind"], o: Partial<JournalRow> = {}) => lean({ unit, item, kind, status: "skipped", dropped: "owner 2026-12-02", ...o });
  it("a dropped (non-retry) skip lowers the floor like a done unit; a plain or retry skip does not", () => {
    const base = need(leanFloors([a1]), "guardianHskWriter");
    expect(need(leanFloors([a1, drop("hsp-base-kr#1", "hsp-base-kr", "hsp")]), "guardianHskWriter")).toBeLessThan(base);
    expect(need(leanFloors([a1, lean({ unit: "hsp-base-kr#1", item: "hsp-base-kr", kind: "hsp", status: "skipped" })]), "guardianHskWriter")).toBe(base);
    expect(need(leanFloors([a1, drop("hsp-base-kr#1", "hsp-base-kr", "hsp", { retry: true })]), "guardianHskWriter")).toBe(base);
  });
  it("a dropped mandate frees the principal's mandate cost", () => {
    const base = need(leanFloors([a1]), "principal");
    expect(need(leanFloors([a1, drop("mandate:m-outside", "m-outside", "outside")]), "principal")).toBeLessThan(base);
  });
});
