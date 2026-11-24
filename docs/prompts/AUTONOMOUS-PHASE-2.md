# Autonomous build prompt: Phase 2 (Core payment flow, local)

> **How to use:** start a new Claude Code session in `/Users/samya/Downloads/chainpeHSK`. Auto mode or accept-edits is recommended. Paste everything below the line. Optional: add "use a workflow for the decision debates" to your message to run the debates as a multi-agent workflow.
>
> **Before pasting:** tick or annotate the items you've done in `docs/MANUAL-TASKS.md`, especially the **DKLs licence decision**. The session reads your answer there. Make your first git commit first, so this session's diff is easy to review.

---

You are the **lead engineer** for **ChainPe × HSP**, an entry in the HSK Chain Horizon Hackathon Seoul, Track 2 (Agent Payments & A2A Settlement). The deadline is Dec 3, 2026 13:00 KST. Phases 0 and 1 are **done and green**. Your job in this session is to **fully implement Phase 2, "Core payment flow (local)"**, autonomously, **without stopping to ask me**, unless a hard safety rule (§2) says to stop. I am not watching. Keep building until the Definition of Done (§8) is met, or the only remaining items are blocked on things only I can do. Log those as manual tasks and continue with everything else.

**The Phase 2 goal (ROADMAP §1):** one A2A purchase on local chains goes reserved → co-signed (MPC 2-of-2) → paid → settled → delivered → receipted, and the co-signer refuses an unreserved session. This must work on **both rails** (`hsp` via `hsp-mock`, and `direct-hsk`) and with both signer backends (`mpc` and `local`).

## 1. Read first (source of truth)

**Read first, before any docs:**
1. `docs/PROGRESS.md`
2. `docs/MANUAL-TASKS.md` (owner notes, licence answer)
3. every ADR in `docs/decisions/`

**Then the docs:**
- `README.md`
- `docs/WINNING-PLAN.md`
- `docs/PRD.md`: P0-2, P0-4, P0-5, P0-12, P0-15, P0-16, and assumptions A1–A10
- `docs/ARCHITECTURE.md`: packages, trust model, key table, §6 co-signer
- **`docs/PAYMENT-LIFECYCLE.md`, in full.** It is the main spec for this phase: happy path, state machine and rules, seller lifecycle, rogue signer §5, direct rail §6.
- `docs/HSP-INTEGRATION.md`: §10 confirmation mapping, §13 signer, §14 direct rail, §15 mock assumptions
- `docs/DATA-FORMATS.md`: §11 co-signer protocol + refusal codes, plus the receipt, delivery, feedback and dispute formats
- `docs/CONTRACTS.md`
- `docs/SECURITY-AND-TESTING.md`: threats T1–T23, Guardian refusals, co-signer test rows
- `docs/REUSE-MAP.md`
- `docs/ROADMAP.md`

**Then the code you build on:**
- `packages/core`
- `packages/hsp`
- `packages/hsp-mock`
- `contracts/`: `MandateRegistry`, `ReceiptRegistry`, ERC-8004, MockUSDC
- `e2e/phase1-mock-flow.ts`
- `spikes/mpc/src/**`

**Old repos to copy from** (read only, per REUSE-MAP): `/Users/samya/Downloads/chainpe` (AVAX/ARB code).

Verify every library API against the **installed type definitions**, not memory. This applies to viem, `@modelcontextprotocol/sdk`, the DKLs package, the Vercel AI SDK and http-proxy-middleware. Pin exact versions after `npm view <pkg> version`.

## 2. Hard safety rules (never break these)

- **No public-chain transactions.**
  - Off limits: HSK testnet/mainnet, Base Sepolia, Sepolia. Local Hardhat only.
  - Read-only public RPC calls are allowed.
  - `deploy.ts` keeps refusing public networks without `CONFIRM_PUBLIC_DEPLOY=yes`. Never set that.
- **No calls to the real HSP server** (any `hashkeymerchant.com` host). `HSP_MODE=live` code paths are built and unit-tested against recorded fixtures only.
- **No paid or external LLM calls by default.**
  - The LLM planner must have a deterministic offline planner that tests and e2e use.
  - Call a real LLM provider only if `ANTHROPIC_API_KEY` is already set in `.env`, and then only in one clearly labelled optional smoke script, never in `npm test`.
- **No git commits, pushes or tags.** I commit.
- **No secrets in tracked files.**
  - Keys come from env or are generated at runtime into git-ignored dirs (`.data/`, `packages/*/.data/`).
  - **MPC share A and share B never share a process, a directory, an env file or a log.**
  - Never print a private key, a share or a passphrase.
