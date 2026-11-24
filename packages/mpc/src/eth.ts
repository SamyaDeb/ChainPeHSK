/** Joint public key → address, and DKLs (R, S) → 65-byte EOA signature (ported from spikes/mpc/src/lib/eth.ts). */
import { secp256k1 } from "@noble/curves/secp256k1";
import { bytesToHex, hexToBigInt, recoverAddress, serializeSignature, type Address, type Hex } from "viem";
import { publicKeyToAddress } from "viem/accounts";

/** DKLs Keyshare.publicKey is a 33-byte COMPRESSED SEC1 point. */
export function addressFromCompressed(pk: Uint8Array): Address {
  const uncompressed = secp256k1.ProjectivePoint.fromHex(pk).toRawBytes(false);
  return publicKeyToAddress(bytesToHex(uncompressed));
}

const N = secp256k1.CURVE.n;
const HALF_N = N >> 1n;

/**
 * `combine()` returns only [R, S]; there is no recovery id. We normalise s to low-s (EIP-2; FiatToken/OZ reject high-s;
 * flipping s flips the parity) and find v ∈ {27, 28} by recovering against the known MPC address.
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
    if (who.toLowerCase() === expected.toLowerCase()) return { signature: sig, v: Number(v), highS };
  }
  throw new Error("neither v=27 nor v=28 recovers the MPC address");
}
