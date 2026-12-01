import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import { BuyerSdk, loadRegistration, offlinePlanner, planCheapestEligible, sellerBaseOf, sellerUrl, DEFAULT_LLM_MODEL, type SellerCandidate } from "../src/index.js";

const ZERO = "0x0000000000000000000000000000000000000000" as Address;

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

describe("seller base URL (path-prefixed sellers behind a reverse proxy)", () => {
  const routes = [{ path: "/translate" }, { path: "/a2a" }];
  it("keeps the path prefix of the web endpoint, minus the route path", () => {
    expect(sellerBaseOf("https://sellers.chainpe.tech/translate-en-kr/translate", routes)).toBe("https://sellers.chainpe.tech/translate-en-kr");
    expect(sellerBaseOf("https://h.example/a/b/translate", routes)).toBe("https://h.example/a/b");
  });
  it("is the bare origin for non-prefixed sellers, no route list, or no matching route", () => {
    expect(sellerBaseOf("https://h.example/translate", routes)).toBe("https://h.example");
    expect(sellerBaseOf("http://127.0.0.1:8812/translate", routes)).toBe("http://127.0.0.1:8812");
    expect(sellerBaseOf("https://h.example/translate-en-kr/translate", [])).toBe("https://h.example");
    expect(sellerBaseOf("https://h.example/x/other", routes)).toBe("https://h.example");
  });
  it("joins without dropping the prefix (new URL(path, base) would)", () => {
    expect(sellerUrl("https://sellers.chainpe.tech/translate-en-kr", "/translate").href).toBe("https://sellers.chainpe.tech/translate-en-kr/translate");
    expect(sellerUrl("https://sellers.chainpe.tech/translate-en-kr/", "/translate").href).toBe("https://sellers.chainpe.tech/translate-en-kr/translate");
    expect(sellerUrl("http://127.0.0.1:8812", "/translate").href).toBe("http://127.0.0.1:8812/translate");
  });
});

describe("hire: request URL and origin/base guards", () => {
  const sdk = new BuyerSdk({ hskRpcUrl: "http://127.0.0.1:1", hskChainId: 177, registries: { identity: ZERO, reputation: ZERO, receipts: ZERO, mandates: ZERO, trustedGuardians: [] }, agentKey: `0x${"11".repeat(32)}`, guardianUrl: "http://127.0.0.1:1", guardianToken: "t", local: true });
  const seller = (baseUrl: string) => ({ agentId: 1n, name: "s", endpoint: "", baseUrl, agentWallet: ZERO, agentURI: "", settlement: "hsp" as const, priceUsd: "0.5", routes: [] });
  const quoteUrl = async (baseUrl: string, path: string) => {
    const seen: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (u: URL | string) => (seen.push(String(u)), new Response("{}", { status: 404 }))) as typeof fetch;
    try {
      await expect(sdk.hire({ seller: seller(baseUrl), mandateId: `0x${"00".repeat(32)}`, path })).rejects.toThrow(/expected 402, got 404/);
    } finally {
      globalThis.fetch = real;
    }
    return seen[0];
  };
  it("requests <base prefix><route path> for prefixed and non-prefixed sellers", async () => {
    expect(await quoteUrl("https://sellers.chainpe.tech/translate-en-kr", "/translate")).toBe("https://sellers.chainpe.tech/translate-en-kr/translate");
    expect(await quoteUrl("https://h.example", "/translate")).toBe("https://h.example/translate");
  });
  it("refuses paths that leave the origin or climb out of the base prefix", async () => {
    await expect(sdk.hire({ seller: seller("https://h.example/p"), mandateId: `0x${"00".repeat(32)}`, path: "//evil.example/x" })).rejects.toThrow(/plain path/);
    await expect(sdk.hire({ seller: seller("https://h.example/p"), mandateId: `0x${"00".repeat(32)}`, path: "/../other/x" })).rejects.toThrow(/base path/);
  });
});
