/** ADR-010 A2: fund-roles' plan computation is pure and capped. */
import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { assertWithinCaps, decideTopUp, parseOnlyChain, planFunding, type FundRole } from "../lib/fund-plan.js";
import { MEASURED_RUN_COST, MPC_PAYER_ROLE, ROLES } from "../lib/profile.js";
import { measureRunCost, type SpendRow } from "../lib/run-cost.js";

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const E = (x: number) => BigInt(Math.round(x * 1e6)) * 10n ** 12n;
const funder = A(0xf);
const roles: FundRole[] = [
  { role: "deployer", to: A(1), native: { 133: E(0.08) } },
  { role: "writer", to: A(2), native: { 84532: E(0.002) } },
  { role: "payer", to: A(3), usdc: { 84532: 1_000_000n } },
  { role: "both", to: A(4), native: { 133: E(0.03), 84532: E(0.002) }, usdc: { 84532: 3_000_000n } },
];
const balances = (nat: Record<string, bigint>, usd: Record<string, bigint> = {}) => ({
  nativeBalance: (cid: number, a: Address) => nat[`${cid}:${a}`] ?? 0n,
  usdcBalance: (a: Address) => usd[a] ?? 0n,
});
const base = { roles, funder, chains: [133, 84532], usdcChainId: 84532 };

