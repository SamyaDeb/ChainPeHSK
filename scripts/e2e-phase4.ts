/**
 * `npm run e2e:phase4 [-- --network testnet]` — the Phase 4 end-to-end run:
 *   rehearsal (default): rehearsal chains up → deploy → register → stack up → one happy purchase per rail (HSP mock rail +
 *   direct HSK rail) → all attacks (A1–A5 + rogue a/b) → ledger:cron → static web build → Playwright suite → down.
 *   --network testnet: the same on the public testnet stack (must be up: npm run testnet:up), without the Playwright
 *   suite (it signs with rehearsal keys); the web build is produced and secret-scanned.
 *   --hsp live|mock: the expected HSP mode (default: whatever the stack runs); a mismatch refuses (no mock-as-live).
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { ROOT } from "./lib/profile.js";
import { playwrightArgs } from "./lib/playwright-specs.js";

const testnet = process.argv.includes("--network") && process.argv[process.argv.indexOf("--network") + 1] === "testnet";
const hi = process.argv.indexOf("--hsp");
const hsp = hi > 0 ? process.argv[hi + 1] : undefined; // live | mock: every e2e script refuses a stack in the other mode
if (hsp && hsp !== "live" && hsp !== "mock") throw new Error("--hsp must be live | mock");
if (hsp === "live" && !testnet) throw new Error("--hsp live needs --network testnet (rehearsal is always the HSP mock)");
const env = { ...process.env, ...(testnet ? {} : { CHAINPE_REHEARSAL: "1" }), ...(hsp ? { HSP_MODE: hsp } : {}) };
const tsx = join(ROOT, "node_modules/.bin/tsx");
const steps: [string, string, string[], Record<string, string>?][] = [
  // ADR-013 A2: testnet runs top the roles up first (within the caps) or stop with one clear funder message
  ...(testnet ? ([["pre-flight top-up (fund:roles --auto)", tsx, ["scripts/fund-roles.ts", "--auto"]]] as [string, string, string[]][]) : ([
    ["rehearsal chains", tsx, ["scripts/rehearsal.ts", "up"]],
    ["deploy", "npm", ["run", "deploy:testnet", "--silent"]],
    ["register sellers", "npm", ["run", "register:testnet", "--silent"]],
    ["stack up", "npm", ["run", "testnet:up", "--silent"]],
  ] as [string, string, string[]][])),
  [`happy purchase — HSP rail (${hsp === "live" ? "HSP live" : hsp === "mock" ? "HSP mock" : "the stack's HSP mode"})`, tsx, ["e2e/testnet-hsp.ts"]],
  ["happy purchase — direct HSK rail", tsx, ["e2e/testnet-direct.ts"]],
  ["attacks A1–A5 + rogue", tsx, ["e2e/attacks/run-all.ts"]],
  ["ledger:cron", tsx, ["scripts/ledger-cron.ts"]],
  ["web build (static) + secret scan", tsx, ["scripts/web-build.ts", "--network", testnet ? "testnet" : "rehearsal"]],
  ...(testnet ? [] : ([["Playwright (static build, rehearsal chains)", "npx", playwrightArgs("phase4"), { cwd: "apps/web" }]] as [string, string, string[], Record<string, string>][])),
];
let failed: string | undefined;
const t0 = Date.now();
for (const [name, cmd, args, o] of steps) {
  console.log(`\n━━ e2e:phase4 · ${name}`);
  const r = spawnSync(cmd, args, { cwd: o?.cwd ? join(ROOT, o.cwd) : ROOT, env, stdio: "inherit" });
  if (r.status !== 0) {
    failed = name;
    break;
  }
}
if (!testnet) spawnSync("npm", ["run", "rehearsal:down", "--silent"], { cwd: ROOT, env, stdio: "inherit" });
console.log(failed ? `\ne2e:phase4 FAILED at: ${failed}` : `\ne2e:phase4 (${testnet ? "public testnet, HSP mock" : "rehearsal, HSP mock"}) — all steps passed in ${Math.round((Date.now() - t0) / 1000)} s`);
process.exit(failed ? 1 : 0);
