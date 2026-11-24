/**
 * AP2-aligned EIP-712 types (docs/DATA-FORMATS.md §1–5) + typed builders and digest functions.
 * These must hash byte-for-byte like the Solidity helpers in contracts/ (tested in test/eip712.vectors.test.ts).
 */
import { getAddress, hashTypedData, keccak256, stringToHex, type Address, type Hex, type TypedDataDomain } from "viem";

// ------------------------------------------------------------------ domains
export const MANDATE_DOMAIN_NAME = "ChainPe MandateRegistry";
export const RECEIPT_DOMAIN_NAME = "ChainPe ReceiptRegistry";
export const DOMAIN_VERSION = "1";

export interface ChainPeDomain {
  name: string;
  version: string;
  chainId: number;
  verifyingContract: Address;
}

export const mandateDomain = (chainId: number, mandateRegistry: Address): ChainPeDomain => ({
  name: MANDATE_DOMAIN_NAME,
  version: DOMAIN_VERSION,
  chainId,
  verifyingContract: getAddress(mandateRegistry),
});

export const receiptDomain = (chainId: number, receiptRegistry: Address): ChainPeDomain => ({
  name: RECEIPT_DOMAIN_NAME,
  version: DOMAIN_VERSION,
  chainId,
  verifyingContract: getAddress(receiptRegistry),
});

// ------------------------------------------------------------------ types
export const CHAINPE_TYPES = {
  OpenMandate: [
    { name: "principal", type: "address" },
    { name: "agentKey", type: "address" },
    { name: "guardian", type: "address" },
    { name: "payer", type: "address" },
    { name: "paymentChainId", type: "uint256" },
    { name: "token", type: "address" },
    { name: "budget", type: "uint256" },
    { name: "maxPerPayment", type: "uint256" },
    { name: "approvalThreshold", type: "uint256" },
    { name: "allowedPayeeAgentIds", type: "uint256[]" },
    { name: "minReputation", type: "uint16" },
    { name: "validAfter", type: "uint64" },
    { name: "validUntil", type: "uint64" },
    { name: "maxPayments", type: "uint32" },
    { name: "salt", type: "bytes32" },
  ],
  ClosedMandate: [
    { name: "mandateId", type: "bytes32" },
    { name: "checkoutHash", type: "bytes32" },
    { name: "payeeAgentId", type: "uint256" },
    { name: "maxAmount", type: "uint256" },
    { name: "expiresAt", type: "uint64" },
    { name: "nonce", type: "bytes32" },
  ],
  Approval: [
    { name: "mandateId", type: "bytes32" },
    { name: "checkoutHash", type: "bytes32" },
    { name: "payTo", type: "address" },
    { name: "payer", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "authNonce", type: "bytes32" },
  ],
  Checkout: [
    { name: "sellerAgentId", type: "uint256" },
    { name: "payTo", type: "address" },
    { name: "flowId", type: "string" },
    { name: "paymentRequestId", type: "string" },
    { name: "merchantName", type: "string" },
    { name: "priceUsdMicros", type: "uint256" },
    { name: "paymentChainId", type: "uint256" },
    { name: "token", type: "address" },
    { name: "requestHash", type: "bytes32" },
    { name: "expiresAt", type: "uint64" },
  ],
  Receipt: [
    { name: "rail", type: "uint8" },
    { name: "reservationKey", type: "bytes32" },
    { name: "mandateId", type: "bytes32" },
    { name: "checkoutHash", type: "bytes32" },
    { name: "paymentRequestIdHash", type: "bytes32" },
    { name: "flowIdHash", type: "bytes32" },
    { name: "cartHash", type: "bytes32" },
    { name: "paymentHash", type: "bytes32" },
    { name: "paymentChainId", type: "uint256" },
    { name: "paymentTxHash", type: "bytes32" },
    { name: "payer", type: "address" },
    { name: "payTo", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "deliveryHash", type: "bytes32" },
    { name: "hspStatus", type: "uint8" },
    { name: "issuedAt", type: "uint64" },
  ],
  Delivery: [
    { name: "checkoutHash", type: "bytes32" },
    { name: "deliveryHash", type: "bytes32" },
  ],
  Dispute: [
    { name: "receiptHash", type: "bytes32" },
    { name: "reasonHash", type: "bytes32" },
  ],
} as const;

export type ChainPeTypeName = keyof typeof CHAINPE_TYPES;

