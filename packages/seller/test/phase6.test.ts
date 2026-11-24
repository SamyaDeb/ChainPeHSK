/**
 * Phase 6 seller pieces: the A2A Agent Card validates against the SAVED A2A v0.3.0 JSON schema; message/send parsing and
 * the Task mapping; the open registry's signed request / bind (chain-bound, expiry, proof of control) and its untrusted-
 * input checks (ADR-020 D4, D6).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Ajv } from "ajv";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { agentCard, routeRequest, taskFromHttp } from "../src/a2a.js";
import { agentUriHash, checkAgentUri, checkRegistrationFile, RegistryInputError, signBind, signRegisterRequest, verifyRegisterRequest } from "../src/open-registry.js";
import { registrationFile } from "../src/registration.js";
import type { SellerFile } from "../src/route-config.js";

const schema = JSON.parse(readFileSync(fileURLToPath(new URL("../../../docs/reference/a2a/a2a-v0.3.0.schema.json", import.meta.url)), "utf8")) as { definitions: Record<string, unknown> };
const ajv = new Ajv({ strict: false, allErrors: true });
const valid = (def: string) => ajv.compile({ $ref: `#/definitions/${def}`, definitions: schema.definitions });

const file: SellerFile = { name: "EN→KR Translation Agent", slug: "translate-en-kr", description: "", port: 9101, host: "127.0.0.1", upstream: "http://127.0.0.1:9001", settlement: "hsp", paymentChainId: 84532, tag: "translate", routes: [{ method: "POST", path: "/translate", priceUsd: "0.20" }] };
const REG = "0x1111111111111111111111111111111111111111" as const;

describe("A2A v0.3.0 agent card + message/send", () => {
  it("the card validates against the saved JSON schema and names the ERC-8004 identity + ChainPe extension (no x402 claim)", () => {
    const card = agentCard({ file, baseUrl: "https://sellers.example/translate", agentId: "3", identityRegistry: REG, hskChainId: 133, merchantName: "ChainPe", paymentNetwork: "eip155:84532" });
    const v = valid("AgentCard");
    expect(v(card), JSON.stringify(v.errors)).toBe(true);
    expect(card.protocolVersion).toBe("0.3.0");
    expect(card.capabilities.extensions[0]!.params).toMatchObject({ erc8004: { agentId: "3", agentRegistry: `eip155:133:${REG}` }, x402Compatible: false });
    // a card missing a required field fails (the validator is real)
    expect(v({ ...card, skills: undefined })).toBe(false);
  });

  it("registration file lists the A2A service (DATA-FORMATS §8)", () => {
    const r = registrationFile({ file, agentId: "3", identityRegistry: REG, hskChainId: 133, merchantName: "ChainPe", paymentChainId: 84532, baseUrl: "https://s.example" });
    expect(r.services).toContainEqual({ name: "A2A", endpoint: "https://s.example/.well-known/agent-card.json", version: "0.3.0" });
  });

  it("parses message/send strictly; maps 402 → input-required, 200 → completed (valid Tasks), errors → failed", () => {
    const msg = (parts: unknown[], metadata?: Record<string, unknown>) => ({ jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { kind: "message", role: "user", messageId: "m1", parts, ...(metadata ? { metadata } : {}) } } });
    expect(routeRequest(file, { ...msg([]), method: "tasks/get" })).toMatchObject({ ok: false, code: -32601 });
    expect(routeRequest(file, { jsonrpc: "1.0" })).toMatchObject({ ok: false, code: -32600 });
    expect(routeRequest(file, msg([{ kind: "data", data: { path: "/admin", body: {} } }]))).toMatchObject({ ok: false, code: -32602 });
    expect(routeRequest(file, msg([{ kind: "text", text: "not json" }]))).toMatchObject({ ok: false, code: -32602 });
    const ok = routeRequest(file, msg([{ kind: "data", data: { path: "/translate", body: { text: "Thank you." } } }], { "io.chainpe.payment": "eyJ4IjoxfQ==" }));
    expect(ok).toMatchObject({ ok: true, path: "/translate", body: JSON.stringify({ text: "Thank you." }), payment: "eyJ4IjoxfQ==" });
    const vTask = valid("Task");
    const quote = { chainpe: 1, settlement: "hsp", checkout: { payTo: REG }, checkoutSig: "0x", checkoutHash: `0x${"a".repeat(64)}`, mock: true };
    const t402 = taskFromHttp({ status: 402, json: quote, contextId: "c1" });
    expect(vTask(t402), JSON.stringify(vTask.errors)).toBe(true);
    expect(t402.status.state).toBe("input-required");
    expect(t402.status.message.metadata["io.chainpe.payment.status"]).toBe("payment-required");
    const t200 = taskFromHttp({ status: 200, bodyText: '{"ko":"감사합니다"}', contentType: "application/json", delivery: { deliveryHash: `0x${"b".repeat(64)}`, sellerSig: "0x12" }, contextId: "c1", checkoutHash: `0x${"a".repeat(64)}` });
    expect(vTask(t200), JSON.stringify(vTask.errors)).toBe(true);
    expect(t200.status.state).toBe("completed");
    expect(Buffer.from(String(t200.artifacts![0]!.metadata["io.chainpe.bodyBase64"]), "base64").toString("utf8")).toBe('{"ko":"감사합니다"}');
    expect(taskFromHttp({ status: 409, json: { error: "already_served" }, contextId: "c1" }).status.state).toBe("failed");
  });
});

describe("open registry: chain-bound signed request + bind", () => {
  const key = generatePrivateKey();
  const wallet = privateKeyToAccount(key).address;
  const uri = "https://seller.example/.well-known/agent-registration.json";
  const now = 1_800_000_000;

  it("a valid request verifies; wrong chain, expiry, tampered URI, foreign signer, malformed → refused", async () => {
    const s = await signRegisterRequest({ walletKey: key, chainId: 133, agentURI: uri, now });
    expect((await verifyRegisterRequest(s, { chainId: 133, now })).request.agentWallet).toBe(wallet);
    await expect(verifyRegisterRequest(s, { chainId: 177, now })).rejects.toThrow(/re-sign for this chain/);
    await expect(verifyRegisterRequest(s, { chainId: 133, now: now + 2 * 86_400 })).rejects.toThrow(/expired/);
    await expect(verifyRegisterRequest({ ...s, agentURI: "https://evil.example/x.json" }, { chainId: 133, now })).rejects.toThrow(/agentURIHash/);
    const other = await signRegisterRequest({ walletKey: generatePrivateKey(), chainId: 133, agentURI: uri, now });
    await expect(verifyRegisterRequest({ ...s, signature: other.signature }, { chainId: 133, now })).rejects.toThrow(/no proof of control/);
    await expect(verifyRegisterRequest({ ...s, kind: "x" }, { chainId: 133, now })).rejects.toThrow(RegistryInputError);
    await expect(signRegisterRequest({ walletKey: key, chainId: 133, agentURI: uri, ttlS: 30 * 86_400 })).rejects.toThrow(/ttl/);
    expect(s.request.agentURIHash).toBe(agentUriHash(uri));
  });

  it("agentURI + registration file are untrusted input", () => {
    expect(() => checkAgentUri("http://seller.example/x.json")).toThrow(/https/);
    expect(() => checkAgentUri("https://user:pw@seller.example/x")).toThrow(/credentials/);
    expect(() => checkAgentUri("javascript:alert(1)")).toThrow();
    expect(() => checkAgentUri("https://x.example/" + "a".repeat(3000))).toThrow(/longer/);
    expect(checkAgentUri("http://127.0.0.1:9/x", { local: true })).toBe("http://127.0.0.1:9/x");
    const good = JSON.stringify({ type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1", name: "Outside seller", services: [{ name: "web", endpoint: "https://s.example/run" }], "io.chainpe": { settlement: "hsp", priceUsd: "0.25" } });
    expect(checkRegistrationFile(good).priceUsd).toBe("0.25");
    expect(() => checkRegistrationFile(good.replace("Outside seller", "Evil‮seller"))).toThrow(/printable/);
    expect(() => checkRegistrationFile(good.replace('"hsp"', '"x402"'))).toThrow(/settlement/);
    expect(() => checkRegistrationFile(good.replace("https://s.example/run", "http://s.example/run"))).toThrow(/https/);
    expect(() => checkRegistrationFile("x".repeat(20_000))).toThrow(/larger/);
  });

  it("the seller signs a bind only for its own wallet, the expected chain + registry, and a ≤ 5-minute deadline", async () => {
    const bind = { agentId: "42", chainId: 133, identityRegistry: REG, owner: "0x2222222222222222222222222222222222222222" as const, newWallet: wallet, deadline: String(now + 200) };
    expect(await signBind({ walletKey: key, bind, expect: { chainId: 133, identityRegistry: REG }, now })).toMatch(/^0x[0-9a-f]{130}$/);
    await expect(signBind({ walletKey: key, bind: { ...bind, newWallet: "0x3333333333333333333333333333333333333333" }, expect: { chainId: 133, identityRegistry: REG }, now })).rejects.toThrow(/another wallet/);
    await expect(signBind({ walletKey: key, bind: { ...bind, chainId: 177 }, expect: { chainId: 133, identityRegistry: REG }, now })).rejects.toThrow(/another chain/);
    await expect(signBind({ walletKey: key, bind: { ...bind, deadline: String(now + 3600) }, expect: { chainId: 133, identityRegistry: REG }, now })).rejects.toThrow(/deadline/);
  });
});
