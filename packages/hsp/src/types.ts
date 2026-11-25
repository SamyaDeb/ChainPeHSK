/**
 * Input/output types for the 8 HSP Agentic Payment MCP tools, derived from the live `tools/list`
 * (docs/reference/hsp-mcp-live-fixtures/tools-list.json). Field names are verbatim. Objects the schema leaves open
 * (`additionalProperties: true`) are typed as open records — callers must pass HSP's objects through unchanged.
 */
import type { HspChainConfig } from "@chainpe/core";

export type JsonObject = Record<string, unknown>;

export type GetChainConfigOutput = HspChainConfig;

/** create_order.cart_mandate — see HSP-INTEGRATION.md §3. Open object; do not send merchant_authorization. */
export interface CartMandateInput extends JsonObject {
  contents: CartContents;
}

export interface Amount {
  currency: string;
  value: string;
}
export interface DisplayItem {
  label: string;
  amount: Amount;
  [k: string]: unknown;
}
export interface MethodData {
  supported_methods: string;
  data: {
    x402Version: number;
    network: string;
    chain_id: number;
    contract_address: string;
    pay_to: string;
    coin: string;
    [k: string]: unknown;
  };
  [k: string]: unknown;
}
export interface Modifier {
  supported_methods: string;
  total?: DisplayItem;
  additional_display_items: DisplayItem[];
  data?: { method_data_indexes?: number[]; [k: string]: unknown };
  [k: string]: unknown;
}
export interface CartContents extends JsonObject {
  id: string;
  user_cart_confirmation_required?: boolean;
  cart_expiry: string;
  merchant_name?: string;
  payment_request: {
    method_data: MethodData[];
    details: {
      id: string;
      display_items?: DisplayItem[];
      total: DisplayItem;
      modifiers?: Modifier[];
      [k: string]: unknown;
    };
    [k: string]: unknown;
  };
}

export interface CreateOrderInput {
  merchant_name: string;
  pay_to: string;
  cart_mandate: CartMandateInput;
  redirect_url?: string;
}
export interface CreateOrderOutput {
  merchant_name: string;
  payment_request_id: string;
  flow_id: string;
  payment_url: string;
}

export interface GetOrderInput {
  flow_id: string;
}
/**
 * A `get_order.method_data` row as live HSP returns it (2026-11-25 fixture, tools/list description): FLAT —
 * chain_id / network / contract_address / pay_to sit on the row itself, unlike the nested `MethodData.data` of the
 * cart mandate. The pre-live mock returned the nested shape; consumers must accept both (normalise with `.data ?? row`).
 */
export interface OrderMethodRow {
  chain_id: number;
  network: string;
  contract_address: string;
  pay_to: string;
  coin?: string;
  x402Version?: number;
  [k: string]: unknown;
}
export interface GetOrderOutput {
  payment_request_id: string;
  cart_mandate_id: string;
  merchant_name: string;
  method_data: (OrderMethodRow | MethodData)[] | null;
  payment_amount: JsonObject;
  status: string;
  base_fee: string;
  gas_fee_configs: { network: string; gas_fee_advanced: boolean }[] | null;
  cartmandate: { contents: CartContents; merchant_authorization?: string; [k: string]: unknown };
}

export interface EstimateFeeInput {
  payment_request_id: string;
  /** standard-base64 x402 v2 JSON */
  payment_payload: string;
  merchant_name: string;
}
export interface EstimateFeeOutput {
  merchant_name: string;
  token_total_raw: string;
  quote_expires_at: string;
  token_usd: string;
  gas_fee: string;
}

export interface PreparePaymentInput {
  flow_id: string;
  payer: string;
  protocol: "eip3009" | "permit2";
}
export interface Eip712TypedData extends JsonObject {
  domain: { name: string; version: string; chainId: string | number; verifyingContract: string };
  types: Record<string, { name: string; type: string }[]>;
  primaryType: string;
  message: Record<string, string>;
}
export interface PreparePaymentOutput {
  eip712: Eip712TypedData;
  cart_hash: string;
  token_total_raw: string;
  quote_expires_at: string;
  pay_to: string;
  payer: string;
  payment_request_id: string;
  payment_details_id: string;
  payment_details_total: string;
  payment_payload: JsonObject;
  payment_mandate_contents: JsonObject;
}

export interface FinalizePaymentInput {
  signature: string;
  payment_payload: JsonObject;
  payment_mandate_contents: JsonObject;
  cart_hash: string;
}
export interface FinalizePaymentOutput {
  payment_mandate_json: string;
  payment_hash: string;
  cart_hash: string;
}

export interface SubmitPaymentInput {
  payment_mandate_json: string;
}
export interface SubmitPaymentOutput {
  data: unknown;
}

export interface QueryPaymentInput {
  expected_merchant_name: string;
  flow_id?: string;
  payment_request_id?: string;
}
export interface QueryPaymentRecord {
  gas_fee_advanced: boolean;
  amount?: string;
  base_fee?: string;
  broadcast_at?: string;
  chain?: string;
  content_id?: string;
  created_at?: string;
  deadline_time?: string;
  extra_protocol?: string;
  flow_id?: string;
  gas_fee?: string;
  gas_fee_amount?: string;
  gas_limit?: number;
  included_at?: string;
  network?: string;
  network_fee?: string;
  order_amount?: string;
  pay_amount?: string;
  payer_address?: string;
  payment_request_id?: string;
  product_amount?: string;
  request_id?: string;
  status?: string;
  status_reason?: string;
  to_pay_address?: string;
  token?: string;
  token_address?: string;
  tx_signature?: string;
  updated_at?: string;
  usd_additional_amount?: string;
  usd_amount?: string;
  usd_amount_rate?: string;
  usd_pay_amount?: string;
  usd_product_amount?: string;
  completed_at?: string;
}
export interface QueryPaymentOutput {
  merchant_name: string;
  expected_merchant_name: string;
  payment_request_id: string;
  flow_id: string;
  status: HspPaymentStatus | string;
  attribution_verified: boolean;
  payment: QueryPaymentRecord;
}

/** Status values from the live tool descriptions, in progression order. */
export const HSP_STATUSES = [
  "payment-required",
  "payment-submitted",
  "payment-verified",
  "payment-processing",
  "payment-included",
  "payment-safe",
  "payment-finalized",
] as const;
export type HspPaymentStatus = (typeof HSP_STATUSES)[number] | "payment-timeout" | "payment-failed";

/** payment-safe or payment-finalized (we settle on payment-safe + our own RPC check; finalized never seen in QA). */
export const isSafeStatus = (s: string): boolean => s === "payment-safe" || s === "payment-finalized";

export const HSP_TOOL_NAMES = [
  "get_chain_config",
  "create_order",
  "get_order",
  "estimate_fee",
  "prepare_payment",
  "finalize_payment",
  "submit_payment",
  "query_payment",
] as const;
export type HspToolName = (typeof HSP_TOOL_NAMES)[number];
