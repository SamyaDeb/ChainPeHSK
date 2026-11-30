# ADR-027: the `lean` evidence tier (the whole mainnet funding ≤ 24 HSK)

- **Status:** accepted (2026-11-30).
- **Scope:** evidence-plan data, budget arithmetic and preflight floors only.
  - **No contract change and no payment-policy change.** The contracts stay frozen; the fee cap, mandate rules, co-signer
    rules and the LiveGuard cap are unchanged.
  - **The `minimum` tier is unchanged** and is still the default. `lean` is opt-in: `EVIDENCE_TIER=lean`.
- **Context:** the owner caps the whole HSK-mainnet funding at **24 HSK**, including the smoke key and any margin. The
  `minimum` tier spends ≈ 27.75 HSK with no headroom (≈ 45.5 HSK with headroom).
  - The HSK mainnet base fee was checked on Nov 30: 500 gwei, the floor.
  - Every number below is the measured gas in `ops/phase7/gas-table.json` × 500 gwei.

## How it was decided: two advocates, a rebuttal round, then a judge
- **A (evidence first)** asked for 13 HSP, 8 direct and 2 reviews per seller, with the 3 public `/try` runs as the `/try`
  evidence. Funding 23.05, margin **0.95**.
- **B (reliability first)** asked for one of each category: 9 HSP, 5 direct, 1 review per seller and 1 batch `/try`.
  Funding 23.77, margin **5.28** for failed units and judge runs.
- **In the rebuttals:**
  - B showed that A's 13 HSP breaks the LiveGuard session cap of 10, which means an owner action mid-batch, and that
    A's margin covers a single event.
  - A showed that B's 1 review per seller makes the "payment-backed reputation" profile look empty, and that most of
    B's margin was idle.
  - Both converged on **2 reviews per seller** and **≤ 10 live HSP in the batch**.
- **Judge's finding:** the LiveGuard counts **every** live `submit_payment` through the Guardian, the public `/try` runs
  included (`packages/hsp/src/live-guard.ts`; `/try` goes through the same Guardian). So **session 1 = the batch's 10 live
  HSP**, and **session 2 = the 3 public `/try` runs + up to 7 judge hires (Dec 3–5)**. This matches the existing runbook
  rule that starting a session is a deliberate owner action.
  - Judges' hires are also bounded by the sandbox mandate (≤ 1 test-USDC at 0.20–0.52 per task), so about 2 runs beyond
    the 3 public ones before the owner would have to rotate it.

## Decision: tier `lean` (`ops/phase7/evidence-plan.json`)
| Area | Items | Count |
|---|---|---|
| Gates | first-direct (+review, translate) · first-hsp (Base) · first-sepolia (Eth Sepolia) | 3 |
| Scripts | refusals (3 refusals + a release) · A1–A5 · rogue | 7 |
| Direct rail | direct-kr 2 (+2 reviews) · direct-translate 1 (+review) · direct-sanctions 2 (+2 reviews) · direct-approval 1 · direct-disputed 1 | 7, plus first-direct = **8 direct receipts**, 6 reviews (**2 per seller**) |
| HSP | hsp-base-kr 1 · hsp-base-translate 1 · hsp-base-sanctions 2 · hsp-approval 1 · hsp-cancel 1 · hsp-sepolia-translate 1 · outside 1 · plus the 2 gates | **10 live HSP** (8 Base Sepolia, 2 Eth Sepolia) = one LiveGuard session |
| `/try` | 0 batch units | the **3 public judge runs** on the published site, budgeted via `judgeTryHeadroom: 3` |

Every §4 **category** stays: HSP on 2 networks, the direct rail, an approval on both rails, an HSP cancel/release, a
dispute, reviews on every seller, A1–A5, the co-signer refusals, the rogue alarm, an outside seller and `/try`.

**What is cut is volume only:**
- HSP 20 → 10;
- direct 11 → 8;
- reviews 3 → 2 per seller;
- the 3 batch API `/try` units;
- the deployer's ×2 redeploy reserve. The Nov 30 smoke test proves deploy + verify on 177, and the deploy is idempotent.

The tier's own targets (`tiers.lean.requirements`: hspPayments 10, directPayments 8, reviewsPerSeller 2, tryRuns 0
batch) make the batch report's gaps match the plan. The 3 public runs are recorded by the runbook, as before.

## Budget: `npm run evidence:batch -- --budget --tier lean --assume-hsp live` (500 gwei)
| Role | Spend | Headroom | Floor = fund |
|---|---|---|---|
| deployer | 7.776 (deploy 6.124 · 3 sellers 1.419 · outside seller 0.233) | ×1.02 | **7.94** |
| guardianHskWriter | 11.191 (8 direct · 10 HSP · refusals · A2 · 3 public `/try`) | ×1.15 | **12.88** |
| principal | 1.745 (7 mandates · refusals · A1 · A2 · A3) | ×1.15 | **2.01** |
| agent | 0.667 (6 reviews · dispute · A5) | ×1.15 | **0.77** |
| smoke key | ≤ 0.2 | — | **0.20** |
| **Total** | **21.38 + 0.2** | | **23.80 ≤ 24** |

> **Amended by ADR-030 (2026-11-30):** `hsp-base-sanctions` 2 → 1 in the batch (9 batch HSP, `requirements.hspPayments` 9);
> the 10th live HSP is the separate OKX payment (`npm run e2e:okx`). Principal floor 2.01 → **2.18** (+ the OKX mandate);
> the funding total incl. smoke is **23.97 ≤ 24**.

**Margin:** ≈ 2.4 HSK, mostly on the Guardian writer (≈ 1.69). That covers about 3–4 failed units after a reserve, or
judge hires.
- The batch halts cleanly when a role runs low, and resumes from its journal. A top-up costs time, not evidence.
- The batch's tier cap is `totalWithHeadroom` = 23.58 HSK, so the batch can never spend past the funding.

## Code
- `scripts/lib/evidence-plan.ts`:
  - `Tier` gains `lean`;
  - tiers may set `headroom` (multipliers 1…3, validated) and `requirements` overrides (known keys only);
  - `headroomOf()` and `tierRequirements()`.
- `scripts/evidence-batch.ts`:
  - prints the tier's multipliers;
  - measures gaps against `tierRequirements`;
  - an outside unit adds the `outsideSeller` setup cost. It was missing from every tier's budget before (0.233 HSK).
- `ops/phase7/gas-table.json` gains `perUnit.outside = hsp` and `setup.mandate:m-outside = mandate:m-base`. Both use the
  same contract calls; they are documented in `source` and are not separate measurements.
- `scripts/lib/profile.ts`: `MAINNET_FLOORS` per tier. `EVIDENCE_TIER=lean` selects the lean floors in preflight /
  fund-roles; everything else keeps the minimum-tier floors.
- **Tests:**
  - `evidence-plan.test.ts` (3): every category kept and 10 HSP on 2 networks; budget + smoke ≤ 24 with nothing
    unmeasured; floors ≥ the budget role by role.
  - `profile-network.test.ts` (1): the floors switch.
  - Full Vitest 466/466; typecheck clean.

## Not changed
- The `minimum` / `target` / `reduced` tiers and their floors.
- The LiveGuard cap (10 per session).
- The 50 HSK session cap of the unlock patch.
- The contracts.
