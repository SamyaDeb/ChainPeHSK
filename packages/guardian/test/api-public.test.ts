/** Phase 4 §3.5: the PUBLIC read-only Guardian routes — no token, no secrets / failure texts, CORS only for the web origin. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLogger } from "@chainpe/node-kit";
import { SqliteStore } from "../src/store.js";
import { startApi, type RunningApi } from "../src/api.js";
import type { Engine } from "../src/engine.js";

const H = `0x${"ab".repeat(32)}`;
let api: RunningApi;
let store: SqliteStore;
beforeAll(async () => {
  store = new SqliteStore(":memory:");
  store.createPayment({ checkoutHash: H, rail: "hsp", state: "RECEIVED", mandateId: `0x${"01".repeat(32)}`, mock: true, data: { req: {}, rail: "hsp", label: "HSP mock (local, not real HSP)", attempt: 1, payer: "0x1", payTo: "0x2", signerKind: "mpc", prevention: true, mock: true, signature: `0x${"99".repeat(65)}`, failure: "rpc error at http://internal-rpc:8545/secret-path" } });
  store.transition(H, "RECEIVED", "REFUSED", { refusal: { code: "PAYEE_NOT_ALLOWED", detail: "payee 9 not in mandate" } });
  const engine = { store, isDone: (r: { state: string }) => r.state === "REFUSED" } as unknown as Engine;
  api = await startApi(engine, { host: "127.0.0.1", port: 0, token: "t".repeat(40), log: createLogger("test", { level: "error" } as never), hskChainId: 133, mandateRegistry: `0x${"00".repeat(20)}`, webOrigin: "https://proof.example.org" });
});
afterAll(async () => {
  await api.close();
});

describe("public Guardian routes", () => {
  it("list needs no token, carries the mock label, never the signature or failure text", async () => {
    const r = await fetch(`${api.url}/v1/public/payments`, { headers: { origin: "https://proof.example.org" } });
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://proof.example.org");
    const text = await r.text();
    const j = JSON.parse(text) as { payments: Record<string, unknown>[] };
    expect(j.payments[0]).toMatchObject({ checkoutHash: H, state: "REFUSED", mock: true, label: "HSP mock (local, not real HSP)", refusal: { code: "PAYEE_NOT_ALLOWED" } });
    expect(text).not.toContain("99".repeat(65));
    expect(text).not.toContain("internal-rpc");
    expect(text).not.toContain("payee 9 not in mandate"); // ADR-012 B1: refusal details are free text — codes only
  });
  it("no CORS header for another origin; private routes still need the token", async () => {
    const r = await fetch(`${api.url}/v1/public/payments`, { headers: { origin: "https://evil.example" } });
    expect(r.headers.get("access-control-allow-origin")).toBeNull();
    expect((await fetch(`${api.url}/v1/payments/${H}`)).status).toBe(401);
    expect((await fetch(`${api.url}/v1/public/payments`, { method: "POST" })).status).toBe(405);
  });
  it("SSE emits state + time only, then the public record", async () => {
    const r = await fetch(`${api.url}/v1/public/payments/${H}/events`);
    const text = await r.text();
    expect(text).toContain("event: state");
    expect(text).toContain('"state":"REFUSED"');
    expect(text).toContain("event: end");
    expect(text).not.toContain("payee 9 not in mandate\\\"}}"); // detail only inside the final record's refusal
    expect(text).not.toContain("internal-rpc");
  });
  it("ADR-012 B2: the public SSE is capped per IP", async () => {
    const { PUBLIC_SSE_LIMITS } = await import("../src/api.js");
    // make the payment non-terminal so streams stay open
    store.createPayment({ checkoutHash: `0x${"cd".repeat(32)}`, rail: "hsp", state: "RECEIVED", mandateId: `0x${"01".repeat(32)}`, mock: true, data: { req: {}, rail: "hsp", label: "x", attempt: 1, payer: "0x1", payTo: "0x2", signerKind: "mpc", prevention: true, mock: true } });
    const ctl = new AbortController();
    const opened = await Promise.all(Array.from({ length: PUBLIC_SSE_LIMITS.perIp }, () => fetch(`${api.url}/v1/public/payments/0x${"cd".repeat(32)}/events`, { signal: ctl.signal })));
    expect(opened.every((r) => r.status === 200)).toBe(true);
    const extra = await fetch(`${api.url}/v1/public/payments/0x${"cd".repeat(32)}/events`);
    expect(extra.status).toBe(429);
    ctl.abort();
  });
});
