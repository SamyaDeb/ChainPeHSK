/**
 * create_order cart validation, per the live create_order description and docs/HSP-INTEGRATION.md §3
 * (and the official cart-mandate doc for the modifier rules). Violations → 10001, like the REST API.
 */
import { decimalEquals, decimalToUnits, networksFromChainConfig, type HspChainConfig, type HspToken } from "@chainpe/core";
import { E } from "./errors.js";

const DEC = 18;
const X402 = "https://www.x402.org/";
const ADDR = /^0x[0-9a-fA-F]{40}$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

function amountOf(item: unknown, where: string): bigint {
  if (!isObj(item) || !isObj(item.amount)) throw E.invalid(`${where}.amount is required`);
  const { currency, value } = item.amount as { currency?: unknown; value?: unknown };
  if (currency !== "USD") throw E.invalid(`${where}.amount.currency must be USD`);
  if (typeof value !== "string" && typeof value !== "number") throw E.invalid(`${where}.amount.value is required`);
  try {
    return decimalToUnits(String(value), DEC);
  } catch {
    throw E.invalid(`${where}.amount.value is not a decimal`);
  }
}

export interface ValidatedCart {
  contents: Obj;
  methodTokens: HspToken[];
  paymentRequestId: string;
  cartExpiryMs: number;
}