describe("planFunding", () => {
  it("tops native up to minimum + 20 % (shortfall only), USDC to exactly the minimum", () => {
    const p = planFunding({ ...base, ...balances({ [`133:${A(1)}`]: E(0.05) }, { [A(3)]: 400_000n }) });
    const by = (role: string, chainId: number, kind: string) => p.items.find((i) => i.role === role && i.chainId === chainId && i.kind === kind)?.amount;
    expect(by("deployer", 133, "native")).toBe(E(0.096) - E(0.05));
    expect(by("payer", 84532, "usdc")).toBe(600_000n);
    expect(by("both", 133, "native")).toBe(E(0.036));
    expect(p.needNative[133]).toBe(E(0.046) + E(0.036));
    expect(p.needNative[84532]).toBe(E(0.0024) * 2n);
    expect(p.needUsdc).toBe(600_000n + 3_000_000n);
  });

  it("sends nothing to a role at or above its minimum (no top-up to the buffer once funded)", () => {
    const p = planFunding({ ...base, roles: [roles[0]!], ...balances({ [`133:${A(1)}`]: E(0.08) }) });
    expect(p.items).toEqual([]);
  });

  it("only listed chains, only the USDC chain, never the funder", () => {
    const p = planFunding({ ...base, chains: [133], roles: [...roles, { role: "self", to: funder, native: { 133: E(1) } }, { role: "sepolia", to: A(9), native: { 11155111: E(1) }, usdc: { 11155111: 5n } }], ...balances({}) });
    expect(p.items.every((i) => i.chainId === 133 || i.kind === "usdc")).toBe(true);
    expect(p.items.some((i) => i.to === funder || i.role === "sepolia")).toBe(false);
  });

  it("the chain filter keeps one chain and the totals follow it", () => {
    const p = planFunding({ ...base, onlyChain: 133, ...balances({}) });
    expect(new Set(p.items.map((i) => i.chainId))).toEqual(new Set([133]));
    expect(p.needUsdc).toBe(0n);
    expect(p.needNative[84532]).toBeUndefined();
  });

  it("ADR-010 R3: USDC below the readiness floor is topped up to the TARGET, so one payment does not cause NO-GO", () => {
    const r: FundRole[] = [{ role: "mpc", to: A(7), usdc: { 84532: 1_000_000n }, usdcTarget: { 84532: 3_000_000n } }];
    expect(planFunding({ ...base, roles: r, ...balances({}, { [A(7)]: 2_800_000n }) }).items).toEqual([]); // above the floor
    expect(planFunding({ ...base, roles: r, ...balances({}, { [A(7)]: 900_000n }) }).items[0]!.amount).toBe(2_100_000n);
    expect(() => planFunding({ ...base, roles: [{ role: "bad", to: A(8), usdc: { 84532: 2n }, usdcTarget: { 84532: 1n } }], ...balances({}) })).toThrow(/below its minimum/);
    // the real table: every USDC role's target leaves ≥ 2 runs of headroom above its floor
    for (const d of [...ROLES, MPC_PAYER_ROLE]) for (const [cid, min] of Object.entries(d.usdc ?? {})) expect((d.usdcTarget?.[Number(cid)] ?? min)! >= 2n * min!, d.role).toBe(true);
  });

  it("caps refuse the whole plan; a chain without a cap is refused", () => {
    const p = planFunding({ ...base, ...balances({}) });
    expect(() => assertWithinCaps(p, { native: { 133: E(2), 84532: E(0.02) }, usdc: 10_000_000n })).not.toThrow();
    expect(() => assertWithinCaps(p, { native: { 133: E(0.01), 84532: E(0.02) }, usdc: 10_000_000n })).toThrow(/per-run cap/);
    expect(() => assertWithinCaps(p, { native: { 133: E(2), 84532: E(0.02) }, usdc: 1_000_000n })).toThrow(/USDC/);
    expect(() => assertWithinCaps(p, { native: { 133: E(2) }, usdc: 10_000_000n })).toThrow(/no cap/);
  });

  it("--chain parsing", () => {
    expect(parseOnlyChain(["x"], [133, 84532])).toBeUndefined();
    expect(parseOnlyChain(["--chain", "133"], [133, 84532])).toBe(133);
    expect(() => parseOnlyChain(["--chain"], [133, 84532])).toThrow();
    expect(() => parseOnlyChain(["--chain", "177"], [133, 84532])).toThrow();
  });

  it("the real ROLES table: a full plan from zero balances fits the per-run caps with the funder's caps", () => {
    const real: FundRole[] = ROLES.filter((r) => r.native || r.usdc).map((r, i) => ({ role: r.role, to: A(100 + i), ...(r.native ? { native: r.native } : {}), ...(r.nativeTarget ? { nativeTarget: r.nativeTarget } : {}), ...(r.usdc ? { usdc: r.usdc } : {}), ...(r.usdcTarget ? { usdcTarget: r.usdcTarget } : {}) }));
    real.push({ role: "mpcPayer", to: A(99), usdc: MPC_PAYER_ROLE.usdc!, usdcTarget: MPC_PAYER_ROLE.usdcTarget! });
    const p = planFunding({ ...base, roles: real, ...balances({}) });
    expect(() => assertWithinCaps(p, { native: { 133: E(2), 84532: E(0.02) }, usdc: 10_000_000n })).not.toThrow();
    // ≤ 0.2 HSK to bring every HSK role from zero to minimum + 20 % (well under the 5-HSK session cap)
    expect(p.needNative[133]!).toBeLessThanOrEqual(E(0.2));
  });
});

