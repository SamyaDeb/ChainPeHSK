/**
 * Canonical JSON + SHA-256, used to independently re-compute HSP's `cart_hash` and `payment_hash`
 * (docs/HSP-INTEGRATION.md §9, docs/DATA-FORMATS.md §10).
 *
 * Rules: object keys sorted (UTF-16 code-unit order, i.e. JS default sort, = byte order for ASCII keys) at every
 * level; arrays keep their order; compact (no insignificant whitespace); strings as JS `JSON.stringify` emits them
 * (non-ASCII NOT escaped unless `asciiEscape`); numbers as JS serialises them; `undefined` members dropped
 * (as `JSON.stringify` does). We never modify HSP payloads — this is for verification only.
 */
import { sha256, stringToBytes } from "viem";

export interface CanonicalOptions {
  /** Escape every non-ASCII code unit as \uXXXX (Python json.dumps default). Off by default; flip only if the live
   *  golden tests show HSP escapes. */
  asciiEscape?: boolean;
}

export type JsonValue = null | boolean | number | string | JsonValue[] | { [k: string]: JsonValue | undefined };

function encode(v: unknown, opts: CanonicalOptions): string | undefined {
  if (v === null) return "null";
  switch (typeof v) {
    case "boolean":
      return v ? "true" : "false";
    case "number":
      if (!Number.isFinite(v)) throw new TypeError("canonicalJson: non-finite number");
      return JSON.stringify(v);
    case "bigint":
      throw new TypeError("canonicalJson: bigint is not JSON; pass amounts as strings");
    case "string": {
      const s = JSON.stringify(v);
      return opts.asciiEscape ? s.replace(/[\u0080-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")) : s;
    }
    case "undefined":
    case "function":
    case "symbol":
      return undefined;
    case "object": {
      if (Array.isArray(v)) return "[" + v.map((x) => encode(x, opts) ?? "null").join(",") + "]";
      const obj = v as Record<string, unknown>;
      if (typeof (obj as { toJSON?: unknown }).toJSON === "function") return encode((obj as { toJSON: () => unknown }).toJSON(), opts);
      const parts: string[] = [];
      for (const k of Object.keys(obj).sort()) {
        const e = encode(obj[k], opts);
        if (e !== undefined) parts.push(encode(k, opts) + ":" + e);
      }
      return "{" + parts.join(",") + "}";
    }
  }
  return undefined;
}

/** Canonical JSON string of `value`. */
export function canonicalJson(value: unknown, opts: CanonicalOptions = {}): string {
  const out = encode(value, opts);
  if (out === undefined) throw new TypeError("canonicalJson: value is not serialisable");
  return out;
}

/** Lowercase hex SHA-256 (no 0x) of the UTF-8 bytes of `s`. */
export function sha256Hex(s: string): string {
  return sha256(stringToBytes(s)).slice(2);
}

/** SHA-256 hex of the canonical JSON of `value`. */
export function canonicalHash(value: unknown, opts: CanonicalOptions = {}): string {
  return sha256Hex(canonicalJson(value, opts));
}

/** HSP `cart_hash` = SHA-256 hex of canonical JSON of `get_order.cartmandate.contents`. */
export function cartHash(cartContents: unknown, opts: CanonicalOptions = {}): string {
  return canonicalHash(cartContents, opts);
}

/** HSP `payment_hash` = SHA-256 hex of canonical JSON of `payment_mandate_contents`. */
export function paymentHash(paymentMandateContents: unknown, opts: CanonicalOptions = {}): string {
  return canonicalHash(paymentMandateContents, opts);
}

/** HSP hex hash (64 hex chars, optional 0x) → bytes32 for on-chain receipts. */
export function hexHashToBytes32(h: string): `0x${string}` {
  const s = h.startsWith("0x") ? h.slice(2) : h;
  if (!/^[0-9a-fA-F]{64}$/.test(s)) throw new TypeError(`not a 32-byte hex hash: ${h}`);
  return `0x${s.toLowerCase()}`;
}
