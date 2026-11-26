/**
 * Phase 6 e2e #1 — the /try sandbox, end to end through its PUBLIC HTTP API (what the browser calls), on rehearsal or
 * `--network testnet`: status (budget from chain, labels) → POST /v1/sandbox/hire {taskId, input, captchaToken}
 * (Turnstile TEST keys: the dummy token) → follow the SSE run stream → reserve → co-sign → payment → settle → delivery →
 * anchor → the receipt verifies (5 steps) and the Card builds → measured judge time (API: hire → anchored).
 * Writes .data/<profile>/sandbox-timing.json and the recorded run for the static /try (apps/web/public/data/<net>/).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HSK_TESTNET, BASE_SEPOLIA, ROOT, rehearsal } from "../scripts/lib/profile.js";
import { paths } from "../scripts/lib/stack.js";
import { check, evidence, main, setup, short, step, summary, type Label } from "./lib/testnet.js";

const title = "PHASE 6 E2E — /try SANDBOX (captcha → hire → Card)";
const S = "e2e/sandbox-try.ts";
const DUMMY = "XXXX.DUMMY.TOKEN.XXXX";

await main(title, async () => {
  const c = await setup(["hspE2e"]);
  const url = c.stack.sandbox?.url;
  check(url, "the sandbox service is running (npm run sandbox:mandate -- register, then testnet:up)");
  const label = c.stack.hspMode === "live" ? "HSP live" : "HSP mock";
  console.log(`${title} (${rehearsal() ? "REHEARSAL — local chains" : "HSK testnet 133 + Base Sepolia"}) — ${label}\n`);

  const st = (await (await fetch(`${url}/v1/sandbox/status`)).json()) as { label: string; paused: boolean; signer: string; budget: { remaining: string; budget: string } | null; captcha: { testKeys: boolean } };
  check(st.label === label, `sandbox labels itself "${label}"`);
  check(!st.paused && st.budget && BigInt(st.budget.remaining) > 0n, "sandbox is not paused and has budget");
  step("status", `budget ${Number(st.budget!.remaining) / 1e6} / ${Number(st.budget!.budget) / 1e6} test-USDC (from chain) · signer ${st.signer} · captcha ${st.captcha.testKeys ? "Turnstile TEST keys" : "real keys"}`);

  const t0 = Date.now();
  const r = await fetch(`${url}/v1/sandbox/hire`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ taskId: "market-brief", input: "KRW-BTC, KRW-ETH", captchaToken: DUMMY }) });
  const j = (await r.json()) as { checkoutHash?: string; label?: string; error?: string };
  check(r.status === 202 && j.checkoutHash, `hire accepted (HTTP ${r.status} ${j.error ?? ""})`);
  step("hire (202)", `checkout ${short(j.checkoutHash!)} in ${Date.now() - t0} ms`);

  // follow the SSE stream exactly as the page does
  const res = await fetch(`${url}/v1/sandbox/runs/${j.checkoutHash}/events`);
  const text = await res.text(); // the stream ends with `event: end`
  const steps = text.split("\n\n").filter((b) => b.includes("event: step")).map((b) => JSON.parse(b.split("\n").find((l) => l.startsWith("data: "))!.slice(6)) as { name: string; at: string; txs?: Record<string, string> });
  const endBlock = text.split("\n\n").find((b) => b.includes("event: end"));
  const end = JSON.parse(endBlock!.split("\n").find((l) => l.startsWith("data: "))!.slice(6)) as { outcome: string; receiptHash?: string; seconds?: number };
  const seconds = (Date.now() - t0) / 1000;
  console.log(`     steps: ${steps.map((s) => s.name).join(" → ")}`);
  check(end.outcome === "delivered" && end.receiptHash, `run delivered and anchored (outcome ${end.outcome})`);
  for (const need of ["quoted", "RESERVED", "SIGNED", "SETTLED", "delivered", "anchored"]) check(steps.some((s) => s.name === need), `timeline has ${need}`);
  const tx = (k: string) => steps.find((s) => s.txs?.[k])?.txs?.[k];
  check(tx("reserveTx") && tx("anchorTx"), "timeline carries the reserve + anchor tx hashes (explorer links)");
  check(!/approvalSig|signature|apiToken|Bearer/i.test(text), "the public stream carries no signature / token");
  step("timeline (SSE)", `${steps.length} events · reserve ${short(tx("reserveTx"))} · payment ${short(tx("paymentTx"))} · anchor ${short(tx("anchorTx"))}`);
  const L: Label = label;
  evidence(S, HSK_TESTNET, tx("reserveTx"), "MandateRegistry.reserve (sandbox mandate)", L);
  evidence(S, BASE_SEPOLIA, tx("paymentTx"), `EIP-3009 transferWithAuthorization (/try sandbox, ${label})`, L);
  evidence(S, HSK_TESTNET, tx("settleTx"), "MandateRegistry.settle (sandbox)", L);
  evidence(S, HSK_TESTNET, tx("anchorTx"), "ReceiptRegistry.anchor (sandbox)", L);

  // the same 5-step verification + Card the /try page runs in the browser
  const { buildLedgerNetwork } = await import("../scripts/lib/ledger-net.js");
  const { collectCard, emptyHskIndex, indexHsk, RpcPool, toReceipt, verifyReceiptRetrying } = await import("@chainpe/ledger");
  const { RECEIPT_REGISTRY_ABI } = await import("@chainpe/core");
  const net = buildLedgerNetwork();
  const ix = await indexHsk(c.hsk, { mandates: net.hsk.mandates, receipts: net.hsk.receipts, index: emptyHskIndex(BigInt(net.hsk.fromBlock)) });
  const pools = new Map(net.paymentChains.map((p) => [p.chainId, new RpcPool(p.chainId, p.rpcs)]));
  const vctx = { hskChainId: net.hsk.chainId, receiptRegistry: net.hsk.receipts, mandateRegistry: net.hsk.mandates, identityRegistry: net.hsk.identity, hsk: new RpcPool(net.hsk.chainId, net.hsk.rpcs), payment: (id: number) => pools.get(id), expect: { guardians: net.guardians, tokens: net.paymentChains.map((p) => p.token) } };
  const rh = end.receiptHash as `0x${string}`;
  const [raw] = (await c.hsk.readContract({ address: net.hsk.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [rh] })) as unknown as readonly [Record<string, unknown>];
  const v = await verifyReceiptRetrying(vctx, { receiptHash: rh, receipt: toReceipt(raw), anchorTx: tx("anchorTx") as `0x${string}` });
  check(v.ok, `the sandbox receipt verifies (5 steps: ${v.steps.map((s) => `${s.n}:${s.status}`).join(" ")})`);
  const { card } = await collectCard({ client: c.hsk, net, ix, hsp: new Map(), verify: async () => v }, rh);
  check(card.label.includes("mock") === (label === "HSP mock"), `Card label "${card.label}" matches ${label}`);
  step("Card", `receipt ${short(rh)} · label "${card.label}" · liability: ${card.liability.slice(0, 90)}…`);

  const out = { measuredAt: new Date().toISOString(), profile: rehearsal() ? "rehearsal" : "testnet", seconds: Math.round(seconds), apiSecondsReported: end.seconds, receiptHash: rh, checkoutHash: j.checkoutHash, label };
  writeFileSync(join(paths().shared, "sandbox-timing.json"), JSON.stringify(out, null, 2) + "\n");
  // the recorded run the static /try shows without a live backend
  const recorded = await (await fetch(`${url}/v1/sandbox/runs/${j.checkoutHash}`)).json();
  const dir = join(ROOT, "apps/web/public/data", rehearsal() ? "rehearsal" : "testnet");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "sandbox-recorded.json"), JSON.stringify(recorded, null, 2) + "\n");
  step("judge timing", `${Math.round(seconds)} s from hire to anchored receipt (API) — target < 120 s${seconds < 120 ? " ✓" : " (over: confirmation waits on 133)"}`);
  summary(title);
});
