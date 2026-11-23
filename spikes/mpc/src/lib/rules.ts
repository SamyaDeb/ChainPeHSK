// Co-signer rule gate stub — DATA-FORMATS §11 rules 1, 2, 5, 8, 9.
// Rules 3/4/7 (on-chain MandateRegistry reads) are stubbed by an in-memory reservation map; rule 6 (chain/token vs the
// mandate) is NOT implemented here — Phase 2 must add it with the real reservationOf() read (ADR-001).
import { readFileSync, existsSync, openSync, writeSync, fsyncSync, closeSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { getAddress, type Address } from "viem";
import { normalizeTypedData, digestOf, parseChainId, type WireTypedData } from "./eth.js";

export type Reservation = { payTo: Address; amount: bigint; validBefore: bigint; status: "Reserved" | "Settled" | "Released" };

// §11 enum + two codes this spike had to add (rules 1 and 2 have no code in §11 today).
export type RefusalRule =
  | "MALFORMED" | "NOT_MY_KEY" // proposed additions
  | "NO_RESERVATION" | "STATUS" | "PAYTO" | "AMOUNT" | "VALIDITY" | "CHAIN_TOKEN" | "REVOKED" | "REPLAY" | "DIGEST";

export type Refusal = {
  at: string; sessionId: string; rule: RefusalRule; from: string | null; to: string | null; value: string | null;
  nonce: string | null; chainId: number | null; detail?: string;
};

/** Append-only (from, nonce) ledger, fsync'd before the final signing round is released. */
export class SignedSet {
  private set = new Set<string>();
  constructor(private file: string) {
    if (existsSync(file)) for (const l of readFileSync(file, "utf8").split("\n")) if (l.trim()) this.set.add(JSON.parse(l).k);
  }
  static key(from: string, nonce: string) {
    return `${from.toLowerCase()}:${nonce.toLowerCase()}`;
  }
  has(k: string) {
    return this.set.has(k);
  }
  /** Durable append; returns only after fsync. */
  record(k: string, sessionId: string) {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const fd = openSync(this.file, "a", 0o600);
    try {
      writeSync(fd, JSON.stringify({ k, sessionId, at: new Date().toISOString() }) + "\n");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    this.set.add(k);
  }
}

export type GateOk = { ok: true; digest: `0x${string}`; key: string };
export type GateResult = GateOk | { ok: false; refusal: Refusal };

export function checkRules(args: {
  sessionId: string;
  typedData: WireTypedData;
  claimedDigest: string;
  myAddress: Address;
  reservations: Map<string, Reservation>;
  signed: SignedSet;
  inFlight: Set<string>;
}): GateResult {
  const { sessionId, typedData: td } = args;
  const m = (td?.message ?? {}) as Partial<WireTypedData["message"]>;
  let chainId: number | null = null;
  try { chainId = parseChainId(td?.domain?.chainId); } catch {}
  const refuse = (rule: RefusalRule, detail?: string): GateResult => ({
    ok: false,
    refusal: {
      at: new Date().toISOString(), sessionId, rule, from: m.from ?? null, to: m.to ?? null,
      value: m.value ?? null, nonce: m.nonce ?? null, chainId, ...(detail ? { detail } : {}),
    },
  });

  // Rule 1: primaryType, domain chainId (hex or number) and verifyingContract parse.
  if (td?.primaryType !== "TransferWithAuthorization") return refuse("MALFORMED", "primaryType");
  if (typeof td?.domain?.name !== "string" || typeof td?.domain?.version !== "string") return refuse("MALFORMED", "domain name/version");
  let n: ReturnType<typeof normalizeTypedData>;
  let digest: `0x${string}`;
  try {
    n = normalizeTypedData(td);
    digest = digestOf(td); // computed here, before any rule that could pass on unhashable data
  } catch (e) {
    return refuse("MALFORMED", (e as Error).message);
  }

  // Rule 2: from == the MPC address this co-signer holds a share for.
  if (n.message.from !== getAddress(args.myAddress)) return refuse("NOT_MY_KEY");

  // Rules 3/4 (stub): reservationOf(from, nonce) from the in-memory map instead of HSK RPC.
  const r = args.reservations.get(SignedSet.key(n.message.from, n.message.nonce)); // keyed by (from, nonce)
  if (!r) return refuse("NO_RESERVATION");
  if (r.status !== "Reserved") return refuse("STATUS");

  // Rule 5: to == payTo; value <= amount; validBefore equal.
  if (n.message.to !== getAddress(r.payTo)) return refuse("PAYTO");
  if (n.message.value > r.amount) return refuse("AMOUNT", `value ${n.message.value} > reserved ${r.amount}`);
  if (n.message.validBefore !== r.validBefore) return refuse("VALIDITY");

  // Rule 8: not previously co-signed for (from, nonce) — persisted ledger + in-flight guard.
  const key = SignedSet.key(n.message.from, n.message.nonce);
  if (args.signed.has(key) || args.inFlight.has(key)) return refuse("REPLAY");

  // Rule 9: co-signer computes the digest itself (above); the guardian's claim must match or we refuse.
  if (typeof args.claimedDigest !== "string" || args.claimedDigest.toLowerCase() !== digest.toLowerCase())
    return refuse("DIGEST", "guardian-claimed digest != hashTypedData(typedData)");

  return { ok: true, digest, key };
}