export interface OpenMandate {
  principal: Address;
  agentKey: Address;
  guardian: Address;
  payer: Address;
  paymentChainId: bigint;
  token: Address;
  budget: bigint;
  maxPerPayment: bigint;
  approvalThreshold: bigint;
  allowedPayeeAgentIds: readonly bigint[];
  minReputation: number;
  validAfter: bigint;
  validUntil: bigint;
  maxPayments: number;
  salt: Hex;
}

export interface ClosedMandate {
  mandateId: Hex;
  checkoutHash: Hex;
  payeeAgentId: bigint;
  maxAmount: bigint;
  expiresAt: bigint;
  nonce: Hex;
}

export interface Approval {
  mandateId: Hex;
  checkoutHash: Hex;
  payTo: Address;
  payer: Address;
  amount: bigint;
  authNonce: Hex;
}

export interface Checkout {
  sellerAgentId: bigint;
  payTo: Address;
  flowId: string;
  paymentRequestId: string;
  merchantName: string;
  priceUsdMicros: bigint;
  paymentChainId: bigint;
  token: Address;
  requestHash: Hex;
  expiresAt: bigint;
}

export const RAIL = { hsp: 0, "direct-hsk": 1 } as const;
export type Rail = keyof typeof RAIL;

/** hspStatus codes stored on receipts (DATA-FORMATS §5). */
export const HSP_STATUS_CODE = { "payment-safe": 6, "payment-finalized": 7 } as const;

export interface Receipt {
  rail: number;
  reservationKey: Hex;
  mandateId: Hex;
  checkoutHash: Hex;
  paymentRequestIdHash: Hex;
  flowIdHash: Hex;
  cartHash: Hex;
  paymentHash: Hex;
  paymentChainId: bigint;
  paymentTxHash: Hex;
  payer: Address;
  payTo: Address;
  amount: bigint;
  deliveryHash: Hex;
  hspStatus: number;
  issuedAt: bigint;
}

export interface Delivery {
  checkoutHash: Hex;
  deliveryHash: Hex;
}

export interface Dispute {
  receiptHash: Hex;
  reasonHash: Hex;
}

interface MessageOf {
  OpenMandate: OpenMandate;
  ClosedMandate: ClosedMandate;
  Approval: Approval;
  Checkout: Checkout;
  Receipt: Receipt;
  Delivery: Delivery;
  Dispute: Dispute;
}

/** Full typed-data object (for wallet `signTypedData`). */
export function typedData<K extends ChainPeTypeName>(domain: ChainPeDomain, primaryType: K, message: MessageOf[K]) {
  return {
    domain,
    types: { [primaryType]: CHAINPE_TYPES[primaryType] } as { [P in K]: (typeof CHAINPE_TYPES)[K] },
    primaryType,
    message,
  } as const;
}

function digest<K extends ChainPeTypeName>(domain: ChainPeDomain, primaryType: K, message: MessageOf[K]): Hex {
  return hashTypedData({
    domain,
    types: { [primaryType]: CHAINPE_TYPES[primaryType] },
    primaryType,
    message: message as unknown as Record<string, unknown>,
  } as Parameters<typeof hashTypedData>[0]);
}

/** mandateId = EIP-712 digest of the OpenMandate. */
export const hashOpenMandate = (d: ChainPeDomain, m: OpenMandate): Hex => digest(d, "OpenMandate", m);
export const hashClosedMandate = (d: ChainPeDomain, m: ClosedMandate): Hex => digest(d, "ClosedMandate", m);
export const hashApproval = (d: ChainPeDomain, m: Approval): Hex => digest(d, "Approval", m);
/** checkoutHash = EIP-712 digest of the Checkout (= AP2 checkout_hash). */
export const hashCheckout = (d: ChainPeDomain, m: Checkout): Hex => digest(d, "Checkout", m);
/** receiptHash = EIP-712 digest of the Receipt. */
export const hashReceipt = (d: ChainPeDomain, m: Receipt): Hex => digest(d, "Receipt", m);
export const hashDelivery = (d: ChainPeDomain, m: Delivery): Hex => digest(d, "Delivery", m);
export const hashDispute = (d: ChainPeDomain, m: Dispute): Hex => digest(d, "Dispute", m);

/** reservationKey = keccak256(abi.encode(mandateId, checkoutHash, authNonce)) — matches MandateRegistry.reservationKeyOf (ADR-008). */
export function reservationKey(mandateId: Hex, checkoutHash: Hex, authNonce: Hex): Hex {
  return keccak256(`0x${mandateId.slice(2).padStart(64, "0")}${checkoutHash.slice(2).padStart(64, "0")}${authNonce.slice(2).padStart(64, "0")}`);
}

