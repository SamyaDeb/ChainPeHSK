# ADR-036: trim the lean batch to the current balances (owner-dropped units)

- **Status:** accepted (2026-12-02, owner: "manage it under what it have currently", i.e. no top-up).
- **Scope:** the ADR-032 floor accounting plus 6 journal rows. No contract change and no payment-policy change. The fee
  cap, mandate rules, co-signer rules, the LiveGuard cap and the 50 HSK session cap are unchanged.

## Context
- After the OKX unit (S1-4) the HSK writer held 8.81 HSK on 177 against a lean floor of 11.24. That floor was budget 12.26
  minus 1.02 HSK of planned cost for units already done. About 1.5 HSK of earlier writer spend is in neither spend ledger.
- The VPS LiveGuard counter stood at 3/10. 3 slots stay reserved for the public judge `/try` runs, which leaves 4 live HSP
  payments for the batch.

## Decision
- A journal row `status: "skipped"`, `retry: false`, `dropped: "<why>"` marks a unit the owner dropped. `doneBudget`
  counts a dropped unit's PLANNED cost exactly like a done unit's (`scripts/lib/evidence-plan.ts`). The batch never runs
  it again, because non-retry skips are final.
- Dropped on 2026-12-02:

  | Unit | Why dropped |
  |---|---|
  | `hsp-base-kr` | kr-market-data already has a live HSP row (first-hsp) |
  | `hsp-sepolia-translate` | Eth Sepolia already has first-sepolia and the OKX payment |
  | `outside`, `mandate:m-outside` | no outside seller is bound |
  | `hsp-cancel` | the 30043 path is mock-only and HSP is live |
  | `refusals` | needs share A and the TLS client cert, so it only runs on the VPS |

- Kept: `hsp-base-sanctions`, `hsp-base-translate`, `hsp-approval`, `a2` (4 live HSP payments) and `a4` (no HSK).
- The direct-rail units are NOT dropped. They stay pending on USDC.e (ADR-033), and the writer keeps about 4.7 HSK for them.
- For this batch only, the Mac's 177 RPC order was swapped (official `mainnet.hsk.xyz` first: 5,000-block `getLogs`;
  dRPC's free plan caps at 100 blocks, which made each buyer discovery scan take about 10 minutes).

## Consequences
- The writer floor drops 11.24 → 8.36 and the principal floor 1.27 → 0.92, so preflight `hspE2e` is GO.
- The report counts fewer HSP rows than the lean plan (below ROADMAP §4 volume). Every category that runs stays verified
  5/5. A dropped unit is never reported as done.
- Rollback: delete the `dropped` rows from `.data/mainnet/evidence-batch.jsonl`. A backup was taken before the change:
  `evidence-batch.jsonl.bak-pre-adr036`.
