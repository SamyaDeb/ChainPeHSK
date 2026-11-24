# ADR-012 — Phase 4 end-of-phase review fixes

- **Status:** Accepted, 2026-11-24.
- **Process:** three fresh reviewer subagents ran in parallel, read-only, with no access to the lead's reasoning: (a)
  verification and ledger correctness, (b) web security and honesty, (c) live-readiness. The lead verified every finding
  against the code (and, where cheap, by a reproduction — e.g. the snapshot store's real path was found under `db/`, the
  Guardian env file had no `HSP_CANONICAL`) before fixing it. 34 findings: 3 HIGH, 15 MED, 16 LOW. All HIGH and MED fixed
  with tests; LOWs fixed or recorded below.

## (a) Verification & ledger
| # | Sev | Finding | Fix | Test |
|---|---|---|---|---|
| R1 | **HIGH** | Payment-backed reputation counted ANY guardian's anchored receipt with no payment check — a seller could self-register a self-guarded mandate, settle with a made-up tx hash, anchor, and post a "backed" review (also bypassing our own `minReputation`) | `reputationOf` counts only receipts of mandates guarded by **trusted guardians** (and trusted principals when set; unset = none count — fail closed); optional `verifyPayment` (Transfer + AuthorizationUsed on the payment chain — the cron passes `paymentVerifier`); Guardian/buyer/e2e/cron pass our Guardian | e2e happy-path (backed = 1 only for our Guardian), A5 on rehearsal + testnet |
| R2 | MED | One payment could back two receipts (per-mandate `receiptOfTx`) | dedupe by `(paymentChainId, paymentTxHash)` | (in R1 path) |
| V1 | MED | Verifier trusted the mandate's own token / guardian | `VerifyContext.expect {guardians, tokens}` checked in step 3; web + cron pass the network's | Playwright verify passes with it; A4 |
| D1 | MED | A payer added to the watched set later was never scanned for blocks before the shared cursor | cron keeps the watched payer list + scan start per chain; new payers get one back-scan | — (cron path) |
| D2 | MED | Identical transfers in one tx deduped to one | dedupe by (tx, log index) | `phase4.test.ts` D2 |
| D3 | MED | A transfer could match ANOTHER payer's settled reservation; one reservation matched several transfers | match requires the same payer; a settled reservation accounts for one transfer | D3 |
| D4 | MED | Anyone can register a mandate NAMING our Guardian → their payer becomes "watched" → fake VIOLATIONs | `LedgerNetwork.principals` (like co-signer rule 11): a mandate is ours only if guarded by our Guardian AND signed by a principal we serve; rows, watched payers, reservations | D4 |
| D5 | LOW | Cron (record of truth) scanned to head; reorged-in transfers at scanned heights never rescanned | cron scans to the shared confirmation depth (5 on 133, 50 on 84532); the alarm stays at head (fastest signal, re-checked) | — |
| D6 | LOW | Alarm dedupe per tx hid a second finding in the same tx | key includes the reservation | — |
| V2 | LOW | Step 5 failed an honest receipt after an agentWallet rotation | accept the anchored `payTo` (what the contract checked) and say "rotated since" | — |
| V3 | LOW | Transfer and AuthorizationUsed matched independently inside a batch tx | recorded: the contract binds the nonce to the reservation; a batch with a second transfer is caught by D2/D3 reconciliation | — |
| L1 | LOW | `mockRelayers` only when the cron has the relayer key; "downgrade-only" relies on our own snapshot `mode` | recorded + copy on /proof now says HSP status comes from records our services publish (see B3); `directHsk` counts verified rows only, and the cron now runs the 5 steps itself | ledger counters test |

