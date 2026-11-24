/** Phase 5 web units: new routes; the Card view renders hostile strings inert (text only, https links only). */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { keccak256, stringToBytes } from "viem";
import type { AccountabilityCard, LedgerNetwork } from "@chainpe/ledger";
import { parseHash } from "../src/lib/router";
import { CardView } from "../src/components/CardView";

const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const net = {
  schema: 1, name: "testnet", label: "HSK testnet", generatedAt: "",
  hsk: { chainId: 133, rpcs: ["https://testnet.hsk.xyz"], explorer: "https://testnet-explorer.hskchain.net", identity: "0x1", reputation: "0x2", mandates: "0x3", receipts: "0x4", fromBlock: "0" },
  paymentChains: [{ chainId: 84532, name: "Base Sepolia", rpcs: [], explorer: "https://sepolia.basescan.org", token: "0x5", maxRange: 200 }],
  guardians: [], payers: [], mockRelayers: [], ourSellerAgentIds: [],
} as unknown as LedgerNetwork;

describe("Phase 5 routes", () => {
  it("card, agent profile and mandate statement routes validate their argument", () => {
    expect(parseHash(`#/proof/card/${H(1)}`)).toEqual({ page: "card", arg: H(1) });
    expect(parseHash("#/proof/card/<img>")).toEqual({ page: "notfound", arg: "bad receipt hash" });
    expect(parseHash("#/agents/3")).toEqual({ page: "agent", arg: "3" });
    expect(parseHash("#/agents/3x")).toEqual({ page: "notfound", arg: "bad agent id" });
    expect(parseHash(`#/mandate/${H(2)}`)).toEqual({ page: "mandate", arg: H(2) });
    expect(parseHash("#/mandate/javascript:x")).toEqual({ page: "notfound", arg: "bad mandate id" });
  });
});

describe("CardView renders untrusted strings inert", () => {
  const evil = `<img src=x onerror=alert(1)><script>alert(2)</script>`;
  const reasonJson = JSON.stringify({ code: "wrong_content", note: `${evil} javascript:alert(3)`, receiptHash: H(0x30) });
  const card: AccountabilityCard = {
    receiptHash: H(0x30), rail: "hsp", label: "HSP mock",
    authorized: { principal: "0x476410BeD24520F0649530204E9B6f6B9c34bee0", mandateId: H(0x10), mandateTx: H(0x11), budget: "5.00", approval: "mandate" },
    requested: { agentKey: "0x30CCd3EE7aAcd2723b0C9bd62Af05c5C12699dA1", closedMandate: H(0x41) },
    reserved: { guardian: "0xE488E269fb61eb7F465a9A3c508AE5063DDd2bDF", reserveTx: H(0x24) },
    cosigned: { mode: "mpc", status: "co-signed (chain-proven)", cosigner: "0x23c1c6544b8544859fb8615301c1A9b5F55e590B", rulesPassed: 11, rulesSource: "co-signer records" },
    paid: { hsp: { paymentRequestId: evil, flowId: evil, status: "payment-safe", label: "HSP mock" }, tx: H(0x25), paymentChainId: 84532, amount: "0.20" },
    delivered: { sellerAgentId: "3", deliveryHash: H(0x40), acknowledged: true, disputed: true, disputeTx: H(0x50), reasonHash: keccak256(stringToBytes(reasonJson)) },
    anchored: { anchorTx: H(0x32) }, verified: true, liability: "Authorized by principal …", provenance: { "paid.hsp": { source: "records", note: evil } },
  };
  it("no element or handler is created from a registration / HSP / dispute string; links only to the explorer", () => {
    const html = renderToStaticMarkup(createElement(CardView, { net, card, reasonJson }));
    // only real tags count: attribute VALUES and text nodes hold the (escaped) hostile text — check tag and attribute names
    const tags = (html.replace(/"[^"]*"/g, '""').match(/<[^>]+>/g) ?? []).join("");
    expect(tags).not.toMatch(/<img|<script|<iframe|\son[a-z]+=/i);
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("Buyer&#x27;s note — an unverified claim (hash matches chain)");
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!);
    expect(hrefs.length).toBeGreaterThan(4);
    for (const h of hrefs) expect(h.startsWith("https://testnet-explorer.hskchain.net/tx/0x") || h.startsWith("https://sepolia.basescan.org/tx/0x") || h === "#/agents/3").toBe(true);
    expect(html).toContain("HSP mock");
    expect(html).toContain("our records");
  });
});
