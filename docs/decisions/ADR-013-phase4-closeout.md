# ADR-013 — Phase 4 close-out (Phase 5 session, Part A)

- **Status:** Accepted, 2026-11-24.
- **Context:** Phase 4 was green, but four things were still open. The testnet roles had to be refilled by hand after
  about 10 mandates. The mainnet smoke test had not run (no approval). `/proof` was not deployed. The recorded LOWs of
  ADR-012 had no decision, and the Card and audit export would now build claims on top of two of them (V3, B3/L1).

## A1 — baseline and the Phase 4 §8 checklist
- **Baseline at the start of this session was green:** `build && typecheck && test && e2e:all && rehearsal:all &&
  e2e:phase4` exited 0, with 110 contracts, Vitest 350 + 1 skipped + 7 todo, and Playwright 5/5.
- **Phase 4 §8 items that are still open, each now a manual task with its reason:**

| Item | Status | Why open |
|---|---|---|
| Mainnet smoke run | **manual** | needs `MAINNET_SMOKE: APPROVED` plus 0.2 HSK on the smoke key (the rule forbids running it without both) |
| `/proof` deployed | **manual** | no `VPS_DEPLOY: APPROVED`; any static host works (`npm run web:build -- --network testnet`) |
| Live HSP | **manual** | the allowlist is not confirmed (403); everything stays HSP mock |

- All other §8 items were already true and recorded in `PROGRESS.md` (deploy, verify, attacks, alarm < 10 s, Playwright,
  review fixes).

## A2 — repeatable testnet runs

**Root cause, measured:** no role was actually empty (read-only balances on 2026-11-24: Guardian writer 0.035 HSK,
principal 0.0084, agent 0.009). `fund:roles` topped a native role up to only floor + 20 %. A role was therefore back
below its readiness floor after about 1.5 runs, and preflight said NO-GO. This is the same floor = target mistake as
ADR-010 R3, here for native balances.

**Measured cost of one run**, from the TxSender spend ledger (`actual` gas records, funding txs excluded; script:
`npm run measure:run-cost -- --since … --until …`, pure function `scripts/lib/run-cost.ts`). The window is the Phase 4
testnet run, 2026-11-24 15:54–16:05 UTC:

| Role | Txs | HSK per Phase 4 run | Phase 5 run (measured 2026-11-24 18:14:58–18:24:11 UTC, `e2e:phase5 --network testnet`) |
|---|---|---|---|
| Guardian HSK writer | 15 | 0.0040544 | 0.0029012 (10 txs) |
| principal | 6 | 0.0017773 | 0.0009569 (3 txs) |
| agent | 2 | 0.0002941 | 0.0003831 (3 txs) |

One full Phase 4 + Phase 5 testnet run ≈ 0.0103 HSK across the roles. Base Sepolia: ≈ 1e-6 ETH per tx.

**Fix:**
- `RoleDef.nativeTarget` is separate from `native` (the floor). New values:
  - Guardian writer: floor 0.012, target 0.025 HSK
  - principal: floor 0.005, target 0.010 HSK
  - agent: floor 0.002, target 0.005 HSK
- A test (`fund-plan.test.ts`, "ADR-013 A2") checks both bounds against `MEASURED_RUN_COST`: floor ≥ 1.5 full Phase 4 +
  Phase 5 runs, and target ≥ 3 runs.
- `planFunding` now tops a role that is below its floor up to its target.

**Pre-flight top-up:** `fund:roles --auto`, decided by the pure function `decideTopUp`, which is unit-tested. It runs
first in `e2e:testnet`, `e2e:testnet:restart`, `e2e:phase4 --network testnet` and `e2e:phase5 --network testnet`:
- Nothing below a floor → it does nothing.
- A shortfall within the per-run caps that the funder can pay, gas included → it sends.
- Otherwise → exit 3 with one message: "The testnet funder 0xC58D… is short: send it at least X HSK on 133 …".
- In rehearsal it is a no-op.

**Funder:** 0.0358 HSK, enough for about 3 full top-ups. A manual task asks for more before Phase 6/7.

## A3 — the recorded LOWs (ADR-012) and the open Phase 4 placeholders

