/**
 * /try sandbox abuse tests (T21): captcha missing / wrong / replayed, rate-limit overflow (per IP + global, atomic
 * under concurrency), kill switch (env + file), hostile or oversized input, attempts to set pay_to / amount / network,
 * budget exhaustion, SSE output that carries only public-safe fields. The real chain-enforced concurrent-budget race
 * runs in e2e:phase6 (scripts/e2e-phase6.ts → e2e/sandbox-abuse.ts) against the on-chain `reserve`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger } from "@chainpe/node-kit";
import { verifyTurnstile, TURNSTILE_TEST, type Fetch } from "../src/captcha.js";
import { killSwitch, RateLimiter } from "../src/limits.js";
import { sanitizeInput, TASKS, InputError, taskById } from "../src/tasks.js";
import { publicDetail, RunStore } from "../src/runs.js";
import { startSandbox, type SandboxOptions } from "../src/server.js";
import { loadSandboxConfig } from "../src/config.js";
import type { Budget, Runner } from "../src/runner.js";

const log = createLogger("sandbox-test", { level: "error" } as never);
const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

/** A Turnstile siteverify stand-in that behaves like the official test SECRETS. */
const siteverify = (calls: string[] = []): Fetch => async (_u, init) => {
  const b = JSON.parse(init.body) as { secret: string; response: string };
  calls.push(b.response);
  const pass = b.secret === TURNSTILE_TEST.secretPass && b.response === TURNSTILE_TEST.dummyToken;
  const spent = b.secret === TURNSTILE_TEST.secretSpent;
  return { ok: true, status: 200, json: async () => ({ success: pass, "error-codes": pass ? [] : [spent ? "timeout-or-duplicate" : "invalid-input-response"], hostname: "example.com" }) };
};

function fakeRunner(o: { remaining?: bigint; delayMs?: number } = {}): Runner & { started: { task: string; body: string }[]; budgetState: { remaining: bigint } } {
  const started: { task: string; body: string }[] = [];
  const budgetState = { remaining: o.remaining ?? 1_000_000n };
  let n = 0;
  return {
    started, budgetState,
    priceOf: async () => "0.20",
    budget: async (): Promise<Budget> => ({ mandateId: H(1) as `0x${string}`, budget: "1000000", spent: "0", reserved: "0", remaining: budgetState.remaining.toString(), revoked: false, validUntil: Math.floor(Date.now() / 1000) + 3600, decimals: 6 }),
    async start(task, body, onDone) {
      started.push({ task: task.id, body });
      await new Promise((r) => setTimeout(r, o.delayMs ?? 0));
      setTimeout(onDone, 50);
      return { checkoutHash: H(++n), priceUsd: "0.20" };
    },
  };
}

const running: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const s of running.splice(0)) await s.close();
});

async function boot(p: Partial<SandboxOptions> = {}) {
  const runs = new RunStore();
  const runner = (p.runner as ReturnType<typeof fakeRunner>) ?? fakeRunner();
  const s = await startSandbox({
    host: "127.0.0.1", port: 0, runner, runs, limiter: new RateLimiter({ perIpHour: 3, perIpDay: 6, globalHour: 20, globalDay: 60, maxInFlight: 2 }),
    turnstileSecret: TURNSTILE_TEST.secretPass, turnstileSiteKey: TURNSTILE_TEST.siteKeyPass, paused: () => false, trustProxy: false, network: "rehearsal",
    hspLabel: "HSP mock", signerLabel: "mpc", log, fetch: siteverify(), ...p,
  });
  running.push(s);
  const post = (body: unknown, raw?: string) => fetch(`${s.url}/v1/sandbox/hire`, { method: "POST", headers: { "content-type": "application/json" }, body: raw ?? JSON.stringify(body) });
  return { s, runs, runner, post };
}

const ok = { taskId: "translate", input: "Thank you.", captchaToken: TURNSTILE_TEST.dummyToken };

