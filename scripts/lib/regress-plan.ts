/**
 * `npm run regress` — the ONE-command regression (ADR-016 A1). Pure data + parsers so scripts/test/regress.test.ts can
 * check the order, the pinning and the count parsers without running anything.
 */
export interface Stage {
  name: string;
  /** npm script run as `npm run <script> --silent` */
  script: string;
}

/** build → typecheck → test → e2e:all → rehearsal:all → e2e:phase4 → e2e:phase5 → e2e:phase6 (in this order). */
export const REGRESS_STAGES: Stage[] = [
  { name: "build", script: "build" },
  { name: "typecheck", script: "typecheck" },
  { name: "test (contracts + Vitest)", script: "test" },
  { name: "e2e:all", script: "e2e:all" },
  { name: "rehearsal:all", script: "rehearsal:all" },
  { name: "e2e:phase4", script: "e2e:phase4" },
  { name: "e2e:phase5", script: "e2e:phase5" },
  { name: "e2e:phase6", script: "e2e:phase6" },
];

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

/** Counts a stage's output: Hardhat "N passing", Vitest "Tests N passed | M skipped", Playwright "N passed (", e2e "x/y steps passed". */
export function countOutput(raw: string): string {
  const t = raw.replace(ANSI, "");
  const parts: string[] = [];
  const hh = [...t.matchAll(/^\s*(\d+) passing/gm)].map((m) => Number(m[1]));
  if (hh.length) parts.push(`contracts ${hh.reduce((a, b) => a + b, 0)}`);
  const vi = [...t.matchAll(/^\s*Tests\s+(?:(\d+) failed \| )?(\d+) passed(?: \| (\d+) skipped)?/gm)];
  if (vi.length) {
    const p = vi.reduce((a, m) => a + Number(m[2]), 0);
    const s = vi.reduce((a, m) => a + Number(m[3] ?? 0), 0);
    parts.push(`Vitest ${p}${s ? ` + ${s} skipped` : ""}`);
  }
  const pw = [...t.matchAll(/^\s*(\d+) passed \(/gm)].map((m) => Number(m[1]));
  if (pw.length) parts.push(`Playwright ${pw.join(" + ")}`);
  const e2e = [...t.matchAll(/^(\d+)\/(\d+) steps passed/gm)];
  if (e2e.length) parts.push(`e2e ${e2e.map((m) => `${m[1]}/${m[2]}`).join(" · ")}`);
  return parts.join(" · ") || "—";
}

export const fmtSecs = (ms: number): string => (ms < 60_000 ? `${(ms / 1000).toFixed(0)} s` : `${Math.floor(ms / 60_000)} m ${Math.round((ms % 60_000) / 1000)} s`);
