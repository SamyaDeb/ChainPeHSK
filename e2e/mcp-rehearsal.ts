/**
 * Phase 6 e2e #5 — the Claude Desktop MCP server over REAL stdio (the exact process Claude Desktop launches:
 * `node packages/mcp/dist/cli.js`), driven by an MCP client: find_agents → mandate_status → hire_agent without confirm
 * (a quote, nothing paid) → hire_agent with confirm: true + quoteId (a real paid hire through the Guardian) → the Card →
 * list_receipts with the 5-step Verify. The server's environment holds ONLY an agent key (it refuses payer material).
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress } from "viem";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { BASE_SEPOLIA, HSK_TESTNET, ROOT, rehearsal, roleKey } from "../scripts/lib/profile.js";
import { buildLedgerNetwork } from "../scripts/lib/ledger-net.js";
import { check, evidence, main, registerMandate, setup, short, step, summary } from "./lib/testnet.js";

const title = "PHASE 6 E2E — CLAUDE DESKTOP MCP SERVER (stdio, real hire)";
const S = "e2e/mcp-rehearsal.ts";

await main(title, async () => {
  const c = await setup(["hspE2e"]);
  const translate = c.stack.sellers.find((s) => s.slug === "kr-market-data")!; // 0.20 per brief
  const { mandateId, txHash } = await registerMandate(c, { payer: getAddress(c.stack.mpcPayer), paymentChainId: BigInt(BASE_SEPOLIA), token: getAddress(c.stack.paymentUsdc), allowedPayeeAgentIds: [BigInt(translate.agentId)], budget: 500_000n, maxPerPayment: 300_000n, approvalThreshold: 300_000n });
  evidence(S, HSK_TESTNET, txHash, "MandateRegistry.register (MCP mandate)", "HSK testnet (no payment)");
  const dir = mkdtempSync(join(tmpdir(), "chainpe-mcp-"));
  const netFile = join(dir, "network.json");
  writeFileSync(netFile, JSON.stringify(buildLedgerNetwork()));
  const env: Record<string, string> = {
    PATH: process.env.PATH!, HOME: process.env.HOME!, CHAINPE_NETWORK_JSON: netFile, CHAINPE_AGENT_KEY: roleKey(c.env, "AGENT_KEY"), CHAINPE_MANDATE_ID: mandateId,
    CHAINPE_GUARDIAN_URL: c.stack.guardian.url, CHAINPE_GUARDIAN_TOKEN: c.stack.guardian.apiToken, CHAINPE_SELLER_URLS: JSON.stringify(Object.fromEntries(c.stack.sellers.filter((s) => s.settlement === "hsp").map((s) => [s.agentId, s.url]))),
    CHAINPE_LOCAL: rehearsal() ? "yes" : "no", CHAINPE_WEB_URL: "http://127.0.0.1:4174",
  };
  const client = new Client({ name: "chainpe-e2e", version: "1" });
  await client.connect(new StdioClientTransport({ command: "node", args: [join(ROOT, "packages/mcp/dist/cli.js")], env, stderr: "pipe" }));
  try {
    const { tools } = await client.listTools();
    check(tools.length === 4, `4 tools over stdio (${tools.map((t) => t.name).join(", ")})`);
    const txt = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;
    const fa = await client.callTool({ name: "find_agents", arguments: {} });
    check(/untrusted_data/.test(txt(fa)) && txt(fa).includes(translate.agentId), "find_agents lists the sellers as labelled untrusted data");
    const ms = await client.callTool({ name: "mandate_status", arguments: {} });
    check(txt(ms).includes('"remaining": "0.500000"'), "mandate_status: 0.50 remaining (from chain)");
    step("find_agents + mandate_status", `seller #${translate.agentId} found · mandate ${short(mandateId)} 0.50 left`);
    const body = JSON.stringify({ markets: ["KRW-BTC"] });
    const q = await client.callTool({ name: "hire_agent", arguments: { agentId: translate.agentId, path: "/brief", body } });
    const quoteId = (q.structuredContent as { quoteId?: string })?.quoteId;
    check(/Not paid yet/.test(txt(q)) && quoteId, "hire_agent without confirm → a quote, nothing paid");
    const ms2 = await client.callTool({ name: "mandate_status", arguments: {} });
    check(txt(ms2).includes('"spent": "0.000000"'), "nothing spent after the unconfirmed call");
    const t0 = Date.now();
    const h = await client.callTool({ name: "hire_agent", arguments: { agentId: translate.agentId, path: "/brief", body, confirm: true, quoteId } }, undefined, { timeout: 900_000 });
    const out = (h.structuredContent as { untrusted_data?: { status: string; receiptHash?: string; anchorTx?: string; card?: { label?: string }; label?: string } }).untrusted_data!;
    check(out.status === "delivered" && out.receiptHash, `hire_agent (confirm + quoteId) delivered: ${out.status}`);
    check(out.card && out.card.label, `the Card came back (label "${out.card?.label}")`);
    evidence(S, HSK_TESTNET, out.anchorTx, "ReceiptRegistry.anchor (MCP hire)", c.stack.hspMode === "live" ? "HSP live" : "HSP mock");
    step("hire_agent (real)", `receipt ${short(out.receiptHash)} · ${out.label} · ${Math.round((Date.now() - t0) / 1000)} s`);
    const lr = await client.callTool({ name: "list_receipts", arguments: { limit: 5 } });
    const rows = (lr.structuredContent as { untrusted_data: { receiptHash: string; verify: { ok: boolean; steps: string } }[] }).untrusted_data;
    const mine = rows.find((r) => r.receiptHash.toLowerCase() === out.receiptHash!.toLowerCase());
    check(mine?.verify.ok, `list_receipts: the new receipt re-verifies (${mine?.verify.steps})`);
    step("list_receipts", `${rows.length} receipt(s) · ${mine?.verify.steps}`);
    const reuse = await client.callTool({ name: "hire_agent", arguments: { agentId: translate.agentId, path: "/brief", body, confirm: true, quoteId } });
    check(reuse.isError === true, "a used quoteId cannot pay twice");
  } finally {
    await client.close();
  }
  summary(title);
});
