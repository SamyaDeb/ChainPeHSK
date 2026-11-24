/**
 * Chain access for the Guardian.
 *  - HSK (identity chain): reads (mandates, reservations, agentWallet) and the HSK writer key's txs
 *    (reserve / settle / release / anchor; transferWithAuthorization for the direct rail). Sends are serialized.
 *  - Payment chains: our OWN RPC check of a payment (step 13) and cancelAuthorization txs (release path).
 */
import {
  createPublicClient, decodeErrorResult, encodeFunctionData, getAddress, hashDomain, http, isAddressEqual, parseEventLogs,
  parseSignature, type Abi, type Address, type Chain, type Hex, type PublicClient, type WalletClient,
} from "viem";
import { IDENTITY_REGISTRY_ABI, MANDATE_REGISTRY_ABI, MOCK_USDC_ABI, RECEIPT_REGISTRY_ABI, type ClosedMandate, type Receipt } from "@chainpe/core";
import { blockAtOrBefore, chainTiming, getEventsChunked, isLoopbackUrl, TxSender, type Logger, type SpendLedger } from "@chainpe/node-kit";

export const localChain = (id: number, rpc: string): Chain => ({
  id, name: `chain-${id}`, nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } },
});

export interface MandateView {
  principal: Address; agentKey: Address; guardian: Address; payer: Address; paymentChainId: bigint; token: Address;
  budget: bigint; maxPerPayment: bigint; approvalThreshold: bigint; validAfter: bigint; validUntil: bigint; maxPayments: number;
  minReputation: number; spent: bigint; reserved: bigint; settledCount: number; activeCount: number; revoked: boolean;
}

export interface TxOutcome {
  txHash: Hex;
  status: "success" | "reverted";
  blockNumber: bigint;
  /** Custom error name decoded from a pre-send simulation, if it reverted. */
  error?: string;
}

function errorName(e: unknown, abi: Abi): string | undefined {
  let cur = e as { data?: unknown; cause?: unknown; walk?: unknown } | undefined;
  for (let i = 0; i < 6 && cur; i++) {
    const d = (cur as { data?: { errorName?: string } | Hex }).data;
    if (d && typeof d === "object" && "errorName" in d && d.errorName) return d.errorName;
    if (typeof d === "string" && d.startsWith("0x") && d.length >= 10) {
      try {
        return decodeErrorResult({ abi, data: d }).errorName;
      } catch {
        /* not ours */
      }
    }
    cur = cur.cause as typeof cur;
  }
  const m = /reverted with custom error '([A-Za-z0-9_]+)\(/.exec(String((e as Error)?.message ?? ""));
  return m?.[1];
}

export interface WriterOptions {
  pub: PublicClient;
  chainId: number;
  /** primary first, then fallbacks (ADR-007 D3) */
  rpcUrls: string[];
  key: Hex;
  spend?: SpendLedger;
  /** persisted pending set for this key (restart never reuses an in-flight nonce) */
  pendingFile?: string;
  log?: Logger;
  name?: string;
}

/**
 * One writer key = one TxSender (packages/node-kit, ADR-007 D3): chain-id guard before every signature, session spend
 * cap, persisted nonce manager, fee strategy + replacement, RPC failover, reorg-aware confirmations per chain.
 */
export class Writer {
  readonly address: Address;
  readonly sender: TxSender;
  readonly pub: PublicClient;
  constructor(o: WriterOptions) {
    this.pub = o.pub;
    this.sender = new TxSender({
      key: o.key, chainId: o.chainId, rpcUrls: o.rpcUrls, ...(o.spend ? { spend: o.spend } : {}), ...(o.pendingFile ? { pendingFile: o.pendingFile } : {}),
      ...(o.log ? { log: o.log } : {}), name: o.name ?? `writer-${o.chainId}`,
    });
    this.address = this.sender.address;
  }

