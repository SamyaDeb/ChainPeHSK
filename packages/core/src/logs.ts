/**
 * Chunked, resumable `eth_getLogs` scanner with an adaptive block range (public RPCs cap ranges differently; ADR-007
 * evidence). Used by the ledger reconciler, the seller and the co-signer refusal feed.
 *
 *  - starts at `initialRange`, halves on a range/size error, grows ×2 after `growAfter` successes (≤ `maxRange`);
 *  - scans only up to `head − (confirmations − 1)` so every returned log has the configured depth;
 *  - reports `{ next }` after each chunk (`onProgress`) so a caller can persist a cursor (node-kit writes a file).
 * Browser-safe (viem only): the same scanner runs in the ledger cron, the Guardian and /proof (ADR-011 D2).
 */
import { encodeEventTopics, parseEventLogs, type Abi, type Address, type Hex, type Log, type PublicClient } from "viem";

export interface ScanOptions {
  /** raw `eth_getLogs` via `request` (viem's getLogs has no raw-topics parameter — a filter there is silently dropped) */
  client: Pick<PublicClient, "request" | "getBlockNumber">;
  address?: Address | Address[];
  /** topic filter, e.g. [TransferTopic, null, padAddress(to)] */
  topics?: (Hex | Hex[] | null)[];
  fromBlock: bigint;
  /** default: confirmed head */
  toBlock?: bigint;
  confirmations?: number;
  initialRange?: bigint;
  maxRange?: bigint;
  minRange?: bigint;
  growAfter?: number;
  /** resume point (e.g. a persisted cursor); never below fromBlock */
  startFrom?: bigint;
  onProgress?: (p: { next: bigint; range: bigint }) => void;
  onChunk?: (logs: Log[], range: { from: bigint; to: bigint }) => void | Promise<void>;
  maxChunks?: number;
  rateBackoffMs?: number;
}

export interface ScanResult {
  logs: Log[];
  /** next block to scan (exclusive end + 1) */
  next: bigint;
  chunks: number;
  /** the range size that worked last (callers can persist it as a hint) */
  range: bigint;
}

const RANGE_ERR = /range|too many|limit|exceed|10000|query returned more than|response size|block range|timeout|-32005|-32602|413/i;
/** rate limiting is NOT a range problem: back off and retry the same range (ADR-009) */
const RATE_ERR = /429|rate.?limit|too many requests|-32029|capacity/i;

export function isRangeError(e: unknown): boolean {
  const m = `${(e as { details?: string })?.details ?? ""} ${(e as Error)?.message ?? e}`;
  return RANGE_ERR.test(m);
}

interface RawLog {
  address: Address; topics: Hex[]; data: Hex; blockNumber: Hex | null; blockHash: Hex | null; transactionHash: Hex | null; transactionIndex: Hex | null; logIndex: Hex | null; removed?: boolean;
}
const n = (x: Hex | null) => (x === null ? null : Number(BigInt(x)));
function toLog(l: RawLog): Log {
  return {
    address: l.address, topics: l.topics as Log["topics"], data: l.data, blockHash: l.blockHash, blockNumber: l.blockNumber === null ? null : BigInt(l.blockNumber),
    transactionHash: l.transactionHash, transactionIndex: n(l.transactionIndex), logIndex: n(l.logIndex), removed: !!l.removed,
  } as Log;
}

