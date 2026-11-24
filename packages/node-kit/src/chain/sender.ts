/**
 * TxSender — the one transaction sender for every key that writes to a chain (Guardian HSK writer, Guardian payment
 * writer, scripts, the hsp-mock relayer). ADR-007 D3.
 *
 *  - chain-id guard: `eth_chainId` of the RPC actually used is checked against the expected id (and the allowlist)
 *    before EVERY signature;
 *  - spend cap: worst-case gas (gas × maxFee) is held in the session ledger before signing, replaced by the measured
 *    cost after the receipt; a non-loopback RPC without a ledger is refused;
 *  - per-key nonce manager: one serialized queue per sender, nonce = max(local next, RPC pending count), recovery from
 *    "nonce too low/high", a persisted pending set (restart never reuses a nonce of a tx that may still land);
 *  - fees: EIP-1559 when the latest block has `baseFeePerGas` (detected, not assumed), legacy otherwise; gas estimate +
 *    buffer; a hard max-fee ceiling;
 *  - replacement: a tx not included `stuckMs` after its last broadcast is re-sent with the same nonce and fees bumped ≥ 12.5 %
 *    (up to the ceiling); every hash sent is tracked;
 *  - receipt wait: timeout + confirmation depth per chain; reorg-aware (the receipt's block hash must still be the
 *    canonical block at that height after the confirmations, re-read on the same RPC);
 *  - RPC failover: primary → fallback. One check (head + receipt + block hash) is always read from a single RPC.
 */
import {
  createPublicClient, http, keccak256, serializeTransaction, type Address, type Hex, type PublicClient, type TransactionReceipt,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { existsSync, readFileSync } from "node:fs";
import { writeFileDurable } from "../durable.js";
import type { Logger } from "../log.js";
import { assertMainnetForkRpc, assertSendAllowed, ChainGuardError, isLoopbackUrl } from "./guards.js";
import { chainTiming } from "./confirmations.js";
import { SpendCapError, type SpendLedger } from "./spend.js";

export interface TxSenderOptions {
  key: Hex;
  chainId: number;
  /** primary first; later entries are fallbacks */
  rpcUrls: string[];
  confirmations?: number;
  /** wall-clock ms without a receipt after the last broadcast before a replacement (ADR-007 D2) */
  stuckMs?: number;
  receiptTimeoutMs?: number;
  pollMs?: number;
  /** +bps on the gas estimate (default 2500 = +25 %) */
  gasBufferBps?: number;
  /** replacement bump in bps (default 1250 = +12.5 %, above geth's 10 % minimum) */
  bumpBps?: number;
  maxReplacements?: number;
  /** hard ceiling for maxFeePerGas / gasPrice (wei); exceeding it throws FeeCeilingError */
  maxFeePerGasCeiling?: bigint;
  /** file for the persisted pending set (recommended for every long-lived sender) */
  pendingFile?: string;
  spend?: SpendLedger;
  log?: Logger;
  /** label for errors/logs */
  name?: string;
  rpcTimeoutMs?: number;
}

export interface TxRequest {
  to?: Address;
  data?: Hex;
  value?: bigint;
  gas?: bigint;
  label: string;
  /** called once per broadcast hash (original and replacements) before waiting */
  onSent?: (txHash: Hex) => void;
}

/**
 * ADR-016 A2 (was ADR-013 review #3 / ADR-015 "Recorded"): on OP-stack chains a tx also pays an L1 data fee that is NOT in
 * gasUsed × effectiveGasPrice. The actual cost = L2 execution + l1Fee, from the receipt's `l1Fee` field (op-geth) or, if
 * absent, the GasPriceOracle predeploy's getL1Fee(rawTx) at the receipt's block.
 */
export const OP_STACK_CHAIN_IDS: ReadonlySet<number> = new Set([10, 8453, 84532, 11155420]);
export const GAS_PRICE_ORACLE: Address = "0x420000000000000000000000000000000000000F";
const GPO_ABI = [{ type: "function", name: "getL1Fee", stateMutability: "view", inputs: [{ name: "_data", type: "bytes" }], outputs: [{ name: "", type: "uint256" }] }] as const;

/** The L1 data fee a mined OP-stack tx paid (receipt field first, then the oracle at that block). */
export async function opL1Fee(pub: Pick<PublicClient, "readContract">, rc: { l1Fee?: unknown; blockNumber: bigint }, raw?: Hex): Promise<bigint> {
  const f = (rc as { l1Fee?: unknown }).l1Fee;
  if (typeof f === "bigint") return f;
  if (typeof f === "string" && /^0x[0-9a-fA-F]+$/.test(f)) return BigInt(f);
  if (!raw) throw new Error("no l1Fee in the receipt and no raw tx for the GasPriceOracle");
  return (await pub.readContract({ address: GAS_PRICE_ORACLE, abi: GPO_ABI, functionName: "getL1Fee", args: [raw], blockNumber: rc.blockNumber })) as bigint;
}

export interface TxResult {
  txHash: Hex;
  /** every hash broadcast for this nonce (original first) */
  hashes: Hex[];
  nonce: number;
  status: "success" | "reverted";
  blockNumber: bigint;
  blockHash: Hex;
  gasUsed: bigint;
  effectiveGasPrice: bigint;
  /** OP-stack L1 data fee (0 elsewhere), included in the spend ledger's actual cost */
  l1Fee: bigint;
  contractAddress?: Address;
  rpcUrl: string;
}

export class TxTimeoutError extends Error {
  constructor(readonly hashes: Hex[], readonly nonce: number, message: string) {
    super(message);
    this.name = "TxTimeoutError";
  }
}
export class FeeCeilingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeeCeilingError";
  }
}
export class NonceConsumedError extends Error {
  constructor(readonly hashes: Hex[], readonly nonce: number) {
    super(`nonce ${nonce} was consumed by a transaction this sender did not broadcast (hashes ${hashes.join(", ")})`);
    this.name = "NonceConsumedError";
  }
}