  /**
   * Simulates first (to decode the revert reason), then sends. With `evidenceOnRevert`, a call that would revert is
   * still sent with a fixed gas limit, so the reverted tx exists on-chain as evidence (attack panel A2).
   */
  async send(p: { address: Address; abi: Abi; functionName: string; args: readonly unknown[]; evidenceOnRevert?: boolean; gas?: bigint; onSent?: (txHash: Hex) => void }): Promise<TxOutcome> {
    let error: string | undefined;
    try {
      await this.pub.simulateContract({ account: this.address, address: p.address, abi: p.abi, functionName: p.functionName, args: p.args } as Parameters<PublicClient["simulateContract"]>[0]);
    } catch (e) {
      error = errorName(e, p.abi) ?? "Reverted";
      if (!p.evidenceOnRevert) throw new RevertError(p.functionName, error);
    }
    const data = encodeFunctionData({ abi: p.abi, functionName: p.functionName, args: p.args } as Parameters<typeof encodeFunctionData>[0]);
    const r = await this.sender.send({
      to: p.address, data, label: p.functionName, ...(error || p.gas ? { gas: p.gas ?? 800_000n } : {}),
      ...(p.onSent ? { onSent: p.onSent } : {}), // persisted before waiting (write-ahead of the outcome)
    });
    return { txHash: r.txHash, status: r.status, blockNumber: r.blockNumber, ...(error ? { error } : {}) };
  }
}

export class RevertError extends Error {
  constructor(readonly fn: string, readonly errorName: string) {
    super(`${fn} would revert: ${errorName}`);
    this.name = "RevertError";
  }
}

export interface HskChain {
  chainId: number;
  /** shared confirmation depth (ADR-007 D2) */
  confirmations?: number;
  pub: PublicClient;
  writer: Writer;
  mandateRegistry: Address;
  receiptRegistry: Address;
  identityRegistry: Address;
}

export interface ChainWriteOptions {
  rpcFallback?: string;
  spend?: SpendLedger;
  pendingFile?: string;
  log?: Logger;
}

export function hskChain(p: { rpc: string; chainId: number; writerKey: Hex; mandateRegistry: Address; receiptRegistry: Address; identityRegistry: Address } & ChainWriteOptions): HskChain {
  const chain = localChain(p.chainId, p.rpc);
  const pub = createPublicClient({ chain, transport: http(p.rpc, { timeout: 15_000 }) }) as PublicClient;
  const writer = new Writer({ pub, chainId: p.chainId, rpcUrls: [p.rpc, ...(p.rpcFallback ? [p.rpcFallback] : [])], key: p.writerKey, name: "guardian-hsk-writer", ...wopts(p) });
  return { chainId: p.chainId, pub, writer, confirmations: depthFor(p.chainId, p.rpc), mandateRegistry: getAddress(p.mandateRegistry), receiptRegistry: getAddress(p.receiptRegistry), identityRegistry: getAddress(p.identityRegistry) };
}

const wopts = (p: ChainWriteOptions) => ({ ...(p.spend ? { spend: p.spend } : {}), ...(p.pendingFile ? { pendingFile: p.pendingFile } : {}), ...(p.log ? { log: p.log } : {}) });

export interface PaymentChain {
  chainId: number;
  pub: PublicClient;
  /** Gas-paying key for cancelAuthorization txs on this chain (optional; without it, release waits for validBefore). */
  writer?: Writer;
  /** shared confirmation depth for this chain (ADR-007 D2) */
  confirmations?: number;
}

/** Confirmation depth for reads on `chainId` via `rpc` (ADR-007 D2; loopback = 1). */
export const depthFor = (chainId: number, rpc: string): number => chainTiming(chainId, { local: isLoopbackUrl(rpc) }).confirmations;