describe("ADR-013 A2: floors and targets sized from the measured per-run cost", () => {
  const run = (role: string) => (MEASURED_RUN_COST.phase4[role] ?? 0n) + (MEASURED_RUN_COST.phase5[role] ?? 0n);
  it("every 133 role that spends per run: floor ≥ 1.5 runs, target ≥ 3 full Phase 4 + Phase 5 runs", () => {
    for (const role of ["guardianHskWriter", "principal", "agent"]) {
      const d = ROLES.find((r) => r.role === role)!;
      const floor = d.native![133]!;
      const target = d.nativeTarget![133]!;
      expect(run(role) > 0n, role).toBe(true);
      expect(floor * 2n >= run(role) * 3n, `${role} floor`).toBe(true);
      expect(target >= run(role) * 3n, `${role} target`).toBe(true);
      expect(target > floor, `${role} target > floor`).toBe(true);
    }
  });
  it("native below the floor is topped up to the TARGET; above the floor nothing is sent", () => {
    const r: FundRole[] = [{ role: "w", to: A(5), native: { 133: E(0.012) }, nativeTarget: { 133: E(0.025) } }];
    expect(planFunding({ ...base, roles: r, ...balances({ [`133:${A(5)}`]: E(0.013) }) }).items).toEqual([]);
    expect(planFunding({ ...base, roles: r, ...balances({ [`133:${A(5)}`]: E(0.01) }) }).items[0]!.amount).toBe(E(0.015));
    expect(() => planFunding({ ...base, roles: [{ role: "bad", to: A(6), native: { 133: 2n }, nativeTarget: { 133: 1n } }], ...balances({}) })).toThrow(/nativeTarget below/);
  });
  it("measureRunCost: actual gas only, latest record per id, funding excluded, grouped by role and chain, windowed", () => {
    const g = (id: string, amount: string, label: string, at: string, phase: SpendRow["phase"] = "actual"): SpendRow => ({ id, kind: "gas", chainId: 133, amount, label, at, phase });
    const rows: SpendRow[] = [
      g(`133:${A(1)}:1:0`, "500", "reserve", "2026-11-24T10:00:00Z", "hold"), g(`133:${A(1)}:1:0`, "300", "reserve", "2026-11-24T10:00:01Z"),
      g(`133:${A(1)}:2:0`, "100", "settle", "2026-11-24T10:01:00Z"), g(`133:${A(2)}:3:0`, "999", "fund principal native", "2026-11-24T10:02:00Z"),
      g(`133:${A(3)}:4:0`, "50", "register", "2026-11-24T09:00:00Z"), g(`133:${A(1)}:5:0`, "70", "anchor", "2026-11-24T10:03:00Z", "hold"),
      { id: "p1", kind: "usdc", chainId: 84532, amount: "200000", label: "pay", at: "2026-11-24T10:00:00Z", phase: "hold" },
    ];
    const c = measureRunCost(rows, (a) => (a === A(1) ? "guardianHskWriter" : a === A(3) ? "principal" : undefined), { since: "2026-11-24T09:30:00Z" });
    expect(c).toEqual([{ role: "guardianHskWriter", chainId: 133, txs: 2, wei: 400n }]);
    expect(measureRunCost(rows, () => "x").find((x) => x.role === "x")!.txs).toBe(3);
    // review LOW: a short ISO bound compares as an instant (10:00Z includes 10:00:01.000Z)
    expect(measureRunCost(rows, (a) => (a === A(1) ? "w" : undefined), { since: "2026-11-24T10:00Z", until: "2026-11-24T10:01Z" }).find((x) => x.role === "w")).toEqual({ role: "w", chainId: 133, txs: 2, wei: 400n });
  });
  it("decideTopUp: none / send / stop with ONE message naming the funder and the exact amount", () => {
    const caps = { native: { 133: E(2), 84532: E(0.02) }, usdc: 10_000_000n };
    const fmt = (cid: number, kind: string, v: bigint) => `${v} ${kind}@${cid}`;
    const empty = planFunding({ ...base, roles: [], ...balances({}) });
    expect(decideTopUp({ plan: empty, funder, funderNative: {}, funderUsdc: 0n, caps, gasPerTx: {}, fmt }).action).toBe("none");
    const plan = planFunding({ ...base, roles: [roles[0]!], ...balances({ [`133:${A(1)}`]: E(0.05) }) }); // needs 0.046
    expect(decideTopUp({ plan, funder, funderNative: { 133: E(0.05) }, funderUsdc: 0n, caps, gasPerTx: { 133: E(0.0001) }, fmt }).action).toBe("send");
    const stop = decideTopUp({ plan, funder, funderNative: { 133: E(0.04) }, funderUsdc: 0n, caps, gasPerTx: { 133: E(0.0001) }, fmt });
    expect(stop.action).toBe("stop");
    expect(stop.message).toContain(funder.slice(2, 10));
    expect(stop.message).toContain(`${E(0.0061)} native@133`);
    const capped = decideTopUp({ plan, funder, funderNative: { 133: E(9) }, funderUsdc: 0n, caps: { ...caps, native: { 133: E(0.01), 84532: E(0.02) } }, gasPerTx: {}, fmt });
    expect(capped.action).toBe("stop");
    expect(capped.message).toMatch(/per-run cap/);
  });
});
