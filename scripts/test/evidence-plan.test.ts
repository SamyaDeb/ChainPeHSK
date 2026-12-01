import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { budget, costKey, countEvidence, doneBudget, expandPlan, FLOOR_BASE_FEE_WEI, headroomOf, measureGas, remainingFloor, requirementGaps, tierRequirements, validatePlan, type GasTable, type JournalRow } from "../lib/evidence-plan.js";
import { MAINNET_FLOORS } from "../lib/profile.js";

const ROOT = join(__dirname, "../..");
const raw = JSON.parse(readFileSync(join(ROOT, "ops/phase7/evidence-plan.json"), "utf8"));
const plan = validatePlan(raw);
const row = (o: Partial<JournalRow>): JournalRow => ({ unit: "u", item: "i", kind: "hsp", status: "done", at: "2026-12-01T00:00:00Z", profile: "mainnet", tier: "minimum", ...o });

describe("evidence plan (Phase 7 A2, ROADMAP §4 as data)", () => {
  it("the shipped plan validates and the minimum tier covers every §4 item", () => {
    const u = expandPlan(plan, "minimum");
    const hsp = u.filter((x) => x.item.kind === "hsp" || x.item.kind === "outside");
    expect(hsp.length).toBeGreaterThanOrEqual(plan.requirements.hspPayments);
    expect(new Set(hsp.map((x) => plan.mandates.find((m) => m.id === x.item.mandate)!.chain))).toEqual(new Set([84532, 11155111]));
    for (const s of plan.requirements.sellers) expect(hsp.some((x) => x.item.seller === s)).toBe(true);
    expect(u.filter((x) => x.item.kind === "direct").length).toBeGreaterThanOrEqual(plan.requirements.directPayments);
    expect(u.some((x) => x.item.kind === "hsp" && x.item.approval)).toBe(true);
    expect(u.some((x) => x.item.kind === "hsp" && x.item.cancel)).toBe(true);
    expect(u.some((x) => x.item.kind === "outside")).toBe(true);
    expect(u.some((x) => x.item.dispute)).toBe(true);
    // ≥ 3 reviews per seller from the DIRECT rail alone (the D2 verdict: HSP may stay mock on mainnet)
    for (const s of plan.requirements.sellers) expect(u.filter((x) => x.item.kind === "direct" && x.item.seller === s && x.review).length).toBeGreaterThanOrEqual(plan.requirements.reviewsPerSeller);
    for (const a of plan.requirements.attacks) expect(u.some((x) => x.item.proves?.attack === a)).toBe(true);
    expect(u.reduce((a, x) => a + (x.item.proves?.refusals ?? 0), 0)).toBeGreaterThanOrEqual(3);
    expect(u.filter((x) => x.item.proves?.try).length).toBeGreaterThanOrEqual(3);
    // the order: gate units first, then the attacks, before any bulk payment
    const first = u.findIndex((x) => !x.item.gate);
    expect(u.slice(0, first).every((x) => x.item.gate)).toBe(true);
    expect(u[first]!.item.kind).toBe("script");
  });

  it("reduced keeps ≥ 1 review per seller and ≥ 5 direct; --scale keeps ≥ 1 unit of every item", () => {
    const r = expandPlan(plan, "reduced");
    for (const s of plan.requirements.sellers) expect(r.some((x) => x.item.kind === "direct" && x.item.seller === s && x.review)).toBe(true);
    expect(r.filter((x) => x.item.kind === "direct").length).toBeGreaterThanOrEqual(5);
    const s = expandPlan(plan, "minimum", 0.25);
    const items = new Set(plan.items.filter((i) => i.count.minimum > 0).map((i) => i.id));
    expect(new Set(s.map((x) => x.item.id))).toEqual(items);
    expect(s.length).toBeLessThan(expandPlan(plan, "minimum").length);
    expect(() => expandPlan(plan, "minimum", 0)).toThrow(/scale/);
  });

  it("refuses a malformed plan (it is data, checked like input)", () => {
    const bad = (f: (p: typeof raw) => void) => {
      const p = structuredClone(raw);
      f(p);
      return () => validatePlan(p);
    };
    expect(bad((p) => (p.items[0].kind = "transfer"))).toThrow(/unknown kind/);
    expect(bad((p) => (p.items[0].mandate = "nope"))).toThrow(/unknown mandate/);
    expect(bad((p) => (p.mandates[0].maxPerPaymentUsdc = "2"))).toThrow(/per-payment cap/);
    expect(bad((p) => (p.mandates[0].budgetUsdc = "0.5"))).toThrow(/above budgetUsdc/);
    expect(bad((p) => (p.mandates[0].chain = 1))).toThrow(/84532 or 11155111/);
    expect(bad((p) => (p.items.find((i: { kind: string }) => i.kind === "script").script = "../../etc/x.ts"))).toThrow(/e2e/);
    expect(bad((p) => (p.items[0].reviews = { minimum: 9, target: 9, reduced: 9 }))).toThrow(/reviews/);
    expect(bad((p) => p.items.push({ ...p.items[0] }))).toThrow(/duplicated/);
  });

  it("HONESTY: HSP mock rows are never counted as HSP payments; reviews only on receipted payments", () => {
    const rows = [
      row({ unit: "a#1", label: "HSP mock", receiptHash: "0x1", paymentChainId: 84532, seller: "kr-market-data", reviewed: true }),
      row({ unit: "b#1", label: "HSP live", receiptHash: "0x2", paymentChainId: 11155111, seller: "translate-en-kr", approval: true }),
      row({ unit: "c#1", kind: "direct", label: "direct HSK rail (not HSP)", receiptHash: "0x3", seller: "sanctions-screen", reviewed: true, disputed: true, approval: true }),
      row({ unit: "d#1", kind: "direct", status: "failed", seller: "sanctions-screen", reviewed: true }),
      row({ unit: "e#1", kind: "script", proves: { refusals: 3, release: 1 } }),
      row({ unit: "f#1", kind: "script", proves: { attack: "A2" } }),
      row({ unit: "f#1", kind: "script", status: "failed", proves: { attack: "A2" } }), // a later failed retry: latest wins
    ];
    const c = countEvidence(rows);
    expect(c.hsp).toBe(1);
    expect(c.hspMock).toBe(1);
    expect(c.hspByNetwork).toEqual({ "11155111": 1 });
    expect(c.aboveThreshold).toBe(1);
    expect(c.aboveThresholdDirect).toBe(1);
    expect(c.direct).toBe(1);
    expect(c.disputes).toBe(1);
    expect(c.reviewsBySeller).toEqual({ "kr-market-data": 1, "sanctions-screen": 1 });
    expect(c.refusals).toBe(3);
    expect(c.releases).toBe(1);
    expect(c.attacks).toEqual([]);
    const gaps = requirementGaps(plan.requirements, c);
    expect(gaps.find((g) => g.startsWith("HSP payments"))).toMatch(/1\/20 .*1 HSP mock rows are never counted/);
    expect(gaps.some((g) => /no HSP payment on 84532/.test(g))).toBe(true);
    expect(gaps.some((g) => /HSP cancel\/release 0\/1 \(1 on-chain release/.test(g))).toBe(true);
  });

  it("budget: measured gas × base fee × headroom (deployer ×2, others ×1.5); unmeasured keys are listed", () => {
    const units = expandPlan(plan, "minimum").filter((u) => u.item.kind === "direct");
    const gas: GasTable = { source: "test", perUnit: { direct: { guardianHskWriter: 1_000_000 }, "direct+review": { guardianHskWriter: 1_000_000, agent: 200_000 } }, setup: { deploy: { deployer: 12_247_686 } } };
    const b = budget({ plan, tier: "minimum", units, gas, baseFeeWei: 500n * 10n ** 9n, setupKeys: ["deploy", "mandate:m-direct"] });
    const w = b.rows.find((r) => r.role === "guardianHskWriter")!;
    const plain = units.filter((u) => costKey(u) === "direct" || costKey(u) === "direct+review").length;
    expect(w.gas).toBe(BigInt(plain) * 1_000_000n);
    expect(w.withHeadroom).toBe((w.hsk * 15n) / 10n);
    const d = b.rows.find((r) => r.role === "deployer")!;
    expect(d.hsk).toBe(12_247_686n * 500n * 10n ** 9n);
    expect(d.withHeadroom).toBe(d.hsk * 2n);
    expect(b.unmeasured).toEqual(expect.arrayContaining(["setup:mandate:m-direct", "direct+approval", "direct+dispute"]));
  });

  it("measureGas averages HSK-chain gas per unit kind and ignores other chains / failed units", () => {
    const rows = [
      row({ unit: "x#1", item: "direct-kr", kind: "direct", reviewed: true, gas: { "guardianHskWriter@177": "1000", "agent@177": "100", "hspMockRelayer@84532": "9" } }),
      row({ unit: "x#2", item: "direct-kr", kind: "direct", reviewed: true, gas: { "guardianHskWriter@177": "3000", "agent@177": "300" } }),
      row({ unit: "x#3", item: "direct-kr", kind: "direct", status: "failed", reviewed: true, gas: { "guardianHskWriter@177": "99999" } }),
    ];
    const m = measureGas(rows, 177, (r) => (r.item === "direct-kr" ? (r.reviewed ? "direct+review" : "direct") : undefined));
    expect(m).toEqual({ "direct+review": { guardianHskWriter: 2000, agent: 200 } });
  });

  describe("ADR-027: the lean tier (whole funding ≤ 24 HSK)", () => {
    const units = expandPlan(plan, "lean");
    const gas = JSON.parse(readFileSync(join(ROOT, "ops/phase7/gas-table.json"), "utf8")) as GasTable;
    const ms = [...new Set(units.map((u) => u.item.mandate).filter((x): x is string => !!x))];
    const b = budget({ plan, tier: "lean", units, gas, baseFeeWei: 500n * 10n ** 9n, setupKeys: ["deploy", "sellers", "sandboxMandate", "outsideSeller", ...ms.map((m) => `mandate:${m}`)] });
    const hsk = (wei: bigint) => Number(wei) / 1e18;

    it("keeps every §4 category, with 9 batch HSP rows on both networks (+ the 1 OKX payment = one LiveGuard session; ADR-030)", () => {
      const ids = (k: string) => units.filter((u) => u.item.kind === k);
      const hsp = units.filter((u) => u.item.kind === "hsp" || u.item.kind === "outside");
      expect(hsp.length).toBe(9);
      expect(units.filter((u) => u.item.id === "hsp-base-sanctions").length).toBe(1);
      const chainOf = (id: string) => plan.mandates.find((m) => m.id === id)!.chain;
      expect(new Set(hsp.map((u) => chainOf(u.item.mandate!)))).toEqual(new Set([84532, 11155111]));
      expect(ids("direct").length).toBe(8);
      expect(units.some((u) => u.item.approval && u.item.kind === "hsp") && units.some((u) => u.item.approval && u.item.kind === "direct")).toBe(true);
      expect(units.some((u) => u.item.cancel) && units.some((u) => u.item.dispute) && ids("outside").length === 1).toBe(true);
      for (const id of ["refusals", "a1", "a2", "a3", "a4", "a5", "rogue"]) expect(units.some((u) => u.item.id === id)).toBe(true);
      const reviews: Record<string, number> = {};
      for (const u of units) if (u.review) reviews[u.item.seller!] = (reviews[u.item.seller!] ?? 0) + 1;
      for (const s of plan.requirements.sellers) expect(reviews[s]).toBeGreaterThanOrEqual(2);
      expect(tierRequirements(plan, "lean")).toMatchObject({ hspPayments: 9, directPayments: 8, reviewsPerSeller: 2 });
    });

    it("budget at 500 gwei, incl. the 3 public /try runs and the 0.2 smoke key, is ≤ 24 HSK; nothing unmeasured", () => {
      expect(b.unmeasured).toEqual([]);
      expect(hsk(b.totalWithHeadroom) + 0.2).toBeLessThanOrEqual(24);
      expect(hsk(b.total)).toBeGreaterThan(20); // sanity: the plan is not accidentally empty
    });

    it("the lean preflight floors cover the lean budget (with headroom) role by role, and sum ≤ 24 with the smoke key", () => {
      for (const r of b.rows) expect(MAINNET_FLOORS.lean[r.role as keyof typeof MAINNET_FLOORS.lean]).toBeGreaterThanOrEqual(hsk(r.withHeadroom));
      const sum = Object.values(MAINNET_FLOORS.lean).reduce((a, x) => a + x, 0) + 0.2;
      expect(sum).toBeLessThanOrEqual(24);
      expect(Math.round(sum * 100) / 100).toBe(23.35); // ADR-031: 0.20 + 7.94 + 12.26 + 2.18 + 0.77
    });

    it("ADR-030: the separate OKX run (one mandate on the principal, one HSP unit on the writer) fits inside the floors", () => {
      const wei = (g: number) => Number(BigInt(g) * 500n * 10n ** 9n) / 1e18;
      const okxMandate = wei(gas.setup["mandate:m-sepolia"]!.principal!);
      const okxPayment = wei(gas.perUnit.hsp!.guardianHskWriter!);
      const row = (r: string) => hsk(b.rows.find((x) => x.role === r)!.withHeadroom);
      expect(MAINNET_FLOORS.lean.principal).toBeGreaterThanOrEqual(row("principal") + okxMandate);
      expect(MAINNET_FLOORS.lean.guardianHskWriter).toBeGreaterThanOrEqual(row("guardianHskWriter") + okxPayment);
    });

    it("ADR-031: the writer runs every lean unit on 12.26 HSK, with a margin of ≥ 2 failed HSP payments", () => {
      const wei = (g: number) => Number(BigInt(g) * 500n * 10n ** 9n) / 1e18;
      const hspUnit = wei(gas.perUnit.hsp!.guardianHskWriter!);
      const spend = hsk(b.rows.find((x) => x.role === "guardianHskWriter")!.hsk) + hspUnit; // the batch + the separate OKX payment
      expect(headroomOf(plan, "lean").guardianHskWriter).toBe(1.09);
      expect(MAINNET_FLOORS.lean.guardianHskWriter).toBeLessThanOrEqual(12.2695); // what the writer holds on 177
      expect(MAINNET_FLOORS.lean.guardianHskWriter - spend).toBeGreaterThanOrEqual(2 * hspUnit);
    });
  });
});

describe("ADR-032: mainnet floors = the tier budget minus the PLANNED cost of finished work", () => {
  const gas = JSON.parse(readFileSync(join(ROOT, "ops/phase7/gas-table.json"), "utf8")) as GasTable;
  const E = (x: number) => BigInt(Math.round(x * 1e6)) * 10n ** 12n;
  const lean = (o: Partial<JournalRow>) => row({ tier: "lean", profile: "mainnet", ...o });
  const a1 = lean({ unit: "a1#1", item: "a1", kind: "script" });

  it("a done a1 lowers the principal floor by its planned cost (gas × 500 gwei × the lean ×1.15)", () => {
    const d = doneBudget({ plan, tier: "lean", journal: [a1], gas, profile: "mainnet" });
    const want = (BigInt(gas.perUnit["script:a1"]!.principal!) * FLOOR_BASE_FEE_WEI * 115n) / 100n;
    expect(d.get("principal")).toBe(want);
    // the real Dec 1 case: principal 2.036040 after a1, floor 2.18 → GO again; agent / writer untouched
    expect(remainingFloor(E(MAINNET_FLOORS.lean.principal), d.get("principal"))).toBeLessThanOrEqual(E(2.03604));
    expect(d.has("guardianHskWriter")).toBe(false);
    expect(d.has("agent")).toBe(false);
  });

  it("the guard still fires: the floor drops by the PLAN, not by the actual spend", () => {
    const d = doneBudget({ plan, tier: "lean", journal: [a1], gas, profile: "mainnet" });
    const f = remainingFloor(E(MAINNET_FLOORS.lean.principal), d.get("principal"));
    // a principal that lost 0.5 HSK on a1 (3× its plan) is below the lowered floor
    expect(E(MAINNET_FLOORS.lean.principal) - E(0.5) < f).toBe(true);
  });

  it("failed, skipped, other-tier and other-profile rows subtract nothing; a retried unit counts once", () => {
    const rows = [
      lean({ unit: "a3#1", item: "a3", kind: "script", status: "failed" }),
      lean({ unit: "a5#1", item: "a5", kind: "script", status: "skipped" }),
      row({ unit: "a1#1", item: "a1", kind: "script", tier: "minimum", profile: "mainnet" }),
      row({ unit: "a1#1", item: "a1", kind: "script", tier: "lean", profile: "testnet" }),
    ];
    expect(doneBudget({ plan, tier: "lean", journal: rows, gas, profile: "mainnet" }).size).toBe(0);
    const twice = doneBudget({ plan, tier: "lean", journal: [a1, a1], gas, profile: "mainnet" });
    expect(twice.get("principal")).toBe(doneBudget({ plan, tier: "lean", journal: [a1], gas, profile: "mainnet" }).get("principal"));
    // a unit that later fails again is not done any more (latest row wins)
    expect(doneBudget({ plan, tier: "lean", journal: [a1, { ...a1, status: "failed" }], gas, profile: "mainnet" }).size).toBe(0);
  });

  it("a done mandate setup row subtracts its setup cost; the writer uses its ADR-031 ×1.09", () => {
    const m = plan.mandates[0]!.id;
    const hsp = plan.items.find((x) => x.kind === "hsp" && !x.approval && !x.cancel)!;
    const d = doneBudget({ plan, tier: "lean", gas, profile: "mainnet", journal: [lean({ unit: `mandate:${m}`, item: m }), lean({ unit: `${hsp.id}#1`, item: hsp.id })] });
    expect(d.get("principal")).toBe((BigInt(gas.setup[`mandate:${m}`]!.principal!) * FLOOR_BASE_FEE_WEI * 115n) / 100n);
    expect(d.get("guardianHskWriter")).toBe((BigInt(gas.perUnit.hsp!.guardianHskWriter!) * FLOOR_BASE_FEE_WEI * 109n) / 100n);
  });

  it("a hand-journalled `setup:<key>` row (the /try sandbox mandate) subtracts its setup cost and counts no evidence", () => {
    const r = lean({ unit: "setup:sandboxMandate", item: "sandboxMandate", kind: "script" });
    const d = doneBudget({ plan, tier: "lean", gas, profile: "mainnet", journal: [r] });
    expect(d.get("principal")).toBe((BigInt(gas.setup.sandboxMandate!.principal!) * FLOOR_BASE_FEE_WEI * 115n) / 100n);
    const c = countEvidence([r]);
    expect([c.hsp, c.direct, c.refusals, c.rogue, c.tryRuns, c.attacks.length]).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("remainingFloor never goes above the frozen floor nor below 0", () => {
    expect(remainingFloor(E(2), undefined)).toBe(E(2));
    expect(remainingFloor(E(2), 0n)).toBe(E(2));
    expect(remainingFloor(E(2), E(3))).toBe(0n);
  });
});
