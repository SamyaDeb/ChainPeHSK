/**
 * `npm run go-live` — the ONE command the owner runs the moment HSP confirms the allowlist (Phase 3 §3.7):
 *   1. preflight + the live-HSP gate (exact `ALLOWLIST: CONFIRMED <ips>; merchant_name=<name>` line in
 *      docs/MANUAL-TASKS.md AND this machine's egress IP on it AND no Cloudflare latch) — closed ⇒ refuse
 *   2. testnet:up in HSP_MODE=live (the gate decides), then ONE live purchase (e2e/testnet-hsp.ts) — rate-limited
 *      (≤ 1 req/s), capped (≤ 10 live payments/session), stops on the first 403 / challenge / unexpected HTML
 *   3. captures every raw HSP request/response of that purchase (tokens stripped) into
 *      docs/reference/hsp-mcp-live-fixtures/live-YYYY-MM-DD/
 *   4. golden-hash test (T14): recomputes cart_hash / payment_hash — FAILS CLOSED on a mismatch
 *   5. prints the M1–M26 checklist diff (confirmed / corrected / unobservable) and writes it next to the fixtures
 *   + checks that the echoed merchant_name equals the allowlist line exactly.
 *
 *   npm run go-live                      the real thing (gate must be open)
 *   npm run go-live -- --dry-run-mock    rehearses steps 2–5 against hsp-mock (CHAINPE_REHEARSAL=1 recommended);
 *                                        output goes to .data/<profile>/go-live-dryrun/ and is labelled MOCK
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { goldenCheck, observeAssumptions, stripTokens, type Snapshot } from "@chainpe/hsp";
import { ROOT, loadEnv, rehearsal } from "./lib/profile.js";
import { paths } from "./lib/stack.js";
import { gateState, runPreflight } from "./preflight.js";
import { testnetUp, type StackInfo } from "./testnet-up.js";

const dry = process.argv.includes("--dry-run-mock");

export async function goLive(): Promise<{ ok: boolean; dir: string }> {
  // 1 — gate
  const gate = await gateState();
  const mt = readFileSync(join(ROOT, "docs/MANUAL-TASKS.md"), "utf8");
  const allowName = /^ALLOWLIST: CONFIRMED .+?;\s*merchant_name=(.+)$/m.exec(mt)?.[1]?.trim();
  console.log(`go-live ${dry ? "(DRY RUN against hsp-mock — nothing here is live)" : ""}\n  gate: ${gate.open ? "OPEN" : "CLOSED"} — ${gate.reason}`);
  if (!gate.open && !dry) {
    console.error("  REFUSING: the live-HSP gate is closed. Nothing was sent to any hashkeymerchant.com host.");
    return { ok: false, dir: "" };
  }
  const env = loadEnv();
  const ourName = env.HSP_MERCHANT_NAME || "ChainPe";
  if (!dry && allowName !== ourName) {
    console.error(`  REFUSING: HSP_MERCHANT_NAME "${ourName}" ≠ merchant_name "${allowName}" on the allowlist line — fix .env first`);
    return { ok: false, dir: "" };
  }
  const pf = await runPreflight();
  if (!pf.ready.hspE2e) {
    console.error(`  REFUSING: preflight not green for the HSP purchase:\n${pf.fundingTasks.map((t) => `    - ${t}`).join("\n")}`);
    return { ok: false, dir: "" };
  }
  // 2 — stack in the gate's mode + one purchase
  const stack: StackInfo = await testnetUp({ forceMock: dry });
  if (!dry && stack.hspMode !== "live") throw new Error("stack did not start in live mode");
  if (dry && stack.hspMode !== "mock") throw new Error("dry run must run against hsp-mock");
  const started = Date.now();
  const r = spawnSync("npx", ["tsx", "e2e/testnet-hsp.ts"], { cwd: ROOT, stdio: "inherit", env: process.env });
  if (r.status !== 0) {
    console.error("  the purchase failed — fixtures of whatever HSP answered are still captured below");
  }
  // 3 — fixtures
  const lastFile = join(paths().shared, "last-hsp-payment.json");
  if (!existsSync(lastFile)) throw new Error("the purchase did not reach a quote — no HSP payment to capture");
  const last = JSON.parse(readFileSync(lastFile, "utf8")) as { checkoutHash: string; paymentRequestId: string; payTo: string; label: string; at: string };
  // ADR-009 B4: never capture an OLDER payment under today's folder
  if (Date.parse(last.at) < started) throw new Error(`last-hsp-payment.json is from ${last.at}, before this run — refusing to capture it`);
  const snapsRes = await fetch(new URL(`/v1/payments/${last.checkoutHash}/snapshots`, stack.guardian.url), { headers: { authorization: `Bearer ${stack.guardian.apiToken}` } });
  const { snapshots } = (await snapsRes.json()) as { snapshots: Snapshot[] };
  if (!dry && snapshots.some((s) => s.mock)) throw new Error("a snapshot carries the mock marker in a LIVE run — refusing to label it live");
  const day = new Date().toISOString().slice(0, 10);
  const dir = dry || rehearsal() ? join(paths().shared, "go-live-dryrun") : join(ROOT, "docs/reference/hsp-mcp-live-fixtures", `live-${day}`);
  mkdirSync(dir, { recursive: true });
  const clean = stripTokens(snapshots);
  writeFileSync(join(dir, "snapshots.json"), JSON.stringify({ label: dry ? "HSP MOCK (dry run) — not live" : "HSP LIVE", capturedAt: new Date().toISOString(), merchantName: ourName, checkoutHash: last.checkoutHash, snapshots: clean }, null, 2) + "\n");
  for (const s of clean) {
    const f = join(dir, `${String(s.at).replace(/[:.]/g, "-")}-${s.tool}${s.ok ? "" : "-error"}.json`);
    writeFileSync(f, JSON.stringify(s, null, 2) + "\n");
  }
  console.log(`  fixtures: ${clean.length} HSP responses → ${dir} (JWTs stripped)`);
  // 4 — golden hashes (fail closed)
  const g = goldenCheck(snapshots);
  console.log(`  golden cart_hash:    ${g.cart ? `${g.cart.match} (hsp ${g.cart.hsp.slice(0, 16)}… ours ${g.cart.ours.slice(0, 16)}…)` : "missing"}`);
  console.log(`  golden payment_hash: ${g.payment ? `${g.payment.match} (hsp ${g.payment.hsp.slice(0, 16)}… ours ${g.payment.ours.slice(0, 16)}…)` : "missing"}`);
  for (const n of g.notes) console.log(`    note: ${n}`);
  writeFileSync(join(dir, "golden.json"), JSON.stringify(g, null, 2) + "\n");
  // 5 — M1–M26
  const obs = observeAssumptions(snapshots, { merchantName: ourName, detailsId: last.paymentRequestId, payTo: last.payTo });
  const md = ["# Mock assumptions vs this run (HSP-INTEGRATION §15)", "", `Run: ${dry ? "**DRY RUN against hsp-mock — not live**" : "**HSP LIVE**"} · ${new Date().toISOString()} · checkout \`${last.checkoutHash}\``, "", "| # | Status | Evidence |", "|---|---|---|", ...obs.map((x) => `| ${x.id} | ${x.status} | ${x.evidence.replace(/\|/g, "\\|")} |`), ""].join("\n");
  writeFileSync(join(dir, "assumptions.md"), md);
  console.log("  M1–M26 checklist:");
  for (const x of obs) console.log(`    ${x.status === "corrected" ? "!" : x.status === "confirmed" ? "✓" : "·"} ${x.id.padEnd(22)} ${x.status.padEnd(12)} ${x.evidence.slice(0, 110)}`);
  const corrected = obs.filter((x) => x.status === "corrected");
  console.log(`  → ${obs.filter((x) => x.status === "confirmed").length} confirmed · ${corrected.length} corrected · ${obs.filter((x) => x.status === "unobservable").length} unobservable`);
  if (corrected.length) console.log(`  FIX THE MOCK/ADAPTER for: ${corrected.map((x) => x.id).join(", ")} (then update HSP-INTEGRATION §15)`);
  const ok = r.status === 0 && g.ok;
  if (!g.ok) console.error("  GOLDEN HASH MISMATCH — fail closed; run the decision protocol on the fallback and ask HashKey (docs/MANUAL-TASKS.md)");
  console.log(`\ngo-live ${ok ? "PASSED" : "FAILED"} · next: the golden test (packages/hsp/test/golden-live.test.ts) now runs on these fixtures in npm test`);
  return { ok, dir };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  goLive().then((r) => process.exit(r.ok ? 0 : 1), (e) => {
    console.error(`go-live failed: ${(e as Error).message}`);
    process.exit(1);
  });
}
void existsSync;
