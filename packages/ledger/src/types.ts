/**
 * Ledger records (Phase 4, ADR-011). Everything here is derived from chain data plus the HSP status snapshot store —
 * never from mock internals. Phase 5's Accountability Card (DATA-FORMATS §12) and audit export (§13) are pure functions
 * over these records (see card.ts / export.ts).
 *
 * Browser-safe: types only.
 */
import type { Address, Hex } from "viem";

export type NetworkName = "rehearsal" | "testnet" | "mainnet";

/** Public-safe network description (no keys, no tokens, public RPC URLs only). Shipped with the static /proof build. */
export interface LedgerNetwork {
  schema: 1;
  name: NetworkName;
  /** the honest label shown for this network's rows, e.g. "local rehearsal", "HSK testnet", "HSK mainnet" */
  label: string;
  hsk: {
    chainId: number;
    rpcs: string[];
    /** explorer base URL, or null for local rehearsal chains */
    explorer: string | null;
    identity: Address;
    reputation: Address;
    mandates: Address;
    receipts: Address;
    /** deploy block of the registries (scans start here) */
    fromBlock: string;
    /** Bridged USDC used by the direct rail (rail 1) on this HSK chain */
    directToken?: Address;
  };
  paymentChains: {
    chainId: number;
    name: string;
    rpcs: string[];
    explorer: string | null;
    token: Address;
    /** eth_getLogs range cap (measured: 84532 = 200) */
    maxRange: number;
  }[];
  /** Guardian HSK writer addresses we operate: only mandates guarded by them define the watched payer set */
  guardians: Address[];
  /** ADR-012 D4: principals we serve (like co-signer rule 11). When set, only mandates guarded by our Guardian AND signed by
   *  one of these count (rows, watched payers, reservations) — anyone can register a mandate that NAMES our Guardian. */
  principals?: Address[];
  /** payer wallets we operate, with their signer mode (labels only; reconcile uses the mandate set) */
  payers: { address: Address; mode: "mpc" | "local" | "okx"; /** ADR-019 b-3: e.g. "okx (mock — no API key)" — shown wherever the mode is */ label?: string }[];
  /** hsp-mock relayer addresses: a payment tx sent by one of these is HSP MOCK, whatever any snapshot says (ADR-011 D7) */
  mockRelayers: Address[];
  /** our own seller agentIds (anything else registered is an "outside seller") */
  ourSellerAgentIds: string[];
  /** Phase 6: every role address we operate (public addresses only) — an open-registry seller with one of these wallets is
   *  never an "outside seller" */
  ourAddresses?: Address[];
  /** Phase 5 (ADR-014 D1): the co-signer's honest scope, shown on every Card (e.g. testnet: "local separate process — not 2-of-2 security") */
  cosignerScope?: string;
  /** public co-signer refusal feed (optional; absent on a static build without a co-signer) */
  cosignerRefusalsUrl?: string;
  /** optional ops alarm long-poll (never required by /proof) */
  alarmUrl?: string;
  generatedAt: string;
}

export interface MandateRecord {
  mandateId: Hex;
  principal: Address;
  agentKey: Address;
  guardian: Address;
  payer: Address;
  paymentChainId: number;
  token: Address;
  budget: bigint;
  registerTx: Hex;
  revoked: boolean;
  revokeTx?: Hex;
  terms?: { maxPerPayment: bigint; approvalThreshold: bigint; allowedPayeeAgentIds: bigint[]; minReputation: number; validAfter: bigint; validUntil: bigint; maxPayments: number };
}

export type ReservationStatus = "Reserved" | "Settled" | "Released";

export interface ReservationIndexRecord {
  reservationKey: Hex;
  mandateId: Hex;
  checkoutHash: Hex;
  payeeAgentId: bigint;
  payTo: Address;
  amount: bigint;
  authNonce: Hex;
  validBefore: bigint;
  cartHash: Hex;
  status: ReservationStatus;
  reserveTx: Hex;
  reserveBlock: bigint;
  paymentTxHash?: Hex;
  settleTx?: Hex;
  cancelTxHash?: Hex;
  releaseTx?: Hex;
}