/** keccak256 of a UTF-8 string id (paymentRequestIdHash, flowIdHash). */
export const idHash = (id: string): Hex => keccak256(stringToHex(id));

export const ZERO_HASH: Hex = `0x${"00".repeat(32)}`;

/** MandateRegistry.RELEASE_UNSIGNED — `cancelTxHash` for releasing a reservation that was never signed (ADR-004). */
export const RELEASE_UNSIGNED: Hex = keccak256(stringToHex("chainpe.release.unsigned"));
/** MandateRegistry.MAX_AUTH_VALIDITY — reserve() requires now < validBefore ≤ now + this (seconds). */
export const MAX_AUTH_VALIDITY_S = 86_400;

// ------------------------------------------------------------------ EIP-3009 TransferWithAuthorization (HSP eip712)
export const TRANSFER_WITH_AUTHORIZATION_TYPES = [
  { name: "from", type: "address" },
  { name: "to", type: "address" },
  { name: "value", type: "uint256" },
  { name: "validAfter", type: "uint256" },
  { name: "validBefore", type: "uint256" },
  { name: "nonce", type: "bytes32" },
] as const;

const STANDARD_DOMAIN_FIELDS = [
  { name: "name", type: "string" },
  { name: "version", type: "string" },
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
] as const;

function sameFields(got: unknown, want: readonly { name: string; type: string }[]): boolean {
  return (
    Array.isArray(got) &&
    got.length === want.length &&
    got.every((f, i) => !!f && typeof f === "object" && (f as { name?: unknown }).name === want[i]!.name && (f as { type?: unknown }).type === want[i]!.type)
  );
}

export interface DecodedTransferWithAuthorization {
  domain: { name: string; version: string; chainId: number; verifyingContract: Address };
  from: Address;
  to: Address;
  value: bigint;
  validAfter: bigint;
  validBefore: bigint;
  nonce: Hex;
  /** EIP-712 digest computed here (never trust a digest someone hands you). */
  digest: Hex;
}

export class TypedDataDecodeError extends Error {
  constructor(
    public readonly rule: "PRIMARY_TYPE" | "DOMAIN" | "TYPES" | "MESSAGE",
    message: string,
  ) {
    super(message);
    this.name = "TypedDataDecodeError";
  }
}

/** Normalises an EIP-712 chainId given as number, decimal string, hex string ("0x14a34" as HSP sends) or bigint. */
export function normalizeChainId(v: unknown): number {
  let n: bigint;
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v)) throw new TypedDataDecodeError("DOMAIN", `bad chainId ${v}`);
    n = BigInt(v);
  } else if (typeof v === "bigint") n = v;
  else if (typeof v === "string" && /^0x[0-9a-fA-F]+$/.test(v)) n = BigInt(v);
  else if (typeof v === "string" && /^[0-9]+$/.test(v)) n = BigInt(v);
  else throw new TypedDataDecodeError("DOMAIN", `bad chainId ${String(v)}`);
  if (n <= 0n || n > BigInt(Number.MAX_SAFE_INTEGER)) throw new TypedDataDecodeError("DOMAIN", `chainId out of range ${n}`);
  return Number(n);
}

const MAX_UINT256 = (1n << 256n) - 1n;

/** Parses a uint256 (bigint, safe integer, decimal or hex string). Out-of-range values are rejected here so the
 *  digest computation below can never throw on attacker-supplied data (co-signer robustness). */
function toUint(v: unknown, field: string): bigint {
  let n: bigint;
  if (typeof v === "bigint") n = v;
  else if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) n = BigInt(v);
  else if (typeof v === "string" && /^(0x[0-9a-fA-F]{1,64}|[0-9]{1,78})$/.test(v)) n = BigInt(v);
  else throw new TypedDataDecodeError("MESSAGE", `bad uint ${field}: ${String(v)}`);
  if (n < 0n || n > MAX_UINT256) throw new TypedDataDecodeError("MESSAGE", `uint out of range ${field}`);
  return n;
}

function toAddr(v: unknown, field: string): Address {
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(v)) throw new TypedDataDecodeError("MESSAGE", `bad address ${field}`);
  return getAddress(v);
}

