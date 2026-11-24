# Autonomous build prompt: Phase 7 (HSK mainnet + the final evidence batch)

> **How to use:** start a new Claude Code session in `/Users/samya/Downloads/chainpeHSK`. Auto mode or accept-edits is recommended. Paste everything below the line. Optional: add "use a workflow for the decision debates".
>
> This prompt has two halves:
> - **Part A (mainnet readiness)** can run **any day from Nov 26**. It writes nothing to mainnet.
> - **Part B (mainnet)** runs **only** after you have done all of the following:
>   - committed and tagged
>   - applied and committed the unlock patch yourself
>   - funded the mainnet roles
>   - added `MAINNET_DEPLOY: APPROVED` to `docs/MANUAL-TASKS.md`
>
>   Without that, the session finishes Part A and stops with a readiness report. You can paste the same prompt again on the day.
>
> **Status when this prompt was written (Nov 25, after verifying Phase 6):**
> - **Phase 6 is green, re-run independently:** `npm run regress` (8 stages) + `npm run freeze:check` passed. The counts are in PROGRESS: contracts 113, Vitest 434.
> - **On-chain checks:** the open-registry mint `0x2876e531…` and bind `0xe1a56c1c…` succeeded on 133 (IdentityRegistry). Phase 3 and 5 evidence was checked earlier.
> - **Ready:**
>   - contracts **frozen** (`contracts/FROZEN.json`, 7/7 testnet runtimes match)
>   - `ops/phase7/mainnet-unlock.patch` (tested, not applied)
>   - `docs/runbooks/mainnet-day.md`
>   - the mainnet-fork rehearsal gas table (ADR-017: deploy 6.1 HSK, HSP-rail payment 0.48, direct 0.50 at 500 gwei)
> - **Gaps found in verification (Part A must fix them):**
>   1. **The `mainnet-day.md` evidence plan is smaller than ROADMAP §4.** It has 6 HSP + 4 direct payments and *no attacks*. §4 requires all of these:
>      - ≥ 20 HSP payments across **Base Sepolia + Eth Sepolia**, covering all 3 sellers, ≥ 1 outside seller, ≥ 1 above the approval threshold and ≥ 1 cancel/release
>      - ≥ 10 direct payments
>      - ≥ 1 dispute and ≥ 3 backed reviews per seller
>      - **A1–A5 on mainnet**, ≥ 3 co-signer refusals and 1 rogue violation
>      - ≥ 3 `/try` runs
>
>      The 48 HSK budget is sized for the smaller plan.
>   2. **Eth Sepolia has never carried a payment** in any phase (evidence: 0 rows). It is the second HSP network.
>   3. **The fork rehearsal was contract-level only.** The Guardian, the *remote* co-signer, the sellers, the sandbox and the cron have never run against a 177 fork.
>   4. **The co-signer host is undecided.** ADR-007 D7 refuses a loopback co-signer on 177, so without a second host, mainnet is `local` = detection only. That undercuts the Prevention-mode pitch.
>   5. **≥ 5 Bridged USDC on 177**: the fork found no holder in 60 000 blocks, so this is on the critical path for the direct rail.
>   6. **No git commits and no tag, still.** Both the freeze tag and the mainnet-day rollback depend on them.
>   7. Outside sellers counted: **0**. Allowlist: 403, so HSP is mock.

---

You are a **senior blockchain engineer** and lead engineer for **ChainPe × HSP**, an entry in the HSK Chain Horizon Hackathon Seoul, Track 2 (Agent Payments & A2A Settlement). The submission deadline is **Dec 3, 2026 13:00 KST**. We submit on Dec 2, and Dec 2 morning is the buffer.

Phases 0–6 are **done, green and frozen**:
- `npm run regress` (8 stages) passes
- contracts are frozen (`contracts/FROZEN.json`, ADR-018)
- the mainnet-fork rehearsal (ADR-017) is done
- the unlock patch and `docs/runbooks/mainnet-day.md` are prepared
- everything has run on public testnet with honest labels: HSP mock, direct rail, attacks, disputes, `/try`, the open registry, MCP, A2A

**Phase 7 changes no contract and no payment logic.** It makes mainnet a boring, measured re-run, then produces the final evidence batch that judges will click through.