/** Validates and returns the cart contents with merchant_name and every data.pay_to overwritten. */
export function validateCart(cartMandate: unknown, merchantName: string, payTo: string, cfg: HspChainConfig): ValidatedCart {
  if (!isObj(cartMandate)) throw E.invalid("cart_mandate must be an object");
  if ("merchant_authorization" in cartMandate) throw E.invalid("do not send merchant_authorization; the server signs it");
  const contents = cartMandate.contents;
  if (!isObj(contents)) throw E.invalid("cart_mandate.contents is required");
  if (typeof contents.id !== "string" || !contents.id) throw E.invalid("contents.id (order id) is required");
  if (typeof contents.cart_expiry !== "string" || Number.isNaN(Date.parse(contents.cart_expiry)) || !/T/.test(contents.cart_expiry)) {
    throw E.invalid("contents.cart_expiry must be RFC3339");
  }
  const pr = contents.payment_request;
  if (!isObj(pr)) throw E.invalid("contents.payment_request is required");
  const methods = pr.method_data;
  if (!Array.isArray(methods) || methods.length === 0) throw E.invalid("payment_request.method_data must be a non-empty array");

  const networks = networksFromChainConfig(cfg);
  const methodTokens: HspToken[] = methods.map((m, i) => {
    if (!isObj(m) || m.supported_methods !== X402) throw E.invalid(`method_data[${i}].supported_methods must be ${X402}`);
    const d = m.data;
    if (!isObj(d) || d.x402Version !== 2) throw E.invalid(`method_data[${i}].data.x402Version must be 2`);
    const chainId = d.chain_id;
    if (typeof chainId !== "number" || chainId === 0) throw E.invalid(`method_data[${i}].data.chain_id is not a real chain id`);
    const net = networks.find((n) => n.chain_id === chainId);
    if (!net || net.name !== d.network) throw E.invalid(`method_data[${i}].data.network/chain_id are not an enabled network`);
    const token = (cfg.tokens ?? []).find(
      (t) => t.chain_id === chainId && typeof d.contract_address === "string" && t.address.toLowerCase() === d.contract_address.toLowerCase(),
    );
    if (!token) throw E.invalid(`method_data[${i}].data.contract_address is not an enabled token`);
    if (d.coin !== token.symbol) throw E.invalid(`method_data[${i}].data.coin must be ${token.symbol}`);
    return token;
  });

  const details = pr.details;
  if (!isObj(details)) throw E.invalid("payment_request.details is required");
  if (typeof details.id !== "string" || !details.id) throw E.invalid("details.id (payment_request_id) is required");
  const total = amountOf(details.total, "details.total");
  if (total <= 0n) throw E.invalid("details.total must be > 0");

  const items = details.display_items;
  if (items !== undefined) {
    if (!Array.isArray(items)) throw E.invalid("details.display_items must be an array");
    if (items.length > 0) {
      const sum = items.reduce<bigint>((s, it, i) => s + amountOf(it, `display_items[${i}]`), 0n);
      if (sum !== total) throw E.invalid("display_items must sum to details.total");
    }
  }

  const modifiers = details.modifiers;
  if (modifiers !== undefined) {
    if (!Array.isArray(modifiers)) throw E.invalid("details.modifiers must be an array");
    const claimed = new Set<number>();
    modifiers.forEach((mod, i) => {
      if (!isObj(mod)) throw E.invalid(`modifiers[${i}] must be an object`);
      const add = mod.additional_display_items;
      if (!Array.isArray(add) || add.length === 0) throw E.invalid(`modifiers[${i}].additional_display_items must be non-empty`);
      const addSum = add.reduce<bigint>((s, it, j) => s + amountOf(it, `modifiers[${i}].additional_display_items[${j}]`), 0n);
      if (mod.total !== undefined) {
        const mt = amountOf(mod.total, `modifiers[${i}].total`);
        if (mt <= 0n || mt !== total + addSum) throw E.invalid(`modifiers[${i}].total must equal details.total + additional_display_items`);
      }
      const idx = isObj(mod.data) ? mod.data.method_data_indexes : undefined;
      let selected: number[];
      if (idx === undefined) {
        selected = methods.map((m, k) => ((m as Obj).supported_methods === mod.supported_methods ? k : -1)).filter((k) => k >= 0);
      } else {
        if (!Array.isArray(idx) || idx.some((k) => !Number.isInteger(k) || k < 0 || k >= methods.length)) {
          throw E.invalid(`modifiers[${i}].data.method_data_indexes out of range`);
        }
        if (new Set(idx).size !== idx.length) throw E.invalid(`modifiers[${i}].data.method_data_indexes has duplicates`);
        selected = idx as number[];
      }
      for (const k of selected) {
        if ((methods[k] as Obj).supported_methods !== mod.supported_methods) {
          throw E.invalid(`modifiers[${i}].supported_methods must match method_data[${k}]`);
        }
        if (claimed.has(k)) throw E.invalid(`method_data[${k}] is matched by two modifiers`);
        claimed.add(k);
      }
    });
  }

  if (!ADDR.test(payTo)) throw E.invalid("pay_to must be a 42-character 0x address");

  // The server overwrites contents.merchant_name and every data.pay_to (live create_order description).
  const out = structuredClone(contents) as Obj;
  out.merchant_name = merchantName;
  for (const m of (out.payment_request as Obj).method_data as Obj[]) (m.data as Obj).pay_to = payTo;
  return { contents: out, methodTokens, paymentRequestId: details.id, cartExpiryMs: Date.parse(contents.cart_expiry) };
}

/**
 * Effective USD total for method_data[index]: the modifier.total that selects it, else details.total.
 * Returns the decimal string as given in the cart.
 */
export function effectiveTotalUsd(contents: Obj, index: number): string {
  const pr = contents.payment_request as Obj;
  const details = pr.details as Obj;
  const methods = pr.method_data as Obj[];
  for (const mod of (details.modifiers as Obj[] | undefined) ?? []) {
    if (mod.total === undefined) continue;
    const idx = isObj(mod.data) ? (mod.data.method_data_indexes as number[] | undefined) : undefined;
    const selected = idx ?? methods.map((m, k) => (m.supported_methods === mod.supported_methods ? k : -1)).filter((k) => k >= 0);
    if (selected.includes(index)) return String(((mod.total as Obj).amount as Obj).value);
  }
  return String(((details.total as Obj).amount as Obj).value);
}

export { decimalEquals };
