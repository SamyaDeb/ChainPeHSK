/**
 * Honest labels (PRD §4.4, Phase 4 §2 "Honesty labels", ADR-011 D7). PURE and DOWNGRADE-ONLY: nothing in a snapshot or a
 * Guardian record can promote a row; missing or contradictory evidence always yields the weaker label.
 *   network "rehearsal"       → "local rehearsal" (never counted as an HSP payment, whatever else is true)
 *   rail direct-hsk           → "direct HSK rail (not HSP)"
 *   rail hsp, all of:
 *     snapshot summary mode "live" (no mock record, no mock marker),
 *     payment tx NOT sent by a known hsp-mock relayer (testnet mocks settle REAL transfers — ADR-011 override),
 *     HSP status payment-safe / payment-finalized and anchored hspStatus ∈ {6, 7},
 *     the anchored cartHash / paymentHash equal the snapshot's,
 *     the row verified (5 steps) in this session                         → "HSP" (counts as an HSP payment)
 *   rail hsp otherwise: "HSP mock" if any mock evidence, else "HSP (unverified)" — never counted.
 */
import { getAddress, type Address, type Hex } from "viem";
import type { CountsAs, HspSummary, NetworkName } from "./types.js";

export const LABEL = {
  rehearsal: "local rehearsal",
  direct: "direct HSK rail (not HSP)",
  hspLive: "HSP",
  hspMock: "HSP mock",
  hspUnverified: "HSP (unverified)",
} as const;

export interface LabelInput {
  network: NetworkName;
  rail: "hsp" | "direct-hsk";
  hsp?: HspSummary;
  paymentTxFrom?: Address;
  mockRelayers: Address[];
  anchored?: { hspStatus: number; cartHash: Hex; paymentHash: Hex };
  verified: boolean;
}

const norm = (h?: string) => (h ? h.replace(/^0x/, "").toLowerCase() : undefined);

export function labelOf(i: LabelInput): { label: string; countsAs: CountsAs; mockReasons: string[] } {
  if (i.network === "rehearsal") return { label: `${LABEL.rehearsal}${i.rail === "direct-hsk" ? ` · ${LABEL.direct}` : i.hsp?.mode === "live" ? "" : ` · ${LABEL.hspMock}`}`, countsAs: "rehearsal", mockReasons: ["local rehearsal chain"] };
  if (i.rail === "direct-hsk") return { label: LABEL.direct, countsAs: "direct", mockReasons: [] };
  const mock: string[] = [];
  if (i.hsp?.mode === "mock") mock.push("HSP status snapshots are from the HSP mock");
  if (i.paymentTxFrom && i.mockRelayers.some((m) => getAddress(m) === getAddress(i.paymentTxFrom!))) mock.push("payment tx sent by the hsp-mock relayer");
  if (mock.length) return { label: LABEL.hspMock, countsAs: "hsp-mock", mockReasons: mock };
  const safe = i.hsp?.status === "payment-safe" || i.hsp?.status === "payment-finalized";
  const anchoredSafe = i.anchored && (i.anchored.hspStatus === 6 || i.anchored.hspStatus === 7);
  const hashesMatch = !!i.anchored && !!i.hsp && norm(i.hsp.cartHash) === norm(i.anchored.cartHash) && (i.hsp.paymentHash === undefined || norm(i.hsp.paymentHash) === norm(i.anchored.paymentHash));
  const live = i.hsp?.mode === "live" && !!i.paymentTxFrom && safe && anchoredSafe && hashesMatch && i.verified;
  return live ? { label: LABEL.hspLive, countsAs: "hsp-live", mockReasons: [] } : { label: LABEL.hspUnverified, countsAs: "none", mockReasons: [] };
}