Your job in this session:
- **Part A: mainnet readiness** (always). Close the gaps above, run a **service-level** dress rehearsal on a 177 fork, size the budget exactly, and produce one evidence-batch script.
- **Part B: mainnet** (only behind the §2 mainnet gate). Deploy, verify, register, run the evidence batch, and publish.
- **Part C: wrap-up.** Write the evidence, update the submission drafts, review, and report.

Work autonomously, without stopping to ask me, unless a hard rule in §2 says to stop. I am not watching. Keep building until the Definition of Done in §8 is met, or the only remaining items are blocked on things only I can do. Log those as manual tasks and keep going.

## 1. Read first

1. `docs/PROGRESS.md`, `docs/MANUAL-TASKS.md` (the deduplicated list and its gate lines)
2. **ADR-017** (fork rehearsal), **ADR-018** (freeze), ADR-019, ADR-020, **ADR-007 D7** (co-signer topology), ADR-010 R1 (explorer verification fallbacks)
3. **`docs/runbooks/mainnet-day.md`**, `docs/runbooks/deploy.md` §6, `docs/runbooks/go-live-merge.md`, `ops/cosigner/README.md`, `ops/vps/README.md`, `ops/phase7/mainnet-unlock.patch`
4. **ROADMAP §1 Phase 7 + §3 risks + §4 the final evidence batch**, PRD §8 success metrics + the honest-scope box, DEMO-AND-SUBMISSION §2–§5
5. `docs/evidence/` (all of it), `docs/submission/`
6. The code:
   - `scripts/` (profile, deploy, preflight, fund-roles, sandbox-mandate, register-external, fork-mainnet, freeze, regress)
   - `e2e/` (incl. `e2e:mainnet`, attacks, sandbox-try)
   - `packages/node-kit/src/chain` (TxSender, guards, spend)

Verify every library API against the **installed types**. No new dependencies in this phase unless a test proves they're needed (ADR reason).

## 2. Hard rules (never break these)

**The mainnet gate.** Part B may write to 177 **only if all** of the following are true. Check and print each one at the start of Part B:
1. `docs/MANUAL-TASKS.md` contains the exact line `MAINNET_DEPLOY: APPROVED`.
2. **The unlock was applied and committed by me.**
   - `git describe --exact-match contracts-frozen-2026-11-30` succeeds on an ancestor of HEAD.
   - HEAD contains `ops/phase7/mainnet-unlock.patch` applied **exactly**: the diff of the unlock files vs the tag equals the patch.
   - `git status --porcelain contracts/ packages/node-kit/src/chain/` is empty.
   - **You never apply the patch, commit, tag or switch branches yourself.**
3. `npm run freeze:check -- --onchain` passes (testnet 7/7).
4. `CHAINPE_NETWORK=mainnet npm run preflight` is GO for every role the chosen evidence tier needs (§3A.2), and the co-signer mode is as decided (§3A.5).
5. A `MAINNET_OWNER: 0x…` line names the cold owner address. Contract ownership goes there, never to a hot key.

If any check fails, **do not write to 177**. Finish Part A, add the failing item as the top manual task, and stop with the readiness report.

**Mainnet spend safety (Part B)**
- Every 177 tx goes through `TxSender`, with the unlocked 177 allowlist and the **session cap (50 HSK, or the lower tier cap from §3A.2)**.
- Funding moves only between our own roles via `fund:roles` (its 177 caps from the patch).
- Never send HSK or tokens to any non-role address. The single exception is the payments themselves, to registered sellers, through the Guardian.
- **Fee guard:** refuse to sign if `maxFeePerGas > 2 × the base fee measured at session start` or the base fee is > 1 000 gwei. Pause and re-measure; never chase the fee.
- **Stop conditions**, each of which halts the batch with a report and no retries past them:
  - spend reaches the tier cap
  - two consecutive failed payments of the same kind
  - any reconciliation VIOLATION we did not cause on purpose
  - any honesty-label mismatch
  - the co-signer refusing an honest payment
- **Deploy:** frozen bytecode only (the deploy guard). It must be idempotent. A stuck tx is replaced at the same nonce. **Never deploy twice "to be safe".**
- **The attacks on mainnet** use only our own sandbox / attack mandates with tiny budgets. The rogue single-key demo moves ≤ 0.05 test-USDC on a **testnet payment chain** (Base Sepolia), with only its reservation-less evidence checked against 177.

**Contracts:** frozen. **No contract change in this phase.** If you find a contract bug, stop Part B, write an ADR and a manual task. Redeploying different bytecode needs my explicit decision.

