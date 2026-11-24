/**
 * `CHAINPE_NETWORK=mainnet npm run e2e:mainnet -- [--hsp 6] [--direct 4]` — the Dec 1 EVIDENCE BATCH (mainnet-day.md 11:00):
 * exactly N HSP-rail and M direct-rail purchases on the running stack, nothing else. Unlike `e2e:testnet` it sends NO
 * funding transactions (fund the roles by hand from the budget) and runs no attack / refusal scripts (those stay on testnet).
 * Each purchase ≈ 0.48 (HSP rail) / 0.50 (direct) HSK on 177 (docs/evidence/mainnet-fork-rehearsal.md).
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { ROOT, mainnet } from "./lib/profile.js";

const n = (flag: string, d: number) => (process.argv.includes(flag) ? Number(process.argv[process.argv.indexOf(flag) + 1]) : d);
const hsp = n("--hsp", 6);
const direct = n("--direct", 4);
if (!mainnet()) console.log("note: CHAINPE_NETWORK is not mainnet — running the batch on the active profile");
if (!Number.isInteger(hsp) || !Number.isInteger(direct) || hsp < 0 || direct < 0 || hsp + direct > 30) throw new Error("--hsp / --direct: 0 … 30 purchases in total");
const tsx = join(ROOT, "node_modules/.bin/tsx");
const plan = [...Array(hsp).fill("e2e/testnet-hsp.ts"), ...Array(direct).fill("e2e/testnet-direct.ts")] as string[];
let ok = 0;
for (const [i, f] of plan.entries()) {
  console.log(`\n━━ e2e:mainnet · ${i + 1}/${plan.length} · ${f}`);
  if (spawnSync(tsx, [f], { cwd: ROOT, env: process.env, stdio: "inherit" }).status !== 0) {
    console.log(`\ne2e:mainnet stopped at ${i + 1}/${plan.length} (${ok} purchases done) — nothing is retried automatically`);
    process.exit(1);
  }
  ok++;
}
console.log(`\ne2e:mainnet — ${ok} purchases (${hsp} HSP rail, ${direct} direct rail) done`);
