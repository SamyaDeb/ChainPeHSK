# ADR-030: the OKX real-payment path (G4, G5; OKX-PLAN step 2)

- **Status:** accepted (2026-11-30).
- **Scope:** scripts, the `okx` signer backend and one Guardian config gate. **No contract change and no payment-policy
  change**: the fee cap, mandate rules, co-signer rules, the LiveGuard cap (10 per session) and the 50 HSK session cap are
  unchanged. The engine is unchanged. OKX stays **detection only** and is never called Prevention.
- **Context:** `e2e/okx.ts` returned early off rehearsal and always used the recorded mock (OKX-PLAN K1, K2); the CLI's
  confirmation answer was unhandled (K3); the shared HSK writer key needed a drain rule (K4); `npm run e2e:okx` did not exist (G5).

## Decisions
1. **`npm run e2e:okx`** = `npm run build --silent && tsx scripts/e2e-okx.ts`. Default: a self-contained **rehearsal**
   (chains up → deploy → register → stack up → `e2e/okx.ts` → down). `--network testnet`, or `--network mainnet` with
   `CHAINPE_NETWORK=mainnet`, runs `e2e/okx.ts` against the running stack. `--sign-only` stops after the probe.
   *Deviation:* the prompt's literal `tsx e2e/okx.ts` would need a stack already running; the wrapper keeps the rehearsal
   one command, like `e2e:phase6`.
2. **Which path runs** (`scripts/lib/okx-run.ts okxPath`): rehearsal → the recorded mock, labelled `okx (mock — no API key)`.
   Off rehearsal → the **real** `onchainos` CLI only with `OKX_MODE=cli` + `OKX_WALLET_ADDRESS` (no `OKX_MOCK_KEY`,
   `OKX_CHAIN_IDS=11155111`). Otherwise the signer checks run on the mock (labelled) and the probe + payment are printed
   as an **owner task** (G4 f).
3. **Probe (K2):** against the real CLI — the address list holds the wallet; a self-addressed Eth Sepolia
   `TransferWithAuthorization` signs and recovers; the journal is one-per-nonce; a different payload and Base Sepolia are
   refused. Every raw CLI answer is redacted (`redactCliOutput`: signatures, addresses, tokens, e-mails, session material)
   and written to `docs/reference/okx/live-cli-output.json`.
4. **Confirmation wait (K3):** a `confirming` / `approval_code_sent` answer raises `OkxConfirmPendingError`; the signer
   prints "approve in your OKX e-mail now", re-asks for the **same digest** every 10 s, and after **4 min** (inside HSP's
   5-minute quote lock) throws `REFUSED OKX_CONFIRM_TIMEOUT`. The engine records that as a **signing failure, released
   fail-closed** (`FAILED` with `maybeSigned` → cancel / wait-valid-before → `RELEASED`; the code is in the Guardian's
   log and the e2e output, not a public `refusal.code`). A `confirming` answer on a non-zero CLI exit counts too.
   *Residual (review L5):* the 4 minutes start at the first `confirming`, after the reserve; a slow CLI call near the end
   can push past HSP's quote lock — HSP then answers 30043 and the existing re-prepare path applies.
5. **Real payment (K1) + drain gate (K4):** refuse unless the main Guardian (local, or `OKX_MAIN_GUARDIAN_URL` for the VPS)
   has **no non-final record** (its public payments route; unreachable or a full page = refuse; FAILED rows are named as an
   owner decision), `/try` is paused or not running (`OKX_MAIN_SANDBOX_URL`, required with a remote Guardian; unreachable =
   refuse) **and** the HSK writer has no pending tx (latest = pending nonce). Then the main Guardian is **stopped** for the
   whole window — locally by the script, on the VPS by the owner (`systemctl stop chainpe-guardian`) — and the script
   waits until its `/health` no longer answers. At the end the OKX Guardian drives its own records to a final state
   (≤ 5 min; any left are printed as an owner item) before the main Guardian comes back.
   Then: mandate (payer = OKX wallet, chain 11155111, payee translate-en-kr 0.50, budget 1, cap 0.6) → a second Guardian
   (`SIGNER_BACKEND=okx OKX_MODE=cli`, own port + DB + journal) → one **live HSP** hire on Eth Sepolia (a mock stack is
   refused) → settled + anchored → the rogue proof (the OKX wallet signs 0.01 USDC with no reservation, the payment
   writer submits it on Sepolia, the alarm must report VIOLATION). Rows go to `okx-evidence.jsonl` and
   `docs/evidence/okx-<network>.md`, never into the batch journal or the MPC (Prevention) counters. The public `/proof`
   "HSP payments" counter does count it (it is a live HSP payment), with its signer shown as `okx` (detection only); no
   copy may call it co-signed or Prevention. On mainnet the non-`--sign-only` run also
   requires the `MAINNET_DEPLOY: APPROVED` line (and the unlock patch for any 177 send).
6. **Guardian config, amended Phase 6 rule:** `SIGNER_BACKEND=okx` was refused on HSK 177. It is now allowed there **only**
   with `OKX_MODE=cli` and `OKX_CHAIN_IDS=11155111` (the payment still happens on Eth Sepolia; 177 only anchors). The mock
   and the 84532 rehearsal imitation stay refused on 177. Without this, OKX-PLAN step 4 (anchored on 177) cannot run.
7. **Budget (ADR-027 amended):** lean `hsp-base-sanctions` 2 → 1, `requirements.hspPayments` 9 (the OKX payment is the
   10th, run separately from the Mac, whose LiveGuard counter is its own). `MAINNET_FLOORS.lean.principal` 2.01 → 2.18.
   Funding incl. smoke: **23.97 ≤ 24 HSK**. `--budget --tier lean --assume-hsp live`: 23.04 with headroom (+0.2 = 23.24).

## Tests
- `packages/guardian/test/okx.test.ts`: K3 parsing in every envelope position, wait-then-sign, the 4-min timeout, the
  fake real CLI answering `confirming` twice (raw output captured), the 177 config gates.
- `scripts/test/okx-run.test.ts`: path selection / config refusals, the drain gate (SETTLED is non-final; unreachable fails
  closed; equal to the Guardian's TERMINAL set), the second Guardian's env (no signer secrets), redaction, gate lines.
- `scripts/test/evidence-plan.test.ts`, `profile-network.test.ts`: 9 batch HSP; floors 23.97; the OKX run fits the floors.

## Not verified here
The real CLI has never been seen (no `onchainos` login on this Mac on Nov 30). Its output shape stays `OKX-ASSUMPTION`
until `npm run e2e:okx -- --network testnet --sign-only` writes `docs/reference/okx/live-cli-output.json`.
