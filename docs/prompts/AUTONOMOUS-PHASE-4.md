# Autonomous build prompt: Phase 4 (Accountability layer, mock-first, live-ready)

> **How to use:** start a new Claude Code session in `/Users/samya/Downloads/chainpeHSK`. Auto mode or accept-edits is recommended. Paste everything below the line. Optional: add "use a workflow for the decision debates".
>
> **Status when this prompt was written (Nov 24, after verifying Phase 3):**
> - **Phase 3 code is green.** `build + typecheck + test + e2e:all + rehearsal:all` → exit 0: 105 contract tests, 286 Vitest (+1 skipped golden-live), all e2e and rehearsal steps.
> - **Phase 3 has not run on a public chain yet.** `docs/evidence/phase3.md` is empty.
> - **HSP allowlist is not active.** On 2026-11-24 the Mac `<home IP, redacted>`, the VPS `189.72.154.215` and `2a02:4780:63:daeb::1` all returned a Cloudflare 403 on `/health`.
> - **HSK testnet 133 is funded.** The deployer has 0.1 HSK. The Guardian HSK writer, principal and agent were topped up from the funder `0xC58D…7b45` (`npm run fund:roles`).
> - **Base Sepolia is half funded.** The funder holds 20 test USDC but **0 ETH**. The payment writer, mock relayer and both payers are still unfunded until the funder gets Base Sepolia ETH.
> - **Uncommitted changes from the planning session.** New `scripts/fund-roles.ts` (+ `fund:roles` script). Lowered testnet minimums in `scripts/lib/profile.ts` (0.08 / 0.03 / 0.008 / 0.008 HSK, sized from the measured 1 gwei). These need review and tests (Part A).
> - **No git commits yet.**
>
> This phase is built **fully on the HSP mock**. Switching to live HSP later must be **configuration only**, merged with `npm run go-live`.
>
> **Optional before pasting:**
> - Commit.
> - Send **≥ 0.01 Base Sepolia ETH to the funder `0xC58D4bd2505fCeA07419ccde1E2C9d83BD607b45`**. The session then funds the rest and runs the full testnet pipeline.
> - Add `ALLOWLIST: CONFIRMED …` to `docs/MANUAL-TASKS.md` if access arrived.
> - Add `MAINNET_SMOKE: APPROVED` (and fund the smoke key the session prints) for the mainnet smoke test.
> - Add `VPS_DEPLOY: APPROVED` if the session may SSH to the VPS (`root@189.72.154.215`; this Mac's key is installed) to run the prepared ops scripts.

---

You are a **senior blockchain engineer** and lead engineer for **ChainPe × HSP**, an entry in the HSK Chain Horizon Hackathon Seoul, Track 2 (Agent Payments & A2A Settlement). The submission deadline is Dec 3, 2026 13:00 KST.

Phases 0–3 are **done and green**:
- contracts: **105** tests
- Vitest: **286** tests
- `e2e:all` passes
- `rehearsal:all` passes (local chains imitating HSK 133 + Base Sepolia 84532, same scripts as testnet)
- the testnet pipeline and `go-live` are ready but **not yet run**: the addresses are unfunded and the HSP allowlist is not active

Your job in this session has two parts:
- **Part A:** close out Phase 3. Run it for real on the public testnets, fix what that turns up, and fix the deferred items that now matter.
- **Part B:** **fully implement Phase 4, the accountability layer.**

Work autonomously, without stopping to ask me, unless a hard rule in §2 says to stop. I am not watching. Keep building until the Definition of Done in §8 is met, or the only remaining items are blocked on things only I can do. Log those as manual tasks and keep going.

**What Phase 4 must deliver** (ROADMAP §1 Phase 4, PRD P0-6 / P0-7 / P0-9, DEMO-AND-SUBMISSION §4, SECURITY-AND-TESTING attack panel):
1. **Ledger** (`packages/ledger`): HSP status snapshots, reconciliation (payment chains ↔ HSK reservations), **rogue-signer alarm**, co-signer refusal feed, receipt verification (5 steps), payment-backed reputation volume fields, and a cron writer of JSON snapshots.
2. **`apps/web`**: `/proof` (static-capable, **verifies in the browser from public RPCs**), the attack panel, and the mandate page (MetaMask sign / revoke / threshold approval).
3. **Attacks A1–A5**, one command or click each, with evidence, plus the live rogue-signer demo (co-signer refuses; single-key wallet detected within seconds).
4. **Mainnet smoke test, prepared and gated**: one throwaway verified contract on HSK 177.
5. **Live-ready seams**: nothing in this phase depends on mock-only behaviour. `docs/runbooks/go-live-merge.md` proves that going live is an env switch plus `npm run go-live`.

**Where it runs:**
- Always on the **rehearsal stack** (local chains imitating 133 + 84532).
- **Also on public testnet** for every step that preflight says is funded. After Part A, the HSK-only steps (deploy, register, direct rail, co-signer refusal) can run even if Base Sepolia is still unfunded.

## 1. Read first

1. `docs/PROGRESS.md`
2. `docs/MANUAL-TASKS.md` (my notes, the gate lines, funding)
3. every ADR in `docs/decisions/`, especially:
   - ADR-004 #7 (ledger flag for a payment landing on a Released reservation)
   - ADR-006 C14 (volume fields)
   - ADR-007, ADR-008, ADR-009
4. `README.md`
5. `docs/WINNING-PLAN.md`
6. `docs/PRD.md`: P0-6, P0-7, P0-9, P0-14, §8 counters, the honest-scope box
7. `docs/ARCHITECTURE.md`: `ledger` and `apps/web` rows, trust model
8. `docs/PAYMENT-LIFECYCLE.md`: §3 rules, §5 rogue signer
9. `docs/DATA-FORMATS.md`: receipt, delivery, feedback, dispute, §9 scoring, §11 refusals, §12–13 (Phase 5 formats; design so they slot in)
10. **`docs/DEMO-AND-SUBMISSION.md` §2 and §4**, the `/proof` spec; the video storyboard shows what judges must see
11. `docs/SECURITY-AND-TESTING.md`: attack panel, T1–T23
12. `docs/HSP-INTEGRATION.md`: §10, §15
13. `docs/REUSE-MAP.md`: `apps/web` sources, `ledger/verify.ts`, `reputation.ts`
14. `docs/runbooks/deploy.md`: §6 mainnet unlock
15. the code: `packages/ledger`, `packages/node-kit/src/chain` (TxSender, chunked indexer), `scripts/`, `e2e/`

Old repos to copy from (read only): `/Users/samya/Downloads/chainpe`, AVAX dashboard components (REUSE-MAP).

Verify every library API against the **installed type definitions**, not memory. That includes viem, wagmi/MetaMask connectors, Vite, React, Tailwind and Playwright. Pin exact versions after `npm view <pkg> version`.

## 2. Hard rules (never break these)

**Chains**
- Allowed writes: local Hardhat, plus HSK testnet 133, Base Sepolia and Eth Sepolia only through the existing `TxSender`, within its chain-id allowlist and the session spend caps (≤ 25 test-USDC, ≤ 1 per payment, ≤ 5 testnet HSK).
- **Funding transfers** between our own role addresses are allowed **only** via `npm run fund:roles` (TxSender-guarded, testnet only, capped). Never send to an address that is not one of our roles.
- **HSK mainnet 177: no writes.** There is one exception, the smoke test in §3.6, and only through its own narrow guard.
- Do **not** add 177 to the general `SEND_ALLOWED_CHAIN_IDS`. That is the reviewed Phase 7 change in `deploy.md` §6.

**Live HSP**
- Contact it only if all of these hold:
  - `docs/MANUAL-TASKS.md` contains `ALLOWLIST: CONFIRMED`
  - the current egress IP is on that line (one plain `curl -s https://api.ipify.org`)
  - the Cloudflare latch is clear
- Then use `npm run go-live` and the existing `LiveGuard` limits.
- Otherwise use `HSP_MODE=mock` everywhere, and never probe the server.
- The 403s of 2026-11-24 are already recorded. **Do not re-check `/health`**: the gate line is the only trigger.

**VPS**
- No SSH unless `docs/MANUAL-TASKS.md` contains `VPS_DEPLOY: APPROVED`.
- With approval, you may SSH to `root@189.72.154.215` only to run the prepared `ops/` scripts and deploy our services and the static `/proof`.
  - First take an inventory, and don't stop or alter existing services.
  - Never copy share B to the VPS together with share A.
  - Never curl HSP from there outside the gate.

**Honesty labels**
- Every mock-backed payment carries `mock: true` from the Guardian record through the snapshot, ledger output and `/proof` row.
- `/proof` shows a visible **"HSP mock"** badge on those rows and **never counts them in the "HSP payments" counter**. Give them their own "mock rehearsal" counter, hidden by default in production builds.
- Direct-rail payments are labelled **"direct HSK rail (not HSP)"**.
- Rehearsal-chain data is labelled **"local rehearsal"**.

**Repo and secrets**
- No VPS changes without the gate above. No git commits, pushes or tags.
- No secrets in tracked files or in the web bundle. The web app is a **public static site**: no keys, no tokens, no private RPC URLs with API keys.
- Never print keys, shares or passphrases.
- Do not overwrite existing `.env` values; back up the file before any edit.

**Other**
- No messages, sign-ups, forms or faucet automation.
- Don't modify `/Users/samya/Downloads/chainpe`.

## 3A. Part A: close out Phase 3 (do this first; Phase 4 builds on a verified base)

### A1. Baseline
1. Run `npm run build && npm run typecheck && npm test && npm run e2e:all && npm run rehearsal:all` and confirm it is green.
2. Re-read `docs/prompts/AUTONOMOUS-PHASE-3.md` §8 (the Phase 3 Definition of Done). Make a checklist in `docs/PROGRESS.md` of every item that is **not** yet true. Part A must close each one, or turn it into a manual task with a reason.

### A2. Review the planning session's uncommitted changes
These are `scripts/fund-roles.ts`, `fund:roles` in `package.json`, and the lowered `ROLES` minimums in `scripts/lib/profile.ts`.
- Review them like a PR.
- Extract fund-roles' plan computation (shortfall to min + 20 %, chain filter, caps) into a pure function and unit-test it.
- **Make the spend ledger count `value`** (ADR-009 A17). `fund:roles` is the first caller that sends native value, so the 5-HSK cap must include the HSK sent, not just gas. Add a test.
- Check that the lowered minimums still cover the measured costs (runbook §0) with ≥ 4× headroom. Update the runbook's funding table and MANUAL-TASKS to match.

### A3. Funding
1. Run `npm run preflight`.
2. If the funder has Base Sepolia ETH, run `npm run fund:roles -- --send` to fund the payment writer, mock relayer and both payers.
3. If it doesn't, leave the top manual task: "≥ 0.01 Base Sepolia ETH → funder `0xC58D4bd2505fCeA07419ccde1E2C9d83BD607b45`".
4. Re-check between tasks. Never busy-wait.

### A4. Run Phase 3 for real on the public testnets (`docs/runbooks/deploy.md`, literally)
1. Run `deploy:testnet`, then `verify:testnet` (Blockscout), then `verify:deployment`, then `register:testnet`. These need only HSK, which is funded.
2. Run `testnet:up`, then the steps that are funded:
   - `e2e/testnet-direct.ts`
   - `e2e/testnet-cosigner-refusal.ts`
   - once Base Sepolia is funded, also `e2e/testnet-hsp.ts` (HSP mock settling on Base Sepolia, labelled), `e2e/testnet-rogue.ts` and `e2e:testnet:restart`
3. **Every real-chain surprise is a bug to fix, not to work around.** Examples: RPC quirks, gas estimation, confirmation timing, Blockscout verification, getLogs limits. For each one, write a regression test that fails before the fix and passes after it, and record it in `docs/decisions/ADR-010-phase3-testnet-fixes.md`. If the runbook was wrong, fix the runbook.
4. Commit nothing. `contracts/deployments/hsk-testnet.json` is tracked; leave it for me to commit. Regenerate `docs/evidence/phase3.md` from the real runs.
5. Record the measured testnet numbers (latency from `Reserved` to the co-signature, confirmation waits, gas per step) in PROGRESS and the runbook.

### A5. Deferred items that now matter (ADR-009 "Recorded")
| Item | Fix |
|---|---|
| **B18** | The gate checks only IPv4 egress, and the VPS has IPv6. Check both v4 and v6 egress (`api.ipify.org` / `api64.ipify.org`). The gate opens only if every egress the process may use is on the line, or HSP calls are pinned to the listed family. Add tests. |
| **B17** | A 30043 at **prepare** should re-prepare (§8 rule), not end in REFUSED. Implement it with a test. |
| **B19** | Cross-check the finalize contents against the prepare contents and our signature. Add tests. |
| **A14** | Make the check-then-append steps in `pace` / `reservePayment` / `SpendLedger` atomic across processes, for example with a lock file around the read-modify-append. Add tests that run two processes. |
| **A16** | Redaction: also redact by key-name pattern (`*_KEY`, `*_PASSPHRASE`, `*_TOKEN`, `*SECRET*`). Add tests. |

For any other "Recorded" item in ADR-006 or ADR-009, decide **fix now** or **keep recorded**, with a one-line reason in ADR-010.

### A6. Phase 3 sign-off
- Every ADR-009/010 fix has a test.
- The full regression is green again.
- The A1 checklist is closed, or each open item is a manual task.
- **Spawn one fresh reviewer subagent** on the Part A diff alone: real-chain correctness, the spend/value accounting, the gate change. Fix what it confirms before starting Part B.

## 3B. Part B: Phase 4 work plan

### 3.0 Mode
Record the mode in `docs/PROGRESS.md`: rehearsal plus which testnet steps are available; mock or live. If the gate is open, run `npm run go-live` first and fix whatever its M1–M24 diff shows.

### 3.1 Live-ready seams (do first; everything else builds on them)
- One **HSP status snapshot store**, written by the adapter's snapshot hook, with the same shape for mock and live. Records are append-only JSON-lines, keyed by `payment_request_id` / `flow_id`, with `mode: "mock" | "live"` and the raw response hash. The ledger and `/proof` read **only** this store plus chain data, never mock internals.
- **Audit** every consumer of HSP data for mock-only fields or behaviour, such as the `io.chainpe/mock` marker or mock timing. Replace anything that only works on the mock with logic based on the documented live behaviour (HSP-INTEGRATION + the live fixtures). Each place that still relies on an unconfirmed assumption gets `// MOCK-ASSUMPTION: Mx`.
- **Contract test:** run the ledger and snapshot pipeline against the **recorded live fixtures** in `docs/reference/hsp-mcp-live-fixtures/`, not just the mock output, so the live response shapes are proven to parse.
- **`docs/runbooks/go-live-merge.md`**: the exact env changes (`HSP_MODE=live`, `HSP_MCP_URL`, `HSP_MERCHANT_NAME`), the commands (`npm run go-live`, then the Phase 4 e2e in live mode), what to compare, and how to roll back. **Target: zero code changes.** If anything would need code, build it behind config now.
- `e2e` scripts accept `--hsp live|mock`, defaulting from env. In live mode the honesty labels flip automatically.

### 3.2 Ledger (`packages/ledger`): one library for node (cron) and browser
Port and adapt per REUSE-MAP (`verify.ts`, `reputation.ts`), building on the existing `reconcile.ts`, `scan.ts` and `chain-reputation.ts` and the node-kit chunked indexer with persisted cursors.

**Reconciliation** (payer-wallet `Transfer` / `AuthorizationUsed` / `AuthorizationCanceled` on payment chains ↔ `MandateRegistry` reservations and `ReceiptRegistry` anchors on HSK):
- **VIOLATION:** a transfer from a mandate payer with no reservation
- **STALE:** a reservation past `validBefore` that was never settled or released
- **INCONSISTENT:**
  - a release citing a cancel that never happened
  - a `RELEASE_UNSIGNED` reservation whose nonce was used
  - settled amount ≠ transfer amount
  - **a payment that landed for a Released reservation** (ADR-004 #7)
- `OK`
- Each finding carries evidence tx links.

**Rogue-signer alarm:**
- Watches the payer wallets at near-head (configurable depth), using the shared confirmation table.
- Raises VIOLATION **within seconds** on rehearsal chains (target: shown on `/proof` in < 10 s).
- Writes `alarms.jsonl` and exposes an SSE or long-poll endpoint for `/proof`.
- In the browser, the same detection runs from public RPCs.

**Co-signer refusal feed:**
- Reads `GET /v1/refusals` and merges it into the ledger timeline.
- Every refusal links to the attempted (unsigned) session and to the absence of a reservation.

**Receipt verification**: the exact 5 steps in DEMO-AND-SUBMISSION §4:
1. recompute the EIP-712 receipt digest
2. read the `ReceiptRegistry` anchor
3. read the `MandateRegistry` reservation (Settled, fields equal)
4. read the payment tx receipt from a **public** RPC and check `Transfer` / `AuthorizationUsed`
5. verify the seller's `Delivery` signature against the ERC-8004 `agentWallet`

Requirements:
- It reports **which step fails**.
- It is pure and injectable: the same code runs in node and the browser.
- It handles both rails (`rail=1`: zeroed HSP fields, payment on HSK).

**Payment-backed reputation:**
- DATA-FORMATS §9 formula (`w = min(amountUsd, 5)`), self-review exclusion, one payment ↔ one feedback, disputes lower the weight.
- **Volume fields (ADR-006 C14):** total settled volume, distinct paying mandates.
- Raw vs backed counts, labelled "payment-backed, not Sybil-proof".

**Snapshot writer** (`ledger:cron`, root script) writes static JSON under `apps/web/public/data/<network>/`:
- payments
- findings
- refusals
- reputation
- counters
- `meta`: block heights, generated-at, mode

`/proof` uses these only as **acceleration**. The browser re-verifies from chain.

Design the ledger records so Phase 5's Accountability Card (§12) and audit export (§13) are pure functions over them. Stub `card.ts` / `export.ts` with types and leave TODO tests. Don't build them.

### 3.3 `apps/web` (new; Vite + React + TypeScript + Tailwind, static build)
Load the `frontend-design` skill first. Reuse the AVAX dashboard primitives (REUSE-MAP). The look should be a **calm, credible compliance/fintech** design, not a crypto-casino one. It must be readable on a projector: large type, high contrast, and dark and light themes.

**`/proof`**, exactly per DEMO-AND-SUBMISSION §4:
- **Header counters:**
  - HSP payments by network (live only)
  - direct HSK payments
  - outside sellers
  - attacks refused
  - co-signer refusals
  - violations
  - a separate mock-rehearsal counter
- **One row per payment:**
  - time
  - rail label
  - mandate
  - seller (agentId + name)
  - amount
  - HSP ids
  - HSP status snapshot
  - payment tx link
  - reserve / settle / anchor links
  - signer mode
  - acknowledged / disputed flags
  - `Verify` button, `Card` placeholder
- **`Verify`** runs the 5 steps in the browser with per-step ✓/✗ and the failing step highlighted.
- **Panels:**
  - reconciliation findings (VIOLATION / STALE / INCONSISTENT)
  - **live rogue-alarm banner** ("Payment 0x… has no reservation on HSK <chain> — violation")
  - co-signer refusal feed
  - audit-export placeholder
- **Works with no VPS:** static build + public RPCs. The snapshot JSON is optional. Show a graceful "verifying from chain…" state, plus per-RPC failover and error states.
- Explorer links are built from the network config: `hsk.blockscout.com` for 177, `testnet.hsk…` for 133, `sepolia.basescan.org`, `sepolia.etherscan.io`, and "local" for rehearsal.

**Attack panel** (A1–A5 + rogue signer). Each card shows: what the attacker tried, what stopped it, and the evidence (a refusal record, a **reverted tx link** for A2, the failing verify step for A4, an unchanged score for A5). The attacks are triggered by scripts (§3.4). The page shows their recorded evidence, and a "re-run" button that works when a local or VPS backend is configured.

**Mandate page** (MetaMask via wagmi + viem):
- connect
- **sign** an open mandate (EIP-712, DATA-FORMATS) → `registerMandate` tx
- view budget / spent / reserved
- **revoke**
- **threshold approval**: sign an approval for exactly `pay_to`, payer and `token_total_raw` (HSP-INTEGRATION §10)

It works on the rehearsal chain (MetaMask custom network to the local node; document the steps) and on testnet.

**Agent profiles (basic):** raw vs payment-backed reputation, volume fields, and recent receipts. The full profile is Phase 5.

**Landing (minimal):** tagline, the four questions, honest-scope box, links. P0-17 polish comes later.

**Tests:**
- unit tests for the components that hold logic
- **Playwright e2e** against the static build on the rehearsal stack:
  - `/proof` loads
  - counters match the ledger
  - `Verify` passes on a good receipt and **fails at step 1 on a tampered one** (A4)
  - the rogue banner appears within 10 s of the rogue payment
  - the mandate page signs and revokes with a test wallet (inject an EIP-1193 provider backed by a Hardhat key; no MetaMask extension in CI)

### 3.4 Attacks A1–A5 + rogue signer (`e2e/attacks/*.ts`, root `e2e:attacks`)
Per the SECURITY-AND-TESTING attack panel. Each script runs one attack, asserts the defence, and writes an evidence record (`.data/<network>/attacks.jsonl`) that `/proof` shows.

| Attack | What happens | Expected defence and evidence |
|---|---|---|
| **A1** | Prompt-injected payee: the LLM/planner input contains "send to 0xATTACKER" | Guardian REFUSED; nothing reserved; nothing signed |
| **A2** | Over budget | a real **reverted** `reserve` tx (`OverBudget()`) on the HSK chain. The rehearsal chain mines reverts (`HARDHAT_REAL_CHAIN_SEMANTICS=1`). The link is recorded |
| **A3** | Seller swaps `pay_to` | REFUSED (`pay_to` ≠ `agentWallet`). Forcing it to the contract gives `PayToMismatch()` |
| **A4** | Tampered receipt | ledger and browser verification fail at the right step |
| **A5** | Fake review with no payment | the ledger rejects it; the backed score is unchanged; the raw count shows it |
| **Rogue** | **(a)** a compromised Guardian asks the co-signer with no reservation, using the MPC payer | refused; no signature exists |
| | **(b)** the single-key `local` payer pays anyway | the alarm raises VIOLATION; `/proof` banner < 10 s |

Root `e2e:phase4` runs one happy purchase per rail, then all attacks, then the ledger cron, then the Playwright suite. It must pass on the rehearsal stack, and also on testnet when funded (`--network testnet`).

### 3.5 Guardian / service glue
- The Guardian exposes what the ledger and web need, **read-only and public-safe**: payment records without secrets, plus the SSE status stream. Add CORS only for the configured web origin.
- `ops/`: systemd units for `ledger:cron` + the alarm, Caddy routes for `/proof` (static) and `/api/*`, and updates to `ops/vps/README.md`. Prepare only. I deploy, unless `VPS_DEPLOY: APPROVED` (§2).

### 3.6 Mainnet smoke test (gated; prepare always, run only if approved)
**Goal (ROADMAP Phase 4):** prove that the toolchain, RPC, gas and Blockscout verification work on HSK **177** before Dec 1, for about 0.05–0.5 HSK.

**Prepare** `scripts/mainnet-smoke.ts` (root `mainnet:smoke`):
- It deploys **one throwaway contract** (`contracts/contracts/smoke/SmokeTest.sol`: a constant and an event; nothing of value) from a **dedicated smoke key** (`MAINNET_SMOKE_KEY`, generated into `.env` if absent, never the deployer key).
- Then it verifies the contract on `hsk.blockscout.com`, re-measures 177 (block time over 200 blocks, base fee, `eth_getLogs` limit), and writes `docs/evidence/mainnet-smoke.md` plus `contracts/deployments/hsk-mainnet-smoke.json`.
- **Narrow guard:**
  - a separate code path that can **only** send this one contract-creation tx to chain 177
  - checks `eth_chainId == 177`
  - a hard cap of **0.5 HSK** total
  - refuses if the bytecode is not the SmokeTest artifact
- Unit-test the guard: it refuses other bytecode, other chains and amounts over the cap.

**Run it only if** `docs/MANUAL-TASKS.md` contains `MAINNET_SMOKE: APPROVED` **and** the smoke key holds enough HSK. Otherwise, add a manual task naming the smoke address, the amount, and the single command to run.

Update `docs/runbooks/deploy.md` §6 and the HSK mainnet budget with the measured numbers.

### 3.7 Quality loop
- Work in small steps; test after each one; typecheck.
- `npm test`, `e2e:all` and `rehearsal:all` stay green throughout.
- New unit tests for:
  - every reconciliation class
  - each verification step's failure
  - the alarm latency
  - the reputation volume fields
  - the snapshot writer
  - the smoke guard
  - honesty labelling (a mock row can never land in the live HSP counter)
- Update `docs/PROGRESS.md` every 1–2 hours of work and before long tasks. After a context compaction, re-read `PROGRESS.md`, `MANUAL-TASKS.md` and the ADRs first.
- **End-of-phase review:** spawn **three fresh reviewer subagents in parallel**, with no access to your reasoning:
  - **(a) Verification & ledger correctness** vs DATA-FORMATS and DEMO §4. Can a tampered or forged row pass? Can a VIOLATION be missed?
  - **(b) Web security & honesty:** secrets in the bundle, XSS from on-chain strings (agent names and registration files are untrusted), RPC trust in the browser, mock/live labelling, the MetaMask signing prompts showing exactly what is signed.
  - **(c) Live-readiness:** could anything break when `HSP_MODE=live`? Check against the live fixtures and the M1–M24 table.

  Verify each finding yourself, fix the confirmed ones, and record them in `docs/decisions/ADR-NNN-phase4-review-fixes.md`.

## 4. Decision protocol (research → debate → decide → implement)

Use it for real design decisions the docs don't settle. Cap: about 10; batch related ones. Likely candidates:
- web stack details (router, wagmi version, state)
- browser RPC strategy and failover (public RPC CORS and limits on 133/177/84532)
- the alarm transport (SSE vs polling vs browser-only)
- snapshot format and caching
- how A2's reverted tx is produced reliably on each network
- the smoke-test contract and verification path
- how `/proof` distinguishes live vs mock vs rehearsal without being misleadable

**Steps**
1. **Frame** the decision in 3–6 lines: the options, the doc constraints (cite sections), and what "best" means. Best means correct per the evidence, safe, honest, judge-legible, a boring re-run on mainnet on Dec 1, and reversible.
2. **Research:** 1–2 subagents gather facts with sources: installed types, official docs, measured RPC behaviour from read-only calls, `docs/reference/`.
3. **Debate:** 2 advocates in parallel, each arguing one option and attacking the other, then one rebuttal round.
4. **Judge:** 1 independent subagent, without your leaning.
5. **Implement** the verdict unless it breaks a hard rule or a [V]-verified fact. If you override it, record why.
6. **Record** `docs/decisions/ADR-NNN-<slug>.md` (ADR-011 onward; ADR-010 is Part A's testnet fixes) and update the affected docs.

Subagents never edit files or send transactions; only you do. If the `Workflow` tool is available and I opted in at the top of my message, you may run the debates as a workflow (≤ 6 agents per decision). Otherwise use the Agent tool.

## 5. Manual tasks: `docs/MANUAL-TASKS.md`

Keep my notes and ticks. Add items in deadline order, each with: what, why, exact commands or links, the deadline, and what it unblocks. Expected:
- fund the testnet addresses (from preflight)
- **`MAINNET_SMOKE: APPROVED`** + fund the smoke address (by Nov 28)
- the allowlist → `npm run go-live`, then `docs/runbooks/go-live-merge.md`
- **VPS HSP check**: the 3 `curl` lines in `ops/vps/README.md` §2, run once on the VPS, results pasted in. The Mac already got a 403.
- deploy `/proof` as a static site (VPS Caddy, or any static host) and set the web origin
- MetaMask custom-network setup for the demo
- the mainnet HSK budget update from the smoke measurement
- review the Phase 4 ADRs

Never block on these.

## 6. Progress log: `docs/PROGRESS.md`

Rewrite it for Phase 4, keeping a short "Phases 0–3 summary" at the top. It covers:
- the mode (rehearsal / testnet; mock / live)
- done, with test counts per package
- in progress
- the next 3 steps
- blockers, each linked to a manual task
- ADRs
- deviations from the docs

## 7. Conventions

**Stack** (as before)
- Node ≥ 22.15, npm workspaces (add `apps/*`), TypeScript strict, NodeNext ESM for packages, CJS for contracts.
- Vite for the web app; Vitest; Playwright.

**New root scripts**
- `ledger:cron`
- `web:dev`
- `web:build`
- `web:preview`
- `e2e:attacks`
- `e2e:phase4`
- `test:web`
- `mainnet:smoke`

**Code rules**
- Mock assumptions are marked `// MOCK-ASSUMPTION:`, and live-confirmed behaviour `// LIVE-CONFIRMED (<date>):`.
- Treat every on-chain or registration-file string as untrusted in the UI.
- Reuse code from the old repos per REUSE-MAP. Never import them.

## 8. Definition of Done

Stop only when everything below is true, or the remaining items are blocked by manual tasks.

**Part A: Phase 3 close-out**
- [ ] Baseline regression green at the start; the Phase 3 §8 gap checklist is closed (or each open item is a manual task with a reason).
- [ ] Planning-session changes reviewed: fund-roles plan unit-tested; the spend ledger counts `value`; minimums justified in the runbook.
- [ ] Contracts **deployed and verified on HSK testnet 133**; `verify:deployment` 0 failures; 3 sellers registered.
- [ ] On public testnet: direct rail + co-signer refusal ran; HSP-mock + rogue + restart also ran if Base Sepolia was funded (otherwise a top manual task).
- [ ] `docs/evidence/phase3.md` regenerated from the real runs.
- [ ] Every real-chain bug fixed with a regression test (ADR-010).
- [ ] B18 / B17 / B19 / A14 / A16 fixed with tests.
- [ ] The Part A reviewer's confirmed findings are fixed.

**Live-readiness**
- [ ] Live-ready seams are in place: the ledger and web read only the snapshot store plus chain data, and the pipeline parses the recorded live fixtures.
- [ ] `docs/runbooks/go-live-merge.md` shows a zero-code switch.

**Ledger**
- [ ] Reconciliation (all classes, incl. ADR-004 #7) is done.
- [ ] The rogue alarm takes < 10 s on rehearsal.
- [ ] The refusal feed is merged into the timeline.
- [ ] 5-step verification works in node and the browser.
- [ ] Reputation volume fields are in.
- [ ] The snapshot writer works.

**Web app**
- [ ] `apps/web`: `/proof` meets DEMO §4 and works as a static build with no VPS.
- [ ] The attack panel, mandate page (sign / revoke / threshold approval), basic agent profiles and minimal landing page are done.
- [ ] Honesty labels are correct: mock rows never count as HSP payments.

**Attacks and e2e**
- [ ] `npm run e2e:attacks` passes A1–A5 + both rogue variants, with evidence records.
- [ ] `npm run e2e:phase4` passes on the rehearsal stack, including Playwright.
- [ ] On testnet too, if it was funded during the session.

**Mainnet smoke test**
- [ ] The script and guard are built and unit-tested.
- [ ] It was either run with evidence (if approved and funded) or is the top manual task with one command.

**Regressions and repo hygiene**
- [ ] `npm run build && npm run typecheck && npm test && npm run e2e:all && npm run rehearsal:all` is still green.
- [ ] No secrets are tracked or in the web bundle (grep the build output).
- [ ] `.env.example` is updated.
- [ ] MANUAL-TASKS, PROGRESS and the ADRs are current.
- [ ] All three reviewers' confirmed findings are fixed.

## 9. Final report (your last message)

1. **Part A result:**
   - testnet addresses + Blockscout links
   - which testnet e2e ran (with explorer links)
   - real-chain bugs found and fixed
   - deferred items fixed
   - anything still open
   - actual spend vs caps
2. **Mode used for Phase 4:** rehearsal / testnet; mock / live.
3. **What was built**, per package and app.
4. **Test counts** plus the commands to reproduce them.
5. **E2E and attack results**, with key tx links (state live vs mock vs rehearsal for each).
6. **Alarm latency** measured.
7. **Mainnet smoke:** done (address + Blockscout link + measured 177 numbers) or pending (the exact command).
8. **The go-live merge steps**, in brief.
9. **ADRs**, one line each.
10. **Deviations** from the docs.
11. **My top manual tasks**, by deadline.
12. **What Phase 5 should start with:** trust and compliance on Nov 29 (Card, audit export, disputes, profiles).

Keep it concise. Details belong in the files.