export function paymentChain(p: { rpc: string; chainId: number; writerKey?: Hex } & ChainWriteOptions): PaymentChain {
  const chain = localChain(p.chainId, p.rpc);
  const pub = createPublicClient({ chain, transport: http(p.rpc, { timeout: 15_000 }) }) as PublicClient;
  return { chainId: p.chainId, pub, confirmations: depthFor(p.chainId, p.rpc), ...(p.writerKey ? { writer: new Writer({ pub, chainId: p.chainId, rpcUrls: [p.rpc, ...(p.rpcFallback ? [p.rpcFallback] : [])], key: p.writerKey, name: `guardian-payment-writer-${p.chainId}`, ...wopts(p) }) } : {}) };
}

/** Every service asserts it talks to the chain it was configured for (ADR-005 D1 risk). */
export async function assertChainId(pub: PublicClient, expected: number, what: string): Promise<void> {
  const got = await pub.getChainId();
  if (got !== expected) throw new Error(`${what}: RPC reports chainId ${got}, expected ${expected}`);
}

// ------------------------------------------------------------------ HSK reads
export async function readMandate(h: HskChain, mandateId: Hex): Promise<MandateView> {
  const m = (await h.pub.readContract({ address: h.mandateRegistry, abi: MANDATE_REGISTRY_ABI, functionName: "getMandate", args: [mandateId] })) as unknown as MandateView;
  return { ...m, validAfter: BigInt(m.validAfter), validUntil: BigInt(m.validUntil) };
}

export const isAllowedPayee = (h: HskChain, mandateId: Hex, agentId: bigint) =>
  h.pub.readContract({ address: h.mandateRegistry, abi: MANDATE_REGISTRY_ABI, functionName: "allowedPayee", args: [mandateId, agentId] }) as Promise<boolean>;
export const isClosedNonceUsed = (h: HskChain, mandateId: Hex, nonce: Hex) =>
  h.pub.readContract({ address: h.mandateRegistry, abi: MANDATE_REGISTRY_ABI, functionName: "usedClosedNonce", args: [mandateId, nonce] }) as Promise<boolean>;
export const getAgentWallet = (h: HskChain, agentId: bigint) =>
  h.pub.readContract({ address: h.identityRegistry, abi: IDENTITY_REGISTRY_ABI, functionName: "getAgentWallet", args: [agentId] }) as Promise<Address>;
export async function readReservation(h: HskChain, key: Hex) {
  return (await h.pub.readContract({ address: h.mandateRegistry, abi: MANDATE_REGISTRY_ABI, functionName: "getReservation", args: [key] })) as unknown as {
    status: number; paymentTxHash: Hex; cancelTxHash: Hex; amount: bigint; payTo: Address; validBefore: bigint;
  };
}
export async function reservationByNonce(h: HskChain, payer: Address, nonce: Hex): Promise<Hex> {
  return (await h.pub.readContract({ address: h.mandateRegistry, abi: MANDATE_REGISTRY_ABI, functionName: "reservationByAuthNonce", args: [payer, nonce] })) as Hex;
}
export async function chainNow(pub: PublicClient): Promise<bigint> {
  return (await pub.getBlock({ blockTag: "latest" })).timestamp;
}

// ------------------------------------------------------------------ HSK writes
export function reserveTx(h: HskChain, a: { mandateId: Hex; closed: ClosedMandate; agentSig: Hex; amount: bigint; payTo: Address; authNonce: Hex; validBefore: bigint; cartHash: Hex; approvalSig: Hex }, evidenceOnRevert: boolean, onSent?: (h: Hex) => void) {
  return h.writer.send({
    address: h.mandateRegistry, abi: MANDATE_REGISTRY_ABI as unknown as Abi, functionName: "reserve", evidenceOnRevert, ...(onSent ? { onSent } : {}),
    args: [a.mandateId, a.closed, a.agentSig, a.amount, a.payTo, a.authNonce, a.validBefore, a.cartHash, a.approvalSig],
  });
}
export const settleTx = (h: HskChain, key: Hex, paymentTx: Hex) =>
  h.writer.send({ address: h.mandateRegistry, abi: MANDATE_REGISTRY_ABI as unknown as Abi, functionName: "settle", args: [key, paymentTx] });
