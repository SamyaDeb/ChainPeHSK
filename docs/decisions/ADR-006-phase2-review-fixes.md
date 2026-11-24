# ADR-006 — Phase 2 end-of-phase review fixes

- **Status:** Accepted, 2026-11-24.
- **Process:** two fresh reviewer subagents ran in parallel with no access to the lead's reasoning: (a) **security**
  (co-signer + Guardian signing path vs DATA-FORMATS §11, ADR-001 must-fix list, T1–T23, secret handling) and (b) **correctness**
  (state machine vs PAYMENT-LIFECYCLE, both rails, seller and buyer flows). The lead verified every finding against the code.
  All 26 were valid; 24 are fixed, 2 are documented gaps (marked "open"). The reviewers' local-chain test collisions came from
  running the engine suite at the same time on the same ports — an environment artifact, not a code finding.
- **No advocate debate:** each fix is local, evidence-backed and covered by a test. The one design change (co-signer rule 10)
  strengthens an existing guarantee without changing any contract or HSP payload.

## Security review

| # | Sev | Finding (verified) | Fix |
|---|---|---|---|
| S1 | HIGH | A compromised Guardian could co-sign a transfer, then `release` the reservation (the contract accepts any non-zero `cancelTxHash`, incl. `RELEASE_UNSIGNED`) and re-reserve (same checkout via `retries`, or any checkout) — collecting live authorizations **outside the budget**; contradicts T17 "prevented". | **Co-signer rule 10 `UNSETTLED_RELEASE`** (DATA-FORMATS §11): the co-signer persists every transfer it co-signs (`cosigned.jsonl`, fsync'd before S4). Before co-signing another, each earlier one whose reservation is now **Released** must be provably dead on its payment chain — `AuthorizationCanceled`, or past `validBefore` (own payment-chain RPC, `COSIGNER_PAYMENT_RPC_URLS`); still live → refuse; **used after release** → refuse permanently. Settled ones are closed. Worst case for a compromised Guardian is now bounded by the mandate budget (authorizations it holds while their reservations stay Reserved). Honest flows already cancel before releasing a signed reservation. e2e: `cosigner-refusal` step 8; unit tests in `rules.test.ts`. **Open:** contract hardening (Guardian `release` with a cancel hash only after a co-signer attestation or after `validBefore`) — decide before the Nov 30 freeze. |
| S2 | MED | The confirmation wait accepted any successful tx as `reserveTxHash`; the reservation was read at `latest` → T20 bypass. | `awaitConfirmed` requires `rc.to == MandateRegistry` and a `Reserved` event for this `authNonce` whose `reservationKey` equals the view's key, on **every** configured RPC; the view is read at the confirmed height (`head − minConf + 1`). |
| S3 | MED | Raw viem errors (containing the RPC URL, possibly an API key) reached the public refusal feed. | Reader errors are `ReaderError` with fixed messages; anything else is published as `fail closed: rpc_error`. Test added. |
| S4 | MED | A session timeout did not end the session (`Promise.race`): rounds continued after `inFlight` was cleared → two sessions could release S4 for one nonce; `maxSessions` bypass. | A timeout **closes the channel** (all pending rounds reject); `inFlight` is cleared only after `sign2of2` returned; `SignedSet.record` throws if the key is already recorded (no second S4). |
| S5 | LOW | Isolation deny-lists incomplete; `--env` missing fell back silently. | Co-signer refuses any of `MPC_SHARE_A_*`, `GUARDIAN_API_TOKEN`, `GUARDIAN_HSK_WRITER_KEY`, `GUARDIAN_PAYMENT_WRITER_KEY`, `PAYER_PRIVATE_KEY`, `GUARDIAN_TLS_KEY` and a share-B path in a Guardian dir; the Guardian refuses `COSIGNER_MPC_SHARE_B_*`, `COSIGNER_TLS_KEY`; both CLIs exit if an explicit `--env` file is missing. |
| S6 | LOW | Unbounded `reqIds`, unlimited connections. | `reqIds` capped (10 000), one Guardian connection at a time (a new one replaces the old). |
| S7 | LOW | Guardian-side server pin optional. | `COSIGNER_CERT_SHA256` required for `SIGNER_BACKEND=mpc`. |
| S8 | LOW | Re-decrypting the share after idle used `scryptSync` (event-loop stall). | `loadShareAsync` (async scrypt) in `ShareHolder.use`. The passphrase still lives in process memory (documented; a KMS is post-hackathon). |
| S-susp | — | `refusal.detail` contains up to 300 chars of attacker-controlled text, CORS `*`. | Documented: UIs must render it as text (Phase 4/`/proof` note). Rule 7 not checking `validAfter`: `reserve` enforces it — no change. |

## Correctness review

| # | Sev | Finding (verified) | Fix |
|---|---|---|---|
| C1 | HIGH | A transient RPC error at step 13 marked a paid payment `FAILED {stuck}` forever. | `verifyPaymentTx` throws `PaymentMismatchError` only for a real mismatch (reverted / wrong Transfer / no AuthorizationUsed) → `stuck`; transport errors and "receipt not found yet" are retried with backoff, then the drive stops in `SAFE` and the sweep retries. |
| C2 | MED | Any thrown error stopped the drive until a reboot. | `Engine.startSweeper` (`GUARDIAN_SWEEP_MS`, 15 s) re-drives every unfinished payment that is not running. |
| C3 | MED | RESERVING recovery turned a still-pending reserve tx into REFUSED (orphan reservation later). | Recovery waits for the persisted reserve tx (bounded); mined success → `RESERVED`, reverted → `RESERVE_REVERTED`, still pending → stays `RESERVING` (sweep retries). |
| C4 | MED | The Guardian cancelled after 10 min although HSP-INTEGRATION §7 says report pending and keep the ids. | After `safeTimeoutMs` the record is marked `pending: true` and polling continues until the authorization can no longer land (`validBefore` + 30 s); only then FAILED (which re-checks the chain first). |
| C5 | MED | `minReputation > 0` mandates were always refused (no reputation source wired). | `reputationOf` moved to `packages/ledger` (`chain-reputation.ts`); the Guardian wires it when `REPUTATION_REGISTRY` is configured (fail closed otherwise). The buyer re-exports the same function. |
| C6 | MED | WAIT_VALID_BEFORE compared HSK time and did not re-check before releasing. | Uses the **payment chain's** block time + 30 s margin; `RELEASING` with `cancelTxHash = 0` re-checks `authorizationState` right before `release` and settles instead if it landed (`RELEASING → SAFE`). |
| C7 | LOW/MED | Receipts could state `payment-safe` on the FAILED→SAFE path though HSP never reported it. | Rail-0 anchoring re-queries HSP; it anchors only with a reported `payment-safe`/`payment-finalized` (else the sweep retries). |
| C8 | LOW | Every hsp payment was labelled "HSP mock" at intake. | Label starts as `HSP` and switches to the mock label only when a result carries the `_meta` marker (ADR-002 (d)). |
| C9 | LOW | Boot recovery skipped RELEASED payments with a retry pending. | Recovery filters with `isDone()`. |
| C10 | LOW | Principal release of an in-flight reservation looped settle forever. | SETTLING recovery with status Released → `FAILED {stuck}` (ledger flag, ADR-004 #7). |
| C11 | LOW | AWAITING_APPROVAL never expired on its own. | The step (driven by the sweep) moves to `EXPIRED` once the quote expired (nothing was reserved). |
| C12 | LOW | Cancel tx hash not persisted when sent; a restart waited for `validBefore`. | `onSent` persists it; CANCELLING first looks up an existing `AuthorizationCanceled` log and uses that tx. |
| C13 | LOW | The buyer treated a seller 402/409-in-progress after SETTLED as final. | `collect` retries 402 `not_paid` and 409 `in_progress` until the checkout expires (≤ 120 s); `/v1/receipts` returns 502 until anchored. |
| C14 | LOW | Spec gaps: planner ignored allowed payees; reconcile did not flag a release citing a missing cancel; feedback `paymentRequestId` fallback. | `planCheapestEligible({ allowedPayeeAgentIds })`; `reconcile({ canceledAuthorizations })` → INCONSISTENT; e2e passes the `cp-…` id. **Open:** total settled volume / distinct paying mandates in the score summary → Phase 4 ledger. |
| C15 | MED | Seller returned 410 to a paid buyer once HSP stopped answering (after `cart_expiry`). | When `query_payment` fails, the seller falls back to its own HSK read of the Settled reservation for the checkout — the RPC transfer check still applies; a settled payment is never answered 410. |
| C16 | LOW | "HSP already has the payment" during finalize led to cancel instead of polling. | → `SUBMITTED` (poll to payment-safe); `SIGNED → SUBMITTED` added. |
| C17 | LOW | A 30043 with a failed query still set `retry`. | Re-sign only on a table-confirmed 30043 **and** a query that showed `payment-required`. |
| C18 | LOW | Delivery evidence after the ack timer → error; `/v1/receipts` could return 200 without a receipt. | `deliver()` returns the record if already ANCHORING/RECEIPTED; the API returns 502 until a receipt exists. |

## Consequences
- DATA-FORMATS §11 gains rule 10 and the refusal code `UNSETTLED_RELEASE`; the co-signer needs read-only payment-chain RPCs
  (`COSIGNER_PAYMENT_RPC_URLS`, `.env.cosigner.example`).
- New Guardian config: `REPUTATION_REGISTRY`, `GUARDIAN_SWEEP_MS`; `COSIGNER_CERT_SHA256` is mandatory for `mpc`.

## How to reverse
Each fix is local and covered by tests (`packages/cosigner/test/rules.test.ts`, `packages/guardian/test/*.test.ts`,
`e2e/cosigner-refusal.ts`). Rule 10 is skipped if the co-signer is started without a ledger (not a supported configuration).