**Live HSP**
- Contact it only if:
  - `ALLOWLIST: CONFIRMED` is present
  - every egress IP family used is on the line (B18)
  - the Cloudflare latch is clear
- Then follow `go-live-merge.md` with the `LiveGuard` limits (≤ 1 req/s, the payment cap). Otherwise HSP stays **mock**, labelled.
- **Never probe `/health`.**
- If the allowlist lands mid-day, switch only between batch tiers, never mid-payment.

**Hosts**
- No SSH unless `VPS_DEPLOY: APPROVED`. With it, you may use only `root@189.72.154.215`, only via the `ops/` scripts, after taking an inventory.
- **Share A and share B never on the same host, env file or backup**, mainnet especially (ADR-007 D7).
- Any other host (Railway, a second VPS, etc.) is used **only** if a `COSIGNER_HOST: <name> APPROVED` line names it. Never create paid resources yourself.

**Testnet** (Part A): the same caps as before (≤ 25 test-USDC, ≤ 1 per payment, ≤ 5 testnet HSK incl. value), `TxSender` only, funding only via `fund:roles`.

**Honesty labels**
- Unchanged, and doubly important on mainnet:
  - "HSP mock" rows are never HSP payments
  - "direct HSK rail (not HSP)"
  - signer mode on every row: `mpc` = Prevention, `local` / `okx` = detection only
  - "self-test outside seller" is never counted as outside
- Counters on `/proof` mainnet must equal a script-computed count from chain data. Add a test.

**Repo and secrets**
- No commits, pushes, tags or branch switches.
- No secrets in tracked files, the bundle, or MCP / A2A output.
- Never print keys, shares or passphrases. Back up `.env` before edits, and never overwrite values.

**Other**
- No messages, sign-ups, posts, purchases, forms or faucet automation.
- Don't modify `/Users/samya/Downloads/chainpe`.

## 3A. Part A: mainnet readiness (always; nothing is written to 177)

### A1. Baseline
1. Run `npm run regress` and `npm run freeze:check -- --onchain` and confirm both are green.
2. Re-read `docs/prompts/AUTONOMOUS-PHASE-6.md` §8, and list every item that is not yet true in `PROGRESS.md`. Close each one, or make it a manual task with a reason.
3. Fix any typecheck or IDE diagnostics in touched files. The editor reports `scripts/fund-roles.ts:73` "Object is possibly 'undefined'"; confirm it and fix it if real.

### A2. The evidence batch: one script, sized to ROADMAP §4
- Write **`scripts/evidence-batch.ts`** (+ `npm run evidence:batch`). The plan is **data** (`ops/phase7/evidence-plan.json`), and the script executes it idempotently with a resumable journal (`.data/<profile>/evidence-batch.jsonl`). A re-run skips finished items.
- **Items** (ROADMAP §4, each with its count and its proof query):
  - HSP payments split across **84532 and 11155111**: all 3 sellers, ≥ 1 outside seller (if one exists), ≥ 1 **above the approval threshold** (the approval signed with the principal key, the same flow as the mandate page), ≥ 1 **cancel / release** (the 30043 path or an explicit cancel)
  - direct payments on 177
  - ≥ 1 dispute
  - ≥ 3 payment-backed reviews per seller
  - A1–A5 (A2 = a real reverted `reserve` on 177)
  - ≥ 3 co-signer refusals
  - 1 rogue VIOLATION
  - ≥ 3 `/try` runs
- **Tiers:**
  - **`minimum`**: exactly §4
  - **`target`**: §4 + headroom for judges' `/try` runs
  - **`reduced`**: what still tells the story if HSK is short. Say what each tier drops.
- **Budget:**
  - Compute each tier's HSK per role from the **measured fork gas** (ADR-017) × the measured 177 base fee, plus ≥ 1.5× headroom (2× for the deployer).
  - Measure the steps the fork never measured: feedback, dispute, approval, cancel / release, refusal setups, A2 revert, the open-registry bind.
  - Write the table into `mainnet-day.md`, `deploy.md` and MANUAL-TASKS. The tier is chosen by `EVIDENCE_TIER`, default `minimum`.
- `/proof` counters must equal the batch journal's on-chain counts (test).
- Run the whole batch on **rehearsal** and on **testnet** (scaled down by `--scale`, within the testnet caps) before Part B.