export const releaseTx = (h: HskChain, key: Hex, cancelTxHash: Hex) =>
  h.writer.send({ address: h.mandateRegistry, abi: MANDATE_REGISTRY_ABI as unknown as Abi, functionName: "release", args: [key, cancelTxHash] });
export const anchorTx = (h: HskChain, r: Receipt, sellerSig: Hex) =>
  h.writer.send({ address: h.receiptRegistry, abi: RECEIPT_REGISTRY_ABI as unknown as Abi, functionName: "anchor", args: [r, sellerSig] });

// ------------------------------------------------------------------ EIP-3009 token helpers (any chain)
export interface TokenDomain {
  address: Address;
  name: string;
  version: string;
  chainId: number;
}

/** Reads name()/version() and checks they reproduce DOMAIN_SEPARATOR() (direct rail: read at boot, never assumed). */
export async function readTokenDomain(pub: PublicClient, token: Address): Promise<TokenDomain> {
  const [name, version, sep, chainId] = await Promise.all([
    pub.readContract({ address: token, abi: MOCK_USDC_ABI, functionName: "name" }) as Promise<string>,
    pub.readContract({ address: token, abi: MOCK_USDC_ABI, functionName: "version" }) as Promise<string>,
    pub.readContract({ address: token, abi: MOCK_USDC_ABI, functionName: "DOMAIN_SEPARATOR" }) as Promise<Hex>,
    pub.getChainId(),
  ]);
  const d = { name, version, chainId, verifyingContract: getAddress(token) };
  const mine = hashDomain({ domain: { ...d, chainId: BigInt(chainId) }, types: { EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }] } });
  if (mine.toLowerCase() !== sep.toLowerCase()) throw new Error(`token ${token}: DOMAIN_SEPARATOR does not match name "${name}" / version "${version}" / chainId ${chainId}`);
  return { address: getAddress(token), name, version, chainId };
}

export const authorizationState = (pub: PublicClient, token: Address, payer: Address, nonce: Hex) =>
  pub.readContract({ address: token, abi: MOCK_USDC_ABI, functionName: "authorizationState", args: [payer, nonce] }) as Promise<boolean>;

export function sigParts(sig: Hex): { v: number; r: Hex; s: Hex } {
  const p = parseSignature(sig);
  return { v: p.v !== undefined ? Number(p.v) : 27 + (p.yParity ?? 0), r: p.r, s: p.s };
}

export function cancelAuthorizationTx(w: Writer, token: Address, payer: Address, nonce: Hex, sig: Hex, onSent?: (h: Hex) => void) {
  const { v, r, s } = sigParts(sig);
  return w.send({ address: token, abi: MOCK_USDC_ABI as unknown as Abi, functionName: "cancelAuthorization", args: [payer, nonce, v, r, s], ...(onSent ? { onSent } : {}) });
}

/** The cancel tx of (payer, nonce), if it was cancelled (restart after a cancel was sent). */
export async function findCancelTx(pub: PublicClient, token: Address, payer: Address, nonce: Hex, sinceTs: bigint): Promise<Hex | undefined> {
  // bounded, chunked scan (public RPCs cap getLogs ranges; ADR-007): only blocks after the payment record was created
  const logs = await getEventsChunked(pub, { address: token, abi: MOCK_USDC_ABI as unknown as Abi, eventName: "AuthorizationCanceled", args: { authorizer: payer, nonce }, fromBlock: await blockAtOrBefore(pub, sinceTs) });
  return logs[0]?.transactionHash ?? undefined;
}

