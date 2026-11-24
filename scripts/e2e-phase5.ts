/**
 * `npm run e2e:phase5 [-- --network testnet] [--hsp live|mock]` — the Phase 5 end-to-end run (ROADMAP Phase 5 exit):
 *   rehearsal (default): chains up → deploy → register → stack up → purchase on each rail (HSP-mock rail + direct HSK rail)
 *   → dispute e2e (purchase + feedback + T22 + dispute + §9 score drop + Guardian DISPUTED + Card + export) → ledger:cron
 *   (cards + exports) → verify-export (every published row, 5 steps) → static web build → Playwright (phase5.spec only; Phase 4's spec runs in e2e:phase4) → down.
 *   --network testnet: the same on the running public testnet stack, starting with the pre-flight top-up; no Playwright
 *   (it signs with rehearsal keys); writes docs/evidence/phase5.md.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { ROOT } from "./lib/profile.js";
import { playwrightArgs } from "./lib/playwright-specs.js";

const testnet = process.argv.includes("--network") && process.argv[process.argv.indexOf("--network") + 1] === "testnet";
const hi = process.argv.indexOf("--hsp");
const hsp = hi > 0 ? process.argv[hi + 1] : undefined;
if (hsp && hsp !== "live" && hsp !== "mock") throw new Error("--hsp must be live | mock");
if (hsp === "live" && !testnet) throw new Error("--hsp live needs --network testnet (rehearsal is always the HSP mock)");
const env = { ...process.env, ...(testnet ? {} : { CHAINPE_REHEARSAL: "1" }), ...(hsp ? { HSP_MODE: hsp } : {}) };
const tsx = join(ROOT, "node_modules/.bin/tsx");
const net = testnet ? "testnet" : "rehearsal";
const steps: [string, string, string[], Record<string, string>?][] = [
  ...(testnet
    ? ([["pre-flight top-up (fund:roles --auto)", tsx, ["scripts/fund-roles.ts", "--auto"]]] as [string, string, string[]][])
    : ([
      ["rehearsal chains", tsx, ["scripts/rehearsal.ts", "up"]],
      ["deploy", "npm", ["run", "deploy:testnet", "--silent"]],
      ["register sellers", "npm", ["run", "register:testnet", "--silent"]],
      ["stack up", "npm", ["run", "testnet:up", "--silent"]],
    ] as [string, string, string[]][])),
  ["purchase — HSP rail (mock-settled)", tsx, ["e2e/testnet-hsp.ts"]],
  ["purchase — direct HSK rail", tsx, ["e2e/testnet-direct.ts"]],
  ["dispute (purchase + feedback + T22 + dispute + score + Card + export)", tsx, ["e2e/dispute.ts", "--network", "testnet"]],
  ...(testnet ? [] : ([["attacks A1–A5 + rogue (Phase 4 panel)", tsx, ["e2e/attacks/run-all.ts"]]] as [string, string, string[]][])),
  ["ledger:cron (cards + exports)", tsx, ["scripts/ledger-cron.ts"]],
  ["verify-export (every published row, 5 steps)", tsx, ["scripts/verify-export.ts", "--latest", "--network", net]],
  ["evidence", tsx, ["scripts/phase5-evidence.ts"]],
  ["web build (static) + secret scan", tsx, ["scripts/web-build.ts", "--network", net]],
  ...(testnet ? [] : ([["Playwright phase5.spec (static build, rehearsal chains)", "npx", playwrightArgs("phase5"), { cwd: "apps/web" }]] as [string, string, string[], Record<string, string>][])),
];
let failed: string | undefined;
const t0 = Date.now();
for (const [name, cmd, args, o] of steps) {
  console.log(`\n━━ e2e:phase5 · ${name}`);
  const r = spawnSync(cmd, args, { cwd: o?.cwd ? join(ROOT, o.cwd) : ROOT, env, stdio: "inherit" });
  if (r.status !== 0) {
    failed = name;
    break;
  }
}
if (!testnet) spawnSync("npm", ["run", "rehearsal:down", "--silent"], { cwd: ROOT, env, stdio: "inherit" });
console.log(failed ? `\ne2e:phase5 FAILED at: ${failed}` : `\ne2e:phase5 (${testnet ? "public testnet, HSP mock" : "rehearsal, HSP mock"}) — all steps passed in ${Math.round((Date.now() - t0) / 1000)} s`);
process.exit(failed ? 1 : 0);
