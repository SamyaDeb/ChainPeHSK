/** apps/web logic units: router, safe links (XSS: only validated hex / https), network config guard. */
import { describe, expect, it, vi } from "vitest";
import { canonicalHash, parseHash, pasteTarget } from "../src/lib/router";
import { safeHttpsUrl, txUrl, addressUrl, usd, chainName } from "../src/lib/net";
import type { LedgerNetwork } from "@chainpe/ledger";

const net = {
  schema: 1, name: "testnet", label: "HSK testnet", generatedAt: "",
  hsk: { chainId: 133, rpcs: ["https://testnet.hsk.xyz"], explorer: "https://testnet-explorer.hskchain.net", identity: "0x1", reputation: "0x2", mandates: "0x3", receipts: "0x4", fromBlock: "0" },
  paymentChains: [{ chainId: 84532, name: "Base Sepolia", rpcs: [], explorer: "https://sepolia.basescan.org", token: "0x5", maxRange: 200 }],
  guardians: [], payers: [], mockRelayers: [], ourSellerAgentIds: [],
} as unknown as LedgerNetwork;

describe("hash router", () => {
  it("routes, validates receipt hashes, and has a not-found page", () => {
    expect(parseHash("")).toEqual({ page: "landing" });
    expect(parseHash("#/proof")).toEqual({ page: "proof" });
    expect(parseHash(`#/proof/0x${"AB".repeat(32)}`)).toEqual({ page: "proof", arg: `0x${"ab".repeat(32)}` });
    expect(parseHash("#/proof/<script>")).toEqual({ page: "notfound", arg: "bad receipt hash" });
    expect(parseHash("#/nope")).toEqual({ page: "notfound" });
    expect(parseHash("#/mandate")).toEqual({ page: "mandate" });
  });
  it("internal pages: developers, aliases to canonical hashes, paste targets", () => {
    const h = `0x${"AB".repeat(32)}`;
    expect(parseHash("#/developers")).toEqual({ page: "developers" });
    expect(parseHash("#/developers/x")).toEqual({ page: "notfound" });
    expect(canonicalHash(`#/card/${h}`)).toBe(`#/proof/card/${h}`);
    expect(parseHash(`#/card/${h}`)).toEqual({ page: "card", arg: h.toLowerCase() });
    expect(parseHash("#/card/<script>")).toEqual({ page: "notfound", arg: "bad receipt hash" });
    expect(canonicalHash("#/agent/7")).toBe("#/agents/7");
    expect(parseHash("#/agent/7")).toEqual({ page: "agent", arg: "7" });
    for (const a of ["#/app", "#/app/mandates", "#/app/mandates/new", "#/app/approvals"]) expect(parseHash(a)).toEqual({ page: "mandate" });
    for (const c of ["#/", "#/proof", `#/proof/card/${h}`, "#/agents/3", "#/mandate", "#/try"]) expect(canonicalHash(c)).toBeNull();
    expect(pasteTarget(` ${h} `)).toBe(`#/proof/card/${h.toLowerCase()}`);
    expect(pasteTarget(h, "mandate")).toBe(`#/mandate/${h.toLowerCase()}`);
    expect(pasteTarget("#12")).toBe("#/agents/12");
    expect(pasteTarget("javascript:alert(1)")).toBeNull();
    expect(pasteTarget("0x1234")).toBeNull();
  });
});

describe("links from untrusted data", () => {
  it("only https: URLs become links (javascript:, data:, http: never)", () => {
    expect(safeHttpsUrl("https://seller.example/translate")).toBe("https://seller.example/translate");
    for (const bad of ["javascript:alert(1)", "data:text/html,<script>", "http://seller.example", "  javascript:x", 42, null]) expect(safeHttpsUrl(bad)).toBeNull();
  });
  it("explorer links only from validated hex and the network config; rehearsal chains have none", () => {
    const tx = `0x${"aa".repeat(32)}`;
    expect(txUrl(net, 133, tx)).toBe(`https://testnet-explorer.hskchain.net/tx/${tx}`);
    expect(txUrl(net, 84532, tx)).toBe(`https://sepolia.basescan.org/tx/${tx}`);
    expect(txUrl(net, 133, `${tx}"><img src=x>`)).toBeNull();
    expect(txUrl(net, 999, tx)).toBeNull();
    expect(addressUrl(net, 133, "0xabc")).toBeNull();
    expect(txUrl({ ...net, hsk: { ...net.hsk, explorer: null } }, 133, tx)).toBeNull();
  });
  it("amounts and chain names", () => {
    expect(usd("200060")).toBe("0.20");
    expect(chainName(net, 133)).toBe("HSK testnet");
    expect(chainName({ ...net, name: "rehearsal" }, 133)).toBe("HSK (local rehearsal)");
    expect(chainName(net, 84532)).toBe("Base Sepolia");
  });
});

describe("network config guard", () => {
  it("refuses a network.json for another network than the build shows", async () => {
    // an unnamed build shows mainnet (live since 2026-11-30): a testnet file served to it must be refused
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ...net, name: "testnet" })));
    const { loadNetwork, NETWORK } = await import("../src/lib/net");
    expect(NETWORK).toBe("mainnet");
    await expect(loadNetwork()).rejects.toThrow(/this build shows "mainnet"/);
    vi.unstubAllGlobals();
  });
});
