/**
 * Browser-safe RPC access (ADR-011 D2): an ordered list of PUBLIC RPCs per chain, tried one at a time with a timeout.
 * Every check is PINNED: it reads the head once on one RPC and runs all its reads on that RPC at that block, so a check
 * never mixes two RPCs or two heights. The answer carries the RPC URL and block ("which RPC said so" is part of the proof).
 * Transport errors move to the next RPC; `CheckFailure`s (a real verification result) never trigger failover.
 */
import { createPublicClient, http, type PublicClient } from "viem";

export class RpcUnreachableError extends Error {
  constructor(readonly chainId: number, readonly errors: { url: string; error: string }[]) {
    super(`chain ${chainId}: no public RPC reachable (${errors.map((e) => `${e.url}: ${e.error}`).join("; ")})`);
    this.name = "RpcUnreachableError";
  }
}

export interface Pinned {
  client: PublicClient;
  block: bigint;
  rpcUrl: string;
}

const host = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

const PRUNED = /missing trie node|header not found|state.*not available|pruned/i;

export class RpcPool {
  private readonly clients: { url: string; client: PublicClient }[];
  constructor(readonly chainId: number, readonly urls: string[], readonly o: { timeoutMs?: number; confirmations?: number } = {}) {
    if (!urls.length) throw new Error(`chain ${chainId}: no RPC URLs configured`);
    this.clients = urls.map((url) => ({ url, client: createPublicClient({ transport: http(url, { timeout: o.timeoutMs ?? 4000, retryCount: 0 }) }) as PublicClient }));
  }

  get single(): boolean {
    return this.clients.length === 1;
  }

  /** Runs `fn` pinned to one RPC at one block (head − confirmations + 1). Re-heads once on a pruned-state error. */
  async pinned<T>(fn: (p: Pinned) => Promise<T>, o: { block?: bigint } = {}): Promise<T & { rpcUrl: string; rpcHost: string; block: bigint }> {
    const errors: { url: string; error: string }[] = [];
    for (const { url, client } of this.clients) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const id = await client.getChainId();
          if (id !== this.chainId) throw new Error(`RPC is chain ${id}, expected ${this.chainId}`);
          const head = o.block ?? (await client.getBlockNumber({ cacheTime: 0 })) - BigInt(Math.max(0, (this.o.confirmations ?? 1) - 1));
          const value = await fn({ client, block: head, rpcUrl: url });
          return Object.assign(value as object, { rpcUrl: url, rpcHost: host(url), block: head }) as T & { rpcUrl: string; rpcHost: string; block: bigint };
        } catch (e) {
          if (e instanceof CheckFailure) throw e;
          const m = (e as Error).message?.split("\n")[0]?.slice(0, 160) ?? String(e);
          if (attempt === 0 && PRUNED.test(m) && o.block === undefined) continue; // re-head on the same RPC
          errors.push({ url, error: m });
          break;
        }
      }
    }
    throw new RpcUnreachableError(this.chainId, errors);
  }

  /** One unpinned read with failover (for head polling). */
  async read<T>(fn: (c: PublicClient) => Promise<T>): Promise<{ value: T; rpcUrl: string }> {
    const errors: { url: string; error: string }[] = [];
    for (const { url, client } of this.clients) {
      try {
        return { value: await fn(client), rpcUrl: url };
      } catch (e) {
        if (e instanceof CheckFailure) throw e;
        errors.push({ url, error: (e as Error).message?.split("\n")[0]?.slice(0, 160) ?? String(e) });
      }
    }
    throw new RpcUnreachableError(this.chainId, errors);
  }
}

/** A verification result that must NOT cause RPC failover (the chain said no). */
export class CheckFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CheckFailure";
  }
}
