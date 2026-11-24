/** ADR-016 A1: `npm run regress` order + Playwright spec pinning (no spec is picked up twice). */
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PLAYWRIGHT_SPECS } from "../lib/playwright-specs.js";
import { countOutput, REGRESS_STAGES } from "../lib/regress-plan.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };

describe("regress (ADR-016 A1)", () => {
  it("runs the stages in the documented order and every stage is a real npm script", () => {
    expect(REGRESS_STAGES.map((s) => s.script)).toEqual(["build", "typecheck", "test", "e2e:all", "rehearsal:all", "e2e:phase4", "e2e:phase5", "e2e:phase6"]);
    for (const s of REGRESS_STAGES) expect(pkg.scripts[s.script], s.script).toBeTruthy();
    expect(pkg.scripts.regress).toContain("scripts/regress.ts");
  });

  it("maps every Playwright spec file to exactly one stage (distinct values, no unmapped spec)", () => {
    const specs = Object.values(PLAYWRIGHT_SPECS);
    expect(new Set(specs).size).toBe(specs.length);
    const onDisk = readdirSync(join(ROOT, "apps/web/e2e")).filter((f) => f.endsWith(".spec.ts")).map((f) => `e2e/${f}`).sort();
    expect(onDisk).toEqual([...specs].filter((s) => onDisk.includes(s)).sort()); // every file on disk is mapped
    for (const f of onDisk) expect(specs.filter((s) => s === f)).toHaveLength(1);
  });

  it("no npm script, runner, e2e or ops file starts Playwright except through the pinned argv (ADR-016 review #1)", () => {
    const walk = (d: string): string[] => readdirSync(join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".") ? [] : e.isDirectory() ? walk(`${d}/${e.name}`) : /\.(ts|mjs|js|sh)$/.test(e.name) ? [`${d}/${e.name}`] : []));
    const files = [...walk("scripts"), ...walk("e2e"), ...walk("ops")].filter((f) => f !== "scripts/lib/playwright-specs.ts" && f !== "scripts/test/regress.test.ts");
    for (const f of files) {
      const src = readFileSync(join(ROOT, f), "utf8");
      expect(/playwright\s+test(?!\S)/.test(src) || /["']playwright["']\s*,\s*["']test["']/.test(src), `${f} starts Playwright outside playwrightArgs()`).toBe(false);
    }
    const web = JSON.parse(readFileSync(join(ROOT, "apps/web/package.json"), "utf8")) as { scripts: Record<string, string> };
    for (const [k, v] of [...Object.entries(pkg.scripts), ...Object.entries(web.scripts)]) expect(/playwright\s+test/.test(v), `npm script ${k}: ${v}`).toBe(false);
  });

  it("every mapped spec exists", () => {
    for (const s of Object.values(PLAYWRIGHT_SPECS)) expect(existsSync(join(ROOT, "apps/web", s)), s).toBe(true);
  });

  it("no runner calls Playwright without a pinned spec, and each pinned stage is used by exactly one runner", () => {
    const runners = readdirSync(join(ROOT, "scripts")).filter((f) => f.endsWith(".ts")).map((f) => ({ f, src: readFileSync(join(ROOT, "scripts", f), "utf8") }));
    const uses = new Map<string, string[]>();
    for (const { f, src } of runners) {
      // a literal `"playwright", "test"` argv (unpinned, or pinned by hand) is not allowed: use playwrightArgs(stage)
      expect(/["']playwright["']\s*,\s*["']test["']/.test(src), `${f} calls Playwright directly`).toBe(false);
      for (const m of src.matchAll(/playwrightArgs\("(\w+)"\)/g)) uses.set(m[1]!, [...(uses.get(m[1]!) ?? []), f]);
    }
    for (const [stage, files] of uses) {
      expect(Object.keys(PLAYWRIGHT_SPECS), stage).toContain(stage);
      expect(files, `stage ${stage} is run by ${files.join(", ")}`).toHaveLength(1);
    }
    expect(uses.get("phase4")).toEqual(["e2e-phase4.ts"]);
    expect(uses.get("phase5")).toEqual(["e2e-phase5.ts"]);
    expect(uses.get("phase6")).toEqual(["e2e-phase6.ts"]);
    expect(uses.get("clean")).toEqual(["clean-browser.ts"]);
  });

  it("parses the counts of each runner's output", () => {
    const out = [
      "  110 passing (12s)",
      " Test Files  36 passed (36)",
      "      Tests  375 passed | 1 skipped (376)",
      "  5 passed (40.2s)",
      "18/18 steps passed",
      "\u001b[32m14/14 steps passed\u001b[0m",
    ].join("\n");
    expect(countOutput(out)).toBe("contracts 110 · Vitest 375 + 1 skipped · Playwright 5 · e2e 18/18 · 14/14");
    expect(countOutput("nothing")).toBe("—");
  });
});