/**
 * Pure decoder for an EIP-3009 `TransferWithAuthorization` typed-data object (HSP `prepare_payment.eip712`, or one the
 * Guardian builds for the direct rail). Normalises hex/number `chainId`, checks the declared struct type matches
 * EIP-3009 exactly, and computes the digest itself. Used by the Guardian (pre-sign checks) and the Co-signer.
 */
export function decodeTransferWithAuthorization(typed: unknown): DecodedTransferWithAuthorization {
  if (!typed || typeof typed !== "object") throw new TypedDataDecodeError("PRIMARY_TYPE", "typed data is not an object");
  const t = typed as { primaryType?: unknown; domain?: Record<string, unknown>; types?: Record<string, unknown>; message?: Record<string, unknown> };
  if (t.primaryType !== "TransferWithAuthorization") {
    throw new TypedDataDecodeError("PRIMARY_TYPE", `primaryType must be TransferWithAuthorization, got ${String(t.primaryType)}`);
  }
  const d = t.domain;
  if (!d || typeof d.name !== "string" || typeof d.version !== "string") throw new TypedDataDecodeError("DOMAIN", "domain name/version missing");
  const chainId = normalizeChainId(d.chainId);
  if (typeof d.verifyingContract !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(d.verifyingContract)) {
    throw new TypedDataDecodeError("DOMAIN", "bad verifyingContract");
  }
  // The digest a wallet signs (eth_signTypedData_v4 / viem) is built from the DECLARED EIP712Domain type and every domain
  // key. Accept only the standard 4-field domain, so our digest is exactly what the wallet signs (DATA-FORMATS §11 rule 9).
  const domainKeys = Object.keys(d).filter((k) => d[k] !== undefined);
  if (domainKeys.some((k) => !STANDARD_DOMAIN_FIELDS.some((f) => f.name === k)) || domainKeys.length !== STANDARD_DOMAIN_FIELDS.length) {
    throw new TypedDataDecodeError("DOMAIN", `domain must have exactly ${STANDARD_DOMAIN_FIELDS.map((f) => f.name).join(", ")}`);
  }
  const typeNames = Object.keys(t.types ?? {});
  if (typeNames.some((n) => n !== "EIP712Domain" && n !== "TransferWithAuthorization")) {
    throw new TypedDataDecodeError("TYPES", "unexpected extra types");
  }
  const declaredDomain = t.types?.EIP712Domain;
  if (declaredDomain !== undefined && !sameFields(declaredDomain, STANDARD_DOMAIN_FIELDS)) {
    throw new TypedDataDecodeError("TYPES", "types.EIP712Domain is not the standard (name, version, chainId, verifyingContract)");
  }
  const declared = t.types?.TransferWithAuthorization;
  if (!sameFields(declared, TRANSFER_WITH_AUTHORIZATION_TYPES)) {
    throw new TypedDataDecodeError("TYPES", "types.TransferWithAuthorization is not the EIP-3009 struct");
  }
  const m = t.message;
  if (!m) throw new TypedDataDecodeError("MESSAGE", "message missing");
  const nonce = m.nonce;
  if (typeof nonce !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(nonce)) throw new TypedDataDecodeError("MESSAGE", "bad nonce");
  const domain = { name: d.name, version: d.version, chainId, verifyingContract: getAddress(d.verifyingContract) };
  const msg = {
    from: toAddr(m.from, "from"),
    to: toAddr(m.to, "to"),
    value: toUint(m.value, "value"),
    validAfter: toUint(m.validAfter, "validAfter"),
    validBefore: toUint(m.validBefore, "validBefore"),
    nonce: nonce.toLowerCase() as Hex,
  };
  const digest = hashTypedData({
    domain,
    types: { TransferWithAuthorization: TRANSFER_WITH_AUTHORIZATION_TYPES },
    primaryType: "TransferWithAuthorization",
    message: msg,
  });
  return { domain, ...msg, digest };
}

/** Builds a TransferWithAuthorization typed-data object (direct HSK rail, tests). chainId is a number. */
export function buildTransferWithAuthorization(p: {
  token: { address: Address; name: string; version: string; chainId: number };
  from: Address;
  to: Address;
  value: bigint;
  validAfter?: bigint;
  validBefore: bigint;
  nonce: Hex;
}) {
  return {
    domain: { name: p.token.name, version: p.token.version, chainId: p.token.chainId, verifyingContract: getAddress(p.token.address) },
    types: { TransferWithAuthorization: TRANSFER_WITH_AUTHORIZATION_TYPES },
    primaryType: "TransferWithAuthorization" as const,
    message: { from: p.from, to: p.to, value: p.value, validAfter: p.validAfter ?? 0n, validBefore: p.validBefore, nonce: p.nonce },
  };
}

