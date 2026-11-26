# ADR-025 — Phase 7 open items closed: throttled-RPC verification, the fork /try run, the live-payment counter

- **Status:** accepted (2026-11-26)
- **Scope:** **no contract change and no payment-policy change.** The fee cap, mandate rules, co-signer rules, the
  LiveGuard cap (≤ 10 live payments per session) and `RpcPool`'s no-retry policy in the browser are unchanged. Contracts
  stay frozen (`freeze:check --onchain` OK, 8 contracts, 7/7 testnet deployments; tag `contracts-frozen-2026-11-30`).
- **Context:** the open items of PROGRESS.md "Phase 7 — Not done": the testnet A4 failure, the fork Playwright `/try`
  judge run, and the 2 failing tests in `scripts/test/regress.test.ts`.

## Findings → fixes
| # | Found by | Finding | Fix | Proof |
|---|---|---|---|---|
| O1 | testnet evidence batch, A4 exit 1 (2026-11-25 00:10 UTC) | Re-verifying **every** anchored testnet receipt read-only (33, incl. the one A4 picked) gives 5/5 for all, so the receipt was fine. `RpcPool` has a 4 s timeout and no retry by design, and testnet has ONE HSK RPC: one 429 / slow answer makes a step `error` ("UNVERIFIED"), and A4 asserted `ok` on the genuine receipt. The fork run measured 32 % 429s from `mainnet.hsk.xyz` in a burst (ADR-017), so the Dec 1 A4 and `verify-export` would likely hit the same | `verifyReceiptRetrying` (ledger): re-runs ONLY a transient result (some step `error`, none `fail`), exponential back-off, bounded; a `fail` returns at once. Used by node-side runners only: A4, `verify-export`, `ledger:cron` (2 retries), `e2e/sandbox-try`, `e2e/dispute`. The browser still shows "UNVERIFIED" honestly | `packages/ledger/test/verify-retry.test.ts` (3); fork run A4 ✓ |
| O2 | `fork:mainnet -- --services`, Playwright judge run | The run itself finished ("Done in 16 s"), but the Card said **"HSK 177: no public RPC reachable"**: the browser reads the fork through the **counting proxy** (:8645), which sent no CORS headers and forwarded the `OPTIONS` preflight as an empty POST. In every other run :8645 is Hardhat itself, which answers CORS | The counting proxy answers the preflight (204) and sets `access-control-allow-origin: *` (loopback listener in front of a local fork) | fork run: fork.spec ✓ |
| O3 | `regress.test.ts` (2 red) | `fork-mainnet.ts` called `playwright test e2e/phase6.spec.ts` directly, outside the pinned `playwrightArgs()` (ADR-016 A1), and phase6.spec is already pinned to `e2e:phase6` | New pinned stage `fork` → `apps/web/e2e/fork.spec.ts`; the judge run moved to `apps/web/e2e/lib/judge-run.ts`, shared by phase6.spec and fork.spec (records its profile in `judge-run-browser.json`) | `regress.test.ts` 6/6 |
| O4 | review of the Dec 1 HSP plan | `.data/hsp-live-payments.json` already holds the 3 testnet go-live payments, so session 1 on Dec 1 would stop at 7. And the LiveGuard refuses at `submit_payment`, i.e. AFTER the HSK reserve and the co-signature (≈ 0.48 HSK of gas on 177 per refused unit) | `evidence:batch` prints `n/10 live payments used` at start and checks the counter BEFORE each live HSP unit: a full counter stops the batch cleanly, nothing reserved. mainnet-day.md: move the counter aside on purpose before session 1 | typecheck; the cap itself is unchanged |

| O5 | the fork run after O2 (A2 failed once, passed in the two runs before) | The fork node of `fork:mainnet --services` ran WITHOUT `HARDHAT_REAL_CHAIN_SEMANTICS=1` (every rehearsal node has it), so A2's deliberately reverting `reserve` came back from `eth_sendRawTransaction` as "internal error" instead of a mined revert. The Guardian's drive loop retried every 15 s with a fresh nonce, A2's 180 s hire wait ran out with the record still RESERVING | The services fork node mines reverts like a real chain (the contract-level `fork:mainnet` keeps Hardhat's default) | fork run: A2 ✓ |
| O6 | Part A review (`evidence-batch.ts`) | The mainnet tier cap counted HSK spent since THIS process started, so a Stop + resume granted the tier's budget again (TxSender's 50 HSK session cap still held). The outside-seller unit skipped the O4 live-cap pre-check | The tier cap spans the batch session (this tier's first journal row on this profile); the outside unit checks the live counter too | typecheck |

| O7 | 3 fork runs in a row | The fork run's 429 re-check replays the services' measured peak read rate (up to **23 req/s**) against `mainnet.hsk.xyz` for 60 s: 57 % HTTP 429, and after the third run Cloudflare **banned this IP temporarily (error 1015)**, which failed the final read-only guard proof. On Dec 1 the same load from one host would stall the Guardian and the co-signer (official RPC only) | The fork runner's read-only 177 checks fail over to the second RPC (`hashkey.drpc.org`). Owner action (MANUAL-TASKS): a keyed 177 RPC is now required, as primary for the services and the co-signer. Do not run `fork:mainnet -- --services` back to back | run 4: every step up to the guard proof ✓ |

## Recorded (not changed)
- O5 also shows the Guardian re-sending a `reserve` after a send error, with a new nonce. On a real chain a revert never
  errors at send time; if an RPC error hides a tx that did land, the re-sent `reserve` reverts `ReservationExists` (the
  contract is idempotent per reservationKey): no double reservation, only gas. Left as is (payment logic, frozen scope).

## Not changed (recorded)
- `RpcPool` stays retry-free: in the browser an unreachable RPC must read "UNVERIFIED", never silently wait.
- The LiveGuard cap stays 10 per session; starting a new session stays a deliberate owner action.
