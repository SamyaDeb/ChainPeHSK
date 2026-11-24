/** Signer backends (ARCHITECTURE §2): mpc (Prevention mode), local (single key, detection only), okx (P1 stub). */
import type { Address, Hex } from "viem";

export type SignerKind = "mpc" | "local" | "okx";

export interface SignContext {
  /** reserve tx on HSK — the co-signer waits for ≥ 1 confirmation of it before reading the reservation. */
  reserveTxHash: Hex;
  reservationKey: Hex;
}

/** Refusal by the co-signer (rule code from DATA-FORMATS §11). No signature exists. */
export class CosignRefusedError extends Error {
  constructor(
    public readonly rule: string,
    public readonly refusal: Record<string, unknown>,
  ) {
    super(`co-signer refused: ${rule}`);
    this.name = "CosignRefusedError";
  }
}

export class SignerNotConfiguredError extends Error {
  readonly code = "NOT_CONFIGURED";
  constructor(kind: string) {
    super(`signer backend ${kind} is not configured`);
    this.name = "SignerNotConfiguredError";
  }
}

export interface PayerSigner {
  readonly kind: SignerKind;
  readonly address: Address;
  /** Prevention mode = the payer key cannot sign without an independent party (only `mpc`). */
  readonly prevention: boolean;
  /** Signs an EIP-3009 TransferWithAuthorization typed-data object exactly as given (HSP `eip712` or Guardian-built). */
  signTransfer(typedData: unknown, ctx: SignContext): Promise<Hex>;
  /** Signs an EIP-3009 CancelAuthorization (release path, lifecycle rule 2 / 5b). */
  signCancel(typedData: unknown, ctx: SignContext): Promise<Hex>;
  close(): Promise<void>;
}
