/**
 * Rogue (a) — a compromised Guardian (share A + TLS client cert + HSK writer key) asks the co-signer to sign transfers
 * from the MPC payer WITHOUT a matching reservation (no reservation · amount above it · a rogue mandate naming our payer).
 * Runs the proven Phase 3 script (e2e/testnet-cosigner-refusal.ts) and takes the evidence from the co-signer's PUBLIC
 * refusal feed: every attempt refused, no signature exists.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type { CosignerRefusal } from "@chainpe/ledger";
import { ROOT } from "../../scripts/lib/profile.js";
import { check, main, recordAttack, setup, step, summary } from "./lib.js";

const title = "ROGUE (a) — compromised Guardian vs the MPC wallet";

await main(title, async () => {
  const c = await setup(["refusal"]);
  const since = new Date().toISOString();
  const r = spawnSync(join(ROOT, "node_modules/.bin/tsx"), [join(ROOT, "e2e/testnet-cosigner-refusal.ts")], { cwd: ROOT, env: process.env, encoding: "utf8", timeout: 900_000 });
  const passes = (r.stdout.match(/^PASS .*$/gm) ?? []).map((l) => l.replace(/\s+/g, " "));
  check(r.status === 0, `co-signer refusal drill passed (exit ${r.status}): ${(r.stdout + r.stderr).split("\n").slice(-6).join(" | ")}`);
  const feed = (await (await fetch(new URL("/v1/refusals", c.stack.cosigner.publicUrl))).json()) as { refusals?: CosignerRefusal[] } | CosignerRefusal[];
  const all = (Array.isArray(feed) ? feed : (feed.refusals ?? [])).filter((x) => x.at >= since);
  const rules = [...new Set(all.map((x) => x.rule))];
  check(rules.includes("NO_RESERVATION"), `the public feed shows NO_RESERVATION (rules: ${rules.join(", ")})`);
  step("co-signer", `refused ${all.length} session(s): ${rules.join(", ")} — no signature exists`);
  recordAttack(c, {
    id: "ROGUE_A", title: "Compromised Guardian vs MPC wallet", tried: "co-signing transfers with no reservation / above it / under a rogue mandate", stoppedBy: "Reservation co-signer rules 3, 5 and 11 — the second key share never joins", passed: true,
    evidence: [...all.slice(0, 4).map((x) => ({ kind: "refusal" as const, text: `${x.rule} · session ${x.sessionId}${x.detail ? ` · ${String(x.detail).slice(0, 80)}` : ""}` })), { kind: "refusal", text: passes.slice(1, 4).join(" · ").slice(0, 300) }],
  });
  summary(title);
});