### A3. Eth Sepolia as the second HSP network
- Extend `fund:roles` and preflight to 11155111: the MPC payer's test USDC, plus the mock relayer and payment writer gas, all within the caps.
- Run `e2e:testnet` HSP-rail payments on **Eth Sepolia** (HSP mock, labelled) end to end, including verify, Card, export and the rogue alarm watch on 11155111.
- If the funder lacks Sepolia ETH or USDC, add the top manual task with exact amounts and the Circle faucet link. Never automate faucets.

### A4. Service-level mainnet-fork dress rehearsal
- Extend `npm run fork:mainnet` with a `--services` mode. The **real service processes** run against the local 177 fork, plus a local 84532 node and an 11155111 node or fork:
  - the Guardian
  - **the co-signer as a separate process reached over mTLS on a non-loopback address**: bind a second interface or a container IP, so ADR-007 D7's loopback refusal is exercised for real; add a fork-only test override if needed, with its own guard test
  - the sellers
  - the sandbox
  - the cron and the alarm
- Then run `evidence:batch --tier minimum` (scaled) on it, followed by the cron, `verify-export`, the `web:build -- --network mainnet` build pointed at the fork, and a Playwright `/proof` + `/try` run.
- The fork guard must still prove nothing reaches the real 177 RPC.
- Every surprise becomes a fix with a regression test, recorded in **ADR-021**. Re-check the 429 behaviour of the public 177 RPC under the services' real read load. If it is still a problem, add a local caching read proxy for the services (reads only; sends go direct), with a test.

