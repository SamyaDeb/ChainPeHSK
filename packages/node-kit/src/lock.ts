/**
 * ADR-010 A14: a cross-process mutex for check-then-append on shared state files (session spend ledger, live-HSP pacing
 * and payment cap). `openSync(…, "wx")` is atomic on local filesystems: exactly one process creates the lock file.
 * A lock older than `staleMs` whose owner pid is gone (or that is older than 4 × staleMs) is broken, so a crashed holder
 * cannot wedge the session. Synchronous on purpose: the guarded sections are synchronous and short.
 */
import { closeSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";

export class LockTimeoutError extends Error {
  constructor(path: string, ms: number) {
    super(`could not take ${path} within ${ms} ms`);
    this.name = "LockTimeoutError";
  }
}

const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

export function withFileLockSync<T>(target: string, fn: () => T, o: { timeoutMs?: number; staleMs?: number } = {}): T {
  const lock = `${target}.lock`;
  const timeoutMs = o.timeoutMs ?? 15_000;
  const staleMs = o.staleMs ?? 10_000;
  mkdirSync(dirname(lock), { recursive: true, mode: 0o700 });
  const start = Date.now();
  const token = `${process.pid}-${randomBytes(8).toString("hex")}`;
  const readLock = (f: string): { pid?: number; at?: number; token?: string } => {
    try {
      return JSON.parse(readFileSync(f, "utf8")) as { pid?: number; at?: number; token?: string };
    } catch {
      return { at: statSync(f).mtimeMs }; // empty / torn (holder crashed mid-write, or is writing right now)
    }
  };
  let fd: number | undefined;
  for (let i = 0; fd === undefined; i++) {
    try {
      fd = openSync(lock, "wx", 0o600);
      writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), token }));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      try {
        const h = readLock(lock);
        const age = Date.now() - (h.at ?? 0);
        if ((age > staleMs && (!h.pid || !alive(h.pid))) || age > 4 * staleMs) {
          // ADR-010 review #4: break atomically — move the lock aside, and only discard it if it is still the stale one we
          // judged; a fresh lock taken meanwhile by another waiter is put back (link fails if yet another exists)
          const aside = `${lock}.stale-${token}`;
          renameSync(lock, aside);
          const moved = readLock(aside);
          if (moved.token === h.token && moved.at === h.at) unlinkSync(aside);
          else {
            try {
              linkSync(aside, lock);
            } catch {
              /* someone holds a newer lock already */
            }
            unlinkSync(aside);
          }
        }
      } catch {
        /* just released / moved by another waiter: retry */
      }
      if (Date.now() - start > timeoutMs) throw new LockTimeoutError(lock, timeoutMs);
      sleepSync(Math.min(5 + i, 25));
    }
  }
  try {
    return fn();
  } finally {
    closeSync(fd);
    try {
      // release only OUR lock (a holder suspended past the stale age must not delete the next owner's lock)
      if (readLock(lock).token === token) unlinkSync(lock);
    } catch {
      /* already broken as stale — nothing to do */
    }
  }
}
