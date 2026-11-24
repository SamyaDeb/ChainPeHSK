/** npm run dev:down — stops the processes dev:up started (Hardhat nodes, hsp-mock). Data under .data/ is kept. */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./devenv.js";

const pidsFile = join(ROOT, ".data/dev/pids.json");
if (!existsSync(pidsFile)) {
  console.log("nothing to stop (no .data/dev/pids.json)");
  process.exit(0);
}
const pids = JSON.parse(readFileSync(pidsFile, "utf8")) as Record<string, number>;
for (const [name, pid] of Object.entries(pids)) {
  try {
    process.kill(pid, "SIGTERM");
    console.log(`stopped ${name} (pid ${pid})`);
  } catch {
    console.log(`${name} (pid ${pid}) was not running`);
  }
}
rmSync(pidsFile);