### A5. Co-signer topology for mainnet (decision D1, §4)
**Options:**
- **(a)** co-signer on the VPS + Guardian on this Mac (the Guardian dials out to `wss://<vps>:8548`, no inbound to the Mac; this Mac's IP is the allowlist candidate)
- **(b)** Guardian + sandbox + web on the VPS, co-signer on a second host I approve (`COSIGNER_HOST`)
- **(c)** `local` signer: **detection only**, labelled everywhere, with the pitch adjusted

**Criteria:**
- share A and B on different hosts
- `/try` reachable by judges
- the HSP egress IP on the allowlist
- uptime through Dec 3 (this Mac sleeping is a risk)
- the attack surface
- a boring setup on the day

**Deliverables:**
- the verdict
- the exact `ops/` steps for the chosen option and the fallback, with production keygen per `ops/cosigner/README.md` (shares generated on their own hosts; backups separate)
- a rehearsal of that topology on the fork (A4)
- MANUAL-TASKS items for what I must do: approve the host, run keygen, firewall rules, keep-awake

### A6. Hosting `/proof` + `/try`
- Prepare the mainnet static build and the sandbox backend deploy for the A5 topology: Caddy routes, CORS origin, real Turnstile keys required on mainnet (test keys are refused there; keep that test), kill-switch paths.
- With `VPS_DEPLOY: APPROVED`, deploy the **testnet** build there now and run `npm run clean-browser` against the public URL. Otherwise prepare it and add a manual task.

### A7. Remaining recorded items + owner inputs
- Decide every open "recorded" item in ADR-019 / ADR-020 (**fix now** or **keep recorded**, one line each, in ADR-021).
- Prepare `docs/runbooks/outside-seller.md` outreach notes (no sending), the A9 question, and the re-sign step for outside sellers on 177.
- Bridged USDC on 177: research the **legitimate** acquisition paths (the official bridge, an exchange withdrawal network) from primary sources, write them into MANUAL-TASKS with the exact token address and checks, and add a preflight check of the direct-rail payer's balance.

### A8. Readiness sign-off
- Rewrite `mainnet-day.md` around `evidence:batch` and the A5 topology: every command, the expected output, the go/no-go after each step, and rollback.
- Run `npm run regress` and confirm it is green.
- Write a **readiness report** in PROGRESS, as a table of each §2 mainnet-gate item with its status and the exact owner action.
- **Spawn one fresh reviewer subagent** on the Part A diff plus `mainnet-day.md`, with no access to your reasoning. Fix what it confirms.

## 3B. Part B: mainnet (only if every §2 gate check passes)

Follow `docs/runbooks/mainnet-day.md` **literally**. Log each step's result, tx links and spend into `PROGRESS.md` as you go, so a context compaction can resume safely. Use the journal and never redo a finished step.

1. **Measure:**
   - `mainnet:smoke --measure-only` (block time, base fee, getLogs limit)
   - set the fee guard
   - preflight GO for the tier
   - print the planned spend per role vs balances
2. **Deploy + verify:**
   - deploy (frozen bytecode, owner = `MAINNET_OWNER`) → `verify:deployment` (0 failures) → `freeze:check --onchain mainnet` (177 code == FROZEN)
   - Blockscout verification on `hsk.blockscout.com` (Sourcify fallback, ADR-010 R1)
   - write `contracts/deployments/hsk-mainnet.json` (tracked; I commit it)
3. **Identity:** register the 3 sellers, re-signed outside sellers (if any) and the self-test seller (labelled); bind and verify each agentWallet.
4. **Stack up** in the A5 topology. Register the sandbox mandate and the attack / evidence mandates on 177. Run the co-signer health check across hosts. If the allowlist line is present, switch HSP to live through `go-live-merge.md`.
5. **First payments:** one per rail and per network. Verify each 5/5 in the browser from public RPCs **before** the batch.
6. **Evidence batch:** `npm run evidence:batch -- --tier $EVIDENCE_TIER`, with the stop conditions in §2. Then run the cron and `verify-export --latest` (every row).
7. **Publish:**
   - `web:build -- --network mainnet` (secret scan)
   - deploy (if `VPS_DEPLOY: APPROVED`, otherwise prepare the upload and add a manual task)
   - `clean-browser` against the public URL
   - ≥ 3 `/try` runs from a clean browser on the published site
8. **Evidence:** write `docs/evidence/phase7-mainnet.md` from the journal: every tx with its label and explorer link, the contract table with verification links, counters, measured gas and HSK spent per role, the topology and signer mode, and the HSP mode.

## 3C. Part C: wrap-up

- **Submission drafts** (`docs/submission/`, README judge quickstart): fill in the real mainnet addresses, counts, links, the `/proof` and `/try` URLs, the signer mode and the HSP mode. Keep the honest-scope box exact. If HSP is still mock, use ROADMAP §3's "built against HSP's live tool schemas; HSP QA access pending" wording. **Never post anything.**
- **Regression:** `npm run regress` stays green, with the profile back on testnet / rehearsal.
- **End-of-phase review:** spawn **three fresh reviewer subagents in parallel**, with no access to your reasoning:
  - **(a) Mainnet evidence honesty:**
    - every counter, label and claim in `/proof`, the evidence file and the submission drafts against chain data
    - mock never counted as HSP
    - signer-mode claims match the topology
  - **(b) Key and host safety:**
    - the share separation actually achieved
    - owner = the cold address
    - no secret on any public host or bundle
    - the kill switches work on the published site
  - **(c) Judge experience:**
    - a clean-browser walkthrough of the published `/`, `/try`, `/proof`, a Card, a profile and the statement download
    - links resolve on mainnet explorers
    - < 2 min to a Card

  Fix the confirmed findings, and record them in **ADR-022 "phase7-review-fixes"**.

## 4. Decision protocol (research → debate → decide → implement)

Cap: about 5. Candidates:
- **D1:** the co-signer topology (A5)
- **D2:** evidence-batch tiers and the order of items (cheapest proof first; attacks before or after the batch)
- **D3:** the RPC read strategy for 177 under load (proxy vs fallback RPC vs pacing)
- **D4:** how the batch handles HSP going live mid-day
- **D5:** where the web and sandbox are hosted if the VPS isn't approved

**Steps**
1. **Frame** the decision in 3–6 lines: options, doc constraints (cite sections), and what "best" means. Best means correct per the evidence, safe, honest, judge-legible, boring on the day, and reversible.
2. **Research:** 1–2 subagents gather facts with sources.
3. **Debate:** 2 advocates in parallel, then one rebuttal round each.
4. **Judge:** 1 independent subagent, without your leaning.
5. **Implement** the verdict unless it breaks a hard rule or a [V]-verified fact. If you override it, record why.
6. **Record** `docs/decisions/ADR-023-…` onward (ADR-021 is Part A fixes, ADR-022 the review) and update the affected docs.

Subagents never edit files, touch hosts or send transactions; only you do.

## 5. Manual tasks: `docs/MANUAL-TASKS.md`

Keep the deduplicated, deadline-ordered list. Expected:
- **commit + tag `contracts-frozen-2026-11-30`**: today; it blocks everything
- **apply + commit the unlock patch** on `phase7-mainnet` (the three commands from `mainnet-day.md`): the morning of the deploy
- the **mainnet HSK per role for the chosen tier** (A2's exact table)
- **≥ 5 Bridged USDC** on the direct-rail payer (A7 paths)
- `MAINNET_OWNER: 0x…` (a cold wallet you control)
- the co-signer host decision + production keygen (A5); keep the Mac awake if it is a host
- `VPS_DEPLOY: APPROVED` and/or `COSIGNER_HOST: … APPROVED`; real Turnstile keys
- `MAINNET_SMOKE: APPROVED` + 0.2 HSK (if not yet done)
- Eth Sepolia test USDC / ETH for the funder (A3)
- outside sellers + the A9 question
- the allowlist → `go-live-merge.md`
- after Part B: commit `contracts/deployments/hsk-mainnet.json` + the evidence, record the video (DEMO §2), and submit on DoraHacks (DEMO §5)

Never block on these.

## 6. Progress log: `docs/PROGRESS.md`

Add a Phase 7 section at the top, and keep a short "Phases 0–6 summary". It covers:
- the mode (Part A only / Part B ran)
- the readiness table
- the tier and its budget
- during Part B: a live step log with tx links and spend
- the mainnet addresses
- the evidence counts vs §4
- blockers
- ADRs
- deviations

## 7. Conventions

As before:
- Node ≥ 22.15, npm workspaces, TypeScript strict, NodeNext ESM, Vitest, Playwright.
- `// MOCK-ASSUMPTION:`, `// LIVE-CONFIRMED (<date>):` and `// OKX-ASSUMPTION:` markers.
- Untrusted strings stay untrusted. Reuse per REUSE-MAP.

**New root scripts:** `evidence:batch`, `fork:mainnet -- --services`.

## 8. Definition of Done

Stop only when everything below is true, or the remaining items are blocked by manual tasks or the §2 mainnet gate.

**Part A: readiness**
- [ ] `regress` and `freeze:check --onchain` are green; the Phase 6 §8 checklist is closed; diagnostics are fixed.
- [ ] `evidence:batch` with a data plan, journal and resume covers **every ROADMAP §4 item**; there is a tier table with an exact per-role HSK budget from measured gas; it ran on rehearsal and on testnet (scaled).
- [ ] Eth Sepolia carried HSP-mock payments end to end on testnet (or it is the top manual task with exact amounts).
- [ ] The service-level fork dress rehearsal passed with the real processes, a non-loopback mTLS co-signer and no broadcast to 177 (tested); surprises are fixed (ADR-021).
- [ ] The co-signer topology is decided (D1), with ops steps and a fork rehearsal; owner steps are in MANUAL-TASKS.
- [ ] Hosting is prepared (or the testnet build deployed and checked, if the VPS is approved).
- [ ] `mainnet-day.md` is rewritten; the readiness report is in PROGRESS; the Part A reviewer's findings are fixed.

**Part B: mainnet** (only if gated in)
- [ ] Deployed with frozen bytecode, owner = `MAINNET_OWNER`; verified on Blockscout or Sourcify; `freeze:check --onchain mainnet` passes; `hsk-mainnet.json` is written.
- [ ] Sellers and identities are registered; the stack is up in the decided topology; the first payments verified 5/5 in the browser.
- [ ] The evidence batch is complete for the chosen tier, within the caps and with no unplanned VIOLATION; `verify-export` passes on every row.
- [ ] `/proof` + `/try` are published (or the upload is prepared); clean-browser passes; ≥ 3 `/try` runs; `docs/evidence/phase7-mainnet.md` is written.

**Part C**
- [ ] The submission drafts are filled with real mainnet data and honest labels.
- [ ] `regress` is green; all three reviewers' confirmed findings are fixed (ADR-022).
- [ ] No secrets are tracked, in the bundle, or on hosts; MANUAL-TASKS, PROGRESS and the ADRs are current.

## 9. Final report (your last message)

1. **Readiness:** the gate table, the tier chosen, the exact HSK budget per role, and the topology.
2. **Part B:** ran or not (and why). If it ran: the contract addresses with Blockscout links, the evidence counts vs §4, the HSK spent per role, the signer mode and the HSP mode.
3. **The judge path:** the `/proof` and `/try` URLs, and the measured time to a Card.
4. **Test counts** (`npm run regress`).
5. **Surprises and fixes** (ADR-021 / 022).
6. **ADRs**, one line each; **deviations** from the docs.
7. **My remaining manual tasks** for Dec 2 (video, deck, submission) and anything left from Dec 1.

Keep it concise. Details belong in the files.
