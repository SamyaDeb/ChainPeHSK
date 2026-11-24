/**
 * Chunked, resumable `eth_getLogs` scanner — the implementation lives in @chainpe/core (browser-safe, ADR-011 D2);
 * this wrapper adds the persisted cursor file `{ next }` so a restarted process resumes where it stopped.
 */
import { existsSync, readFileSync } from "node:fs";
import { scanLogs as scanCore, type ScanOptions as CoreScanOptions, type ScanResult } from "@chainpe/core";
import { writeFileDurable } from "../durable.js";

export { isRangeError, getEventsChunked, blockAtOrBefore, type ScanResult } from "@chainpe/core";

export interface ScanOptions extends CoreScanOptions {
  cursorFile?: string;
}

export function readCursor(file: string | undefined): bigint | undefined {
  if (!file || !existsSync(file)) return undefined;
  const j = JSON.parse(readFileSync(file, "utf8")) as { next?: string };
  return j.next ? BigInt(j.next) : undefined;
}

export async function scanLogs(o: ScanOptions): Promise<ScanResult> {
  const { cursorFile, ...rest } = o;
  const startFrom = readCursor(cursorFile);
  return scanCore({
    ...rest,
    ...(startFrom !== undefined ? { startFrom } : {}),
    onProgress: (p) => {
      if (cursorFile) writeFileDurable(cursorFile, JSON.stringify({ next: p.next.toString(), range: p.range.toString(), at: new Date().toISOString() }));
      rest.onProgress?.(p);
    },
  });
}
