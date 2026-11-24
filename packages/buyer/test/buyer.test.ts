import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { loadRegistration, offlinePlanner, planCheapestEligible, DEFAULT_LLM_MODEL, type SellerCandidate } from "../src/index.js";

const file = { type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1", name: "S", "io.chainpe": { settlement: "hsp", merchantName: "ChainPe", priceUsd: "0.50", paymentNetworks: [] } };
const dataUri = `data:application/json;base64,${Buffer.from(JSON.stringify(file)).toString("base64")}`;

describe("loadRegistration (ADR-005 D7)", () => {
  it("reads data: URIs (base64 and percent-encoded)", async () => {
    expect((await loadRegistration(dataUri, { allowLoopbackHttp: false })).name).toBe("S");
    expect((await loadRegistration(`data:application/json,${encodeURIComponent(JSON.stringify(file))}`, { allowLoopbackHttp: false })).name).toBe("S");
  });
  it("refuses http except loopback in local mode, other schemes, and non-ERC-8004 files", async () => {
    await expect(loadRegistration("http://example.com/x.json", { allowLoopbackHttp: true })).rejects.toThrow(/loopback/);
    await expect(loadRegistration("http://127.0.0.1:1/x.json", { allowLoopbackHttp: false })).rejects.toThrow(/loopback/);
    await expect(loadRegistration("https://127.0.0.1:1/x.json", { allowLoopbackHttp: false })).rejects.toThrow(/loopback/);
    await expect(loadRegistration("file:///etc/passwd", { allowLoopbackHttp: true })).rejects.toThrow(/scheme/);
    await expect(loadRegistration(`data:application/json,${encodeURIComponent('{"name":"x"}')}`, { allowLoopbackHttp: true })).rejects.toThrow(/ERC-8004/);
    await expect(loadRegistration(`data:text/html,<script>`, { allowLoopbackHttp: true })).rejects.toThrow(/data:/);
  });
});

describe("planner (offline default)", () => {
  const c = (id: number, price: string, rep: { backed: number; score: number | null }, settlement: "hsp" | "direct-hsk" = "hsp"): SellerCandidate => ({
    agentId: BigInt(id), name: `s${id}`, endpoint: "", baseUrl: "", agentWallet: `0x${id.toString(16).padStart(40, "0")}` as Address, agentURI: "", settlement, priceUsd: price, routes: [],
    reputation: { raw: rep.backed, backed: rep.backed, disputes: 0, score: rep.score, volumeUsdMicros: 0n, totalSettledUsdMicros: 0n, distinctPayingMandates: 0, receipts: 0, washFlagged: 0, unbacked: 0, disputedReviews: 0, label: "payment-backed, not Sybil-proof" },
  });
  it("picks the cheapest seller that passes the minimum payment-backed reputation", async () => {
    const plan = planCheapestEligible([c(1, "0.50", { backed: 3, score: 90 }), c(2, "0.30", { backed: 0, score: null }), c(3, "0.40", { backed: 2, score: 40 }), c(4, "0.45", { backed: 1, score: 80 })], { minReputation: 70 });
    expect(plan.recommended!.agentId).toBe(4n);
    expect(plan.refused.map((r) => [Number(r.seller.agentId), r.reason])).toEqual([[2, "no_backed_reviews"], [3, "below_min_reputation"]]);
    expect(await offlinePlanner.choose("x", plan)).toBe(plan.recommended);
  });
  it("min reputation 0 accepts unreviewed sellers; settlement filter; ties by score then id", () => {
    const plan = planCheapestEligible([c(5, "0.50", { backed: 0, score: null }), c(6, "0.50", { backed: 1, score: 50 }), c(7, "0.10", { backed: 0, score: null }, "direct-hsk")], { minReputation: 0, settlements: ["hsp"] });
    expect(plan.eligible.map((s) => Number(s.agentId))).toEqual([6, 5]);
    expect(plan.refused[0]!.reason).toBe("settlement_not_allowed");
  });
  it("drops sellers that are not allowed payees of the mandate", () => {
    const plan = planCheapestEligible([c(1, "0.10", { backed: 0, score: null }), c(2, "0.50", { backed: 0, score: null })], { minReputation: 0, allowedPayeeAgentIds: [2n] });
    expect(plan.recommended!.agentId).toBe(2n);
    expect(plan.refused[0]!.reason).toBe("payee_not_allowed");
  });
  it("the optional LLM planner defaults to the current Claude model id (never used by tests or e2e)", () => {
    expect(DEFAULT_LLM_MODEL).toBe("claude-opus-5-5");
  });
});
