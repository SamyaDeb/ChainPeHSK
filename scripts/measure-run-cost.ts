/**
 * `npm run measure:run-cost -- [--since <iso>] [--until <iso>]` — prints the real cost of the testnet runs in that window,
 * per role and chain, from the TxSender spend ledger (ADR-013 A2). Read-only; prints addresses' roles, never keys.
 * Compare against MEASURED_RUN_COST in scripts/lib/profile.ts (the floors and targets are sized from it).
 */
import { existsSync, readFileSync } from "node:fs";
import { formatEther, getAddress, type Address } from "viem";
import { ROLES, loadEnv, roleAddress } from "./lib/profile.js";
import { paths } from "./lib/stack.js";
import { measureRunCost, type SpendRow } from "./lib/run-cost.js";

const arg = (k: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined);
const file = paths().spendFile;
if (!existsSync(file)) throw new Error(`no spend ledger at ${file}`);
const env = loadEnv();
const byAddr = new Map<string, string>();
for (const r of ROLES) {
  const a = roleAddress(env, r);
  if (a) byAddr.set(getAddress(a), r.role);
}
const rows = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as SpendRow);
const since = arg("--since");
const until = arg("--until");
const cost = measureRunCost(rows, (a: Address) => byAddr.get(getAddress(a)), { ...(since ? { since } : {}), ...(until ? { until } : {}) });
console.log(`run cost from ${file}${since ? ` since ${since}` : ""}${until ? ` until ${until}` : ""}:`);
for (const c of cost) console.log(`  ${c.role.padEnd(22)} chain ${String(c.chainId).padEnd(6)} ${String(c.txs).padStart(3)} txs  ${formatEther(c.wei)}`);
