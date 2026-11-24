/**
 * `npm run regress [-- --from <script>] [--until <script>]` — the whole regression in ONE pass (ADR-016 A1):
 *   build → typecheck → test → e2e:all → rehearsal:all → e2e:phase4 → e2e:phase5 → e2e:phase6
 * Each stage streams its output (and a copy to .data/regress/<n>-<script>.log), stops at the FIRST failure (exit 1),
 * and the run ends with a summary table: suite → counts → time. Rehearsal only (local chains; nothing public).
 */
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib/profile.js";
import { countOutput, fmtSecs, REGRESS_STAGES } from "./lib/regress-plan.js";

const fi = process.argv.indexOf("--from");
const from = fi > 0 ? process.argv[fi + 1] : undefined;
const start = from ? REGRESS_STAGES.findIndex((s) => s.script === from) : 0;
const ui = process.argv.indexOf("--until");
const until = ui > 0 ? REGRESS_STAGES.findIndex((s) => s.script === process.argv[ui + 1]) : REGRESS_STAGES.length - 1;
if (start < 0 || until < 0) throw new Error(`--from / --until must be one of ${REGRESS_STAGES.map((s) => s.script).join(", ")}`);
if (until < start) throw new Error("--until is before --from: nothing would run"); // ADR-016 review #4

const logDir = join(ROOT, ".data/regress");
mkdirSync(logDir, { recursive: true });
const env = { ...process.env };
delete env.CHAINPE_REHEARSAL; // each stage sets its own profile

function run(script: string, logFile: string): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const log = createWriteStream(logFile);
    let out = "";
    const child = spawn("npm", ["run", script, "--silent"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
    const on = (d: Buffer) => {
      process.stdout.write(d);
      log.write(d);
      out += d.toString();
      if (out.length > 8_000_000) out = out.slice(-4_000_000); // keep the tail (counts are printed at the end)
    };
    child.stdout.on("data", on);
    child.stderr.on("data", on);
    child.on("close", (code) => {
      // ADR-016 review #3: the log's tail (the failing stage's error) is flushed before we exit
      log.end(() => resolve({ code: code ?? 1, out }));
    });
  });
}

const rows: { name: string; counts: string; ms: number; ok: boolean }[] = [];
const t0 = Date.now();
for (const [i, s] of REGRESS_STAGES.entries()) {
  if (i < start || i > until) continue;
  console.log(`\n████ regress ${i + 1}/${REGRESS_STAGES.length} · ${s.name}`);
  const ts = Date.now();
  const r = await run(s.script, join(logDir, `${i + 1}-${s.script.replace(/[^a-z0-9]+/gi, "-")}.log`));
  rows.push({ name: s.name, counts: countOutput(r.out), ms: Date.now() - ts, ok: r.code === 0 });
  if (r.code !== 0) break;
}

const w = Math.max(...rows.map((r) => r.name.length), 10);
console.log(`\n${"═".repeat(90)}\nregress summary (${new Date().toISOString()})\n`);
console.log(`${"suite".padEnd(w)}  ${"result".padEnd(6)}  ${"time".padStart(9)}  counts`);
for (const r of rows) console.log(`${r.name.padEnd(w)}  ${(r.ok ? "PASS" : "FAIL").padEnd(6)}  ${fmtSecs(r.ms).padStart(9)}  ${r.counts}`);
const failed = rows.find((r) => !r.ok);
const skipped = REGRESS_STAGES.slice(start + rows.length, until + 1).map((s) => s.name);
console.log(`\n${failed ? `FAILED at ${failed.name}${skipped.length ? ` (not run: ${skipped.join(", ")})` : ""}` : `ALL ${rows.length} STAGES GREEN`} — ${fmtSecs(Date.now() - t0)} total${start || until < REGRESS_STAGES.length - 1 ? ` (partial: ${REGRESS_STAGES[start]!.script} … ${REGRESS_STAGES[until]!.script})` : ""}`);
process.exit(failed ? 1 : 0);
