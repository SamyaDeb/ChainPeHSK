/** ADR-010 A14: check-then-append is atomic across PROCESSES (spend ledger, live-HSP pacing and payment cap). */
import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SpendLedger, PHASE3_CAPS, withFileLockSync, LockTimeoutError } from "../src/index.js";

const worker = fileURLToPath(new URL("./fixtures/lock-worker.ts", import.meta.url));
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const run = (...args: string[]) =>
  new Promise<Record<string, unknown>>((res, rej) => {
    const p = spawn(join(ROOT, "node_modules/.bin/tsx"), [worker, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("exit", (c) => (c === 0 ? res(JSON.parse(out.trim().split("\n").pop()!)) : rej(new Error(`worker exit ${c}: ${err}`))));
  });

describe("cross-process file lock", () => {
  it("4 processes racing for a 10-unit spend cap take exactly 10 units", async () => {
    const f = join(mkdtempSync(join(tmpdir(), "lock-spend-")), "spend.jsonl");
    const r = await Promise.all(["a", "b", "c", "d"].map((t) => run("spend", f, t, "8")));
    expect(r.reduce((a, x) => a + (x.ok as number), 0)).toBe(10);
    expect(new SpendLedger(f, { ...PHASE3_CAPS, usdcTotal: 10n }).totals().usdc).toBe(10n);
  }, 180_000);

  it("3 processes pacing live HSP calls never take two slots closer than the interval", async () => {
    const d = mkdtempSync(join(tmpdir(), "lock-pace-"));
    const r = await Promise.all(["a", "b", "c"].map(() => run("pace", d, "x", "3")));
    const all = r.flatMap((x) => x.at as number[]).sort((a, b) => a - b);
    expect(all).toHaveLength(9);
    for (let i = 1; i < all.length; i++) expect(all[i]! - all[i - 1]!).toBeGreaterThanOrEqual(150); // reserved slot starts: exactly ≥ the interval (without the lock two slots collide)
  }, 180_000);

  it("the live payment cap holds across processes", async () => {
    const d = mkdtempSync(join(tmpdir(), "lock-pay-"));
    const r = await Promise.all(["a", "b", "c"].map((t) => run("pay", d, t, "3")));
    expect(r.reduce((a, x) => a + (x.ok as number), 0)).toBe(3);
  }, 180_000);

  it("breaks a dead holder's stale lock; times out on a live one; releases on throw", () => {
    const d = mkdtempSync(join(tmpdir(), "lock-stale-"));
    const t = join(d, "x.json");
    writeFileSync(`${t}.lock`, JSON.stringify({ pid: 999_999_9, at: Date.now() - 60_000 }));
    expect(withFileLockSync(t, () => 7, { staleMs: 1000 })).toBe(7);
    expect(existsSync(`${t}.lock`)).toBe(false);
    writeFileSync(`${t}.lock`, JSON.stringify({ pid: process.pid, at: Date.now() }));
    expect(() => withFileLockSync(t, () => 1, { timeoutMs: 100, staleMs: 10_000 })).toThrow(LockTimeoutError);
    // an empty lock file (holder crashed mid-write) ages by mtime and is broken once stale
    writeFileSync(`${t}.lock`, "");
    expect(withFileLockSync(t, () => 2, { staleMs: 10 })).toBe(2);
    expect(() => withFileLockSync(t, () => { throw new Error("boom"); })).toThrow("boom");
    expect(existsSync(`${t}.lock`)).toBe(false);
    // ADR-010 review #4: a holder whose lock was broken and re-taken by someone else does not delete the new owner's lock
    withFileLockSync(t, () => {
      writeFileSync(`${t}.lock`, JSON.stringify({ pid: process.pid, at: Date.now(), token: "someone-else" }));
    });
    expect(existsSync(`${t}.lock`)).toBe(true);
  });
});