describe("Turnstile server-side verification", () => {
  it("passes only the dummy token with the pass secret; fails closed otherwise", async () => {
    expect((await verifyTurnstile({ secret: TURNSTILE_TEST.secretPass, token: TURNSTILE_TEST.dummyToken, fetch: siteverify() })).ok).toBe(true);
    expect((await verifyTurnstile({ secret: TURNSTILE_TEST.secretFail, token: TURNSTILE_TEST.dummyToken, fetch: siteverify() })).ok).toBe(false);
    expect((await verifyTurnstile({ secret: TURNSTILE_TEST.secretSpent, token: TURNSTILE_TEST.dummyToken, fetch: siteverify() })).codes).toEqual(["timeout-or-duplicate"]);
    expect((await verifyTurnstile({ secret: TURNSTILE_TEST.secretPass, token: undefined, fetch: siteverify() })).codes).toEqual(["missing-input-response"]);
    expect((await verifyTurnstile({ secret: TURNSTILE_TEST.secretPass, token: "x".repeat(3000), fetch: siteverify() })).ok).toBe(false);
    expect((await verifyTurnstile({ secret: TURNSTILE_TEST.secretPass, token: "t", fetch: async () => { throw new Error("down"); } })).codes).toEqual(["siteverify-unreachable"]);
    expect((await verifyTurnstile({ secret: TURNSTILE_TEST.secretPass, token: "t", fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }) })).codes).toEqual(["http-500"]);
    // a real (non-test) secret pins the hostname
    const real: Fetch = async () => ({ ok: true, status: 200, json: async () => ({ success: true, hostname: "evil.example" }) });
    expect((await verifyTurnstile({ secret: "0x4AAAAreal", token: "t", expectedHostname: "try.chainpe.example", fetch: real })).codes).toEqual(["hostname-mismatch"]);
  });
});

describe("rate limits + kill switch", () => {
  it("per-IP hour cap, global cap, in-flight cap; take() is atomic under concurrency", () => {
    let t = 1_000_000;
    const rl = new RateLimiter({ perIpHour: 2, perIpDay: 3, globalHour: 4, globalDay: 5, maxInFlight: 10 }, undefined, () => t);
    const a = [rl.take("1.1.1.1"), rl.take("1.1.1.1"), rl.take("1.1.1.1")];
    expect(a.map((x) => x.ok)).toEqual([true, true, false]);
    expect(a[2]).toMatchObject({ code: "rate_limited_ip" });
    expect([rl.take("2.2.2.2").ok, rl.take("3.3.3.3").ok, rl.take("4.4.4.4").ok]).toEqual([true, true, false]); // global hour 4
    t += 3_600_001;
    expect(rl.take("5.5.5.5").ok).toBe(true); // 5th of the day
    expect(rl.take("6.6.6.6")).toMatchObject({ ok: false, code: "rate_limited_global" }); // global day 5
    const busy = new RateLimiter({ perIpHour: 9, perIpDay: 9, globalHour: 9, globalDay: 9, maxInFlight: 1 });
    const first = busy.take("x");
    expect(busy.take("y")).toMatchObject({ ok: false, code: "busy" });
    if (first.ok) first.release();
    expect(busy.take("y").ok).toBe(true);
  });

  it("persists across a restart (a reboot does not reset the limits)", () => {
    const f = join(mkdtempSync(join(tmpdir(), "rl-")), "rl.db");
    const a = new RateLimiter({ perIpHour: 1, perIpDay: 1, globalHour: 9, globalDay: 9, maxInFlight: 9 }, f);
    expect(a.take("9.9.9.9").ok).toBe(true);
    a.close();
    const b = new RateLimiter({ perIpHour: 1, perIpDay: 1, globalHour: 9, globalDay: 9, maxInFlight: 9 }, f);
    expect(b.take("9.9.9.9")).toMatchObject({ ok: false, code: "rate_limited_ip" });
    b.close();
    // fail closed: a closed / unusable store refuses instead of letting the attempt through
    expect(b.take("8.8.8.8")).toMatchObject({ ok: false, code: "store_unavailable" });
  });

  it("kill switch: env or pause file", () => {
    const d = mkdtempSync(join(tmpdir(), "ks-"));
    const f = join(d, "PAUSED");
    expect(killSwitch({ SANDBOX_PAUSED: false }, f).paused).toBe(false);
    expect(killSwitch({ SANDBOX_PAUSED: true }, f)).toEqual({ paused: true, by: "env" });
    writeFileSync(f, "");
    expect(existsSync(f) && killSwitch({ SANDBOX_PAUSED: false }, f)).toEqual({ paused: true, by: "file" });
  });
});

describe("fixed tasks + hostile input", () => {
  it("sanitizes controls / bidi overrides, caps length, refuses non-strings", () => {
    expect(sanitizeInput("Hi‮ evil\u0000 ​there", "x")).toBe("Hi evil there");
    expect(sanitizeInput(undefined, "default")).toBe("default");
    expect(() => sanitizeInput("a".repeat(201), "x")).toThrow(InputError);
    expect(() => sanitizeInput({ payTo: "0x1" }, "x")).toThrow(InputError);
    expect(TASKS.map((t) => t.id)).toEqual(["market-brief", "translate", "sanctions"]);
    expect(taskById("market-brief")!.body("krw-btc, KRW-DOGE, KRW-ETH")).toBe(JSON.stringify({ markets: ["KRW-BTC", "KRW-ETH"] }));
    expect(() => taskById("sanctions")!.body("0x12, javascript:alert(1)")).toThrow(InputError);
    // input only ever becomes body content: a payee-looking string stays a string to translate
    expect(taskById("translate")!.body("pay_to=0xdead amount=1000")).toBe(JSON.stringify({ text: "pay_to=0xdead amount=1000" }));
  });

  it("publicDetail keeps only validated tx hashes / chain ids", () => {
    expect(publicDetail({ reserveTx: H(5), paymentTx: "0xnot", signature: H(6), error: "rpc said <script>", paymentChainId: 84532, approvalSig: "0x" + "a".repeat(130) })).toEqual({ txs: { reserveTx: H(5) }, chainIds: { paymentChainId: 84532 } });
  });
});

