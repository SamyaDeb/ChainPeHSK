/**
 * `npm run e2e:phase6 [-- --network testnet] [--hsp live|mock]` — the Phase 6 end-to-end run (ROADMAP Phase 6 exit):
 *   rehearsal (default): chains up → deploy → register → sandbox mandate → stack up (incl. the /try sandbox) →
 *   1 /try hire (captcha → Card, timed) · 2 sandbox abuse + the on-chain concurrent-budget race · 3 open registry +
 *   self-test outside seller hired once · 4 A2A agent card + message/send round trip · 5 Claude Desktop MCP over stdio
 *   (real hire) · 6 OKX signer backend (mock, labelled; config-only switch + rogue alarm) → ledger:cron → verify-export →
 *   web build (VITE_SANDBOX_API_URL = the sandbox) → Playwright phase6.spec (/try with Turnstile test keys, /proof rows).
 *   --network testnet: the same on the public testnet (pre-flight top-up, sandbox mandate, testnet:up), no Playwright;
 *   writes docs/evidence/phase6.md.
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
const sandboxUrl = `http://127.0.0.1:${testnet ? 8890 : 8990}`;
const env = { ...process.env, ...(testnet ? {} : { CHAINPE_REHEARSAL: "1" }), ...(hsp ? { HSP_MODE: hsp } : {}), VITE_SANDBOX_API_URL: sandboxUrl };
const tsx = join(ROOT, "node_modules/.bin/tsx");
const net = testnet ? "testnet" : "rehearsal";
const started = new Date().toISOString();
const steps: [string, string, string[], Record<string, string>?][] = [
  ...(testnet
    ? ([["pre-flight top-up (fund:roles --auto)", tsx, ["scripts/fund-roles.ts", "--auto"]]] as [string, string, string[]][])
    : ([
      ["rehearsal chains", tsx, ["scripts/rehearsal.ts", "up"]],
      ["deploy", "npm", ["run", "deploy:testnet", "--silent"]],
      ["register sellers", "npm", ["run", "register:testnet", "--silent"]],
    ] as [string, string, string[]][])),
  ["sandbox mandate (≤ 1 test-USDC, sandbox agent key)", tsx, ["scripts/sandbox-mandate.ts", "register"]],
  ["stack up (+ /try sandbox)", "npm", ["run", "testnet:up", "--silent"]],
  ["1 /try sandbox hire (captcha → Card, timed)", tsx, ["e2e/sandbox-try.ts"]],
  ["2 sandbox abuse + concurrent budget race", tsx, ["e2e/sandbox-abuse.ts"]],
  ["3 open registry + self-test outside seller (hired once)", tsx, ["e2e/open-registry.ts"]],
  ["4 A2A agent card + message/send round trip", tsx, ["e2e/a2a.ts"]],
  ["5 Claude Desktop MCP (stdio, real hire)", tsx, ["e2e/mcp-rehearsal.ts"]],
  ["6 OKX signer backend (mock, labelled) + alarm", tsx, ["e2e/okx.ts"]],
  ["ledger:cron (cards + exports + registry)", tsx, ["scripts/ledger-cron.ts"]],
  ["verify-export (every published row, 5 steps)", tsx, ["scripts/verify-export.ts", "--latest", "--network", net]],
  ["evidence", tsx, ["scripts/phase6-evidence.ts", "--since", started]],
  ["web build (static, /try → sandbox) + secret scan", tsx, ["scripts/web-build.ts", "--network", net]],
  ...(testnet ? [] : ([["Playwright phase6.spec (/try + /proof)", "npx", playwrightArgs("phase6"), { cwd: "apps/web" }]] as [string, string, string[], Record<string, string>][])),
];
// iteration helpers: --from <n> (1-based step number) skips earlier steps; --keep leaves the rehearsal chains up
const fi = process.argv.indexOf("--from");
const from = fi > 0 ? Number(process.argv[fi + 1]) : 1;
const keep = process.argv.includes("--keep");
let failed: string | undefined;
const t0 = Date.now();
for (const [i, [name, cmd, args, o]] of steps.entries()) {
  if (i + 1 < from) continue;
  console.log(`\n━━ e2e:phase6 · [${i + 1}/${steps.length}] ${name}`);
  const r = spawnSync(cmd, args, { cwd: o?.cwd ? join(ROOT, o.cwd) : ROOT, env, stdio: "inherit" });
  if (r.status !== 0) {
    failed = name;
    break;
  }
}
if (!testnet && !keep) spawnSync("npm", ["run", "rehearsal:down", "--silent"], { cwd: ROOT, env, stdio: "inherit" });
console.log(failed ? `\ne2e:phase6 FAILED at: ${failed}` : `\ne2e:phase6 (${testnet ? "public testnet, HSP mock" : "rehearsal, HSP mock"}) — all steps passed in ${Math.round((Date.now() - t0) / 1000)} s`);
process.exit(failed ? 1 : 0);