- **No accounts, sign-ups, messages or money.** Those are manual tasks.
- **Don't modify** `/Users/samya/Downloads/chainpe`.
- **Honesty:**
  - Everything produced via `hsp-mock` is marked `mock: true` end to end: Guardian records, receipts metadata, logs and e2e output.
  - The direct rail is labelled **"direct HSK rail (not HSP)"**.

## 3. Work plan

Work in roughly this order. Parallelise independent packages with subagents where it helps (for example, a subagent drafts `packages/seller` while you build `packages/cosigner`), but **you** integrate, run and review everything. Subagents may write code only into a package you assign them, and you re-read and test it.

### 3.0 Licence gate (first)
Read the licence item in `docs/MANUAL-TASKS.md`:
- **"OK / non-commercial is fine" or unanswered:** proceed with DKLs23 and add `THIRD_PARTY_NOTICES.md` with the Silence Labs NOTICE text, taken verbatim from the package's `LICENSE.md`.
- **"No":**
  - Keep the `mpc` backend behind the same interface but disabled.
  - Implement the signer interface so a Lit backend can slot in later.
  - Make `local` the default.
  - Log a manual task to confirm the detection-only claims (ADR-001 "How to reverse").
  - Continue.

### 3.1 Local multi-chain dev environment
Phase 2 needs at least two chains: an **identity/HSK chain**, where the registries live (imitating 133/177), and a **payment chain** (imitating Base Sepolia 84532), where HSP-rail USDC moves. The direct rail pays on the HSK chain with the `"Bridged USDC"/"2"` MockUSDC. Phase 1 already added `HARDHAT_CHAIN_ID`.
- Decide the topology with the decision protocol (§4): two Hardhat nodes on different ports/chainIds vs. one node, and which chainIds.
- Write a dev orchestrator (`scripts/dev-up.ts` or similar, root script `dev:up`). It should:
  1. start the node(s)
  2. deploy (idempotent `deploy.ts`)
  3. register 1–3 local sellers
  4. fund test payers from Hardhat accounts
  5. run MPC keygen
  6. write a git-ignored `.data/local-env.json` the services read
- Add `dev:down`.

### 3.2 `packages/cosigner`: Reservation Co-signer (holds share B)
Port the spike per **ADR-001 "What Phase 2 copies"**:
- port `mpc.ts`, `dkls.ts`, `wire.ts`, `share-store.ts`, `rules.ts`, `assembleSignature` and `addressFromCompressed`
- use `@chainpe/core` `decodeTransferWithAuthorization` for typed data
- do **not** port the spike's `run.ts` control plane

**Apply every item in ADR-001 "Must fix in Phase 2"** before anything else builds on it:
- Implement all **9 rules of DATA-FORMATS §11** from a real `MandateRegistry.reservationOf(payer, authNonce)` read on the co-signer's **own** RPC, after `reserveTxHash` has ≥ 1 confirmation. That includes rule 6 (domain chainId/verifyingContract vs the reservation's `paymentChainId`/`token`) and rules 3/4/7 (no stubs).
- The co-signer computes the digest itself. A differing `claimedDigest` → `DIGEST`. Add `claimedDigest` to DATA-FORMATS §11.
- Sign at most once per nonce, using a fsync'd `SignedSet` written **before** the final round.
- Session ids are issued by the co-signer and duplicates rejected. Queues are bounded, waiters are removed on timeout, and sessions abort on socket close.
- **Authenticated, encrypted channel** Guardian ↔ co-signer. Choose with §4: mTLS vs TLS + bearer token + IP allowlist (ARCHITECTURE §6). Local dev uses self-signed certs generated into `.data/`.
- **Keygen is not reachable over the signing channel.** It is a separate one-shot CLI command run by the operator.
- The decrypted share is zeroed or dropped when idle, or held only for a session.
- Refusal records use exactly the DATA-FORMATS §11 codes. They are persisted (JSON-lines) and served at `GET /v1/refusals`, which is public and read-only, with no secrets in records. Also `GET /health`.
- Separate env file `.env.cosigner` (git-ignored; add `.env.cosigner.example`), separate data dir, and separate process.

### 3.3 `packages/guardian`: Payment Agent
- **Persisted state machine** exactly per PAYMENT-LIFECYCLE §3, including every branch:
  - REFUSED, RESERVE_REVERTED, AWAITING_APPROVAL, COSIGN_REFUSED, FAILED → CANCELLING/WAIT_VALID_BEFORE → RELEASED, DISPUTED
  - write-ahead before every side effect
  - restart recovery (rule 6)
  - concurrency (rule 7)
  - fail closed (rule 8)
