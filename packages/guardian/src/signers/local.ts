/**
 * `local` backend: one private key (PAYER_PRIVATE_KEY). DETECTION ONLY — nothing stops this key from signing an
 * unreserved transfer; the rogue alarm (ledger) is the control. Used for the single-key rogue demo and as fallback.
 */
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import type { PayerSigner } from "./types.js";
import { assertRecovers, viemTyped } from "./verify.js";

export function localSigner(privateKey: Hex): PayerSigner {
  const account = privateKeyToAccount(privateKey);
  const sign = async (typed: unknown) => {
    const v = viemTyped(typed);
    if (v.signer !== account.address) throw new Error(`typed data is for ${v.signer}, local signer is ${account.address}`);
    const sig = await account.signTypedData(v.typed as unknown as Parameters<typeof account.signTypedData>[0]);
    await assertRecovers(typed, sig, account.address);
    return sig;
  };
  return { kind: "local", address: account.address, prevention: false, signTransfer: sign, signCancel: sign, close: async () => undefined };
}
