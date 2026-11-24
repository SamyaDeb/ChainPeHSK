/** `npm run e2e:attacks` — A1–A5 + both rogue variants, in order, each as its own process (own exit code). */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { ROOT } from "../../scripts/lib/profile.js";

const ALL = ["a1-injected-payee", "a2-over-budget", "a3-payto-swap", "a4-tampered-receipt", "a5-fake-review", "rogue-a-cosigner", "rogue-b-single-key"];
const only = process.argv.slice(2).filter((a) => !a.startsWith("-"));
let failed = 0;
for (const a of only.length ? ALL.filter((x) => only.some((o) => x.startsWith(o))) : ALL) {
  const r = spawnSync(join(ROOT, "node_modules/.bin/tsx"), [join(ROOT, "e2e/attacks", `${a}.ts`)], { cwd: ROOT, env: process.env, stdio: "inherit" });
  if (r.status !== 0) {
    failed++;
    console.error(`\n✗ ${a} failed (exit ${r.status})\n`);
  }
}
console.log(failed ? `\n${failed} attack script(s) FAILED` : "\nall attack scripts passed");
process.exit(failed ? 1 : 0);
