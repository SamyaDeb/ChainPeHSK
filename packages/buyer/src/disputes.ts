/**
 * The buyer's own dispute records (ADR-014 D3): the EXACT reason bytes next to the buyer's records, one file per receipt
 * (`<dir>/<receiptHash>.json`). `ledger:cron` publishes them in the snapshot (kind `disputes`); /proof shows a reason only
 * if keccak256(reasonJson) equals the on-chain reasonHash. Never overwrites an existing record.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { keccak256, stringToBytes, type Hex } from "viem";

export interface DisputeRecord {
  receiptHash: Hex;
  reasonHash: Hex;
  /** the exact reason JSON bytes (UTF-8) that were hashed */
  reasonJson: string;
  disputeTx: Hex;
  at: string;
}

export function saveDisputeReason(dir: string, r: Omit<DisputeRecord, "at"> & { at?: string }): string {
  if (keccak256(stringToBytes(r.reasonJson)).toLowerCase() !== r.reasonHash.toLowerCase()) throw new Error("reasonJson does not hash to reasonHash");
  mkdirSync(dir, { recursive: true });
  const f = join(dir, `${r.receiptHash.toLowerCase()}.json`);
  if (existsSync(f)) throw new Error(`a dispute record for ${r.receiptHash} already exists (one dispute per receipt)`);
  writeFileSync(f, `${JSON.stringify({ receiptHash: r.receiptHash.toLowerCase(), reasonHash: r.reasonHash.toLowerCase(), reasonJson: r.reasonJson, disputeTx: r.disputeTx.toLowerCase(), at: r.at ?? new Date().toISOString() })}\n`, { flag: "wx" });
  return f;
}

export function readDisputeReasons(dir: string): DisputeRecord[] {
  if (!existsSync(dir)) return [];
  const out: DisputeRecord[] = [];
  for (const f of readdirSync(dir).filter((x) => /^0x[0-9a-f]{64}\.json$/.test(x)).sort()) {
    try {
      const r = JSON.parse(readFileSync(join(dir, f), "utf8")) as DisputeRecord;
      // only the listed fields are ever published (ADR-015 c-L4), and only when the bytes hash to the reasonHash
      if (typeof r.reasonJson === "string" && typeof r.receiptHash === "string" && typeof r.disputeTx === "string" && keccak256(stringToBytes(r.reasonJson)).toLowerCase() === String(r.reasonHash).toLowerCase())
        out.push({ receiptHash: r.receiptHash, reasonHash: r.reasonHash, reasonJson: r.reasonJson, disputeTx: r.disputeTx, at: String(r.at ?? "") });
    } catch {
      /* a torn / foreign file is skipped */
    }
  }
  return out;
}