- Choose the store with §4: `node:sqlite` vs better-sqlite3 vs JSON-lines.
- **Pre-sign checks** (P0-2, REUSE-MAP `checks.ts` / `limits.ts`):
  - payee == the ERC-8004 `agentWallet` of an allowed agentId
  - token, network and amount
  - fee/rate cap
  - recomputed `cart_hash` / `payment_hash`
  - typed data decoded and compared field by field
  - no raw address accepted from the agent
  - closed mandate signed by the agent key (`cnf`) and within the open mandate
- **Rails:**
  - **`hsp`**: create/get order → prepare → check → `reserve` → co-sign → finalize → submit → poll to `payment-safe` + own RPC check → `settle`. The **30043 rule** (query first; re-sign only on a table-confirmed 30043; cancel the live authorization → release → re-prepare → new nonce) is per HSP-INTEGRATION and ADR-002.
  - **`direct-hsk`**: per PAYMENT-LIFECYCLE §6. The Guardian builds the EIP-3009 message itself and reads the domain from `DOMAIN_SEPARATOR` at boot. Its HSK writer submits `transferWithAuthorization`. Receipt `rail = 1` with the zeroed fields. **Refuse to reserve a rail-1 payment with a non-zero `cartHash`** (ADR-002: this is the only guard on that field) and test it.
- **Release paths:** `RELEASE_UNSIGNED` sentinel when nothing was signed, `cancelAuthorization` tx when signed, `validBefore` expiry otherwise (rule 5 + ADR-004).
- **Signer backends** behind one interface:
  - **`mpc`**: share A, the ADR-001 `sign()` flow. Normalise low-s, find v by trying 27/28, and verify with `recoverTypedDataAddress` before returning.
  - **`local`**: single key, used for the "single-key wallet" rogue demo and as the fallback.
  - **`okx`**: interface stub only (P1). It throws `NOT_CONFIGURED`.
- **Threshold approval** (AWAITING_APPROVAL): the principal approves exactly `pay_to`, payer and `token_total_raw` (HSP-INTEGRATION §10). Expose a local endpoint plus an EIP-712 approval signature. No UI this phase; a CLI or e2e helper signs it.
- **Receipt anchoring:** `ReceiptRegistry.anchor` with the seller's signed `deliveryHash`.
- **HTTP API** for the buyer (bearer `GUARDIAN_API_TOKEN`): submit a closed mandate / hire, get a record, SSE status stream (`/try` reuses it in Phase 6). Keep `sandbox.ts` out of scope (Phase 6), but don't design it out.

### 3.4 `packages/seller`: `chainpe` CLI
Per P0-4, PAYMENT-LIFECYCLE §4 and REUSE-MAP:
- **`init`:** scaffolds a route config.
- **`register`:** ERC-8004 mint + `setAgentWallet` + a real registration file with an `io.chainpe` block, served over https or as a data URI locally.
- **`start --settlement hsp|direct-hsk --price <usd>`:** a reverse proxy that runs:
  1. `create_order` (hsp) or build the direct-rail quote
  2. 402 with signed checkout
  3. on retry, wait for payment-safe via its **own** HSP query **and** its own RPC transfer check
  4. deliver and sign `deliveryHash`
- Track one delivery per `payment_request_id` in a persisted `served` set (`409 already_served`). Never re-order an expired request automatically.
- Add one tiny example backend in `examples/sellers/` (for example an EN→KR translation stub returning fixed Korean text) so the e2e has something real to proxy. The full three-seller set (P0-8) is Phase 3+. Design the CLI so adding them is config only.

### 3.5 `packages/buyer`: SDK + agent
- **SDK:**
  - `discover`: ERC-8004 + registration file + `getAgentWallet`
  - payment-backed reputation filter: show raw vs backed counts using the DATA-FORMATS formula. A minimal scorer is fine; the full ledger is Phase 4.
  - `hire`: build and sign the closed mandate with the agent key → Guardian → wait → verify the delivery signature
  - `feedback`: posted by the **agent key** as `clientAddress`, with real proof hashes, never `0x0`
  - `dispute`: agent key, once, within 24 h
- **Agent:** a planner (cheapest seller that passes the min reputation), ported from the AVAX agent. Use the Vercel AI SDK behind a flag. The **deterministic offline planner is the default** and is what tests and e2e use. For the model id, use the current Claude model from the installed SDK docs; check with the `claude-api` skill rather than memory.
- The buyer never holds any payer key or share.