export async function scanLogs(o: ScanOptions): Promise<ScanResult> {
  const minRange = o.minRange ?? 1n;
  const maxRange = o.maxRange ?? 10_000n;
  let range = o.initialRange ?? 2_000n;
  const growAfter = o.growAfter ?? 3;
  let from = o.startFrom ?? o.fromBlock;
  if (from < o.fromBlock) from = o.fromBlock;
  // ADR-010 R6: viem caches eth_blockNumber ~4 s by default — a stale head misses the newest block (and slows the alarm)
  const head = await o.client.getBlockNumber({ cacheTime: 0 });
  const confirmedHead = head - BigInt(Math.max(0, (o.confirmations ?? 1) - 1));
  const end = o.toBlock !== undefined && o.toBlock < confirmedHead ? o.toBlock : confirmedHead;
  const out: Log[] = [];
  let ok = 0;
  let chunks = 0;
  let rateRetries = 0;
  while (from <= end) {
    if (o.maxChunks !== undefined && chunks >= o.maxChunks) break;
    const to = from + range - 1n > end ? end : from + range - 1n;
    let logs: Log[];
    try {
      const raw = (await o.client.request({
        method: "eth_getLogs",
        params: [{ ...(o.address ? { address: o.address } : {}), fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}`, ...(o.topics ? { topics: o.topics } : {}) }],
      } as never)) as RawLog[];
      logs = raw.map(toLog);
    } catch (e) {
      const m = `${(e as { details?: string })?.details ?? ""} ${(e as Error)?.message ?? e}`;
      if (RATE_ERR.test(m) && rateRetries < 5) {
        rateRetries++;
        await new Promise((r) => setTimeout(r, (o.rateBackoffMs ?? 500) * 2 ** rateRetries));
        continue;
      }
      if (isRangeError(e) && range > minRange) {
        range = range / 2n < minRange ? minRange : range / 2n;
        ok = 0;
        continue;
      }
      throw e;
    }
    rateRetries = 0;
    out.push(...logs);
    await o.onChunk?.(logs, { from, to });
    chunks++;
    from = to + 1n;
    o.onProgress?.({ next: from, range });
    if (++ok >= growAfter && range < maxRange) {
      range = range * 2n > maxRange ? maxRange : range * 2n;
      ok = 0;
    }
  }
  return { logs: out, next: from, chunks, range };
}

/**
 * Typed events via the chunked scanner (replaces `getContractEvents({fromBlock: 0n})`, which public RPCs reject:
 * HSK testnet caps a getLogs range at 5000 blocks, Base Sepolia at 200 — ADR-007 evidence).
 */
export async function getEventsChunked(
  client: Pick<PublicClient, "request" | "getBlockNumber">,
  p: { address: Address | Address[]; abi: Abi; eventName: string; args?: Record<string, unknown>; fromBlock: bigint; toBlock?: bigint; initialRange?: bigint; maxRange?: bigint; confirmations?: number },
): Promise<(Log & { args: Record<string, unknown>; eventName: string })[]> {
  const topics = encodeEventTopics({ abi: p.abi, eventName: p.eventName, ...(p.args ? { args: p.args } : {}) } as Parameters<typeof encodeEventTopics>[0]);
  const r = await scanLogs({ client, address: p.address, topics: topics as (Hex | Hex[] | null)[], fromBlock: p.fromBlock, ...(p.toBlock !== undefined ? { toBlock: p.toBlock } : {}), initialRange: p.initialRange ?? 2_000n, maxRange: p.maxRange ?? 5_000n, ...(p.confirmations !== undefined ? { confirmations: p.confirmations } : {}) });
  return parseEventLogs({ abi: p.abi, logs: r.logs, eventName: p.eventName } as Parameters<typeof parseEventLogs>[0]) as unknown as (Log & { args: Record<string, unknown>; eventName: string })[];
}

/**
 * Highest block with timestamp ≤ `ts`. ADR-010 R5: public RPCs prune history (sepolia.base.org: "pruned history
 * unavailable … earliest available 49 500 000"), so the search never starts at block 0: the window is estimated from the
 * measured block time near the head and widened ×2 only while its lower edge is still after `ts`.
 */
export async function blockAtOrBefore(client: Pick<PublicClient, "getBlock" | "getBlockNumber">, ts: bigint): Promise<bigint> {
  const head = await client.getBlockNumber({ cacheTime: 0 });
  const headTs = (await client.getBlock({ blockNumber: head })).timestamp;
  if (ts >= headTs) return head;
  const sample = head > 1000n ? 1000n : head;
  const sampleTs = sample > 0n ? (await client.getBlock({ blockNumber: head - sample })).timestamp : headTs;
  const perBlock = sample > 0n && headTs > sampleTs ? Number(headTs - sampleTs) / Number(sample) : 1; // seconds per block
  let span = BigInt(Math.ceil((Number(headTs - ts) / perBlock) * 1.2)) + 10n;
  let lo = head > span ? head - span : 0n;
  for (let i = 0; i < 8 && lo > 0n; i++) {
    const t = (await client.getBlock({ blockNumber: lo })).timestamp;
    if (t <= ts) break;
    span *= 2n;
    lo = head > span ? head - span : 0n;
  }
  let hi = head;
  while (lo < hi) {
    const mid = (lo + hi + 1n) / 2n;
    const t = (await client.getBlock({ blockNumber: mid })).timestamp;
    if (t <= ts) lo = mid;
    else hi = mid - 1n;
  }
  return lo;
}