export interface AnchorRecord {
  receiptHash: Hex;
  reservationKey: Hex;
  paymentRequestIdHash: Hex;
  mandateId: Hex;
  checkoutHash: Hex;
  paymentTxHash: Hex;
  rail: 0 | 1;
  acknowledged: boolean;
  anchorTx: Hex;
  anchorBlock: bigint;
  disputed: boolean;
  disputeTx?: Hex;
  reasonHash?: Hex;
}

/** HSP status snapshot (one per HSP tool result), written by the adapter hook — same shape for mock and live (§3.1). */
export interface HspSnapshotRecord {
  v: 1;
  at: string;
  mode: "mock" | "live";
  /** the mock's `io.chainpe/mock` marker, kept only as a cross-check (a live client refuses it) */
  mockMarker?: boolean;
  tool: string;
  ok: boolean;
  checkoutHash?: string;
  paymentRequestId?: string;
  flowId?: string;
  status?: string;
  attributionVerified?: boolean;
  txHash?: string;
  network?: string;
  cartHash?: string;
  paymentHash?: string;
  /** sha256 (hex) of the canonical JSON of the raw response, tokens stripped */
  responseSha256: string;
  /** the raw response (tokens stripped), for audit; may be omitted in the public snapshot */
  response?: unknown;
}

/** Per HSP payment: what the snapshot store says (downgrade-only input to labels). */
export interface HspSummary {
  paymentRequestId: string;
  flowId?: string;
  /** "mock" if ANY record for this payment is mock (or carries the mock marker) */
  mode: "mock" | "live";
  status?: string;
  attributionVerified?: boolean;
  txHash?: string;
  network?: string;
  cartHash?: string;
  paymentHash?: string;
  lastAt: string;
  records: number;
  lastResponseSha256: string;
}

export type CountsAs = "hsp-live" | "hsp-mock" | "direct" | "rehearsal" | "none";

/** One /proof row (per settled reservation; enriched by the anchor and the HSP summary). */
export interface PaymentRow {
  network: NetworkName;
  reservationKey: Hex;
  mandateId: Hex;
  checkoutHash: Hex;
  rail: "hsp" | "direct-hsk";
  sellerAgentId: string;
  sellerName?: string;
  payer: Address;
  payTo: Address;
  amount: string;
  paymentChainId: number;
  paymentTxHash: Hex;
  reserveTx: Hex;
  settleTx?: Hex;
  anchorTx?: Hex;
  receiptHash?: Hex;
  acknowledged?: boolean;
  disputed?: boolean;
  /** time of the reserve block (unix seconds) when known */
  time?: number;
  hsp?: HspSummary;
  /** who sent the payment tx (D7: a mock relayer ⇒ HSP mock) */
  paymentTxFrom?: Address;
  signerMode?: "mpc" | "local" | "okx" | "unknown";
  /** ADR-019 b-3: the payer's label from the network config (e.g. "okx (mock — no API key) · detection only") */
  signerLabel?: string;
  label: string;
  countsAs: CountsAs;
  /** true only once this row's 5 verification steps passed in THIS process / browser session */
  verified?: boolean;
}

export interface Evidence {
  chainId: number;
  tx: Hex;
  what: string;
}

export interface CosignerRefusal {
  at: string;
  sessionId: string;
  kind: string;
  rule: string;
  from?: string;
  to?: string;
  value?: string;
  nonce?: string;
  chainId?: number | string;
  detail?: string;
}

export interface AttackEvidence {
  id: "A1" | "A2" | "A3" | "A4" | "A5" | "ROGUE_A" | "ROGUE_B";
  at: string;
  network: NetworkName;
  title: string;
  tried: string;
  stoppedBy: string;
  passed: boolean;
  evidence: { kind: "refusal" | "reverted-tx" | "verify-step" | "score" | "alarm" | "tx"; text: string; chainId?: number; tx?: Hex }[];
  mock: boolean;
}
