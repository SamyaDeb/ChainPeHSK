import { recoverTypedDataAddress, isAddressEqual, type Address, type Hex } from "viem";
import { decodeCancelAuthorization, decodeTransferWithAuthorization, CANCEL_AUTHORIZATION_TYPES, TRANSFER_WITH_AUTHORIZATION_TYPES } from "@chainpe/core";

/** viem-shaped typed data from a decoded transfer or cancel (numeric chainId, bigint uints). */
export function viemTyped(typed: unknown) {
  const t = typed as { primaryType?: string };
  if (t?.primaryType === "CancelAuthorization") {
    const d = decodeCancelAuthorization(typed);
    return { digest: d.digest, signer: d.authorizer, typed: { domain: d.domain, types: { CancelAuthorization: CANCEL_AUTHORIZATION_TYPES }, primaryType: "CancelAuthorization" as const, message: { authorizer: d.authorizer, nonce: d.nonce } } };
  }
  const d = decodeTransferWithAuthorization(typed);
  return {
    digest: d.digest,
    signer: d.from,
    typed: {
      domain: d.domain, types: { TransferWithAuthorization: TRANSFER_WITH_AUTHORIZATION_TYPES }, primaryType: "TransferWithAuthorization" as const,
      message: { from: d.from, to: d.to, value: d.value, validAfter: d.validAfter, validBefore: d.validBefore, nonce: d.nonce },
    },
  };
}

/** Every backend verifies its own output before returning it (ADR-001 sign() flow step 6). */
export async function assertRecovers(typed: unknown, signature: Hex, expected: Address): Promise<void> {
  const v = viemTyped(typed);
  const who = await recoverTypedDataAddress({ ...v.typed, signature } as unknown as Parameters<typeof recoverTypedDataAddress>[0]);
  if (!isAddressEqual(who, expected)) throw new Error(`signature recovers to ${who}, expected ${expected}`);
}
