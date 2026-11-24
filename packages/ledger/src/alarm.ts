/**
 * Rogue-signer alarm (Phase 4 §3.2, PAYMENT-LIFECYCLE §5, ADR-011 D3): polls every watched payer wallet's token activity at
 * near-head on each payment chain (one getLogs per chain per tick — 2 s ≈ 10 Base Sepolia blocks, far below the 200 cap)
 * and the HSK registries incrementally, then runs the pure `reconcile()`. New VIOLATION / INCONSISTENT / PENDING_SETTLE
 * findings are emitted once each. Browser-safe: /proof runs this exact class against public RPCs; the node alarm service
 * (scripts/ledger-alarm.ts) runs it too and writes alarms.jsonl for ops. Depth: `confirmations` (shared table semantics;
 * default 1 = head, the fastest possible signal — a VIOLATION is only ever re-checked, never auto-cleared).
 */
import { createPublicClient, http, type PublicClient } from "viem";
import { emptyHskIndex, indexHsk, indexPaymentChain, reservationRecords, watchedPayers, type HskIndex, type PaymentChainIndex } from "./chain-index.js";
import { reconcile, type Finding } from "./reconcile.js";
import type { LedgerNetwork } from "./types.js";

export interface AlarmEvent {
  id: number;
  at: string;
  /** ms from the tick that first saw the transfer's block to emission (latency measurement) */
  finding: Finding;
}

export interface AlarmOptions {
  net: LedgerNetwork;
  intervalMs?: number;
  /** payment-chain blocks to look back on start (the browser does not rescan history; older findings come from snapshots) */
  lookbackBlocks?: Record<number, number>;
  confirmations?: number;
  onEvent?: (e: AlarmEvent) => void;
  onError?: (chainId: number, e: Error) => void;
  /** test/browser injection; default: viem http clients over net RPCs (rotated on error) */
  client?: (chainId: number, rpcIndex: number) => PublicClient | undefined;
  graceMs?: number;
}

export class AlarmWatcher {
  readonly events: AlarmEvent[] = [];
  private ix: HskIndex;
  private pays = new Map<number, PaymentChainIndex>();
  private rpcIx = new Map<number, number>();
  private seen = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private n = 0;
  lastTickAt = 0;
  lastHeads: Record<number, bigint> = {};

  constructor(private readonly o: AlarmOptions) {
    this.ix = emptyHskIndex(BigInt(o.net.hsk.fromBlock));
  }

  private client(chainId: number): PublicClient {
    const urls = chainId === this.o.net.hsk.chainId ? this.o.net.hsk.rpcs : (this.o.net.paymentChains.find((c) => c.chainId === chainId)?.rpcs ?? []);
    const i = (this.rpcIx.get(chainId) ?? 0) % Math.max(1, urls.length);
    return this.o.client?.(chainId, i) ?? (createPublicClient({ transport: http(urls[i]!, { timeout: 5000, retryCount: 0 }) }) as PublicClient);
  }
  private rotate(chainId: number): void {
    this.rpcIx.set(chainId, (this.rpcIx.get(chainId) ?? 0) + 1);
  }

  private chains(): { chainId: number; token: `0x${string}`; maxRange: number }[] {
    const n = this.o.net;
    return [...n.paymentChains.map((c) => ({ chainId: c.chainId, token: c.token, maxRange: c.maxRange })), ...(n.hsk.directToken ? [{ chainId: n.hsk.chainId, token: n.hsk.directToken, maxRange: 5000 }] : [])];
  }

  /** One poll: HSK registries (incremental) → each payment chain at head → reconcile → new findings. */
  async tick(): Promise<AlarmEvent[]> {
    const n = this.o.net;
    try {
      this.ix = await indexHsk(this.client(n.hsk.chainId), { mandates: n.hsk.mandates, receipts: n.hsk.receipts, index: this.ix, confirmations: 1 });
    } catch (e) {
      this.rotate(n.hsk.chainId);
      this.o.onError?.(n.hsk.chainId, e as Error);
      return [];
    }
    const out: AlarmEvent[] = [];
    const nowMs = Date.now();
    for (const c of this.chains()) {
      const pub = this.client(c.chainId);
      try {
        let prev = this.pays.get(c.chainId);
        if (!prev) {
          const head = await pub.getBlockNumber({ cacheTime: 0 });
          const back = BigInt(this.o.lookbackBlocks?.[c.chainId] ?? (c.chainId === n.hsk.chainId ? 300 : 3000));
          prev = { chainId: c.chainId, token: c.token, transfers: [], used: [], canceled: [], next: c.chainId === n.hsk.chainId && head - back < BigInt(n.hsk.fromBlock) ? BigInt(n.hsk.fromBlock) : head > back ? head - back : 0n };
        }
        const payers = watchedPayers(this.ix, n.guardians, c.chainId, n.payers.map((p) => p.address), n.principals);
        const p = await indexPaymentChain(pub, { chainId: c.chainId, token: c.token, payers, fromBlock: prev.next, maxRange: c.maxRange, prev, confirmations: this.o.confirmations ?? 1, seenAtMs: nowMs });
        this.pays.set(c.chainId, p);
        this.lastHeads[c.chainId] = p.next - 1n;
        const f = reconcile({
          transfers: p.transfers, usedAuthorizations: p.used, canceledAuthorizations: p.canceled, payers,
          reservations: reservationRecords(this.ix, n.guardians, n.principals).filter((r) => r.paymentChainId === c.chainId), now: BigInt(Math.floor(nowMs / 1000)), hskChainId: n.hsk.chainId, nowMs,
          ...(this.o.graceMs !== undefined ? { graceMs: this.o.graceMs } : {}),
        });
        for (const x of f) {
          if (x.kind === "OK" || x.kind === "STALE") continue;
          const key = `${x.kind}:${x.chainId}:${x.txHash ?? ""}:${x.reservationKey ?? ""}`; // ADR-012 D6
          if (this.seen.has(key)) continue;
          this.seen.add(key);
          const ev = { id: ++this.n, at: new Date().toISOString(), finding: x };
          this.events.push(ev);
          out.push(ev);
          this.o.onEvent?.(ev);
        }
      } catch (e) {
        this.rotate(c.chainId);
        this.o.onError?.(c.chainId, e as Error);
      }
    }
    this.lastTickAt = Date.now();
    return out;
  }

  /** Current (not historical) state: findings that are still unresolved at the last tick. */
  index(): HskIndex {
    return this.ix;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const loop = async () => {
      if (!this.running) return;
      await this.tick();
      if (this.running) this.timer = setTimeout(() => void loop(), this.o.intervalMs ?? 2000);
    };
    void loop();
  }

  /** e.g. on `visibilitychange` — an immediate check (ADR-011 D3). */
  async poke(): Promise<AlarmEvent[]> {
    return this.tick();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
  }
}
