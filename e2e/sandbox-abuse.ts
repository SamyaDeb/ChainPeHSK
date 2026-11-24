/**
 * Phase 6 e2e #2 — sandbox abuse on the RUNNING sandbox + chain (T21), rehearsal or `--network testnet`:
 *   a missing / wrong captcha → 403 · pay_to / amount / network fields → 400 · the kill switch (pause file) → 503 ·
 *   hostile input → 400 · and the CONCURRENT-BUDGET RACE: a tiny mandate bound to the sandbox agent key with a budget for
 *   ONE payment; three hires race in parallel through the Guardian → at most one is paid, and the on-chain mandate never
 *   has spent + reserved above its budget (the `reserve` enforces it, whatever the off-chain checks did).
 */
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { BuyerSdk } from "@chainpe/buyer";
import { MANDATE_REGISTRY_ABI } from "@chainpe/core";
import { BASE_SEPOLIA, HSK_TESTNET, rehearsal, roleKey, rpcs } from "../scripts/lib/profile.js";
import { paths } from "../scripts/lib/stack.js";
import { check, evidence, main, registerMandate, setup, short, step, summary } from "./lib/testnet.js";

const title = "PHASE 6 E2E — SANDBOX ABUSE + CONCURRENT BUDGET RACE";
const S = "e2e/sandbox-abuse.ts";
const DUMMY = "XXXX.DUMMY.TOKEN.XXXX";

await main(title, async () => {
  const c = await setup(["hspE2e"]);
  const url = c.stack.sandbox?.url;
  check(url, "the sandbox service is running");
  const post = (b: unknown) => fetch(`${url}/v1/sandbox/hire`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });

  check((await post({ taskId: "translate" })).status === 403, "no captcha → 403");
  const st0 = (await (await fetch(`${url}/v1/sandbox/status`)).json()) as { captcha: { testKeys: boolean } };
  // Cloudflare's always-pass TEST secret accepts any token, so a wrong token is refused only with real keys; the refusal
  // path itself is unit-tested against the always-fail / already-spent test secrets (packages/sandbox/test)
  if (!st0.captcha.testKeys) check((await post({ taskId: "translate", captchaToken: "forged.token" })).status === 403, "wrong captcha → 403");
  else console.log("     (Turnstile TEST keys: the wrong-token refusal is covered by the unit tests' always-fail secret)");
  for (const f of ["pay_to", "payTo", "amount", "network", "sellerUrl"]) check((await post({ taskId: "translate", captchaToken: DUMMY, [f]: "0x000000000000000000000000000000000000dEaD" })).status === 400, `field ${f} → 400 (no endpoint takes a payee / amount / network)`);
  check((await post({ taskId: "translate", captchaToken: DUMMY, input: "x".repeat(500) })).status === 400, "over-long input → 400");
  check((await post({ taskId: "drain-wallet", captchaToken: DUMMY })).status === 400, "unknown task → 400");
  step("input + captcha", "every hostile request refused before any payment");

  const pause = join(paths().shared, "sandbox", "PAUSED");
  writeFileSync(pause, "paused by e2e/sandbox-abuse.ts\n");
  try {
    check((await post({ taskId: "translate", captchaToken: DUMMY })).status === 503, "kill switch (pause file) → 503");
    const st = (await (await fetch(`${url}/v1/sandbox/status`)).json()) as { paused: boolean };
    check(st.paused, "status reports paused");
  } finally {
    rmSync(pause, { force: true });
  }
  check(!existsSync(pause), "un-paused");
  step("kill switch", "file switch on → 503 + status paused → off");

  // ---------------------------------------------------------------- the race (on-chain budget is the final word)
  const translate = c.stack.sellers.find((s) => s.slug === "kr-market-data")!; // 0.20 per brief
  const sandboxKey = roleKey(c.env, "SANDBOX_AGENT_KEY");
  const { mandateId, txHash } = await registerMandate(c, {
    agentKey: privateKeyToAccount(sandboxKey).address, payer: getAddress(c.stack.mpcPayer), paymentChainId: BigInt(BASE_SEPOLIA), token: getAddress(c.stack.paymentUsdc),
    allowedPayeeAgentIds: [BigInt(translate.agentId)], budget: 250_000n, maxPerPayment: 250_000n, approvalThreshold: 250_000n,
  });
  evidence(S, HSK_TESTNET, txHash, "MandateRegistry.register (race mandate, budget for ONE payment)", "HSK testnet (no payment)");
  step("race mandate", `${short(mandateId)} budget 0.25 test-USDC (one 0.20 market brief), agent key = sandbox key`);
  const sdk = new BuyerSdk({ hskRpcUrl: rpcs(c.env).hsk[0]!, hskChainId: HSK_TESTNET, agentKey: sandboxKey as Hex, guardianUrl: c.stack.guardian.url, guardianToken: c.stack.guardian.apiToken, local: rehearsal(), registries: (c.buyer as unknown as { cfg: { registries: never } }).cfg.registries });
  const { sellers } = await sdk.discover();
  const seller = { ...sellers.find((s) => s.agentId.toString() === translate.agentId)!, baseUrl: translate.url, endpoint: translate.url };
  const results = await Promise.allSettled([0, 1, 2].map((i) => sdk.hire({ seller, mandateId, path: "/brief", body: JSON.stringify({ markets: i === 0 ? ["KRW-BTC"] : i === 1 ? ["KRW-ETH"] : ["KRW-XRP"] }), waitMs: 600_000, retries: 0 })));
  const delivered = results.filter((r) => r.status === "fulfilled" && r.value.status === "delivered");
  console.log(`     outcomes: ${results.map((r) => (r.status === "fulfilled" ? `${r.value.status}(${String(r.value.payment.state)})` : `error(${(r.reason as Error).message.slice(0, 60)})`)).join(" · ")}`);
  for (const r of delivered) if (r.status === "fulfilled") evidence(S, BASE_SEPOLIA, String(r.value.payment.paymentTx ?? ""), "EIP-3009 transferWithAuthorization (race winner)", c.stack.hspMode === "live" ? "HSP live" : "HSP mock");
  check(delivered.length <= 1, `at most ONE of three concurrent hires was paid (got ${delivered.length})`);
  // let every loser finish releasing, then read the mandate
  await new Promise((r) => setTimeout(r, 3000));
  const m = (await c.hsk.readContract({ address: c.manifest.contracts.MandateRegistry!.address, abi: MANDATE_REGISTRY_ABI, functionName: "getMandate", args: [mandateId] })) as { budget: bigint; spent: bigint; reserved: bigint; settledCount: number };
  check(m.spent + m.reserved <= m.budget, `on chain: spent ${m.spent} + reserved ${m.reserved} ≤ budget ${m.budget}`);
  check(m.settledCount <= 1, `on chain: ≤ 1 settled payment (got ${m.settledCount})`);
  step("concurrent budget race", `${delivered.length} paid of 3 · spent ${Number(m.spent) / 1e6} · reserved ${Number(m.reserved) / 1e6} · budget ${Number(m.budget) / 1e6} (MandateRegistry.reserve enforced it)`);
  summary(title);
});
