/**
 * `npm run e2e:okx [-- --network testnet] [--sign-only]` (G5; OKX-PLAN; ADR-030). Detection only, never Prevention mode.
 *   default (rehearsal): local chains up → deploy → register → stack up → e2e/okx.ts (the recorded-contract mock, labelled
 *     "okx (mock — no API key)") → chains down. Self-contained, nothing public.
 *   --network testnet: e2e/okx.ts against the running public-testnet stack (`npm run testnet:up`). With OKX_MODE=cli in .env
 *     it probes the REAL onchainos CLI (`--sign-only` stops there) and then makes the one real payment; without it, the
 *     signer checks run on the mock and the probe is printed as an owner task.
 *   CHAINPE_NETWORK=mainnet … --network mainnet: the same, anchored on HSK 177 (needs the MAINNET_DEPLOY gate line + the
 *     unlock patch for the 177 sends).
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { ROOT } from "./lib/profile.js";

const ni = process.argv.indexOf("--network");
const network = ni > 0 ? process.argv[ni + 1] : process.env.CHAINPE_NETWORK === "mainnet" ? "mainnet" : "rehearsal";
if (!["rehearsal", "testnet", "mainnet"].includes(network ?? "")) throw new Error("--network must be rehearsal | testnet | mainnet");
if (network === "mainnet" && process.env.CHAINPE_NETWORK !== "mainnet") throw new Error("--network mainnet needs CHAINPE_NETWORK=mainnet in the environment (the profile switch)");
if (network !== "mainnet" && process.env.CHAINPE_NETWORK === "mainnet") throw new Error(`CHAINPE_NETWORK=mainnet but --network ${network}`);
const pass = process.argv.slice(2).filter((a, i, all) => a !== "--network" && all[i - 1] !== "--network");
const tsx = join(ROOT, "node_modules/.bin/tsx");
const rehearsal = network === "rehearsal";
const env = { ...process.env, ...(rehearsal ? { CHAINPE_REHEARSAL: "1" } : {}) };
const steps: [string, string, string[]][] = [
  ...(rehearsal
    ? ([
      ["rehearsal chains", tsx, ["scripts/rehearsal.ts", "up"]],
      ["deploy", "npm", ["run", "deploy:testnet", "--silent"]],
      ["register sellers", "npm", ["run", "register:testnet", "--silent"]],
      ["stack up", "npm", ["run", "testnet:up", "--silent"]],
    ] as [string, string, string[]][])
    : []),
  ["e2e/okx.ts", tsx, ["e2e/okx.ts", ...pass]],
];
let failed: string | undefined;
for (const [name, cmd, args] of steps) {
  console.log(`\n━━ e2e:okx (${network}) · ${name}`);
  const r = spawnSync(cmd, args, { cwd: ROOT, env, stdio: "inherit" });
  if (r.status !== 0) {
    failed = `${name} (exit ${r.status})`;
    break;
  }
}
if (rehearsal && !process.argv.includes("--keep")) spawnSync("npm", ["run", "rehearsal:down", "--silent"], { cwd: ROOT, env, stdio: "inherit" });
console.log(failed ? `\ne2e:okx FAILED at: ${failed}` : `\ne2e:okx (${network}) — passed`);
process.exit(failed ? 1 : 0);
