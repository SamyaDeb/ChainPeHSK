/** Chain scanners feeding the pure functions (public RPC reads only). */
import { getAddress, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { getEventsChunked, MANDATE_REGISTRY_ABI, MOCK_USDC_ABI } from "@chainpe/core";
import type { PayerTransfer, ReservationRecord } from "./reconcile.js";

export async function scanPayerTransfers(pub: PublicClient, p: { chainId: number; token: Address; payers: Address[]; fromBlock?: bigint }): Promise<PayerTransfer[]> {
  const out: PayerTransfer[] = [];
  for (const payer of p.payers) {
    const logs = await getEventsChunked(pub, { address: p.token, abi: MOCK_USDC_ABI as unknown as Abi, eventName: "Transfer", args: { from: payer }, fromBlock: p.fromBlock ?? 0n });
    for (const l of logs) {
      const a = l.args as { from: Address; to: Address; value: bigint };
      out.push({ chainId: p.chainId, txHash: l.transactionHash!, token: p.token, from: getAddress(a.from), to: getAddress(a.to), value: a.value, blockNumber: l.blockNumber ?? 0n });
    }
  }
  return out;
}

export async function scanUsedAuthorizations(pub: PublicClient, p: { chainId: number; token: Address; payers: Address[]; fromBlock?: bigint }) {
  const out: { chainId: number; payer: Address; nonce: Hex; txHash: Hex }[] = [];
  for (const payer of p.payers) {
    const logs = await getEventsChunked(pub, { address: p.token, abi: MOCK_USDC_ABI as unknown as Abi, eventName: "AuthorizationUsed", args: { authorizer: payer }, fromBlock: p.fromBlock ?? 0n });
    for (const l of logs) out.push({ chainId: p.chainId, payer: getAddress(payer), nonce: (l.args as { nonce: Hex }).nonce, txHash: l.transactionHash! });
  }
  return out;
}

export async function scanReservations(hsk: PublicClient, mandateRegistry: Address, fromBlock = 0n): Promise<ReservationRecord[]> {
  const logs = await getEventsChunked(hsk, { address: mandateRegistry, abi: MANDATE_REGISTRY_ABI as unknown as Abi, eventName: "Reserved", fromBlock });
  const out: ReservationRecord[] = [];
  const mandates = new Map<string, { payer: Address; paymentChainId: bigint }>();
  for (const l of logs) {
    const a = l.args as { reservationKey: Hex; mandateId: Hex };
    let m = mandates.get(a.mandateId);
    if (!m) {
      m = (await hsk.readContract({ address: mandateRegistry, abi: MANDATE_REGISTRY_ABI, functionName: "getMandate", args: [a.mandateId] })) as unknown as { payer: Address; paymentChainId: bigint };
      mandates.set(a.mandateId, m);
    }
    const r = (await hsk.readContract({ address: mandateRegistry, abi: MANDATE_REGISTRY_ABI, functionName: "getReservation", args: [a.reservationKey] })) as unknown as {
      checkoutHash: Hex; authNonce: Hex; status: number; validBefore: bigint; paymentTxHash: Hex; cancelTxHash: Hex; amount: bigint; payTo: Address;
    };
    out.push({
      reservationKey: a.reservationKey, checkoutHash: r.checkoutHash, mandateId: a.mandateId, payer: getAddress(m.payer), paymentChainId: Number(m.paymentChainId), authNonce: r.authNonce,
      status: Number(r.status), validBefore: BigInt(r.validBefore), paymentTxHash: r.paymentTxHash, cancelTxHash: r.cancelTxHash, amount: r.amount, payTo: getAddress(r.payTo),
    });
  }
  return out;
}
