# ADR-033: direct-rail evidence comes from testnet; mainnet waits for USDC.e (plus ADR-032's lean-only floors)

- **Status:** accepted (2026-12-01, owner, Phase B step 1). Owner choices in chat: keep ADR-032's **planned** cost (not
  the actual spend); the direct-rail wording is **"10 receipts, 1 disputed"**, not "33 receipts" (33 is the whole testnet
  snapshot, and only 10 of those are direct-rail).
- **Scope:** scripts and wording only. No contract change and no payment-policy change. These all stay exactly as they
  were: the fee cap, mandate rules, co-signer rules, the LiveGuard cap (10 per session), the 50 HSK session cap, the tier
  cap (`totalWithHeadroom`) and every frozen floor in `MAINNET_FLOORS`. No unit is dropped from the plan.

## 1. The direct HSK rail on mainnet: pending USDC.e

### Context
- The direct rail pays in Bridged USDC (USDC.e, `0x054e…8D0a`) on 177. The MPC payer `0xCA83…430c` holds **0 USDC.e** on
  177, and the owner cannot get any before the hackathon (Dec 3). It holds 11.79874 Base Sepolia USDC (HSP rail only).
- The lean tier plans **8 direct units**: `first-direct`, `direct-kr` ×2, `direct-translate`, `direct-sanctions` ×2,
  `direct-approval` and `direct-disputed`.
- Before this ADR, `pay()` registered the `m-direct` mandate (principal gas) and then tried the hire, which fails without
  USDC.e. Two such failures in a row stop the whole batch, so the direct units would have wasted HSK and could have
  blocked later units.
- No plan item or batch code orders other units after `first-direct`: `gate` only filters HSP-mock smoke units, no
  `fallbackItem` points at a direct item, and no non-direct item uses a direct mandate.

### Decision
- `scripts/evidence-batch.ts` `pay()`: on mainnet, a direct unit first reads the direct payer's USDC.e balance on 177. If
  that balance is below the mandate's per-payment maximum (0.6), the unit is a **`retry` skip**. The skip happens before
  the mandate registration and before any reservation, so it spends nothing. A `retry` skip is not a failure, so it never
  feeds the "two consecutive failures" stop; it runs again on any later batch run once USDC.e arrives. If the balance
  cannot be read, the unit is also skipped. Testnet and rehearsal never block (`directRailBlocked`).
- The mainnet report lists the pending units, never counts them, and prints exactly:
  **"direct HSK rail: proven on testnet (10 receipts, 1 disputed), mainnet pending USDC.e"** (`directRailReport`, also
  in `evidence-batch-report.json` as `directRail`). Once some direct units have run, it prints `n/8 receipts, m pending`.
- Preflight's `direct` NO-GO row carries the same line and points at the committed testnet evidence
  (`apps/web/public/data/testnet/`, the /proof testnet tab).

### Testnet evidence (committed snapshot `20261125104535-dab418`, re-verified 5/5 by the ledger)
| | rows |
|---|---|
| direct HSK rail (not HSP) receipts | **10** (1 disputed) |
| HSP live (Base Sepolia) | 3 |
| HSP mock (labelled, never counted) | 20 |
| **total receipts in the snapshot** | **33** |

`scripts/test/floors-direct-rail.test.ts` checks these numbers against the snapshot files.

### Consequences (honest gaps on mainnet until USDC.e arrives)
- Direct payments 0/8. The **dispute** (1, `direct-disputed`) and the direct-rail **approval** are pending.
- In the lean plan, the **ERC-8004 reviews** (2 per seller) all sit on direct units, so mainnet reviews are 0/3 sellers
  until USDC.e arrives. The HSP rail's approval (`hsp-approval`) and cancel/release are unaffected.
- The writer's 12.26 floor still includes the 8 direct units' gas. That is unspent margin, and no floor was lowered for it.
- The wording everywhere: *"Live on HSK mainnet: contracts, identities, mandates, reservations, receipts, attacks.
  Payments settle test USDC through HSP's QA network. The direct HSK USDC rail is proven on testnet (10 receipts, 1
  disputed); mainnet pending USDC.e."*

## 2. ADR-032 amended: the "budget − done" floors are lean-mainnet only, and include the deployer

- **Lean only.** `remainingFloorsApply`: the ADR-032 floors apply to HSK mainnet's **lean** tier only. The minimum tier,
  testnet and rehearsal keep their floors exactly as before. ADR-032's version also lowered the minimum tier.
- **The deployer.** Its 7.94 lean floor is deploy + sellers + the outside seller's registration (× 500 gwei × 1.02). The
  first two were done on Nov 30 but are not journal rows. `manifestSetupDone` now counts them as done when
  `hsk-mainnet.json` shows the 4 registries and the 3 sellers. They count at their **planned** cost, like a journal unit.
  The deployer's need becomes 0.2461 HSK: the outside seller's registration (0.2378) plus the floor's rounding.
- **Redeploy.** `deploy` readiness keeps the deployer's whole frozen floor, because a redeploy is never "budget − done".
- **The output says so.** Preflight prints `budget − done = need` per role. Next to it, it prints the **actual** HSK each
  role spent in this batch session, from the session spend ledger. The same function (`ledgerGasSince`) computes the
  spend the tier cap checks, so the two numbers cannot disagree.
- **The tier cap is unchanged.** `tierCapWei` / `tierCapReached` are the old inline code moved into tested helpers: still
  min(50 HSK, the tier's budget with headroom), checked before every unit against the ledger spend since the batch
  session's first journal row.

### Dec 1 numbers (lean, 500 gwei planned cost)
| Role | Budget (frozen) | Done (planned) | Need | Balance | |
|---|---|---|---|---|---|
| deployer | 7.94 | 7.6939 (deploy + sellers) | 0.2461 | 0.738 | GO |
| guardianHskWriter | 12.26 | 0 | 12.26 | 12.2695 | GO |
| principal | 2.18 | 0.1655 (a1) | 2.0145 | 2.0360 | GO |
| agent | 0.77 | 0 | 0.77 | 0.77 | GO |

## Tests
`scripts/test/floors-direct-rail.test.ts`:
- lean-only applicability; after a1 the 4 roles are GO; the deployer's need; a role below budget − done is NO-GO; an
  overspent unit does not lower the floor; the tier cap is unchanged and still halts; ledger and cap agree.
- the exact report wording and the snapshot numbers; 8 direct units pending and none counted; no non-direct unit depends
  on `first-direct`; direct units still refuse without USDC.e, and the check sits before any spend.
