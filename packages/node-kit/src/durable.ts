/** Durable writes: write-to-temp + fsync + rename + directory fsync; append-only JSON-lines with fsync per record. */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import { dirname } from "node:path";

export function ensureDir(dir: string, mode = 0o700): void {
  mkdirSync(dir, { recursive: true, mode });
}

function fsyncDir(dir: string): void {
  let fd: number | undefined;
  try {
    fd = openSync(dir, "r");
    fsyncSync(fd);
  } catch {
    // some platforms do not allow fsync on a directory fd; the file itself was fsync'd
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function writeFileDurable(path: string, data: string | Uint8Array, mode = 0o600): void {
  ensureDir(dirname(path));
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  const fd = openSync(tmp, "w", mode);
  try {
    writeSync(fd, typeof data === "string" ? Buffer.from(data) : data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
  fsyncDir(dirname(path));
}

/** Append-only JSON-lines file. `append` returns only after the record is fsync'd (throws on any I/O error). */
export class JsonlFile<T> {
  constructor(public readonly path: string) {}

  append(rec: T): void {
    ensureDir(dirname(this.path));
    const fd = openSync(this.path, "a", 0o600);
    try {
      writeSync(fd, JSON.stringify(rec, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) + "\n");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }

  /** Reads every complete record. A torn last line (crash mid-write) is ignored; corruption elsewhere throws. */
  readAll(): T[] {
    if (!existsSync(this.path)) return [];
    const lines = readFileSync(this.path, "utf8").split("\n");
    const out: T[] = [];
    lines.forEach((l, i) => {
      if (!l.trim()) return;
      try {
        out.push(JSON.parse(l) as T);
      } catch (e) {
        if (i === lines.length - 1 || (i === lines.length - 2 && lines[lines.length - 1] === "")) return; // torn tail
        throw new Error(`${this.path}: corrupt record on line ${i + 1}: ${(e as Error).message}`);
      }
    });
    return out;
  }
}
