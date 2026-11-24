/**
 * Phase 6 e2e #6 — the A2A surface (A2A v0.3.0; ADR-020 D6), rehearsal or `--network testnet`:
 *   GET /.well-known/agent-card.json validates against the SAVED v0.3.0 JSON schema (docs/reference/a2a/) → the
 *   registration file lists the A2A endpoint → JSON-RPC message/send UNPAID answers Task input-required with
 *   io.chainpe.payment.status = payment-required and the seller-signed checkout → the buyer SDK's normal hire() runs over
 *   the A2A transport (verify checkout → closed mandate → Guardian → paid message/send) → Task completed with the delivery
 *   + signed deliveryHash → receipt anchored.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress } from "viem";
import { Ajv } from "ajv";
import { a2aTransport } from "@chainpe/buyer";
import { BASE_SEPOLIA, HSK_TESTNET, ROOT } from "../scripts/lib/profile.js";
import { check, evidence, main, registerMandate, setup, short, step, summary } from "./lib/testnet.js";

const title = "PHASE 6 E2E — A2A (agent card + message/send round trip)";
const S = "e2e/a2a.ts";

await main(title, async () => {
  const c = await setup(["hspE2e"]);
  const seller = c.stack.sellers.find((s) => s.slug === "kr-market-data")!; // 0.20 per brief
  const card = (await (await fetch(`${seller.url}/.well-known/agent-card.json`)).json()) as { url: string; protocolVersion: string; capabilities: { extensions: { uri: string; params: { erc8004: { agentId: string } } }[] } };
  const schema = JSON.parse(readFileSync(join(ROOT, "docs/reference/a2a/a2a-v0.3.0.schema.json"), "utf8")) as { definitions: Record<string, unknown> };
  const ajv = new Ajv({ strict: false, allErrors: true });
  const validate = ajv.compile({ $ref: "#/definitions/AgentCard", definitions: schema.definitions });
  check(validate(card), `agent card validates against the A2A v0.3.0 JSON schema ${validate.errors ? JSON.stringify(validate.errors.slice(0, 2)) : ""}`);
  check(card.protocolVersion === "0.3.0" && card.capabilities.extensions[0]!.params.erc8004.agentId === seller.agentId, "card names A2A 0.3.0 + the ERC-8004 agentId (extension)");
  const reg = (await (await fetch(`${seller.url}/.well-known/agent-registration.json`)).json()) as { services: { name: string; endpoint: string; version?: string }[] };
  check(reg.services.some((s) => s.name === "A2A" && s.endpoint.endsWith("/.well-known/agent-card.json") && s.version === "0.3.0"), "registration file services include the A2A endpoint");
  step("agent card", `${card.url} · schema-valid (v0.3.0) · extension ${card.capabilities.extensions[0]!.uri.split("#")[1]}`);

  const rpc = (body: unknown) => fetch(card.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<{ result?: { kind: string; id: string; status: { state: string; message: { metadata: Record<string, unknown> } } }; error?: { code: number } }>);
  const msg = (metadata?: Record<string, unknown>) => ({ jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { kind: "message", role: "user", messageId: `m-${Date.now()}`, parts: [{ kind: "data", data: { path: "/brief", body: { text: "Thank you." } } }], ...(metadata ? { metadata } : {}) } } });
  check((await rpc({ jsonrpc: "2.0", id: 1, method: "tasks/cancel", params: {} })).error?.code === -32601, "unknown method → -32601");
  const unpaid = await rpc(msg());
  check(unpaid.result?.kind === "task" && unpaid.result.status.state === "input-required", "unpaid message/send → Task input-required");
  check(unpaid.result!.status.message.metadata["io.chainpe.payment.status"] === "payment-required", "metadata io.chainpe.payment.status = payment-required (+ the signed checkout)");
  step("message/send (unpaid)", `task ${short(unpaid.result!.id)} input-required · payment-required`);

  const { mandateId, txHash } = await registerMandate(c, { payer: getAddress(c.stack.mpcPayer), paymentChainId: BigInt(BASE_SEPOLIA), token: getAddress(c.stack.paymentUsdc), allowedPayeeAgentIds: [BigInt(seller.agentId)], budget: 300_000n, maxPerPayment: 300_000n, approvalThreshold: 300_000n });
  evidence(S, HSK_TESTNET, txHash, "MandateRegistry.register (A2A mandate)", "HSK testnet (no payment)");
  const { sellers } = await c.buyer.discover();
  const cand = { ...sellers.find((s) => s.agentId.toString() === seller.agentId)!, baseUrl: seller.url, endpoint: seller.url };
  const body = JSON.stringify({ markets: ["KRW-BTC"] });
  const res = await c.buyer.hire({ seller: cand, mandateId, path: "/brief", body, waitMs: 600_000, transport: a2aTransport({ rpcUrl: card.url, path: "/brief", body }) });
  check(res.status === "delivered" && res.receipt && res.deliveryHash, `paid message/send → Task completed → delivered + anchored (${res.status})`);
  const label = c.stack.hspMode === "live" ? "HSP live" : "HSP mock";
  evidence(S, BASE_SEPOLIA, String(res.payment.paymentTx ?? ""), `EIP-3009 transferWithAuthorization (A2A hire, ${label})`, label);
  evidence(S, HSK_TESTNET, res.receipt!.anchorTx, "ReceiptRegistry.anchor (A2A hire)", label);
  step("message/send (paid)", `deliveryHash ${short(res.deliveryHash)} signed by the agentWallet · receipt ${short(res.receipt!.receiptHash)}`);
  summary(title);
});
