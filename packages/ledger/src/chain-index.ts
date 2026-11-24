/**
 * Chain indexer for the ledger (browser + cron; viem + @chainpe/core only). Rebuilds mandates, reservations and receipts
 * from EVENTS alone (one chunked pass over both registries — MandateTerms exists for exactly this, ADR-008 LOW-5), and the
 * watched payers' token activity on a payment chain in ONE chunked pass (Transfer / AuthorizationUsed /
 * AuthorizationCanceled OR-ed in topic0, payers OR-ed in topic1 — ADR-011 risk 2).
 * Incremental: every index carries `next` (first unscanned block) so callers continue from there.
 */
import { getAddress, padHex, parseEventLogs, toEventSelector, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { MANDATE_REGISTRY_ABI, MOCK_USDC_ABI, RECEIPT_REGISTRY_ABI, scanLogs } from "@chainpe/core";
import type { AnchorRecord, MandateRecord, ReservationIndexRecord } from "./types.js";
import type { Authorization, PayerTransfer, ReservationRecord } from "./reconcile.js";
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- decoded event / struct fields (shape checked per use)
type Loose = Record<string, any>;

type Client = Pick<PublicClient, "request" | "getBlockNumber">;
const REG_ABI = [...MANDATE_REGISTRY_ABI, ...RECEIPT_REGISTRY_ABI] as unknown as Abi;

export interface HskIndex {
  mandates: Map<string, MandateRecord>;
  reservations: Map<string, ReservationIndexRecord>;
  anchors: Map<string, AnchorRecord>;
  /** first block not yet scanned */
  next: bigint;
}

export const emptyHskIndex = (from: bigint): HskIndex => ({ mandates: new Map(), reservations: new Map(), anchors: new Map(), next: from });

const lc = (h: string) => h.toLowerCase();

/** Applies one batch of registry logs (in block order) to the index. Exported for tests. */
export function applyRegistryLogs(ix: HskIndex, logs: { eventName: string; args: Record<string, unknown>; transactionHash: Hex | null; blockNumber: bigint | null }[]): void {
  for (const l of logs) {
    const a = l.args as Loose;
    const tx = l.transactionHash as Hex;
    switch (l.eventName) {
      case "MandateRegistered":
        ix.mandates.set(lc(a.mandateId), {
          mandateId: a.mandateId, principal: getAddress(a.principal), agentKey: getAddress(a.agentKey), guardian: getAddress(a.guardian), payer: getAddress(a.payer),
          paymentChainId: Number(a.paymentChainId), token: getAddress(a.token), budget: a.budget, registerTx: tx, revoked: false,
        });
        break;
      case "MandateTerms": {
        const m = ix.mandates.get(lc(a.mandateId));
        if (m) m.terms = { maxPerPayment: a.maxPerPayment, approvalThreshold: a.approvalThreshold, allowedPayeeAgentIds: [...(a.allowedPayeeAgentIds as unknown as bigint[])], minReputation: Number(a.minReputation), validAfter: BigInt(a.validAfter), validUntil: BigInt(a.validUntil), maxPayments: Number(a.maxPayments) };
        break;
      }
      case "MandateRevoked": {
        const m = ix.mandates.get(lc(a.mandateId));
        if (m) Object.assign(m, { revoked: true, revokeTx: tx });
        break;
      }
      case "Reserved":
        ix.reservations.set(lc(a.reservationKey), {
          reservationKey: a.reservationKey, mandateId: a.mandateId, checkoutHash: a.checkoutHash, payeeAgentId: a.payeeAgentId, payTo: getAddress(a.payTo), amount: a.amount,
          authNonce: a.authNonce, validBefore: BigInt(a.validBefore), cartHash: a.cartHash, status: "Reserved", reserveTx: tx, reserveBlock: l.blockNumber ?? 0n,
        });
        break;
      case "Settled": {
        const r = ix.reservations.get(lc(a.reservationKey));
        if (r) Object.assign(r, { status: "Settled", paymentTxHash: a.paymentTxHash, settleTx: tx });
        break;
      }
      case "Released": {
        const r = ix.reservations.get(lc(a.reservationKey));
        if (r) Object.assign(r, { status: "Released", cancelTxHash: a.cancelTxHash, releaseTx: tx });
        break;
      }
      case "ReceiptAnchored":
        ix.anchors.set(lc(a.receiptHash), {
          receiptHash: a.receiptHash, reservationKey: a.reservationKey, paymentRequestIdHash: a.paymentRequestIdHash, mandateId: a.mandateId, checkoutHash: a.checkoutHash,
          paymentTxHash: a.paymentTxHash, rail: Number(a.rail) as 0 | 1, acknowledged: a.acknowledged as unknown as boolean, anchorTx: tx, anchorBlock: l.blockNumber ?? 0n, disputed: false,
        });
        break;
      case "ReceiptDisputed": {
        const r = ix.anchors.get(lc(a.receiptHash));
        if (r) Object.assign(r, { disputed: true, disputeTx: tx, reasonHash: a.reasonHash });
        break;
      }
    }
  }
}

export async function indexHsk(client: Client, p: { mandates: Address; receipts: Address; index: HskIndex; toBlock?: bigint; maxRange?: bigint; confirmations?: number }): Promise<HskIndex> {
  const r = await scanLogs({ client, address: [p.mandates, p.receipts], fromBlock: p.index.next, ...(p.toBlock !== undefined ? { toBlock: p.toBlock } : {}), initialRange: p.maxRange ?? 5_000n, maxRange: p.maxRange ?? 5_000n, confirmations: p.confirmations ?? 1 });
  const parsed = parseEventLogs({ abi: REG_ABI, logs: r.logs }) as unknown as { eventName: string; args: Record<string, unknown>; transactionHash: Hex | null; blockNumber: bigint | null; address: Address }[];
  applyRegistryLogs(p.index, parsed.filter((l) => getAddress(l.address) === getAddress(l.eventName === "ReceiptAnchored" || l.eventName === "ReceiptDisputed" ? p.receipts : p.mandates)));
  p.index.next = r.next;
  return p.index;
}

/** The watched payer set: payers of mandates guarded by OUR Guardian writer(s) (anyone can register a mandate naming any payer). */
/** ADR-012 D4: is this mandate ours — guarded by our Guardian and (when configured) signed by a principal we serve? */
export function isOurMandate(m: MandateRecord, guardians: Address[], principals?: Address[]): boolean {
  if (!guardians.some((g) => getAddress(g) === m.guardian)) return false;
  return !principals?.length || principals.some((p) => getAddress(p) === m.principal);
}

export function watchedPayers(ix: HskIndex, guardians: Address[], paymentChainId?: number, ours: Address[] = [], principals?: Address[]): Address[] {
  // the wallets we operate are always watched (a single-key payer that never had a mandate is exactly the rogue case)
  const out = new Set<Address>(ours.map((x) => getAddress(x)));
  for (const m of ix.mandates.values()) if (isOurMandate(m, guardians, principals) && (paymentChainId === undefined || m.paymentChainId === paymentChainId)) out.add(m.payer);
  return [...out];
}

/** ReservationRecords for reconcile() (payer / chain from the mandate). */
export function reservationRecords(ix: HskIndex, guardians?: Address[], principals?: Address[]): ReservationRecord[] {
  const out: ReservationRecord[] = [];
  for (const r of ix.reservations.values()) {
    const m = ix.mandates.get(lc(r.mandateId));
    if (!m || (guardians && !isOurMandate(m, guardians, principals))) continue;
    out.push({
      reservationKey: r.reservationKey, checkoutHash: r.checkoutHash, mandateId: r.mandateId, payer: m.payer, paymentChainId: m.paymentChainId, authNonce: r.authNonce,
      status: r.status === "Reserved" ? 1 : r.status === "Settled" ? 2 : 3, validBefore: r.validBefore, paymentTxHash: r.paymentTxHash ?? (`0x${"00".repeat(32)}` as Hex),
      cancelTxHash: r.cancelTxHash ?? (`0x${"00".repeat(32)}` as Hex), amount: r.amount, payTo: r.payTo, reserveTx: r.reserveTx,
      ...(r.settleTx ? { settleTx: r.settleTx } : {}), ...(r.releaseTx ? { releaseTx: r.releaseTx } : {}),
    });
  }
  return out;
}

export interface PaymentChainIndex {
  chainId: number;
  token: Address;
  transfers: PayerTransfer[];
  used: Authorization[];
  canceled: Authorization[];
  next: bigint;
}

const T_TRANSFER = toEventSelector("Transfer(address,address,uint256)");
const T_USED = toEventSelector("AuthorizationUsed(address,bytes32)");
const T_CANCELED = toEventSelector("AuthorizationCanceled(address,bytes32)");

/** One chunked pass per payment chain for all watched payers (topic1 = from / authorizer). */
export async function indexPaymentChain(client: Client, p: { chainId: number; token: Address; payers: Address[]; fromBlock: bigint; toBlock?: bigint; maxRange: number; confirmations?: number; seenAtMs?: number; prev?: PaymentChainIndex }): Promise<PaymentChainIndex> {
  const ix: PaymentChainIndex = p.prev ?? { chainId: p.chainId, token: getAddress(p.token), transfers: [], used: [], canceled: [], next: p.fromBlock };
  if (!p.payers.length) {
    ix.next = (p.toBlock ?? (await client.getBlockNumber({ cacheTime: 0 }))) + 1n;
    return ix;
  }
  const r = await scanLogs({
    client, address: p.token, fromBlock: ix.next, ...(p.toBlock !== undefined ? { toBlock: p.toBlock } : {}),
    topics: [[T_TRANSFER, T_USED, T_CANCELED], p.payers.map((a) => padHex(a.toLowerCase() as Hex, { size: 32 }))],
    initialRange: BigInt(p.maxRange), maxRange: BigInt(p.maxRange), confirmations: p.confirmations ?? 1,
  });
  const parsed = parseEventLogs({ abi: MOCK_USDC_ABI as unknown as Abi, logs: r.logs }) as unknown as { eventName: string; args: Loose; transactionHash: Hex; blockNumber: bigint; logIndex: number | null }[];
  // ADR-012 D2: two identical transfers in one tx are TWO payments — dedupe by (tx, log index), never by (to, value)
  const seen = new Set(ix.transfers.map((t) => `${t.txHash}:${t.logIndex ?? ""}`));
  for (const l of parsed) {
    if (l.eventName === "Transfer") {
      const t: PayerTransfer = { chainId: p.chainId, txHash: l.transactionHash, token: ix.token, from: getAddress(l.args.from), to: getAddress(l.args.to), value: l.args.value, blockNumber: l.blockNumber, seenAtMs: p.seenAtMs ?? Date.now(), ...(l.logIndex !== null && l.logIndex !== undefined ? { logIndex: l.logIndex } : {}) };
      const key = `${t.txHash}:${t.logIndex ?? ""}`;
      if (!seen.has(key)) ix.transfers.push(t);
      seen.add(key);
    } else if (l.eventName === "AuthorizationUsed") ix.used.push({ chainId: p.chainId, payer: getAddress(l.args.authorizer), nonce: l.args.nonce, txHash: l.transactionHash });
    else if (l.eventName === "AuthorizationCanceled") ix.canceled.push({ chainId: p.chainId, payer: getAddress(l.args.authorizer), nonce: l.args.nonce, txHash: l.transactionHash });
  }
  ix.next = r.next;
  return ix;
}
