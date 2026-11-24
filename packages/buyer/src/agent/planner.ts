/**
 * Planner (ported from the AVAX repo's packages/chainpe-agent/src/planner.ts): cheapest seller that passes the minimum
 * payment-backed reputation. Pure and deterministic — the DEFAULT planner (tests + e2e). The LLM planner (llm.ts) is
 * optional behind BUYER_PLANNER=llm and only ever chooses among these same candidates (it never sees keys/addresses).
 */
import type { SellerCandidate } from "../discovery.js";

export type RefusalReason = "below_min_reputation" | "no_backed_reviews" | "settlement_not_allowed" | "payee_not_allowed";

export interface Plan {
  recommended?: SellerCandidate;
  eligible: SellerCandidate[];
  refused: { seller: SellerCandidate; reason: RefusalReason }[];
}

export function planCheapestEligible(candidates: SellerCandidate[], p: { minReputation: number; minBackedReviews?: number; settlements?: ("hsp" | "direct-hsk")[]; allowedPayeeAgentIds?: bigint[] }): Plan {
  const eligible: SellerCandidate[] = [];
  const refused: Plan["refused"] = [];
  for (const c of candidates) {
    let reason: RefusalReason | undefined;
    if (p.allowedPayeeAgentIds && !p.allowedPayeeAgentIds.includes(c.agentId)) reason = "payee_not_allowed";
    else if (p.settlements && !p.settlements.includes(c.settlement)) reason = "settlement_not_allowed";
    else if (p.minReputation > 0 && c.reputation.backed < (p.minBackedReviews ?? 1)) reason = "no_backed_reviews";
    else if (p.minReputation > 0 && (c.reputation.score ?? 0) < p.minReputation) reason = "below_min_reputation";
    if (reason) refused.push({ seller: c, reason });
    else eligible.push(c);
  }
  eligible.sort((a, b) => Number(a.priceUsd) - Number(b.priceUsd) || (b.reputation.score ?? -1) - (a.reputation.score ?? -1) || Number(a.agentId - b.agentId));
  return { ...(eligible[0] ? { recommended: eligible[0] } : {}), eligible, refused };
}

export interface Planner {
  readonly kind: "offline" | "llm";
  choose(task: string, plan: Plan): Promise<SellerCandidate | undefined>;
}

/** Deterministic offline planner: the cheapest eligible seller. */
export const offlinePlanner: Planner = { kind: "offline", choose: async (_task, plan) => plan.recommended };
