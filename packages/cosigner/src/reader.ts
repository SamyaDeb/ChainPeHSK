/**
 * MandateRegistry reader on the co-signer's OWN HSK RPC (T20). With a second RPC configured, both must confirm the reserve
 * tx and return the identical view, or the read fails closed. Payment-chain RPCs (own, read-only) answer rule 10.
 * Errors are ReaderError with messages that never contain an RPC URL (they are published in refusal records).
 */
import { createPublicClient, getAddress, http, isAddressEqual, parseEventLogs, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { blockAtOrBefore, getEventsChunked } from "@chainpe/node-kit";
import { MANDATE_REGISTRY_ABI, MOCK_USDC_ABI } from "@chainpe/core";
import { ReaderError, type ReservationReader, type ReservationView } from "./rules.js";

export function chainReader(opts: { rpcUrls: string[]; mandateRegistry: Address; hskChainId?: number; paymentRpcs?: Map<number, string>; pollMs?: number }): ReservationReader {
  if (!opts.rpcUrls.length) throw new Error("at least one RPC url is required");
  const mk = (u: string) => createPublicClient({ transport: http(u, { timeout: 10_000, retryCount: 1 }) }) as PublicClient;
  const clients: PublicClient[] = opts.rpcUrls.map(mk);
  const primary = clients[0]!;
  const pay = new Map<number, PublicClient>([...(opts.paymentRpcs ?? new Map())].map(([id, u]) => [id, mk(u)]));
  const pollMs = opts.pollMs ?? 250;
  const registry = getAddress(opts.mandateRegistry);

  const safe = async <T>(what: string, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ReaderError) throw e;
      throw new ReaderError(`${what}: rpc_error`); // never forward the raw error (it can contain the RPC URL / API key)
    }
  };

  async function readOne(c: PublicClient, payer: Address, nonce: Hex, atBlock?: bigint): Promise<ReservationView> {
    const block = atBlock !== undefined ? await c.getBlock({ blockNumber: atBlock }) : await c.getBlock({ blockTag: "latest" });
    const [key, r, paymentChainId, token, mandateRevoked, mandateValidUntil, principal] = (await c.readContract({
      address: registry, abi: MANDATE_REGISTRY_ABI, functionName: "reservationOf", args: [payer, nonce], blockNumber: block.number,
    })) as readonly [Hex, { payTo: Address; amount: bigint; validBefore: bigint; status: number }, bigint, Address, boolean, bigint, Address];
    return {
      key, status: Number(r.status), payTo: r.payTo, amount: r.amount, validBefore: BigInt(r.validBefore), paymentChainId, token,
      mandateRevoked, mandateValidUntil: BigInt(mandateValidUntil), principal: getAddress(principal), blockTimestamp: block.timestamp,
    };
  }

  async function confirmOn(c: PublicClient, txHash: Hex, minConf: number, deadline: number, authNonce: Hex): Promise<{ reservationKey: Hex; confirmedBlock: bigint }> {
    for (;;) {
      const rc = await c.getTransactionReceipt({ hash: txHash }).catch(() => undefined);
      if (rc) {
        if (rc.status !== "success") throw new ReaderError("reserve tx reverted");
        if (!rc.to || !isAddressEqual(rc.to, registry)) throw new ReaderError("reserveTxHash is not a MandateRegistry tx");
        const ev = (parseEventLogs({ abi: MANDATE_REGISTRY_ABI, logs: rc.logs.filter((l) => isAddressEqual(l.address, registry)), eventName: "Reserved" }) as unknown as { args: { reservationKey: Hex; authNonce: Hex } }[])
          .find((l) => l.args.authNonce.toLowerCase() === authNonce.toLowerCase());
        if (!ev) throw new ReaderError("reserveTxHash has no Reserved event for this nonce");
        const head = await c.getBlockNumber();
        if (head - rc.blockNumber + 1n >= BigInt(minConf)) return { reservationKey: ev.args.reservationKey, confirmedBlock: head - BigInt(minConf) + 1n };
      }
      if (Date.now() > deadline) throw new ReaderError(`reserve tx not confirmed (≥ ${minConf}) in time`);
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  return {
    async assertChains() {
      if (opts.hskChainId !== undefined) {
        for (const c of clients) if ((await c.getChainId()) !== opts.hskChainId) throw new ReaderError(`an HSK RPC is not chain ${opts.hskChainId}`);
      }
      for (const [id, c] of pay) if ((await c.getChainId()) !== id) throw new ReaderError(`the payment RPC configured for ${id} is another chain`);
    },
    async awaitConfirmed(txHash, minConf, timeoutMs, expect) {
      const deadline = Date.now() + timeoutMs;
      const all = await safe("confirm", () => Promise.all(clients.map((c) => confirmOn(c, txHash, minConf, deadline, expect.authNonce))));
      if (all.some((x) => x.reservationKey !== all[0]!.reservationKey)) throw new ReaderError("RPC disagreement on the reserve tx");
      // read at the lowest confirmed height any RPC agrees on
      return { reservationKey: all[0]!.reservationKey, confirmedBlock: all.reduce((m, x) => (x.confirmedBlock < m ? x.confirmedBlock : m), all[0]!.confirmedBlock) };
    },
    async reservationOf(payer, nonce, atBlock) {
      const views = await safe("reservationOf", () => Promise.all(clients.map((c) => readOne(c, payer, nonce, atBlock))));
      const a = views[0]!;
      for (const b of views.slice(1)) {
        const same = a.key === b.key && a.status === b.status && a.payTo === b.payTo && a.amount === b.amount && a.validBefore === b.validBefore
          && a.paymentChainId === b.paymentChainId && a.token === b.token && a.mandateRevoked === b.mandateRevoked && a.mandateValidUntil === b.mandateValidUntil && a.principal === b.principal;
        if (!same) throw new ReaderError("RPC disagreement between the co-signer's HSK RPCs");
      }
      return a;
    },
    async authorizationOutcome(chainId, token, payer, nonce, sinceTs) {
      const c = chainId === opts.hskChainId ? primary : pay.get(chainId);
      if (!c) throw new ReaderError(`no payment-chain RPC configured for chain ${chainId}`);
      return safe("authorizationOutcome", async () => {
        const [state, block] = await Promise.all([
          c.readContract({ address: token, abi: MOCK_USDC_ABI, functionName: "authorizationState", args: [payer, nonce] }) as Promise<boolean>,
          c.getBlock({ blockTag: "latest" }),
        ]);
        if (!state) return { outcome: "none" as const, now: block.timestamp };
        // used OR canceled: tell them apart with a bounded, chunked scan (public RPCs cap getLogs; ADR-007)
        const fromBlock = await blockAtOrBefore(c, sinceTs ?? block.timestamp - 2n * 86_400n);
        const canceled = await getEventsChunked(c, { address: token, abi: MOCK_USDC_ABI as unknown as Abi, eventName: "AuthorizationCanceled", args: { authorizer: payer, nonce }, fromBlock });
        return { outcome: canceled.length ? ("canceled" as const) : ("used" as const), now: block.timestamp };
      });
    },
  };
}
