import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { budget, costKey, countEvidence, expandPlan, measureGas, requirementGaps, validatePlan, type GasTable, type JournalRow } from "../lib/evidence-plan.js";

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
});