export function transferWithAuthorizationTx(w: Writer, token: Address, m: { from: Address; to: Address; value: bigint; validAfter: bigint; validBefore: bigint; nonce: Hex }, sig: Hex, onSent?: (h: Hex) => void) {
  const { v, r, s } = sigParts(sig);
  return w.send({ address: token, abi: MOCK_USDC_ABI as unknown as Abi, functionName: "transferWithAuthorization", args: [m.from, m.to, m.value, m.validAfter, m.validBefore, m.nonce, v, r, s], ...(onSent ? { onSent } : {}) });
}

/** Finds the tx that used (payer, nonce) via its AuthorizationUsed log (restart recovery, late landings). */
export async function findAuthorizationTx(pub: PublicClient, token: Address, payer: Address, nonce: Hex, sinceTs: bigint): Promise<Hex | undefined> {
  const logs = await getEventsChunked(pub, { address: token, abi: MOCK_USDC_ABI as unknown as Abi, eventName: "AuthorizationUsed", args: { authorizer: payer, nonce }, fromBlock: await blockAtOrBefore(pub, sinceTs) });
  return logs[0]?.transactionHash ?? undefined;
}

/**
 * Step 13 — our own RPC check of a payment: tx succeeded; exactly one token Transfer(payer → payTo, value);
 * AuthorizationUsed(payer, nonce) present. Throws a descriptive error otherwise (fail closed).
 */
/** The payment tx exists but does NOT prove the payment (wrong transfer, reverted, no AuthorizationUsed). Never retried. */
export class PaymentMismatchError extends Error {
  constructor(m: string) {
    super(m);
    this.name = "PaymentMismatchError";
  }
}

export async function verifyPaymentTx(pub: PublicClient, p: { txHash: Hex; token: Address; payer: Address; payTo: Address; value: bigint; nonce: Hex; minConfirmations?: number }): Promise<{ blockNumber: bigint }> {
  // transport errors / "receipt not found yet" / "not deep enough" propagate as plain errors (retryable); a real
  // mismatch is PaymentMismatchError
  const rc = await pub.getTransactionReceipt({ hash: p.txHash });
  if (p.minConfirmations && p.minConfirmations > 1) {
    // ADR-007 D2: act only at the shared depth, and only if the receipt's block is still canonical (same RPC)
    const [head, canon] = await Promise.all([pub.getBlockNumber(), pub.getBlock({ blockNumber: rc.blockNumber })]);
    if (head - rc.blockNumber + 1n < BigInt(p.minConfirmations)) throw new globalThis.Error(`payment tx ${p.txHash}: ${head - rc.blockNumber + 1n}/${p.minConfirmations} confirmations`);
    if (canon.hash !== rc.blockHash) throw new globalThis.Error(`payment tx ${p.txHash}: block reorged, re-checking`);
  }
  const Error = PaymentMismatchError;
  if (rc.status !== "success") throw new Error(`payment tx ${p.txHash} reverted`);
  const logs = parseEventLogs({ abi: MOCK_USDC_ABI, logs: rc.logs.filter((l) => isAddressEqual(l.address, p.token)) }) as unknown as { eventName: string; args: Record<string, unknown> }[];
  const transfers = logs.filter((l) => l.eventName === "Transfer");
  if (transfers.length !== 1) throw new Error(`expected exactly one Transfer of ${p.token}, found ${transfers.length}`);
  const t = transfers[0]!.args;
  if (!isAddressEqual(t.from as Address, p.payer) || !isAddressEqual(t.to as Address, p.payTo) || BigInt(t.value as bigint) !== p.value) {
    throw new Error(`Transfer mismatch: ${String(t.from)} → ${String(t.to)} ${String(t.value)}, expected ${p.payer} → ${p.payTo} ${p.value}`);
  }
  const used = logs.find((l) => l.eventName === "AuthorizationUsed" && isAddressEqual(l.args.authorizer as Address, p.payer) && String(l.args.nonce).toLowerCase() === p.nonce.toLowerCase());
  if (!used) throw new Error(`AuthorizationUsed(${p.payer}, ${p.nonce}) not found`);
  return { blockNumber: rc.blockNumber };
}
