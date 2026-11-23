// EIP-712 normalization, joint-pubkey -> address, and (r,s) -> 65-byte signature assembly.
import { secp256k1 } from "@noble/curves/secp256k1";
import {
  bytesToHex, getAddress, hashTypedData, hexToBigInt, isAddress, isHex, recoverAddress,
  serializeSignature, type Address, type Hex,
} from "viem";
import { publicKeyToAddress } from "viem/accounts";

/** Wire shape as returned by HSP prepare_payment `eip712` (JSON: chainId hex string, uints as decimal strings). */
export type WireTypedData = {
  types: Record<string, { name: string; type: string }[]>;
  primaryType: string;
  domain: { name: string; version: string; chainId: string | number; verifyingContract: string };
  message: { from: string; to: string; value: string; validAfter: string; validBefore: string; nonce: string };
};

export const TWA_TYPES = {
  EIP712Domain: [
    { name: "name", type: "string" },
    { name: "version", type: "string" },
    { name: "chainId", type: "uint256" },
    { name: "verifyingContract", type: "address" },
  ],
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

/** "0x14a34" | "84532" | 84532 -> 84532. Throws on anything else. */
export function parseChainId(c: unknown): number {
  let n: number;
  if (typeof c === "number") n = c;
  else if (typeof c === "string" && /^0x[0-9a-fA-F]+$/.test(c)) n = parseInt(c, 16);
  else if (typeof c === "string" && /^[0-9]+$/.test(c)) n = parseInt(c, 10);
  else throw new Error(`bad chainId ${String(c)}`);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`bad chainId ${String(c)}`);
  return n;
}

const MAX_UINT256 = (1n << 256n) - 1n;
function uint(x: unknown): bigint {
  let v: bigint;
  if (typeof x === "bigint") v = x;
  else if (typeof x === "number" && Number.isSafeInteger(x) && x >= 0) v = BigInt(x);
  else if (typeof x === "string" && /^(0x[0-9a-fA-F]{1,64}|[0-9]{1,78})$/.test(x)) v = BigInt(x);
  else throw new Error(`bad uint ${String(x)}`);
  if (v < 0n || v > MAX_UINT256) throw new Error(`uint out of range ${String(x)}`);
  return v;
}

/** Normalize the wire typed data into a viem-hashable object (chainId bigint, uints bigint, checksummed addresses). */
export function normalizeTypedData(td: WireTypedData) {
  const d = td.domain;
  if (!isAddress(d.verifyingContract, { strict: false })) throw new Error("bad verifyingContract");
  const m = td.message;
  if (!isAddress(m.from, { strict: false }) || !isAddress(m.to, { strict: false })) throw new Error("bad address");
  if (!isHex(m.nonce) || m.nonce.length !== 66) throw new Error("bad nonce");
  // Types are pinned to the canonical EIP-3009 definition (the co-signer never trusts caller-supplied types).
  const sameTypes = JSON.stringify(td.types.TransferWithAuthorization) === JSON.stringify(TWA_TYPES.TransferWithAuthorization);
  if (!sameTypes) throw new Error("unexpected TransferWithAuthorization type definition");
  return {
    types: TWA_TYPES,
    primaryType: "TransferWithAuthorization" as const,
    domain: { name: d.name, version: d.version, chainId: BigInt(parseChainId(d.chainId)), verifyingContract: getAddress(d.verifyingContract) },
    message: {
      from: getAddress(m.from), to: getAddress(m.to), value: uint(m.value), validAfter: uint(m.validAfter),
      validBefore: uint(m.validBefore), nonce: m.nonce as Hex,
    },
  };
}

export function digestOf(td: WireTypedData): Hex {
  return hashTypedData(normalizeTypedData(td));
}

/** DKLs Keyshare.publicKey is a 33-byte COMPRESSED SEC1 point. */
export function addressFromCompressed(pk: Uint8Array): Address {
  const uncompressed = secp256k1.ProjectivePoint.fromHex(pk).toRawBytes(false);
  return publicKeyToAddress(bytesToHex(uncompressed));
}

const N = secp256k1.CURVE.n;
const HALF_N = N >> 1n;

/**
 * DKLs `combine()` returns only [R, S]; no recovery id. We:
 *  1. normalize s to low-s (EIP-2; OZ ECDSA.recover rejects high-s). Flipping s flips the recovery parity.
 *  2. find v in {27, 28} by recovering against the known MPC address (that implicitly handles the flip).
 */
export async function assembleSignature(R: Uint8Array, S: Uint8Array, digest: Hex, expected: Address) {
  const r = hexToBigInt(bytesToHex(R));
  let s = hexToBigInt(bytesToHex(S));
  if (r === 0n || r >= N || s === 0n || s >= N) throw new Error("signature scalar out of range");
  const highS = s > HALF_N;
  if (highS) s = N - s;
  for (const v of [27n, 28n]) {
    const sig = serializeSignature({ r: `0x${r.toString(16).padStart(64, "0")}`, s: `0x${s.toString(16).padStart(64, "0")}`, v });
    const who = await recoverAddress({ hash: digest, signature: sig });
    if (who.toLowerCase() === expected.toLowerCase()) return { signature: sig, v: Number(v), highS, r, s };
  }
  throw new Error("neither v=27 nor v=28 recovers the MPC address");
}
