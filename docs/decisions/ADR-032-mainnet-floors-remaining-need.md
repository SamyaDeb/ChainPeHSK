# ADR-032: on mainnet, a role's HSK floor is what the plan still needs

- **Status:** accepted (2026-12-01, owner: "Option 2: fix + ADR").
- **Scope:** one preflight readiness rule on HSK mainnet. No contract change, no payment-policy change (the fee cap,
  mandate rules, co-signer rules, LiveGuard cap and the 50 HSK session cap are unchanged). Testnet and rehearsal are
  unchanged.

## Context
- ADR-019 / ADR-027: on mainnet the preflight HSK floors (`MAINNET_FLOORS`) equal the tier's **whole** batch budget. They
  were sized for "can this role pay for the entire batch?", checked once before the first unit.
- But every script unit (`e2e/lib/testnet.ts` `setup(["hspE2e"])`) re-runs preflight. On Dec 1 unit **a1** spent its
  planned 0.144 HSK from the principal (2.18 → 2.036). **a3** then refused itself (`preflight is not green for hspE2e`,
  0 txs), and so would every later script unit. The writer has 0.0095 HSK above its 12.26 floor, so its first HSP payment
  would block every remaining script unit too.
- The guard was working as written, but what it checked was wrong after the first unit: it counted money already spent on
  planned work as missing.

## Decision
- On mainnet, before the role checks, preflight lowers each HSK floor by the **planned** cost of the work the batch
  journal (`.data/mainnet/evidence-batch.jsonl`) records as `done` for this tier and profile:
  `floor' = max(0, MAINNET_FLOORS[tier][role] − doneBudget[role])`
  (`scripts/lib/evidence-plan.ts` `doneBudget` / `remainingFloor`, `scripts/preflight.ts` `mainnetRemainingFloors`).
- `doneBudget` = Σ over done units (latest row per unit) of the gas table's measured gas × the 500 gwei floor base fee ×
  the tier's headroom (lean ×1.15, the writer ×1.09 per ADR-031, the deployer ×1.02), plus `mandate:<id>` setup rows,
  plus hand-journalled `setup:<key>` rows for one-off setup done outside the batch (the `/try` sandbox mandate). A
  `setup:` row has no `proves` and no receipt, so it counts no evidence.

## Why the planned cost and not the actual spend
`balance ≥ floor − actualSpent` is the same as `startBalance ≥ floor`: once true it stays true for ever, so the guard
would never fire again. Subtracting the **planned** cost of **finished** work keeps it working:
- a role that spends more than planned (a gas spike, a failed unit's gas, spend outside the journal such as the VPS
  `/try` runs) still falls below its floor and refuses;
- failed, skipped and retried units subtract nothing;
- the floor never goes above the frozen value and never below 0.

## Dec 1 numbers (real journal: a1 done, a3 failed)
| Role | Frozen lean floor | Done (planned) | New floor | Balance |
|---|---|---|---|---|
| principal | 2.18 | 0.1655 (a1: 287 882 gas × 500 gwei × 1.15) | **2.0145** | 2.0360 → GO |
| guardianHskWriter | 12.26 | 0 | 12.26 | 12.2695 |
| agent | 0.77 | 0 | 0.77 | 0.77 |
| deployer | 7.94 | 0 | 7.94 | 0.738 (only `deploy` readiness uses it; no redeploy is planned) |

## Not covered
- The separate OKX mandate and payment (ADR-030) are not journal rows. They are subtracted only if a `setup:` row or a
  journal row records them; otherwise their spend counts against the margin, which errs on the safe side.
- The batch's own tier spend cap (the Mac's spend ledger) is unchanged and still misses the VPS writer's gas
  (docs/evidence/mainnet-evidence.md, "Known limit").

## Tests
`scripts/test/evidence-plan.test.ts`, "ADR-032": the real a1 case is GO again; a principal that spent 3× its plan is still
NO-GO; failed, skipped, other-tier and other-profile rows subtract nothing; a retried unit counts once; the mandate and
writer headroom maths; a `setup:` row counts no evidence; `remainingFloor` bounds.