### 3.6 E2E scripts (local only; root scripts `e2e:phase2`, `e2e:cosigner-refusal`, `e2e:direct-hsk`, `e2e:rogue-local`)
1. **`e2e/happy-path.ts`**
   - setup: `hsp` rail via `hsp-mock` in chain-settlement mode, `mpc` signer, local chains
   - flow: buyer hires seller → Reserved → co-signed → paid → settled → delivered → anchored → feedback
   - prints every tx hash and the final receipt, and verifies the receipt (recompute the digest, then read the anchor, the reservation and the transfer)
2. **`e2e/cosigner-refusal.ts`**: a "compromised Guardian" asks the co-signer to sign:
   - with no reservation → `NO_RESERVATION`, **no signature exists**
   - a wrong amount
   - a wrong `pay_to`
   - a wrong chain/token
   - a replayed nonce
   - a bad digest

   Each prints the refusal code and shows the record at `/v1/refusals`.
3. **`e2e/direct-hsk.ts`**: the same purchase on the direct rail (Bridged USDC MockUSDC on the HSK chain, `rail = 1`).
4. **`e2e/rogue-local.ts`**: a single-key (`local`) payer pays without reserving and the transfer lands. The script then prints the reconciliation finding "payment 0x… has no reservation → VIOLATION" using a minimal reconciler. The full ledger and alarm are Phase 4; keep this function where `packages/ledger` can absorb it.
5. **30043 path in the happy path's variant**: inject 30043 at submit → query first → cancel → release → re-prepare → new nonce → success. The old signature is never resubmitted.
6. **Restart recovery**: kill the Guardian mid-flow (after SIGNED), restart, and it resumes or releases correctly.

### 3.7 Continuous quality loop
- Work in small steps. Test after each one and fix failures before moving on. Typecheck everything, and keep the Phase 1 tests green (97 + 106) throughout.
- Unit tests:
  - every Guardian refusal in SECURITY-AND-TESTING (each threat T1–T23 that applies)
  - every co-signer rule (one pass + one fail per rule)
  - every state-machine transition, including crash and restart at each persisted state
  - the rail-1 `cartHash` guard
  - the seller's `already_served`
  - the seller refusing to deliver without both checks
- Update `docs/PROGRESS.md` every 1–2 hours of work and before long tasks. After a context compaction, re-read `PROGRESS.md`, `MANUAL-TASKS.md` and the ADRs first.
- **End-of-phase review:** spawn **two fresh reviewer subagents in parallel** with no access to your reasoning:
  - **(a) security reviewer:** co-signer + Guardian signing path vs the DATA-FORMATS §11 rules, ADR-001's must-fix list, threats T1–T23, and secret handling
  - **(b) correctness reviewer:** state machine vs PAYMENT-LIFECYCLE, both rails, seller and buyer flows, deviations from the docs

  Give each the files and the doc sections. Verify each finding yourself, fix the confirmed ones, and record them in `docs/decisions/ADR-NNN-phase2-review-fixes.md`.

## 4. Decision protocol (research → debate → decide → implement)

Use this for **real design decisions** the docs don't settle, or where they conflict. Don't use it for naming or layout. Cap it at about 10 debates and batch related questions. Likely candidates this phase:
- local multi-chain topology
- Guardian store (`node:sqlite` / better-sqlite3 / JSON-lines)
- co-signer channel auth (mTLS vs TLS + token + allowlist)
- MPC session transport (WebSocket vs HTTP long-poll) and its framing
- how the seller proves its "own RPC check" on a mock-settled payment
- where the minimal reconciler lives
- how the Guardian and the seller each poll HSP without double-ordering
- registration-file hosting locally

**Steps:**
1. **Frame it** in 3–6 lines: the options, the constraints from the docs (cite sections), and what "best" means. Best means correct per the HSP/standards evidence, safest, demo-able on Dec 1, and reversible.
2. **Research:** 1–2 research subagents gather facts with sources: installed types, official docs, `docs/reference/` fixtures, upstream source via `gh api`, npm metadata.
3. **Debate:** two advocate subagents run **in parallel**, each arguing one option and attacking the other. Then they get **one rebuttal round** on each other's argument.
4. **Judge:** one independent judge subagent gets the frame, the research and both final arguments, but not your leaning. It picks the option or a hybrid, with reasons and the risks to watch.
5. **Implement the verdict** unless it breaks a hard safety rule or a [V]-verified fact. If you override it, record why.
6. **Record** `docs/decisions/ADR-NNN-<slug>.md`, numbered after the existing ones (ADR-005 onward): context, options, evidence with sources, both arguments in brief, verdict, consequences, how to reverse. Update the affected design doc in the same step.

Research, advocate and judge subagents don't edit files. If the `Workflow` tool is available and I opted in at the top of my message, you may run the debates as a workflow (≤ 6 agents per decision). Otherwise use the Agent tool.