## (b) Web security & honesty
| # | Sev | Finding | Fix | Test |
|---|---|---|---|---|
| B1 | MED | Public Guardian view still returned free-text `refusal.detail` / `cosignRefusal` (HSP / RPC error texts) | public projection keeps codes only | `api-public.test.ts` |
| B2 | MED | Public SSE unbounded (same event loop as the engine) | caps: 50 global, 4 per IP, 5 min lifetime → 429 | `api-public.test.ts` B2 |
| B3 | MED | The "HSP" label needs the snapshot's `mode: live`, which our server publishes | recorded as a stated limit: /proof says which facts come from our records; the browser can only DOWNGRADE (mock relayer, missing evidence); a live row also needs the chain facts + 5 steps | — |
| B4 | MED | `network.json` (contract addresses!) fetched unpinned; "nothing depends on our servers" overstated | `web:build` pins network.json's sha256 into the bundle; the page refuses a swapped file; cron rewrites network.json only on a real config change; copy softened; snapshot-sourced counters marked | Playwright (pinned build) |
| B5 | LOW-MED | Secret scan weaker than claimed | scans `.env.bak-*`, `apps/web/.env*`, the stack's Guardian token, keyed URLs (query/credentials), raw / no-0x / base64 forms, ≥ 12 chars; header matches behaviour | web:build output (72 values, 216 forms, 0 found) |
| B6 | LOW | Approval card did not show / check mandateId, checkoutHash, authNonce | shown; the mandate must be the connected account's and name the card's payer (on-chain read) | Playwright (wrong payer refused) |
| B7 | LOW | Amounts shown at 2 decimals but signed at 6; some signed fields hidden; bad input threw silently | exact 6-decimal display when needed, every signed field in the preview, validated input with messages | Playwright |
| B8 | LOW | Rehearsal reuses chain id 133 | note on the mandate page (use a separate browser profile) | — |
| B9 | LOW | Mock-rehearsal counter shown in production testnet builds | hidden unless `VITE_SHOW_MOCK=1` (rehearsal builds show it) | Playwright (rehearsal) |
| B10 | LOW | Spam registrants got a green "outside seller" badge | neutral "outside seller (identity not vetted)" | — |

## (c) Live-readiness
| # | Sev | Finding | Fix | Test |
|---|---|---|---|---|
| C1 | **HIGH** | ledger:cron read the snapshot store from a path the Guardian never writes (`db/` subfolder) → live rows would stay "HSP (unverified)" | one path: `HSP_SNAPSHOT_FILE` set by the stack (`hspSnapshotFile()`), the cron reads it (+ the old default) | Playwright: a row shows its HSP request id |
| C2 | **HIGH** | `HSP_CANONICAL` never reached the Guardian env file → the runbook's config fix did nothing | written into Guardian + seller env files from `.env` | — (stack path; documented) |
| C3 | MED | M23: a non-hash `tx_signature` would leave a PAID payment stuck in SAFE | Guardian resolves the payment tx from `AuthorizationUsed(payer, reserved nonce)` on its own payment-chain RPC | `engine.test.ts` "ADR-012 C3" (new mock fault `txSignatureOverride`) |
| C4 | MED | Mode switch with payments in flight resumes them against the other HSP | `testnet:up` refuses a mock↔live switch while non-terminal payments exist (or `--fresh`) | — |
| C5–C8 | LOW | M22 / M24 / M1 edge shapes; prepare-time query failure treated as "no payment" | documented in the runbook's fail-closed list (all safe: nothing signed / no re-sign) | — |
| C9 | LOW | Connect = 4 HTTP requests paced as 3 | pace 4 slots | — |
| C10 | LOW | Live payment cap counter never resets | documented in the runbook | — |
| C11 | LOW | `testnet:up` didn't check merchant_name vs the allowlist line | checked in live mode | — |
| C12 | LOW | Runbook path / "M1–M24" text / restart note | fixed (M1–M26 everywhere) | — |

## Consequences
New config: `LedgerNetwork.principals`, `VITE_NETWORK_SHA256` (set by `web:build`), `HSP_SNAPSHOT_FILE` (always set by the
stack). The co-signer, contracts and the HSP adapter are unchanged except pacing.

## How to reverse
Every fix is tagged `ADR-012 …` in code; the trust filter (R1) can be widened only by listing more guardians/principals.