// ------------------------------------------------------------------ EIP-3009 CancelAuthorization
export const CANCEL_AUTHORIZATION_TYPES = [
  { name: "authorizer", type: "address" },
  { name: "nonce", type: "bytes32" },
] as const;

export interface DecodedCancelAuthorization {
  domain: { name: string; version: string; chainId: number; verifyingContract: Address };
  authorizer: Address;
  nonce: Hex;
  digest: Hex;
}

/** Strict decoder for an EIP-3009 `CancelAuthorization` typed-data object (same domain rules as the transfer decoder). */
export function decodeCancelAuthorization(typed: unknown): DecodedCancelAuthorization {
  if (!typed || typeof typed !== "object") throw new TypedDataDecodeError("PRIMARY_TYPE", "typed data is not an object");
  const t = typed as { primaryType?: unknown; domain?: Record<string, unknown>; types?: Record<string, unknown>; message?: Record<string, unknown> };
  if (t.primaryType !== "CancelAuthorization") {
    throw new TypedDataDecodeError("PRIMARY_TYPE", `primaryType must be CancelAuthorization, got ${String(t.primaryType)}`);
  }
  const d = t.domain;
  if (!d || typeof d.name !== "string" || typeof d.version !== "string") throw new TypedDataDecodeError("DOMAIN", "domain name/version missing");
  const chainId = normalizeChainId(d.chainId);
  if (typeof d.verifyingContract !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(d.verifyingContract)) throw new TypedDataDecodeError("DOMAIN", "bad verifyingContract");
  const domainKeys = Object.keys(d).filter((k) => d[k] !== undefined);
  if (domainKeys.some((k) => !STANDARD_DOMAIN_FIELDS.some((f) => f.name === k)) || domainKeys.length !== STANDARD_DOMAIN_FIELDS.length) {
    throw new TypedDataDecodeError("DOMAIN", "domain must have exactly name, version, chainId, verifyingContract");
  }
  const typeNames = Object.keys(t.types ?? {});
  if (typeNames.some((n) => n !== "EIP712Domain" && n !== "CancelAuthorization")) throw new TypedDataDecodeError("TYPES", "unexpected extra types");
  if (t.types?.EIP712Domain !== undefined && !sameFields(t.types.EIP712Domain, STANDARD_DOMAIN_FIELDS)) {
    throw new TypedDataDecodeError("TYPES", "types.EIP712Domain is not standard");
  }
  if (!sameFields(t.types?.CancelAuthorization, CANCEL_AUTHORIZATION_TYPES)) throw new TypedDataDecodeError("TYPES", "types.CancelAuthorization is not the EIP-3009 struct");
  const m = t.message;
  if (!m) throw new TypedDataDecodeError("MESSAGE", "message missing");
  if (typeof m.nonce !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(m.nonce)) throw new TypedDataDecodeError("MESSAGE", "bad nonce");
  const domain = { name: d.name, version: d.version, chainId, verifyingContract: getAddress(d.verifyingContract) };
  const authorizer = toAddr(m.authorizer, "authorizer");
  const nonce = m.nonce.toLowerCase() as Hex;
  const digest = hashTypedData({ domain, types: { CancelAuthorization: CANCEL_AUTHORIZATION_TYPES }, primaryType: "CancelAuthorization", message: { authorizer, nonce } });
  return { domain, authorizer, nonce, digest };
}

export function buildCancelAuthorization(p: { token: { address: Address; name: string; version: string; chainId: number }; authorizer: Address; nonce: Hex }) {
  return {
    domain: { name: p.token.name, version: p.token.version, chainId: p.token.chainId, verifyingContract: getAddress(p.token.address) },
    types: { CancelAuthorization: CANCEL_AUTHORIZATION_TYPES },
    primaryType: "CancelAuthorization" as const,
    message: { authorizer: p.authorizer, nonce: p.nonce },
  };
}

/** Domain of an EIP-3009 typed-data object as a TokenConfig-like record (used to build cancels for HSP authorizations). */
export function tokenOfTypedData(decoded: { domain: { name: string; version: string; chainId: number; verifyingContract: Address } }) {
  return { address: decoded.domain.verifyingContract, name: decoded.domain.name, version: decoded.domain.version, chainId: decoded.domain.chainId };
}

export type { TypedDataDomain };