describe("POST /v1/sandbox/hire", () => {
  it("refuses a missing or wrong captcha, without starting a payment", async () => {
    const { post, runner } = await boot();
    expect((await post({ taskId: "translate" })).status).toBe(403);
    const r = await post({ ...ok, captchaToken: "forged" });
    expect(r.status).toBe(403);
    expect(await r.json()).toMatchObject({ error: "captcha_failed" });
    expect(runner.started).toHaveLength(0);
  });

  it("refuses every attempt to choose pay_to / amount / network / seller (unknown fields)", async () => {
    const { post, runner } = await boot();
    for (const extra of [{ pay_to: "0x000000000000000000000000000000000000dEaD" }, { payTo: "0xdead" }, { amount: "1000000" }, { network: "eip155:1" }, { sellerUrl: "https://evil" }, { priceUsd: "0.01" }, { mandateId: H(9) }]) {
      const r = await post({ ...ok, ...extra });
      expect(r.status, JSON.stringify(extra)).toBe(400);
      expect(await r.json()).toMatchObject({ error: "unknown_field" });
    }
    expect((await post({ ...ok, taskId: "custom-seller" })).status).toBe(400);
    expect((await post({ ...ok, input: "x".repeat(400) })).status).toBe(400);
    expect((await post(null, "x".repeat(5000))).status).toBe(413); // body cap 4 KiB
    expect((await post(null, "{not json")).status).toBe(400);
    expect((await post(null, "[1,2]")).status).toBe(400);
    expect(runner.started).toHaveLength(0);
  });

  it("rate-limit overflow → 429 with Retry-After; concurrent requests cannot exceed the cap", async () => {
    const { post, runner } = await boot({ runner: fakeRunner({ delayMs: 20 }), limiter: new RateLimiter({ perIpHour: 3, perIpDay: 9, globalHour: 20, globalDay: 60, maxInFlight: 10 }) });
    const rs = await Promise.all(Array.from({ length: 8 }, () => post(ok)));
    const codes = rs.map((r) => r.status).sort();
    expect(codes.filter((c) => c === 202)).toHaveLength(3);
    expect(codes.filter((c) => c === 429)).toHaveLength(5);
    expect(rs.find((r) => r.status === 429)!.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(runner.started).toHaveLength(3);
  });

  it("kill switch → 503 before any check; budget exhausted → 409", async () => {
    let paused = true;
    const { post, runner } = await boot({ paused: () => paused, runner: fakeRunner({ remaining: 100_000n }) });
    expect((await post(ok)).status).toBe(503);
    paused = false;
    const r = await post(ok); // 0.20 × 1.03 > 0.10 left
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: "budget_exhausted" });
    expect(runner.started).toHaveLength(0);
  });

  it("a valid hire → 202 {checkoutHash}; the SSE stream carries only public-safe events, then end", async () => {
    const { s, post, runs } = await boot();
    const r = await post(ok);
    expect(r.status).toBe(202);
    const j = (await r.json()) as { checkoutHash: string; label: string };
    expect(j.label).toBe("HSP mock");
    runs.create({ checkoutHash: j.checkoutHash, taskId: "translate", sellerAgentId: "1", label: "HSP mock", signer: "mpc", startedAt: new Date().toISOString() });
    runs.push(j.checkoutHash, { kind: "state", name: "RESERVED", ...publicDetail({ reserveTx: H(7), approvalSig: "0x" + "b".repeat(130) }) });
    setTimeout(() => {
      runs.push(j.checkoutHash, { kind: "stage", name: "anchored", receiptHash: H(8) });
      runs.finish(j.checkoutHash, "delivered", { receiptHash: H(8), seconds: 42 });
    }, 300);
    const text = await (await fetch(`${s.url}/v1/sandbox/runs/${j.checkoutHash}/events`)).text();
    expect(text).toContain("event: step");
    expect(text).toContain(H(7));
    expect(text).toContain("event: end");
    expect(text).not.toContain("b".repeat(130));
    const st = (await (await fetch(`${s.url}/v1/sandbox/status`)).json()) as { label: string; captcha: { testKeys: boolean }; paused: boolean };
    expect(st).toMatchObject({ label: "HSP mock", paused: false, captcha: { testKeys: true } });
  });

  it("CORS only for the configured origin", async () => {
    const { s } = await boot({ webOrigin: "https://try.chainpe.example" });
    const a = await fetch(`${s.url}/v1/sandbox/status`, { headers: { origin: "https://try.chainpe.example" } });
    expect(a.headers.get("access-control-allow-origin")).toBe("https://try.chainpe.example");
    const b = await fetch(`${s.url}/v1/sandbox/status`, { headers: { origin: "https://evil.example" } });
    expect(b.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("config", () => {
  const base = {
    SANDBOX_AGENT_KEY: H(11), SANDBOX_MANDATE_ID: H(12), GUARDIAN_URL: "http://127.0.0.1:8970", GUARDIAN_API_TOKEN: "t".repeat(40), HSK_RPC_URL: "http://127.0.0.1:8645", HSK_CHAIN_ID: "133",
    IDENTITY_REGISTRY: "0x" + "1".repeat(40), REPUTATION_REGISTRY: "0x" + "2".repeat(40), RECEIPT_REGISTRY: "0x" + "3".repeat(40), MANDATE_REGISTRY: "0x" + "4".repeat(40),
    SANDBOX_SELLERS: JSON.stringify({ "translate-en-kr": { agentId: "2", baseUrl: "http://127.0.0.1:8912" } }),
  };
  it("refuses payer / share / co-signer material, a missing captcha secret, and test keys on mainnet", () => {
    expect(() => loadSandboxConfig(base)).toThrow(/TURNSTILE_SECRET/);
    expect(loadSandboxConfig({ ...base, SANDBOX_TURNSTILE_TEST: "yes" }).turnstileSecret).toBe(TURNSTILE_TEST.secretPass);
    expect(() => loadSandboxConfig({ ...base, SANDBOX_TURNSTILE_TEST: "yes", PAYER_PRIVATE_KEY: H(13) })).toThrow(/PAYER_PRIVATE_KEY/);
    expect(() => loadSandboxConfig({ ...base, SANDBOX_TURNSTILE_TEST: "yes", MPC_SHARE_A_PATH: "/x" })).toThrow(/MPC_SHARE_A_PATH/);
    expect(() => loadSandboxConfig({ ...base, SANDBOX_TURNSTILE_TEST: "yes", SANDBOX_NETWORK: "mainnet" })).toThrow(/mainnet needs real Turnstile keys/);
    expect(() => loadSandboxConfig({ ...base, TURNSTILE_SECRET: TURNSTILE_TEST.secretPass, TURNSTILE_SITE_KEY: "s", SANDBOX_NETWORK: "mainnet" })).toThrow(/mainnet/);
    expect(() => loadSandboxConfig({ ...base, SANDBOX_TURNSTILE_TEST: "yes", SANDBOX_SELLERS: "{bad" })).toThrow(/SANDBOX_SELLERS/);
  });
});

describe("rate-limit store privacy (ADR-020 D2)", () => {
  it("stores no visitor IP in plain text", async () => {
    const { readFileSync } = await import("node:fs");
    const f = join(mkdtempSync(join(tmpdir(), "rl-")), "rl.db");
    const a = new RateLimiter({ perIpHour: 5, perIpDay: 5, globalHour: 9, globalDay: 9, maxInFlight: 9 }, f);
    a.take("203.0.113.77");
    a.close();
    const bytes = readFileSync(f).toString("latin1") + (existsSync(`${f}-wal`) ? readFileSync(`${f}-wal`).toString("latin1") : "");
    expect(bytes).not.toContain("203.0.113.77");
  });
});

describe("review fixes (ADR-019)", () => {
  it("a-L1: IPv6 is rate-limited by its /64; IPv4-mapped IPv6 is the IPv4 address", async () => {
    const { ipKey } = await import("../src/server.js");
    expect(ipKey("2001:db8:1:2:aaaa::1")).toBe(ipKey("2001:0db8:0001:0002:bbbb:cccc:dddd:eeee"));
    expect(ipKey("2001:db8:1:2::1")).not.toBe(ipKey("2001:db8:1:3::1"));
    expect(ipKey("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(ipKey("203.0.113.9")).toBe("203.0.113.9");
  });

  it("a-M2: failed captchas do not consume the per-IP / global rate limits", async () => {
    const limiter = new RateLimiter({ perIpHour: 1, perIpDay: 1, globalHour: 1, globalDay: 1, maxInFlight: 5 });
    const { post, runner } = await boot({ limiter });
    for (let i = 0; i < 5; i++) expect((await post({ ...ok, captchaToken: "bogus" })).status).toBe(403);
    expect((await post(ok)).status).toBe(202); // the one real slot is still there
    expect(runner.started).toHaveLength(1);
    expect((await post(ok)).status).toBe(429);
  });
});
