# ADR-031: the lean tier's Guardian HSK writer runs on 12.26 HSK

- **Status:** accepted (2026-11-30, owner request: "make the Guardian writer work under 12.27 HSK").
- **Scope:** budget arithmetic and one preflight floor. **No unit is dropped**, no contract change, no payment-policy
  change (the fee cap, mandate rules, co-signer rules, LiveGuard cap and the 50 HSK session cap are unchanged).

## Context
- ADR-027 / ADR-030 funded the writer `0xE488…2bDF` with **12.88 HSK** on 177 (×1.15 headroom).
- During the mainnet deploy the owner moved **0.6 HSK writer → deployer** to finish the third seller's registration.
  The writer now holds **12.2695 HSK**, so the lean preflight marked it NO-GO.

## Numbers (measured gas, `ops/phase7/gas-table.json`, × the 500 gwei base-fee floor)
| | HSK |
|---|---|
| Batch spend on the writer (8 direct · 9 HSP · refusals · A2 · 3 public `/try`) | 10.723 |
| The separate OKX payment (one HSP unit, ADR-030) | 0.468 |
| **Expected writer spend** | **11.191** |
| Writer balance | 12.2695 |
| **Real margin** | **≈ 1.08 ≈ 2 failed HSP payments** |

## Decision
- `tiers.lean.headroom.guardianHskWriter = 1.09` (new optional per-role key; `all` stays ×1.15, the deployer ×1.02).
  10.723 × 1.09 + 0.468 = 12.156 ≤ 12.26.
- `MAINNET_FLOORS.lean.guardianHskWriter`: 12.88 → **12.26** (just under the balance, so preflight is GO).
- The lean funding sheet total becomes 0.20 + 7.94 + 12.26 + 2.18 + 0.77 = **23.35 HSK**.
- The batch's tier cap (`totalWithHeadroom`) shrinks with it, so the batch still cannot spend past the funding.

## Consequences
- About 2 failed HSP units can be absorbed instead of about 3–4. If the batch runs low it halts cleanly and resumes from
  its journal after a top-up (time, not evidence).
- A base fee above 500 gwei raises every unit's cost proportionally; the batch's fee guard halts above 2× / 1000 gwei.

## Code
`scripts/lib/evidence-plan.ts` (`Headroom.guardianHskWriter?`, `headroomFor()`, validation 1…3), `ops/phase7/evidence-plan.json`,
`scripts/lib/profile.ts`, `scripts/evidence-batch.ts` (prints the writer multiplier), `scripts/test/evidence-plan.test.ts`
(sum 23.35; a new test: the floor ≤ the balance and the margin ≥ 2 HSP units).
