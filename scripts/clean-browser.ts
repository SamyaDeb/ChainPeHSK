/**
 * `npm run clean-browser` (Part C1): the TESTNET static build (no sandbox backend — like a static host) + its bundle secret
 * scan (web-build refuses a leaking bundle) → Playwright `clean-browser.spec.ts` with a clean browser profile, axe
 * accessibility on /, /try and /proof. Read-only: public testnet RPCs.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { ROOT } from "./lib/profile.js";
import { playwrightArgs } from "./lib/playwright-specs.js";

const env = { ...process.env };
delete env.CHAINPE_REHEARSAL;
delete env.VITE_SANDBOX_API_URL;
const steps: [string, string, string[], string?][] = [
  ["testnet static build + bundle secret scan", join(ROOT, "node_modules/.bin/tsx"), ["scripts/web-build.ts", "--network", "testnet"]],
  ["Playwright clean-browser.spec (clean profile + axe)", "npx", playwrightArgs("clean"), "apps/web"],
];
for (const [name, cmd, args, cwd] of steps) {
  console.log(`\n━━ clean-browser · ${name}`);
  const r = spawnSync(cmd, args, { cwd: join(ROOT, cwd ?? ""), env, stdio: "inherit" });
  if (r.status !== 0) {
    console.log(`\nclean-browser FAILED at: ${name}`);
    process.exit(1);
  }
}
console.log("\nclean-browser — all steps passed");