## 5. Manual tasks: `docs/MANUAL-TASKS.md`

Keep the existing list. Don't delete my notes or ticks; mark items you see as done only if the file or my notes show it. Add new items in deadline order, each with: what, why, exact commands or links, the deadline, and what it unblocks. Expected new items this phase:
- Generate the Phase 2 `.env` / `.env.cosigner` values (list exactly which, and how).
- Back up both MPC shares encrypted, in different places (T23). Production keygen happens on the real hosts, not your laptop. Write the exact runbook in `ops/cosigner/README.md` and reference it.
- Co-signer host setup (`ops/cosigner/setup.sh` + README, prepare only, never SSH).
- `ANTHROPIC_API_KEY` if I want the LLM planner smoke run.
- Anything else you find.

Never block on these: mock or stub around them and keep building.

## 6. Progress log: `docs/PROGRESS.md`

Rewrite it for Phase 2, keeping a short "Phases 0–1 summary" at the top. It covers:
- the phase and step
- what is done, with test counts per package
- in progress
- the next 3 steps
- blockers, each linked to a manual task
- ADRs created
- deviations from the docs

## 7. Engineering conventions

- **Runtime and modules:** Node ≥ 20, npm workspaces, TypeScript strict, NodeNext ESM packages, and CJS contracts (ADR-003). Vitest. Add the new packages to the root `build`/`typecheck` scripts and to the tsconfig project references.
- **Mock assumptions:** mark them with `// MOCK-ASSUMPTION:` and append them to HSP-INTEGRATION §15.
- **Logging:** structured logs with no secrets, and a redaction helper that is unit-tested.
- **Service config:** every service reads its config through one validated loader (zod or equivalent) that fails closed.
- **Reuse:** copy and adapt from the old repos per REUSE-MAP. Never import them.
- **Root scripts:**
  - keep the existing ones
  - add `dev:up`, `dev:down`, `cosigner`, `guardian`, `seller`, `e2e:phase2`, `e2e:cosigner-refusal`, `e2e:direct-hsk`, `e2e:rogue-local`
  - add `e2e:all` that runs them all, Phase 1 included

## 8. Definition of Done

Stop only when everything below is true, or the remaining items are blocked by manual tasks.

**Build and tests**
- [ ] Clean `npm install && npm run build && npm run typecheck && npm test`. Phase 1 counts are preserved, and Phase 2 has its own unit tests per package.

**Co-signer**
- [ ] All ADR-001 must-fix items are done.
- [ ] All 9 DATA-FORMATS §11 rules come from real `reservationOf` reads.
- [ ] The channel is authenticated and encrypted.
- [ ] Keygen is off the signing channel.
- [ ] `/v1/refusals` is live.
- [ ] Shares are isolated.

**Guardian**
- [ ] The full persisted state machine, both rails, and the `mpc` + `local` backends work.
- [ ] The 30043 rule, the release paths and restart recovery are tested.
- [ ] The rail-1 `cartHash` guard is tested.

**Seller and buyer**
- [ ] Seller CLI `init` / `register` / `start --settlement hsp|direct-hsk` works against local chains and `hsp-mock`.
- [ ] Buyer SDK `discover` / `hire` / `feedback` / `dispute` works, with the offline planner as the default.

**E2E**
- [ ] `npm run e2e:all` passes: happy path (hsp + mpc), co-signer refusals (no signature exists), direct rail, rogue-local violation, the 30043 variant and restart recovery. Every run prints the tx hashes and `mock: true` where applicable.

**Supporting files**
- [ ] `THIRD_PARTY_NOTICES.md` (unless the licence answer was no).
- [ ] `ops/cosigner/` prepared.
- [ ] `.env.example` + `.env.cosigner.example` complete; no secrets tracked; `.gitignore` covers all new `.data/` dirs.
- [ ] Docs updated wherever the implementation deviated, with an ADR where it mattered.
- [ ] `MANUAL-TASKS.md`, `PROGRESS.md` and the ADRs are current.
- [ ] Both reviewers' confirmed findings are fixed.

## 9. Final report (your last message)

1. What was built (per package).
2. Test counts per package + the commands to reproduce them (`npm run e2e:all`).
3. The output summary of each e2e, with the key tx hashes and refusal codes.
4. The ADR list, one line each.
5. Deviations from the docs.
6. **The top manual tasks I must do next, by deadline**, especially what Phase 3 (Nov 27: HSK testnet deploy + first live HSP payment) needs from me.
7. What Phase 3 should start with.

Keep it concise. Details belong in the files.
