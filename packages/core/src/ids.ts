/** IDs and request binding (docs/DATA-FORMATS.md §3). Uses Web Crypto (Node ≥ 20 and browsers). */
import { keccak256, sha256, stringToBytes, stringToHex, type Hex } from "viem";

function randomHex(bytes: number): string {
  const b = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** `"cp-" + 24 random hex chars`. Becomes HSP `details.id` → `payment_request_id`. */
export function newCheckoutId(): string {
  return "cp-" + randomHex(12);
}

export const CHECKOUT_ID_RE = /^cp-[0-9a-f]{24}$/;

/** Random bytes32 (EIP-3009 nonces, closed-mandate nonces, salts). */
export function randomBytes32(): Hex {
  return `0x${randomHex(32)}`;
}

/**
 * requestHash = keccak256(method ‖ ":" ‖ path ‖ ":" ‖ sha256(body)), binding a quote to the HTTP request.
 * sha256(body) is the lowercase hex digest (no 0x) of the raw body bytes; method is upper-cased.
 */
export function requestHash(method: string, path: string, body: string | Uint8Array = ""): Hex {
  const bodyBytes = typeof body === "string" ? stringToBytes(body) : body;
  const bodyDigest = sha256(bodyBytes).slice(2);
  return keccak256(stringToHex(`${method.toUpperCase()}:${path}:${bodyDigest}`));
}

/** deliveryHash = keccak256(response body bytes) (DATA-FORMATS §5). */
export function deliveryHash(body: string | Uint8Array): Hex {
  return keccak256(typeof body === "string" ? stringToBytes(body) : body);
}