| # | Decision | Reason / fix |
|---|---|---|
| **V3** (batch tx, second transfer) | **fixed now** | The Card says "paid" and "co-signed (chain-proven)" on the strength of step 4. `matchAuthorizedTransfer` now requires the matching Transfer to be the token log **immediately after** `AuthorizationUsed(payer, reserved nonce)`. That is the EIP-3009 emission order for Circle FiatToken v2 and for our MockUSDC. Other payer transfers in the same tx are counted (`facts.otherPayerTransfers`). This applies to step 4 and to `paymentVerifier`. Test: `card.test.ts` "ADR-013 V3" |
| **B3** ("HSP" label rests on our snapshot `mode`) | **fixed now** (for the new surfaces) | The Card and export state the provenance of every field. HSP fields are "records — from our records (not verified in this browser)" on the Card, in `paid.hsp.label`, and in the export header label plus the `hspStatus` column. The live label still also needs the chain facts and all 5 steps (downgrade-only, unchanged) |
| **L1** (mock relayer known only with the key) | **fixed now** | `HSP_MOCK_RELAYER_ADDRESS` (a public address) is accepted next to the key. A cron host without the key still downgrades relayer-sent payments to "HSP mock" |
| C5–C8 (M22 / M24 / M1 edge shapes; prepare-time query failure) | keep recorded | All fail closed (nothing signed, no re-sign). Documented in the go-live runbook. Nothing in Phase 5 depends on them |
| C10 (live payment cap counter never resets) | keep recorded | Operator action, documented in the runbook |
| D5, D6, V2, L1-copy | already fixed in ADR-012 | — |
| Placeholder: Card / audit export | **built** | Phase 5 (ADR-014) |
| Placeholder: attack "Re-run" buttons | keep recorded | They need a separately run attack runner (`VITE_ATTACK_RUNNER_URL`); the evidence comes from the e2e records |
| Placeholder: `/try` | Phase 6 | — |

**Also found and fixed:** in `ledger:cron`, the direct-token scan on chain 133 overwrote the HSK registry head in
`headBlocks`. The export's as-of block depends on that head, so the HSK head is now only the registry index's.

## Part A review (fresh reviewer, Part A diff only)
- **Scope:** the funding plan, `--auto`, the floors and targets, spend accounting, V3 binding and label provenance.
- **No problem found in:** recipients (roles only, never the funder), caps (the whole plan refused), looping (none), the
  rehearsal no-op, and the EIP-3009 binding. The reviewer checked FiatToken v2.x `_transferWithAuthorization` and
  `_receiveWithAuthorization` and MockUSDC: AuthorizationUsed comes immediately before Transfer. No honest payment is
  rejected.
- **Findings:** 1 MED and 3 LOW. The lead verified each against the code.

| # | Sev | Finding | Decision |
|---|---|---|---|
| 1 | MED | `ledger:cron`: the direct-token scan on 133 read past the registry head that the export and `headBlocks` state as as-of. A direct payment whose reserve landed after the head could be reconciled against an index that lacks it → a false VIOLATION in a published generation | **fixed**: the 133 token scan uses `toBlock: hskHead`. The Base Sepolia scan keeps the residual race, which predates this change. A transfer whose reserve is newer than the HSK head is a candidate until the next generation; the browser re-checks it. Recorded |
| 2 | LOW | `run-cost` window compared ISO strings as text (a short `…T15:54Z` bound drops the first minute) | **fixed**: compares `Date.parse` instants; test added |
| 3 | LOW | TxSender's actual gas on Base Sepolia (OP stack) omits the L1 data fee → the ETH run cost and the session cap undercount | **recorded**: older TxSender code; ≈ 1e-6 ETH per tx against 0.002 ETH floors and a 0.05 ETH cap. Fix before any OP-stack mainnet use |
| 4 | LOW | a malformed `HSP_MOCK_RELAYER_ADDRESS` was silently dropped (mock shown as not-mock on a keyless cron host) | **fixed**: `buildLedgerNetwork` refuses it |

## How to reverse
- Drop `nativeTarget`; the old behaviour (floor + 20 %) is the default.
- Remove the `--auto` steps from the scripts.
- V3: revert `matchAuthorizedTransfer` to the two independent `some()` checks (not recommended).
