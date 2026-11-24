/** AP2-style Payment Receipt export for `/proof` readers (docs/DATA-FORMATS.md §5 "AP2 export"). */
import type { Address, Hex } from "viem";
import { caip2 } from "./networks.js";
import type { Receipt } from "./eip712.js";

export interface Ap2ExportInput {
  receipt: Receipt;
  receiptHash: Hex;
  receiptRegistry: Address;
  identityChainId: number;
  closedMandateDigest: Hex;
  /** HSP payment_request_id (rail 0) or checkoutId (rail 1). */
  paymentRequestId: string;
  /** HSP flow_id (rail 0); omitted for rail 1. */
  flowId?: string;
  acknowledged: boolean;
  /** Verbatim `query_payment` response at anchoring (rail 0). */
  hspSnapshot?: unknown;
}

export interface Ap2PaymentReceipt {
  status: "Success";
  iss: string;
  iat: number;
  reference: Hex;
  payment_id: string;
  psp_confirmation_id?: string;
  network_confirmation_id: string;
  "io.chainpe": {
    rail: "hsp" | "direct-hsk";
    receiptHash: Hex;
    cartHash: Hex;
    paymentHash: Hex;
    deliveryHash: Hex;
    acknowledged: boolean;
    hspSnapshot?: unknown;
  };
}

export function receiptToAp2(i: Ap2ExportInput): Ap2PaymentReceipt {
  const r = i.receipt;
  const out: Ap2PaymentReceipt = {
    status: "Success",
    iss: `${caip2(i.identityChainId)}:${i.receiptRegistry}`,
    iat: Number(r.issuedAt),
    reference: i.closedMandateDigest,
    payment_id: i.paymentRequestId,
    network_confirmation_id: `${caip2(Number(r.paymentChainId))}:${r.paymentTxHash}`,
    "io.chainpe": {
      rail: r.rail === 1 ? "direct-hsk" : "hsp",
      receiptHash: i.receiptHash,
      cartHash: r.cartHash,
      paymentHash: r.paymentHash,
      deliveryHash: r.deliveryHash,
      acknowledged: i.acknowledged,
    },
  };
  if (r.rail === 0 && i.flowId) out.psp_confirmation_id = i.flowId;
  if (i.hspSnapshot !== undefined) out["io.chainpe"].hspSnapshot = i.hspSnapshot;
  return out;
}
