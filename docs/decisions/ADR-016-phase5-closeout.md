# ADR-016 — Phase 5 close-out: one-command regression, recorded items, MANUAL-TASKS, review fixes

- **Status:** accepted (2026-11-25, Phase 6 session, Part A)
- **Context:** Phase 5 was green, but:
  - its "final regression" had to run in two pieces. A bare `playwright test` in `e2e:phase5` re-ran the Phase 4 spec;
  - four items were recorded, not decided (ADR-015 "Recorded", ADR-013);
  - `MANUAL-TASKS.md` had grown phase by phase, with duplicated commit / smoke / `/proof` / funder / allowlist / budget
    items.

## A1 — `npm run regress` (one pass)
- **What it runs:** `scripts/regress.ts` runs build → typecheck → test → e2e:all → rehearsal:all → e2e:phase4 →
  e2e:phase5 → e2e:phase6 as npm scripts.
  - It streams each stage and copies it to `.data/regress/<n>-<script>.log`.
  - It stops at the **first** failing stage (exit 1).
  - It ends with a summary table: suite → result → time → counts. Counts are parsed from the Hardhat / Vitest /
    Playwright / e2e-harness lines (`scripts/lib/regress-plan.ts`, tested).
  - Options: `--from <script>` and `--until <script>`. An inverted range is refused.
- **Pinning:** every Playwright stage runs exactly one spec through `playwrightArgs(stage)`
  (`scripts/lib/playwright-specs.ts`): phase4 → `proof.spec.ts`, phase5 → `phase5.spec.ts`, phase6 → `phase6.spec.ts`,
  clean → `clean-browser.spec.ts`. `scripts/test/regress.test.ts` proves:
  - every spec file on disk is mapped exactly once, and every mapped spec exists;
  - no npm script (root or `apps/web`) and no file under `scripts/`, `e2e/` or `ops/` starts Playwright except through
    the pinned argv;
  - each stage is used by exactly one runner.
- **Baseline (first run this session):**
  - build ✓ · typecheck ✓ · contracts 110 · Vitest 378 passed + 1 skipped. The only red test was the new regress test,
    asserting that `e2e:phase6` exists, which was expected until Phase 6 landed.
  - Then e2e:all ✓ · rehearsal:all ✓ · e2e:phase4 (Playwright 5) ✓ · e2e:phase5 (Playwright 5, `phase5.spec.ts` only) ✓
    in 22 m 22 s.
- **Phase 5 §8 items not yet true, each a manual task with its reason:**
  - the commit (Claude never commits);
  - the mainnet smoke (no `MAINNET_SMOKE: APPROVED`);
  - the `/proof` deploy (no `VPS_DEPLOY: APPROVED`, no static host);
  - live HSP (no `ALLOWLIST: CONFIRMED`).
  - The "one pass" item is closed by `regress`.

## A2 — recorded items (ADR-015 "Recorded", ADR-013)
| Item | Decision | Reason |
|---|---|---|
| Base Sepolia L1 data fee missing from TxSender actuals | **fixed now** | Spend accounting must be exact before mainnet. On OP-stack chains the actual cost now includes the receipt's `l1Fee` (or the GasPriceOracle's `getL1Fee` of the unsigned tx at that block), and the hold includes 2× the oracle's estimate. See "Review fixes" for the fail-closed rules. Tested: `packages/node-kit/test/l1fee.test.ts` (3) |
| Residual Base Sepolia scan race in the cron | keep recorded | The candidate is re-checked by the browser before anything is shown red (ADR-013 #1). A real fix needs payment-chain heads pinned to the HSK head time, which is a cron-only refinement with no user-visible error |
| `verified` / `label` bytes in exports | keep recorded | A generator whose RPC fails produces a different file, and the page shows it as "differs". Honest as is (ADR-015) |
| C5–C8 / C10 HSP edge shapes | keep recorded | All fail closed (nothing signed, no re-sign). They need the live server to confirm; `go-live-merge.md` documents them |

## A3 — `MANUAL-TASKS.md`
Rewritten as one deduplicated list ordered by deadline. Each item says what, why, the exact command or link, the
deadline, and what it unblocks. The previous file is kept **verbatim** under "History" at the bottom, with every note and
tick of the owner. The repeated commit, smoke, `/proof`, funder, allowlist and mainnet-budget items are merged. The
mainnet budget now comes from the fork rehearsal (ADR-017).

## A4 — Part A review (one fresh reviewer, no access to the lead's reasoning)
| # | Sev | Finding | Fix |
|---|---|---|---|
| 1 | MED | The pinning test only scanned top-level `scripts/*.ts` for a literal argv. An npm script or an `execSync("npx playwright test")` elsewhere could run Playwright unpinned | It now scans every root and `apps/web` npm script plus `scripts/**`, `e2e/**` and `ops/**` |
| 2 | LOW | phase6 not asserted; a mapped-but-missing spec passed silently | phase6 and clean are asserted; every mapped spec must exist |
| 3 | LOW | The failing stage's log could lose its tail (no wait for the stream) | `resolve` runs on the log's `end` callback |
| 4 | LOW | `--until` before `--from` printed "ALL 0 STAGES GREEN" | refused |
| 5 | MED | The L1-fee hold **failed open** on the real Base Sepolia: a transient oracle error set the reserve to 0 | On a non-loopback RPC the oracle read is required. Its failure refuses the send, and the hold is voided. Only a loopback imitation may have no oracle |
| 6 | MED | The recorded actual failed open: no `l1Fee` field + an oracle error recorded 0 forever | 3 tries; then the **held worst case** is recorded, never 0 (loopback imitation: 0, logged) |
| 7 | LOW | The oracle was given the signed tx (over-counts about 65 bytes) | It is given the unsigned serialized tx |
| 8 | LOW | An L1 spike above the hold is silent | `actual > held` logs a warning |
| 9 | LOW | The test did not cover the hold / cap path | New test: a 0.03 ETH oracle fee (×2 > the 0.05 ETH cap) refuses the send and records 0 spend |

## How to reverse
- `regress` is a script; the stages still run on their own.
- The L1-fee change is local to `TxSender` (`OP_STACK_CHAIN_IDS`).
- The old `MANUAL-TASKS.md` text is in its History section.