interface PendingEntry {
  nonce: number;
  hashes: Hex[];
  label: string;
  sentAt: string;
}

type Fees = { type: "eip1559"; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | { type: "legacy"; gasPrice: bigint };

/** Transport-level failures where the tx may still have reached the pool (never treated as "not sent"). */
export function isAmbiguous(m: string): boolean {
  return /timeout|timed out|econnreset|socket|network error|fetch failed|aborted|503|502|504|took too long/i.test(m);
}

class Queue {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.tail.then(fn, fn);
    this.tail = p.catch(() => undefined);
    return p;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const msg = (e: unknown) => String((e as { details?: string; shortMessage?: string; message?: string })?.details ?? "") + " " + String((e as Error)?.message ?? e);

export class TxSender {
  readonly address: Address;
  readonly chainId: number;
  private readonly account: PrivateKeyAccount;
  private readonly clients: { url: string; pub: PublicClient }[];
  private readonly q = new Queue();
  private nextNonce: number | undefined;
  private readonly o: Required<Omit<TxSenderOptions, "pendingFile" | "spend" | "log" | "maxFeePerGasCeiling" | "key" | "rpcUrls" | "chainId" | "name">> & TxSenderOptions;
  private pending: PendingEntry[] = [];
  private seq = 0;
  /** ADR-009 A5: loopback is only "local" if the node says it is a dev chain (a tunnel/proxy to 133 is NOT local) */
  private localChecked = false;
  private readonly explicit: TxSenderOptions;

  constructor(opts: TxSenderOptions) {
    if (!opts.rpcUrls.length) throw new Error("TxSender: at least one RPC URL is required");
    const local = opts.rpcUrls.every(isLoopbackUrl);
    if (!local && !opts.spend) throw new Error(`TxSender ${opts.name ?? ""}: a non-loopback RPC needs a session spend ledger (SESSION_SPEND_FILE) — refusing`);
    this.explicit = opts;
    const t = chainTiming(opts.chainId, { local });
    this.o = {
      confirmations: t.confirmations, stuckMs: t.stuckMs, receiptTimeoutMs: t.receiptTimeoutMs, pollMs: local ? 100 : Math.max(500, Math.floor(t.blockTimeMs / 2)),
      // a local mainnet FORK fetches remote state lazily: slow first calls (ADR-020 D7)
      gasBufferBps: 2500, bumpBps: 1250, maxReplacements: 4, rpcTimeoutMs: process.env.CHAINPE_MAINNET_FORK === "1" ? 300_000 : 15_000, ...opts,
    };
    this.account = privateKeyToAccount(opts.key);
    this.address = this.account.address;
    this.chainId = opts.chainId;
    this.clients = opts.rpcUrls.map((url) => ({ url, // ADR-017 (fork rehearsal): the public 177 RPC answers HTTP 429 under load — viem retries 429 / 5xx with backoff
      pub: createPublicClient({ transport: http(url, { timeout: this.o.rpcTimeoutMs, retryCount: 3, retryDelay: 500 }) }) as PublicClient }));
    if (opts.pendingFile && existsSync(opts.pendingFile)) this.pending = JSON.parse(readFileSync(opts.pendingFile, "utf8")) as PendingEntry[];
  }

  get confirmations(): number {
    return this.o.confirmations;
  }

  /** Pending entries persisted from earlier runs (operator view / tests). */
  pendingSet(): readonly PendingEntry[] {
    return this.pending;
  }

  private persist(): void {
    if (this.o.pendingFile) writeFileDurable(this.o.pendingFile, JSON.stringify(this.pending, null, 2));
  }

  /** A loopback RPC must prove it is a dev chain (web3_clientVersion); otherwise the public rules apply. */
  private async verifyLocal(pub: PublicClient): Promise<void> {
    if (this.localChecked) return;
    this.localChecked = true;
    if (!this.o.rpcUrls.every(isLoopbackUrl)) return;
    let v = "";
    try {
      v = String(await pub.request({ method: "web3_clientVersion" } as never));
    } catch {
      /* unknown → treat as public */
    }
    if (/hardhat|anvil|ganache/i.test(v)) return;
    if (!this.o.spend) throw new Error(`TxSender ${this.o.name ?? ""}: loopback RPC is not a dev chain (${v || "unknown client"}) — a session spend ledger is required`);
    const t = chainTiming(this.chainId);
    if (this.explicit.confirmations === undefined) this.o.confirmations = t.confirmations;
    if (this.explicit.stuckMs === undefined) this.o.stuckMs = t.stuckMs;
    if (this.explicit.receiptTimeoutMs === undefined) this.o.receiptTimeoutMs = t.receiptTimeoutMs;
  }

  /** The chain-id guard; on 177 ONLY the fenced mainnet-FORK rehearsal (loopback Hardhat fork of 177) passes (ADR-020 D7). */
  private async guard(rpcChainId: number, url: string, what: string): Promise<void> {
    if (this.chainId === 177 && process.env.CHAINPE_MAINNET_FORK === "1") {
      if (rpcChainId !== 177) throw new ChainGuardError(`${what}: RPC reports chainId ${rpcChainId}, expected 177`);
      await assertMainnetForkRpc(url);
      return;
    }
    assertSendAllowed(rpcChainId, this.chainId, what);
  }

  /** First RPC that answers eth_chainId with the expected id (the guard runs here, before any signature). */
  private async pick(exclude?: string): Promise<{ url: string; pub: PublicClient }> {
    let last: unknown;
    for (const c of this.clients) {
      if (c.url === exclude && this.clients.length > 1) continue;
      try {
        const id = await c.pub.getChainId();
        await this.guard(id, c.url, this.o.name ?? "tx");
        await this.verifyLocal(c.pub);
        return c;
      } catch (e) {
        if ((e as Error).name === "ChainGuardError") throw e; // a wrong chain is never "failed over"
        last = e;
        this.o.log?.warn("rpc unavailable, trying fallback", { chainId: this.chainId, error: (e as Error).message.slice(0, 120) });
      }
    }
    throw new Error(`no RPC reachable for chain ${this.chainId}: ${(last as Error)?.message?.slice(0, 200)}`);
  }

  private async fees(pub: PublicClient): Promise<Fees> {
    const block = await pub.getBlock({ blockTag: "latest" });
    const ceil = this.o.maxFeePerGasCeiling;
    if (block.baseFeePerGas !== null && block.baseFeePerGas !== undefined) {
      let tip: bigint;
      try {
        tip = await pub.estimateMaxPriorityFeePerGas();
      } catch {
        tip = 1_000_000n; // 0.001 gwei — testnets often report 0
      }
      if (tip < 1n) tip = 1n;
      let maxFee = block.baseFeePerGas * 2n + tip;
      if (ceil !== undefined) {
        if (block.baseFeePerGas + tip > ceil) throw new FeeCeilingError(`chain ${this.chainId}: base fee ${block.baseFeePerGas} + tip ${tip} exceeds ceiling ${ceil}`);
        if (maxFee > ceil) maxFee = ceil;
      }
      return { type: "eip1559", maxFeePerGas: maxFee, maxPriorityFeePerGas: tip > maxFee ? maxFee : tip };
    }
    let gp = await pub.getGasPrice();
    gp = (gp * 11n) / 10n;
    if (ceil !== undefined && gp > ceil) throw new FeeCeilingError(`chain ${this.chainId}: gas price ${gp} exceeds ceiling ${ceil}`);
    return { type: "legacy", gasPrice: gp };
  }

  private bump(f: Fees): Fees {
    const up = (x: bigint) => (x * (10_000n + BigInt(this.o.bumpBps)) + 9_999n) / 10_000n + 1n;
    const ceil = this.o.maxFeePerGasCeiling;
    const cap = (x: bigint) => (ceil !== undefined && x > ceil ? ceil : x);
    if (f.type === "legacy") return { type: "legacy", gasPrice: cap(up(f.gasPrice)) };
    const maxFee = cap(up(f.maxFeePerGas));
    const tip = up(f.maxPriorityFeePerGas);
    return { type: "eip1559", maxFeePerGas: maxFee, maxPriorityFeePerGas: tip > maxFee ? maxFee : tip };
  }

  private async resolveNonce(pub: PublicClient): Promise<number> {
    const pendingCount = await pub.getTransactionCount({ address: this.address, blockTag: "pending" });
    const persisted = this.pending.length ? Math.max(...this.pending.map((p) => p.nonce)) + 1 : 0;
    const n = Math.max(this.nextNonce ?? 0, pendingCount, persisted);
    return n;
  }

  /**
   * Drops persisted pending entries whose nonce is final (mined by any tx), and phantom entries (nonce gap): a nonce
   * above the final count none of whose hashes the RPC knows (persisted, then the broadcast failed or was evicted).
   * Without this a phantom high nonce would leave every later tx queued behind a gap forever.
   */
  private async prunePending(pub: PublicClient): Promise<void> {
    if (!this.pending.length) return;
    const latest = await pub.getTransactionCount({ address: this.address, blockTag: "latest" });
    const keep: PendingEntry[] = [];
    for (const p of this.pending) {
      if (p.nonce < latest) continue;
      const known = await Promise.all(p.hashes.map((h) => pub.getTransaction({ hash: h }).then(() => true, () => false)));
      if (known.some(Boolean)) keep.push(p);
      else this.o.log?.warn("dropping phantom pending entry (nonce gap)", { nonce: p.nonce, label: p.label });
    }
    if (keep.length !== this.pending.length) {
      this.pending = keep;
      this.persist();
    }
  }

  /** Sends one tx and waits for it to be confirmed. Serialized per sender. */
  send(req: TxRequest): Promise<TxResult> {
    return this.q.run(() => this.sendInner(req));
  }

  private async sendInner(req: TxRequest): Promise<TxResult> {
    let c = await this.pick();
    await this.prunePending(c.pub);
    const gas = req.gas ?? (((await c.pub.estimateGas({ account: this.address, ...(req.to ? { to: req.to } : {}), ...(req.data ? { data: req.data } : {}), ...(req.value ? { value: req.value } : {}) })) * BigInt(10_000 + this.o.gasBufferBps)) / 10_000n);
    let fees = await this.fees(c.pub);
    const spendId = `${this.chainId}:${this.address}:${Date.now()}:${this.seq++}`;
    // ADR-010 (ADR-009 A17): the native cap covers gas AND the value sent (fund-roles sends native HSK/ETH)
    const valueWei = req.value ?? 0n;
    let l1Reserve = 0n; // OP stack: 2× the oracle's L1 fee estimate for the signed tx (set after the first signature)
    const worstOf = (f: typeof fees) => gas * (f.type === "eip1559" ? f.maxFeePerGas : f.gasPrice) + valueWei + l1Reserve;
    const worst = worstOf(fees);
    this.o.spend?.holdGas(spendId, this.chainId, worst, req.label);
    let held = worst;
    /** ADR-010 review #1/#5: every fee bump raises the hold first (same id → replaces it); false = the cap forbids the bump */
    const raiseHold = (f: typeof fees): boolean => {
      const w = worstOf(f);
      if (w <= held) return true;
      try {
        this.o.spend?.holdGas(spendId, this.chainId, w, req.label);
        held = w;
        return true;
      } catch (e) {
        if ((e as Error).name === "SpendCapError") return false;
        throw e;
      }
    };

    let nonce = await this.resolveNonce(c.pub);
    const hashes: Hex[] = [];
    const rawByHash = new Map<Hex, Hex>();
    let entry: PendingEntry | undefined;

    const broadcast = async (): Promise<Hex> => {
      for (let attempt = 0; ; attempt++) {
        // the guard runs on the RPC used for this broadcast, right before the signature
        await this.guard(await c.pub.getChainId(), c.url, this.o.name ?? req.label);
        const tx = {
          chainId: this.chainId, nonce, gas, ...(req.to ? { to: req.to } : {}), ...(req.data ? { data: req.data } : {}), value: req.value ?? 0n,
          ...(fees.type === "eip1559" ? { type: "eip1559" as const, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas } : { type: "legacy" as const, gasPrice: fees.gasPrice }),
        };
        const raw = await this.account.signTransaction(tx as Parameters<PrivateKeyAccount["signTransaction"]>[0]);
        const hash = keccak256(raw);
        // ADR-016 A4 review #7: the oracle prices the UNSIGNED tx (it adds the signature's bytes itself)
        const unsigned = serializeTransaction(tx as Parameters<typeof serializeTransaction>[0]);
        rawByHash.set(hash, unsigned);
        if (OP_STACK_CHAIN_IDS.has(this.chainId) && l1Reserve === 0n) {
          // review #5: a real OP chain MUST answer the oracle (fail closed: the hold must cover the L1 fee); only a local
          // imitation (loopback RPC, no predeploy) is allowed to have none
          const est = await c.pub.readContract({ address: GAS_PRICE_ORACLE, abi: GPO_ABI, functionName: "getL1Fee", args: [unsigned] }).catch((e: Error) => {
            if (isLoopbackUrl(c.url)) return 0n;
            throw new Error(`${req.label}: GasPriceOracle.getL1Fee failed on ${new URL(c.url).host} — refusing to send without an L1-fee hold (${e.message.slice(0, 80)})`);
          });
          l1Reserve = (est as bigint) * 2n;
          if (l1Reserve > 0n && !raiseHold(fees)) {
            l1Reserve = 0n;
            throw new SpendCapError(`${req.label}: the session spend cap leaves no room for the L1 data fee`);
          }
        }
        // write-ahead: the hash is persisted before it can land
        if (!entry) {
          entry = { nonce, hashes: [], label: req.label, sentAt: new Date().toISOString() };
          this.pending.push(entry);
        }
        if (!entry.hashes.includes(hash)) entry.hashes.push(hash);
        entry.nonce = nonce;
        this.persist();
        try {
          await c.pub.sendRawTransaction({ serializedTransaction: raw });
        } catch (e) {
          const m = msg(e).toLowerCase();
          if (m.includes("already known") || m.includes("known transaction")) {
            /* same tx already in the pool */
          } else if (m.includes("nonce too low") || m.includes("nonce has already been used") || m.includes("oldnonce") || m.includes("nonce too high") || m.includes("invalid nonce")) {
            entry.hashes = entry.hashes.filter((h) => h !== hash);
            if (hashes.length) {
              // ADR-009 A2: a REPLACEMENT hit a nonce error ⇒ an earlier hash of this nonce was just mined. Never re-sign
              // the call at another nonce (that would execute it twice) — go back to the receipt wait.
              this.persist();
              return hashes[hashes.length - 1]!;
            }
            if (attempt >= 3) throw e;
            // another tx (another process, or an earlier run) used this nonce, or our cache is ahead of the chain
            const fresh = await c.pub.getTransactionCount({ address: this.address, blockTag: "pending" });
            this.o.log?.warn("nonce recovery", { label: req.label, had: nonce, rpcPending: fresh });
            const hint = /expected nonce to be (\d+)|next nonce (\d+)/.exec(m);
            const expected = hint ? Number(hint[1] ?? hint[2]) : undefined;
            nonce = expected !== undefined ? expected : m.includes("too high") ? fresh : Math.max(fresh, nonce + 1);
            this.nextNonce = nonce;
            continue;
          } else if (m.includes("underpriced") || m.includes("fee too low")) {
            entry.hashes = entry.hashes.filter((h) => h !== hash);
            const next = this.bump(fees);
            if (attempt >= 3 || !raiseHold(next)) {
              // an earlier hash of this nonce is out there → keep waiting for it; otherwise nothing was sent
              if (hashes.length) {
                this.persist();
                return hashes[hashes.length - 1]!;
              }
              throw e;
            }
            fees = next;
            continue;
          } else if (isAmbiguous(m)) {
            // ADR-009 A3: timeout / reset — the node may have accepted it. Keep the hash and the gas hold; the receipt wait decides.
            this.o.log?.warn("broadcast outcome unknown; tracking the hash", { label: req.label, nonce, txHash: hash });
          } else {
            entry.hashes = entry.hashes.filter((h) => h !== hash);
            if (!entry.hashes.length) {
              this.pending = this.pending.filter((p) => p !== entry);
              entry = undefined;
            }
            this.persist();
            throw e;
          }
        }
        if (!hashes.includes(hash)) hashes.push(hash);
        req.onSent?.(hash);
        this.nextNonce = nonce + 1;
        return hash;
      }
    };

    try {
      await broadcast();
    } catch (e) {
      this.o.spend?.voidGas(spendId, req.label);
      throw e;
    }
    this.o.log?.info("tx sent", { label: req.label, chainId: this.chainId, from: this.address, nonce, txHash: hashes[0] });

    const deadline = Date.now() + this.o.receiptTimeoutMs;
    const sentAtBlock = await c.pub.getBlockNumber().catch(() => 0n);
    let lastBroadcastAt = Date.now();
    let replacements = 0;
    while (Date.now() < deadline) {
      try {
        // one consistent check on ONE rpc: head, receipts of all our hashes, canonical block hash
        const head = await c.pub.getBlockNumber();
        let rc: TransactionReceipt | undefined;
        for (const h of hashes) {
          rc = await c.pub.getTransactionReceipt({ hash: h }).catch(() => undefined);
          if (rc) break;
        }
        if (rc) {
          const depth = head - rc.blockNumber + 1n;
          if (depth >= BigInt(this.o.confirmations)) {
            const canon = await c.pub.getBlock({ blockNumber: rc.blockNumber });
            if (canon.hash !== rc.blockHash) {
              this.o.log?.warn("reorg: receipt block is no longer canonical; waiting", { label: req.label, block: rc.blockNumber.toString() });
            } else {
              const again = await c.pub.getTransactionReceipt({ hash: rc.transactionHash }).catch(() => undefined);
              if (again && again.blockHash === rc.blockHash) {
                this.pending = this.pending.filter((p) => p !== entry);
                this.persist();
                // a reverted tx moves no value; a successful one moved exactly req.value
                let l1Fee = 0n;
                if (OP_STACK_CHAIN_IDS.has(this.chainId)) {
                  let tries = 0;
                  for (;;) {
                    try {
                      l1Fee = await opL1Fee(c.pub, rc as unknown as { l1Fee?: unknown; blockNumber: bigint }, rawByHash.get(rc.transactionHash));
                      break;
                    } catch (e) {
                      if (isLoopbackUrl(c.url)) {
                        // a local imitation of an OP chain (rehearsal) has no oracle: nothing to add
                        this.o.log?.warn("L1 data fee unknown on a local OP imitation (no l1Fee field, no GasPriceOracle)", { label: req.label, chainId: this.chainId });
                        break;
                      }
                      if (++tries >= 3) {
                        // review #6: never under-count on a real chain — record the worst case that was held
                        l1Fee = l1Reserve > 0n ? l1Reserve : held - rc.gasUsed * rc.effectiveGasPrice - valueWei > 0n ? held - rc.gasUsed * rc.effectiveGasPrice - valueWei : 0n;
                        this.o.log?.warn("L1 data fee unreadable — recorded the held worst case", { label: req.label, chainId: this.chainId, l1Fee: l1Fee.toString(), error: (e as Error).message.slice(0, 80) });
                        break;
                      }
                      await new Promise((r) => setTimeout(r, 1000 * tries));
                    }
                  }
                }
                const cost = rc.gasUsed * rc.effectiveGasPrice + l1Fee + (rc.status === "success" ? valueWei : 0n);
                if (cost > held) this.o.log?.warn("actual cost above the hold (L1 fee spike?)", { label: req.label, chainId: this.chainId, actual: cost.toString(), held: held.toString() });
                this.o.spend?.actualGas(spendId, this.chainId, cost, req.label, rc.transactionHash);
                return {
                  txHash: rc.transactionHash, hashes: [...hashes], nonce, status: rc.status, blockNumber: rc.blockNumber, blockHash: rc.blockHash,
                  gasUsed: rc.gasUsed, effectiveGasPrice: rc.effectiveGasPrice, l1Fee, ...(rc.contractAddress ? { contractAddress: rc.contractAddress } : {}), rpcUrl: c.url,
                };
              }
            }
          }
        } else {
          const latestCount = await c.pub.getTransactionCount({ address: this.address, blockTag: "latest" });
          if (latestCount > nonce && head >= sentAtBlock + BigInt(this.o.confirmations)) {
            // our nonce is final but none of our hashes has a receipt on this RPC → a foreign tx took it
            const again = await Promise.all(hashes.map((h) => c.pub.getTransactionReceipt({ hash: h }).catch(() => undefined)));
            if (!again.some(Boolean)) {
              this.pending = this.pending.filter((p) => p !== entry);
              this.persist();
              this.o.spend?.voidGas(spendId, req.label);
              throw new NonceConsumedError(hashes, nonce);
            }
          } else if (Date.now() - lastBroadcastAt >= this.o.stuckMs && replacements < this.o.maxReplacements) {
            // not included (dropped or underpriced) → same nonce, bumped fees
            const before = fees;
            const bumped = this.bump(fees);
            // a bump the session cap does not allow: keep waiting on the broadcast tx (rebroadcast it unchanged)
            fees = raiseHold(bumped) ? bumped : fees;
            const same = JSON.stringify(before, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) === JSON.stringify(fees, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
            replacements++;
            lastBroadcastAt = Date.now();
            if (same) {
              // at the ceiling: rebroadcast the newest raw tx unchanged (it may have been dropped from the pool)
              this.o.log?.warn("tx stuck at fee ceiling; rebroadcasting", { label: req.label, nonce });
            } else {
              this.o.log?.warn("tx stuck; replacing with bumped fees", { label: req.label, nonce, replacements });
            }
            await broadcast();
          }
        }
      } catch (e) {
        if (e instanceof NonceConsumedError || e instanceof FeeCeilingError || (e as Error).name === "ChainGuardError" || (e as Error).name === "SpendCapError") throw e;
        // transport error on this RPC → fail over for the next check (never mixing reads within one check)
        this.o.log?.warn("receipt check failed; switching RPC", { label: req.label, error: msg(e).slice(0, 160) });
        try {
          c = await this.pick(c.url);
        } catch {
          /* keep the current one and retry */
        }
      }
      await sleep(this.o.pollMs);
    }
    throw new TxTimeoutError(hashes, nonce, `tx ${req.label} (nonce ${nonce}, hashes ${hashes.join(", ")}) not confirmed within ${this.o.receiptTimeoutMs} ms on chain ${this.chainId} — still pending; see docs/runbooks/deploy.md "stuck tx"`);
  }
}
