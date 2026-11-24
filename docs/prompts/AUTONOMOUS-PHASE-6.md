# Autonomous build prompt: Phase 6 (Judge experience + ecosystem, then the contract freeze)

> **How to use:** start a new Claude Code session in `/Users/samya/Downloads/chainpeHSK`. Auto mode or accept-edits is recommended. Paste everything below the line. Optional: add "use a workflow for the decision debates".
>
> **Status when this prompt was written (Nov 25, after verifying Phase 5):**
> - **Phase 5 is green, re-run independently in ONE pass** (`build → typecheck → test → e2e:all → rehearsal:all → e2e:phase4 → e2e:phase5`, exit 0):
>   - contracts **110**
>   - Vitest **375** + 1 skipped (golden-live), 0 todo
>   - dispute e2e 10/10
>   - Playwright 5 + 10
> - **On-chain check:** the testnet dispute tx `0x23e91ad8…55d6` succeeded on 133. It went to ReceiptRegistry `0xeF57…15D0` and emitted `ReceiptDisputed`.
> - **Phase 5 is on public testnet:** 9 Cards and 9 exports; `verify-export` 18/18; `docs/evidence/phase5.md`. **No contract changes since Phase 3.**
> - **Open:**
>   - **no git commits at all**
>   - the mainnet smoke test is not run (no approval)
>   - `/proof` is not deployed
>   - HSP allowlist: 403 on all IPs, so everything is HSP mock and live-ready
>   - the funder needs ≥ 0.05 HSK
>   - `MANUAL-TASKS.md` has piled up duplicated items across phases
>   - the Phase 5 "final regression" had to be run in two pieces (a Playwright spec-pinning bug, since fixed)
>
> **Before pasting (recommended):**
> - **Commit.**
> - Top up the funder `0xC58D4bd2505fCeA07419ccde1E2C9d83BD607b45` (0.1 HSK, https://faucet.hsk.xyz).
> - Optional gate lines in `docs/MANUAL-TASKS.md`:
>   - `MAINNET_SMOKE: APPROVED` (+ fund the smoke key)
>   - `VPS_DEPLOY: APPROVED` (needed to host `/try` for judges)
>   - `ALLOWLIST: CONFIRMED …`
> - Optional env in `.env`:
>   - `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET` (real Cloudflare Turnstile keys)
>   - `OKX_API_KEY` / `OKX_SECRET_KEY` / `OKX_PASSPHRASE` / `OKX_PROJECT_ID` (OKX Developer Portal)
>   - Without them the session uses Turnstile's official test keys and a recorded-contract OKX mock, labelled as such.

---

You are a **senior blockchain engineer** and lead engineer for **ChainPe × HSP**, an entry in the HSK Chain Horizon Hackathon Seoul, Track 2 (Agent Payments & A2A Settlement). The submission deadline is Dec 3, 2026 13:00 KST.

**This is the last build phase before mainnet:**
- **The contract code freezes at the end of this phase (Nov 30).**
- The mainnet deploy plus the final evidence batch are Dec 1 (Phase 7).
- Submission is Dec 2 (Phase 8).

After this session, Phase 7 must be a boring re-run of scripts on chain 177.

Phases 0–5 are **done and green**:
- contracts 110, Vitest 375
- `e2e:all`, `rehearsal:all`, `e2e:phase4`, `e2e:phase5`
- testnet evidence for Phases 3 and 5
- Prevention-mode MPC payer, both rails, receipts, the 5-step browser verify, the rogue alarm, attacks A1–A5
- Accountability Card, audit export, disputes, profiles

Your job in this session has three parts:
- **Part A:** close out Phase 5, and harden the regression into one command.
- **Part B:** **fully implement Phase 6.** That covers the judge sandbox `/try`, the open registry for outside builders, the OKX signer backend, the Claude Desktop MCP server, the A2A surface, and public presence.
- **Part C:** the full test sweep, a mainnet-fork rehearsal, and the **contract freeze**.

Work autonomously, without stopping to ask me, unless a hard rule in §2 says to stop. I am not watching. Keep building until the Definition of Done in §8 is met, or the only remaining items are blocked on things only I can do. Log those as manual tasks and keep going.

**Phase 6 sources** (read them; don't re-derive):
- ROADMAP §1 Phase 6 and §3 (risks)
- PRD P0-13 (`/try`), P0-17 (public presence), P1-1 (OKX), P1-2 (open registry), P1-3 (MCP), P1-4 (A2A)
- DEMO-AND-SUBMISSION §2 (the "Try it yourself" CTA), §4 (`/try`), §5 (the submission checklist needs live `/proof` and `/try` URLs)
- SECURITY-AND-TESTING T15, T21 and the `/try` checklist lines
- ARCHITECTURE §2 (the okx signer, `POST /v1/sandbox/hire` + SSE) and the sandbox agent key row
- DATA-FORMATS §7 (the SSE stream `/try` reuses) and §8 (the registration file)

**ROADMAP exit criterion:**
- a judge-style run from a **clean browser in < 2 min on testnet**
- **≥ 1 outside seller registered** (a seller we don't control; if none appears in time, the flow is proven end to end with a clearly labelled "self-test outside seller" and a manual task to recruit one)
- all tests green
- **contracts frozen**

## 1. Read first

1. `docs/PROGRESS.md`, `docs/MANUAL-TASKS.md`, every ADR (especially ADR-007 D7 on the co-signer topology, ADR-011 web rules, ADR-013/014/015)
2. `README.md`, `docs/WINNING-PLAN.md`, the PRD, ARCHITECTURE, DATA-FORMATS §7–§8, the DEMO, SECURITY
3. `docs/runbooks/deploy.md` (§6 mainnet unlock), `docs/runbooks/go-live-merge.md`, `ops/vps/README.md`
4. The code:
   - `packages/guardian` (API, signers incl. `signers/okx.ts`, the SSE events)
   - `packages/buyer` (SDK, planner)
   - `packages/seller` (`chainpe init / register / start`)
   - `apps/web`
   - `scripts/` (profile ROLES incl. `sandboxAgent`, deploy and register scripts)
   - `e2e/`

Old repos (read only): `/Users/samya/Downloads/chainpe`, the AVAX repos (REUSE-MAP: sandbox, MCP and SDK pieces).

**External APIs you must research from primary sources before coding** (the research step of §4), saving the docs you rely on under `docs/reference/`:
- **OKX Agentic Wallet / OKX Wallet-as-a-Service:**
  - the signing API for EIP-712 typed data (`TransferWithAuthorization`) on Ethereum Sepolia
  - the auth scheme (API key, HMAC signature, passphrase, project id)
  - rate limits and the sandbox
  - **whether the key really is TEE-held**, and the exact wording of the claim we may make
- **Model Context Protocol:** `@modelcontextprotocol/sdk`, the current stable version and its stdio server API (from the installed types) and the Claude Desktop config format.
- **A2A protocol:** the current agent-card schema (`/.well-known/agent-card.json`, its field names and spec version) and JSON-RPC `message/send`.
- **Cloudflare Turnstile:** the server-side `siteverify` API, and the official **test keys** (always-pass and always-fail).

Verify every library API against the **installed type definitions**. Pin exact versions after `npm view`. Every new web dependency needs an ADR reason.

## 2. Hard rules (never break these)

**Chains**
- Allowed writes: local Hardhat, plus HSK testnet 133, Base Sepolia and Eth Sepolia only through `TxSender`, within its chain-id allowlist and the session caps (≤ 25 test-USDC, ≤ 1 per payment, ≤ 5 testnet HSK incl. value).
- Funding between our role addresses only via `npm run fund:roles` (incl. `--auto`).
- **The open registry pays gas only for registrations on testnet 133.** It has a per-registrant cap, a global daily cap and a kill switch, and it never sends value to outside addresses (see §3.2).
- **HSK mainnet 177: no writes**, except `mainnet:smoke` through its own guard, if `MAINNET_SMOKE: APPROVED` is present and the key is funded.
- Do **not** add 177 to `SEND_ALLOWED_CHAIN_IDS`. Prepare that change as a **reviewed, unapplied patch** for Phase 7 (§3C.3).
- **The mainnet-fork rehearsal** (§3C.2) runs only against a **local Hardhat fork** of 177. It never broadcasts to the real 177 RPC; a guard test proves that.

**Contracts: freeze at the end of this phase**
- Prefer **no contract changes**. If one is truly required, it must happen **before** the freeze and needs all of the following:
  - an ADR
  - a failing test first
  - the ADR-008 audit checklist re-run on the diff
  - a scripted testnet redeploy (`deploy:testnet → verify:testnet → verify:deployment → register:testnet`)
  - regenerated Phase 3 and 5 evidence
- After the freeze, contract sources and bytecode are locked by `contracts/FROZEN.json` (§3C.4).

**Live HSP**
- Contact it only if:
  - `docs/MANUAL-TASKS.md` contains `ALLOWLIST: CONFIRMED`
  - every egress IP family the process uses is on that line
  - the Cloudflare latch is clear
- Then follow `go-live-merge.md` with the `LiveGuard` limits. Otherwise use `HSP_MODE=mock` everywhere.
- **Never probe `/health`.**
- **The `/try` sandbox in mock mode is labelled "HSP mock" on every screen and in its Card.** A sandbox run never counts as an HSP payment.

**OKX**
- Only with real credentials present in `.env`. Otherwise use a **recorded-contract mock** of the OKX HTTP API, built from the docs you saved, and label it `okx (mock — no API key)`.
- **Never claim Prevention mode for `okx`.** That backend is detection only (the rogue alarm), as ARCHITECTURE §3 says.
- Testnet only (Eth Sepolia). Within the same caps.

**`/try` sandbox (T21)**
- It uses the **sandbox mandate only**, bound to `SANDBOX_AGENT_KEY`, with a tiny budget (≤ 1 test-USDC total by default) and a per-payment cap.
- Captcha verified **server-side**.
- Per-IP and global rate limits.
- A **kill switch** (env and file).
- A fixed task list: free-text input is length-capped and never reaches a payee field.
- No endpoint lets a visitor choose `pay_to`, the amount or the network.

**VPS**
- No SSH unless `docs/MANUAL-TASKS.md` contains `VPS_DEPLOY: APPROVED`.
- With approval, you may SSH to `root@189.72.154.215` only for the `ops/` scripts: the Guardian, sellers, sandbox and the static `/proof` + `/try`.
  - Take an inventory first; don't touch existing services.
  - **Never put co-signer share B on the VPS together with share A.**
  - Never curl HSP outside the gate.

**Honesty labels**
- Everywhere, as before: "HSP mock", "direct HSK rail (not HSP)", "local rehearsal", "outside seller (identity not vetted)", "self-test outside seller".
- Plus the signer mode on every row and Card: `mpc` (Prevention), `local` / `okx` (detection only).

**Repo and secrets**
- No git commits, pushes or tags.
- No secrets in tracked files, the web bundle or MCP / A2A responses.
- Never print keys, shares, API secrets or passphrases. Back up `.env` before edits, and never overwrite values.

**Other**
- No messages, sign-ups, social posts, forms or faucet automation. Recruiting outside sellers is my job; you prepare the material.
- Don't modify `/Users/samya/Downloads/chainpe`.

## 3A. Part A: close out Phase 5 (do this first)

### A1. Baseline, one command
1. Add a root script **`regress`**: `build → typecheck → test → e2e:all → rehearsal:all → e2e:phase4 → e2e:phase5` (later also `e2e:phase6`).
   - Each Playwright stage is pinned to its own spec, and a test proves no spec is picked up twice.
   - It prints a summary table (suite → counts → time) and exits non-zero on the first failure.
2. Run it and confirm it is green.
3. Re-read `docs/prompts/AUTONOMOUS-PHASE-5.md` §8, and list every item that is not yet true in `PROGRESS.md`. Close each one, or make it a manual task with a reason.

### A2. Recorded items: decide
For each item in ADR-015 "Recorded" and ADR-013, decide **fix now** or **keep recorded**, with a one-line reason in ADR-016:
- the Base Sepolia L1 data fee missing from TxSender actuals: **fix now** (spend accounting must be exact before mainnet; add the OP-stack `GasPriceOracle` read, with a test)
- the residual Base Sepolia scan race
- the `verified` / `label` bytes in exports
- the C5–C8 / C10 HSP edge shapes

### A3. `MANUAL-TASKS.md` hygiene
- Rewrite it into **one deduplicated list ordered by deadline**. Keep every note and tick of mine verbatim in a "History" section at the bottom.
- Each item says: what, why, the exact command or link, the deadline, and what it unblocks.
- Merge the repeated commit, smoke, `/proof`, funder, allowlist and mainnet-budget items.

### A4. Sign-off
- Write `docs/decisions/ADR-016-phase5-closeout.md`.
- Run `npm run regress` and confirm it is green.
- **Spawn one fresh reviewer subagent** on the Part A diff. Fix what it confirms.

## 3B. Part B: Phase 6 work plan

### 3.0 Mode
Record the mode in `PROGRESS.md`: rehearsal plus which testnet steps are funded; mock or live HSP; OKX real or mock; Turnstile real or test keys; whether the VPS is approved.

### 3.1 `/try`: the judge sandbox (P0-13, DEMO §4, T21)
**Backend:** a `sandbox` module in the Guardian service or a thin separate service. Choose in D1.
- `POST /v1/sandbox/hire {taskId, input, captchaToken}`:
  1. Verify Turnstile server-side.
  2. Apply the rate limits (per IP, global per hour and per day) and the kill switch.
  3. Map the task id to a fixed seller and a fixed price.
  4. The **buyer SDK, holding the sandbox agent key**, runs the normal flow: discover → 402 → closed mandate under the sandbox mandate → Guardian → co-signer → payment → delivery → receipt.
- The response is `{checkoutHash}`. The browser follows the existing SSE `GET /v1/payments/:checkoutHash/events`.
- `GET /v1/sandbox/status` returns the remaining sandbox budget (from the chain), rate-limit headroom and the kill-switch state.
- **Sandbox mandate tooling** (`scripts/sandbox-mandate.ts`) registers it, shows it, and tops up or rotates it on testnet. It is regenerated per network (Phase 7 re-runs it on 177).
- **Abuse tests:**
  - a missing or wrong captcha
  - rate-limit overflow
  - budget exhaustion
  - the kill switch
  - oversized or hostile input
  - an attempt to set `pay_to` / amount / network (all rejected)
  - concurrent hires (no double spend past the budget; the on-chain `reserve` enforces it and the test proves it)

**Frontend** (`apps/web` `#/try`):
- No wallet. Pick one of 3 tasks, optionally edit the input, solve the captcha, press **Hire**.
- A **live timeline**, one step per state with an explorer link at every step: reserve → co-sign → payment → settle → delivery → anchor.
- It ends on the **Accountability Card** and a link to the new `/proof` row.
- It shows the remaining budget, and clear states for "sandbox paused" and "rate-limited".
- It works on the static host when `VITE_SANDBOX_API_URL` points at a backend. Without one it shows "the sandbox needs the live backend" plus a recorded run.

**Judge timing:** measure clean browser → Card on testnet. The target is **< 2 min**. If the 133 confirmation waits make that impossible, show progress honestly and record the measured time.

### 3.2 Open registry for outside builders (P1-2)
- **`scripts/register-external.ts`** (+ `npm run register:external`). It registers an outside seller's ERC-8004 identity on testnet **from our registrar key, paying gas**.
  - Input: the seller's `agentWallet` and registration file (URL or `data:`), validated as untrusted. The schema is DATA-FORMATS §8, size-capped, `https:` only.
  - **The seller proves control of `agentWallet`** by signing an EIP-712 `RegisterRequest{agentWallet, agentURIHash, nonce, expiresAt}`. No signature, no registration.
  - Caps: one registration per agentWallet, a global daily cap, a kill switch, and a gas cap per registration. Every registration is logged to `.data/<network>/external-registrations.jsonl`, which `/proof` shows.
  - The output records the network and is **re-runnable on 177** in Phase 7 from the same signed requests, if they haven't expired. Design the expiry so Phase 7 can reuse them, or document the re-sign step.
- **Seller onboarding:** `npx chainpe init → register (prints the signed request) → start`. Write `docs/runbooks/outside-seller.md`, a one-page quickstart I can send to builders (HSP vs direct rail, price, endpoint, what's on chain).
- A **self-test outside seller**: run the whole flow with a fresh key on a separate seller process, labelled "self-test outside seller" (never counted as outside in the `/proof` counter), and hire it once on testnet.
- The `/proof` "outside sellers" counter counts only registrations via the open registry whose `agentWallet` is not one of our roles. That rule needs a test.
- Note the A9 question for me in MANUAL-TASKS: may outside sellers' HSP orders run under our `merchant_name`?

### 3.3 OKX signer backend (P1-1)
- Implement `packages/guardian/src/signers/okx.ts` against the OKX API you researched:
  - signs the EIP-3009 `TransferWithAuthorization` EIP-712 payload for Eth Sepolia USDC
  - HMAC request auth
  - timeouts and retries that are **safe for signing**: never sign twice for one reservation, and keep an idempotency key per `authNonce`
  - the 65-byte signature is checked locally (recover == the OKX wallet address) before use
- **Config-only switch:** `GUARDIAN_SIGNER=okx`, with the address read from OKX and checked against the mandate's payer.
- **Recorded-contract mock** (`packages/guardian/test/okx-contract/`) is built from the saved OKX docs. CI uses it. With real keys, an `e2e/okx-sepolia.ts` run makes one real payment on Eth Sepolia.
  - Without keys, the e2e runs against the mock, labelled "okx (mock — no API key)".
- **Rogue alarm coverage:** the OKX payer address is added to the watched payers. A test shows an unreserved OKX-signed transfer raises VIOLATION.
- `/proof` and the Card show the signer mode `okx`, plus a "detection only" note.

### 3.4 Claude Desktop MCP server (P1-3, new `packages/mcp`)
- **Tools:**
  - `find_agents` (ERC-8004 + payment-backed reputation)
  - `hire_agent` (through the buyer SDK under a configured mandate; refuses beyond the mandate budget; returns the Card)
  - `mandate_status` (budget / spent / reserved / remaining from chain)
  - `list_receipts` (with Verify results)
- It uses the stdio transport. Inputs are schema-validated, and on-chain strings are returned as data, never as instructions.
- `hire_agent` requires an explicit `confirm: true` argument.
- The **MCP server holds only an agent key**, never a payer share.
- Write `docs/runbooks/claude-desktop.md` with the exact `claude_desktop_config.json` snippet.
- **Tests:** an in-process MCP client calls each tool on rehearsal; `hire_agent` runs a real flow on rehearsal.

### 3.5 A2A surface (P1-4)
- Each seller serves `/.well-known/agent-card.json` (the current A2A schema you verified: name, description, url, version, capabilities, skills, pricing extension pointing at the 402 flow, and the ERC-8004 agentId + registry as an extension).
- JSON-RPC `message/send` maps to the same paid task flow: an unpaid call answers with the payment requirement; a paid call returns the delivery and its signed `deliveryHash`.
- **Tests:** schema validation against the spec's JSON schema (saved under `docs/reference/a2a/`), and a JSON-RPC round trip on rehearsal.
- The registration file's `services` list includes the A2A endpoint.

### 3.6 Public presence (P0-17, overdue)
- Polish the landing page: the four questions, what's unique, the honest-scope box, a **public roadmap** section (Phases 0–8 with status), links to `/proof`, `/try`, the repo and docs.
- Make it projector-readable, in both themes.
- Prepare `docs/submission/` drafts: the BUIDL description (DEMO §5 checklist), a 6-slide deck outline, the teaser storyboard, and the README "judge quickstart". These are drafts for me. **Never post anything.**

### 3.7 Phase 6 e2e
Root **`e2e:phase6`**, on rehearsal and `--network testnet`:
1. The sandbox hire, from captcha to Card, with the Playwright `/try` flow (Turnstile test key) and its timing.
2. The sandbox abuse cases.
3. The open registry (signed request → registration → self-test seller → hired once).
4. OKX (real or mock, labelled) with its alarm check.
5. The MCP tools.
6. The A2A round trip.
7. The cron, then Playwright `/proof` with the new rows.

Regenerate `docs/evidence/phase6.md` from the testnet run.

## 3C. Part C: sweep, mainnet-fork rehearsal, freeze

### C1. Full sweep
- `npm run regress` (incl. `e2e:phase6`) is green.
- A Playwright run from a **clean browser profile** against the testnet static build: `/`, `/try`, `/proof`, a Card, a profile, the statement download, the mandate page.
- Lighthouse or axe accessibility on `/`, `/try` and `/proof`, with no serious violations.
- **Bundle secret scan** on the final build.

### C2. Mainnet-fork rehearsal (read-only against 177)
- Start Hardhat forking **HSK mainnet 177** from the public RPC at a recent block. This is a local fork and nothing is broadcast. A test proves the sender's RPC is the local fork.
- Run the exact Phase 7 pipeline against it: `deploy` (with mainnet params: Bridged USDC `0x054e…8D0a`, the 177 chain config, 500 gwei base fee) → `verify:deployment` → `register-sellers` → `register-external` replay → sandbox mandate → one purchase per rail (the direct rail with forked Bridged USDC, using an impersonated holder on the fork only) → cron → `verify-export`.
- **Measure gas per step at the real 177 base fee**, then update the mainnet HSK budget in `deploy.md` and MANUAL-TASKS with the exact numbers and ≥ 2× headroom.
- This is the Phase 7 dress rehearsal. Every surprise becomes a fix with a regression test (ADR-017).

### C3. Phase 7 unlock patch (prepared, NOT applied)
- Write the reviewed diff that adds 177 to the sender allowlist, with mainnet spend caps and the mainnet funding table, as `ops/phase7/mainnet-unlock.patch`.
- Also write `docs/runbooks/mainnet-day.md`: the Dec 1 hour-by-hour script, every command, expected outputs, rollback, and what to do if HSP is still mock.
- A test applies the patch to a temp copy and runs the guard tests on it. The patch is **not** applied to the working tree.

### C4. Contract freeze (end of phase)
- `contracts/FROZEN.json`: for each contract, the source file hashes, the compiler settings, the creation bytecode hash and the deployed runtime bytecode hash on testnet.
- A Hardhat or Vitest test **fails if any contract source or the compiled bytecode differs from `FROZEN.json`**. The mainnet deploy script refuses to deploy bytecode that is not in `FROZEN.json`.
- It is the same bytecode that runs on testnet: prove `FROZEN.json` runtime hashes == `eth_getCode` on 133 (immutable-aware).
- Write ADR-018, "Contract freeze", and add a MANUAL-TASKS item: "commit + tag `contracts-frozen-2026-11-30`" (I tag; you don't).

### C5. End-of-phase review
Spawn **three fresh reviewer subagents in parallel**, with no access to your reasoning:
- **(a) Sandbox and registry abuse:**
  - T21, T15
  - captcha bypass, rate-limit races, budget races
  - registry gas drain, spam registrations
  - honesty labels on `/try`
- **(b) Signer and integration safety:**
  - OKX double-sign and idempotency
  - the Prevention vs detection claims
  - MCP tool safety (confirm, budget, prompt injection via on-chain strings)
  - A2A payment mapping
- **(c) Mainnet readiness:**
  - the fork-rehearsal fidelity
  - the unlock patch
  - `FROZEN.json` correctness
  - `mainnet-day.md` completeness
  - spend caps and budget numbers

Verify each finding yourself, fix the confirmed ones, and record them in ADR-019 "phase6-review-fixes".

## 4. Decision protocol (research → debate → decide → implement)

Cap: about 8; batch related ones. Likely candidates:
- **D1:** where the `/try` sandbox backend runs (a Guardian module vs a separate service), and how the static site reaches it (CORS, origin pinning).
- **D2:** captcha (Turnstile vs hCaptcha) and the rate-limit store (in-memory vs file vs SQLite) for a single-host demo.
- **D3:** OKX integration path (which OKX product and API; whether EIP-712 typed-data signing on Sepolia is supported). If it is **not** supported, decide the honest fallback and record it.
- **D4:** the open-registry signed request, its expiry, and replay onto mainnet in Phase 7.
- **D5:** the MCP SDK version and transport, and the `hire_agent` confirmation UX.
- **D6:** the A2A spec version and how the 402 payment requirement maps onto `message/send`.
- **D7:** the mainnet-fork tool (Hardhat fork vs anvil) and how the fork pins the block and mimics the 177 fee market.
- **D8:** what `FROZEN.json` hashes, and how to compare it against deployed code with immutables.

**Steps**
1. **Frame** the decision in 3–6 lines: options, doc constraints (cite sections), and what "best" means. Best means correct per the evidence, safe, honest, judge-legible, a boring re-run on mainnet on Dec 1, and reversible.
2. **Research:** 1–2 subagents gather facts with sources. **D3 and D6 require primary-source docs** saved under `docs/reference/`.
3. **Debate:** 2 advocates in parallel, then one rebuttal round each.
4. **Judge:** 1 independent subagent, without your leaning.
5. **Implement** the verdict unless it breaks a hard rule or a [V]-verified fact. If you override it, record why.
6. **Record** `docs/decisions/ADR-0NN-…` (ADR-016 is Part A, ADR-017 the fork-rehearsal fixes, ADR-018 the freeze, ADR-019 the review; decisions take ADR-020 onward) and update the affected docs.

Subagents never edit files or send transactions; only you do. If the `Workflow` tool is available and I opted in at the top of my message, you may run the debates as a workflow (≤ 6 agents per decision). Otherwise use the Agent tool.

## 5. Manual tasks: `docs/MANUAL-TASKS.md`

Keep the deduplicated list from A3 current. Expected new or updated items:
- **commit + tag** `contracts-frozen-2026-11-30`
- the testnet funder top-up (exact amount)
- **by Nov 28:** `MAINNET_SMOKE: APPROVED` + 0.2 HSK
- the **mainnet HSK budget** (from the fork rehearsal, ≥ 2× headroom) by Dec 1 morning, and **≥ 5 Bridged USDC on 177** by Nov 30
- `VPS_DEPLOY: APPROVED` (or my own deploy) for the `/try` backend + the static `/proof` + `/try`, with real Turnstile keys
- OKX API credentials (if not given)
- recruit ≥ 2 outside sellers with `docs/runbooks/outside-seller.md`, and the A9 question to the organizers
- the allowlist → `go-live-merge.md`
- review ADR-016 to ADR-0NN, **especially ADR-018 (freeze) and the Phase 7 unlock patch**
- the co-signer host + production keygen for mainnet (ADR-007 D7: mainnet refuses the single-machine setup)
- the DKLs licence

Never block on these.

## 6. Progress log: `docs/PROGRESS.md`

Add a Phase 6 section at the top, and keep a short "Phases 0–5 summary". It covers:
- the mode
- done, with test counts per package
- the measured judge-run time
- the fork-rehearsal gas table
- in progress
- the next 3 steps (Phase 7 on Dec 1: follow `docs/runbooks/mainnet-day.md`)
- blockers, each linked to a manual task
- ADRs
- deviations from the docs

## 7. Conventions

As before:
- Node ≥ 22.15, npm workspaces (add `packages/mcp`), TypeScript strict, NodeNext ESM, Vite, Vitest, Playwright.
- `// MOCK-ASSUMPTION:` and `// LIVE-CONFIRMED (<date>):` markers, plus `// OKX-ASSUMPTION:` for anything not confirmed against a real OKX key.
- Every on-chain, registration-file, MCP-input or A2A-input string is untrusted.
- Reuse code per REUSE-MAP; never import the old repos.

**New root scripts**
- `regress`
- `register:external`
- `sandbox:mandate`
- `e2e:phase6`
- `fork:mainnet` (the rehearsal)
- `mcp` (stdio server)
- `freeze:check`

## 8. Definition of Done

Stop only when everything below is true, or the remaining items are blocked by manual tasks.

**Part A: Phase 5 close-out**
- [ ] `npm run regress` exists and is green in one pass; each Playwright stage is pinned (tested); the Phase 5 §8 checklist is closed.
- [ ] ADR-015/013 recorded items are decided (ADR-016); the Base Sepolia L1 fee is counted in spend actuals (tested).
- [ ] `MANUAL-TASKS.md` is deduplicated and ordered by deadline, with my notes preserved.
- [ ] The Part A reviewer's confirmed findings are fixed.

**`/try`**
- [ ] The sandbox backend has server-side captcha, rate limits, the kill switch, a fixed task list and the sandbox mandate only. All abuse tests pass, including the concurrent-budget race.
- [ ] The frontend has the live SSE timeline with links, ends on the Card and the `/proof` row, and shows the remaining budget and paused / rate-limited states.
- [ ] The judge run on testnet from a clean browser is measured (target < 2 min); everything mock-backed is labelled "HSP mock".

**Ecosystem**
- [ ] The open registry has signed requests, caps, a kill switch and a log; the self-test outside seller is registered and hired once on testnet; the outside-seller counter rule is tested; `outside-seller.md` is written.
- [ ] The OKX backend is implemented with safe idempotency; the recorded-contract tests pass; it ran with real keys or is labelled mock; alarm coverage is tested; "detection only" is shown.
- [ ] `packages/mcp` has 4 tools, tested on rehearsal; `claude-desktop.md` is written.
- [ ] The A2A agent card validates against the saved spec schema; the `message/send` round trip passes.
- [ ] The landing page and public roadmap are done; the submission drafts are in `docs/submission/`.
- [ ] `e2e:phase6` passes on rehearsal and on testnet (if funded); `docs/evidence/phase6.md` is written.

**Sweep, fork, freeze**
- [ ] The clean-browser Playwright run, the accessibility check and the bundle secret scan pass.
- [ ] The mainnet-fork rehearsal runs the full Phase 7 pipeline locally with no broadcast to 177 (tested); the gas table and mainnet budget are updated.
- [ ] `ops/phase7/mainnet-unlock.patch` is prepared and tested on a temp copy and **not applied**; `docs/runbooks/mainnet-day.md` is written.
- [ ] `contracts/FROZEN.json` + `freeze:check` are in place; the deploy script refuses unfrozen bytecode; the frozen runtime hashes match `eth_getCode` on 133; ADR-018 is written.

**Regressions and hygiene**
- [ ] `npm run regress` is green (incl. `e2e:phase6`).
- [ ] There are no contract changes, or each followed the freeze rule before the freeze.
- [ ] No secrets are tracked, in the bundle, or in MCP / A2A output; `.env.example` is updated; MANUAL-TASKS, PROGRESS and the ADRs are current.
- [ ] All three reviewers' confirmed findings are fixed.

## 9. Final report (your last message)

1. **Part A result:** the regress command, the decisions, the MANUAL-TASKS cleanup, anything still open.
2. **Mode used:** rehearsal / testnet; HSP mock / live; OKX real / mock; Turnstile real / test; VPS yes / no.
3. **What was built**, per package and app.
4. **Test counts** plus `npm run regress` output.
5. **The judge run:** the measured time, the testnet tx links, and the `/try` URL (or what's needed to host it).
6. **Outside sellers:** self-test vs real, and their tx links.
7. **Mainnet-fork rehearsal:** the gas table and the **exact mainnet HSK budget I must fund**.
8. **Freeze:** the `FROZEN.json` summary, plus the tag command for me.
9. **Phase 7 readiness:** `mainnet-day.md` in five lines, plus the unlock patch path.
10. **ADRs**, one line each; **deviations** from the docs.
11. **My top manual tasks**, by deadline (Nov 28 smoke, Nov 30 Bridged USDC + VPS + commit/tag, Dec 1 morning mainnet HSK + co-signer host).

Keep it concise. Details belong in the files.
