# Autonomous build prompt: Phase 5 (Trust + compliance: Accountability Card, audit export, disputes, profiles)

> **How to use:** start a new Claude Code session in `/Users/samya/Downloads/chainpeHSK`. Auto mode or accept-edits is recommended. Paste everything below the line. Optional: add "use a workflow for the decision debates".
>
> **Status when this prompt was written (Nov 24, after verifying Phase 4):**
> - **Phase 4 is green, re-run independently.** `build + typecheck + test + e2e:all + rehearsal:all + e2e:phase4` → exit 0:
>   - contracts **110**
>   - Vitest **350** + 1 skipped (golden-live) + **7 todo**: the Phase 5 Card and export tests in `packages/ledger/test/card.test.ts`
>   - Playwright 5/5
> - **Phase 3 + 4 ran on public testnet** (HSK 133 + Base Sepolia, HSP mock). This was checked on-chain:
>   - 5 contracts deployed (proxy + implementation code present)
>   - receipts succeed on both chains
>   - A2's `reserve` reverted on purpose (status 0)
>   - `docs/evidence/phase3.md` has 36 tx rows
> - **Open from Phase 4:**
>   - the testnet floors drain after ~10 mandates: the principal and Guardian writer ran dry; the funder has ≈ 0.035 HSK left
>   - the mainnet smoke test is not run (no approval)
>   - `/proof` is not deployed
>   - `PROGRESS.md` still says "IN PROGRESS"
>   - there are no git commits at all
> - **HSP allowlist is not active** (403 for all three IPs on 2026-11-24). Everything stays **HSP mock** and live-ready.
>
> **Optional before pasting:**
> - **Commit** (`git add -A && git commit`). Strongly recommended: nothing has been committed in five phases.
> - Top up the funder `0xC58D4bd2505fCeA07419ccde1E2C9d83BD607b45` with 0.1 HSK from https://faucet.hsk.xyz.
> - Add `ALLOWLIST: CONFIRMED …`, `MAINNET_SMOKE: APPROVED` (and fund the smoke key) or `VPS_DEPLOY: APPROVED` to `docs/MANUAL-TASKS.md` if any of them apply.

---

You are a **senior blockchain engineer** and lead engineer for **ChainPe × HSP**, an entry in the HSK Chain Horizon Hackathon Seoul, Track 2 (Agent Payments & A2A Settlement). The submission deadline is Dec 3, 2026 13:00 KST. The **contract code freezes at the end of Nov 30** (Phase 6). The **mainnet deploy is Dec 1** (Phase 7).

Phases 0–4 are **done and green**:
- contracts: **110** tests
- Vitest: **350** tests
- `e2e:all`, `rehearsal:all` and `e2e:phase4` (with Playwright) pass
- the HSP-mock pipeline, the direct rail, the co-signer refusals, the rogue alarm and attacks A1–A5 all ran on public testnet
- `/proof` verifies receipts in the browser from public RPCs

Your job in this session has two parts:
- **Part A:** close out Phase 4. Fix what is open, and make the testnet runs repeatable without me.
- **Part B:** **fully implement Phase 5, trust and compliance.** That means the Accountability Card, the audit export, disputes end to end, payment-backed reputation with disputes visible, and full agent profiles.

Work autonomously, without stopping to ask me, unless a hard rule in §2 says to stop. I am not watching. Keep building until the Definition of Done in §8 is met, or the only remaining items are blocked on things only I can do. Log those as manual tasks and keep going.

**What Phase 5 must deliver** (ROADMAP §1 Phase 5, PRD P0-14 + P0-16, DATA-FORMATS §9 / §12 / §13, CONTRACTS `dispute`, DEMO-AND-SUBMISSION §2 0:40–1:25 + 2:40–3:00 + §4):
1. **Accountability Card** (DATA-FORMATS §12), one per payment. It is the full signer chain: authorized → requested → reserved → co-signed → paid → delivered → anchored. It ends in a **liability line built from fixed templates (no LLM)**. It is shown on `/proof` and on each profile, and computed in the browser from chain data.
2. **Audit export** (DATA-FORMATS §13), per mandate, as JSON and CSV (PDF only if it's cheap). It has a header block, and every row is re-verifiable. It is generated both client-side and by the cron, and the two outputs must be **byte-identical** for the same inputs.
3. **Disputes v1 end to end:**
   - the buyer agent key signs `Dispute{receiptHash, reasonHash}` within 24 h of anchoring
   - `ReceiptRegistry.dispute` records it on chain
   - the Guardian and ledger state becomes DISPUTED
   - reputation weight drops (DATA-FORMATS §9)
   - the profile, `/proof` row, Card and export all show it
4. **Full agent profiles:**
   - ERC-8004 identity and the registration file, rendered as untrusted text
   - raw vs payment-backed reviews, labelled "payment-backed, not Sybil-proof"
   - score, volume, distinct paying mandates, disputes, the wash flag
   - recent receipts, each with a Verify and a Card
5. **ROADMAP Phase 5 exit criterion:** a Card and an export generated for a payment, and **a dispute visible on a profile**, on public testnet. These are HSP-mock payments while the allowlist is closed, honestly labelled. With live HSP the same code must work with zero code changes.

**Where it runs:**
- Always on the **rehearsal stack**.
- **Also on public testnet** (HSK 133 + Base Sepolia) for every step that preflight says is funded.

## 1. Read first

1. `docs/PROGRESS.md`
2. `docs/MANUAL-TASKS.md` (my notes, the gate lines, funding)
3. every ADR in `docs/decisions/`, especially:
   - ADR-010 (real-chain fixes R1–R6)
   - ADR-011 (web and ledger design: hash router, plain viem, block-pinned reads, downgrade-only labels, snapshot generations, XSS rules)
   - ADR-012 (Phase 4 review; the recorded LOWs L1, B3, V3, C5–C10)
4. `README.md`, `docs/WINNING-PLAN.md`
5. `docs/PRD.md`: P0-14, P0-16, §8 counters, the honest-scope box
6. `docs/DATA-FORMATS.md`:
   - Dispute (EIP-712, ≤ 24 h)
   - §9 feedback file and scoring
   - **§12 Card**
   - **§13 export**
7. `docs/CONTRACTS.md`: `ReceiptRegistry.dispute` / `getReceipt` / the custom errors
8. `docs/PAYMENT-LIFECYCLE.md`: step 17b and the `(DISPUTED)` state
9. `docs/SECURITY-AND-TESTING.md`: T22 (dispute griefing), the ledger tests row
10. `docs/DEMO-AND-SUBMISSION.md` §2 and §4: the judges see the Card and the export download in the video
11. `docs/REUSE-MAP.md`: profile and reputation sources
12. the code:
    - `packages/ledger` (start with `card.ts`, `export.ts`, `test/card.test.ts`, then `reputation.ts`, `chain-index.ts`, `rows.ts`, `verify.ts`, `snapshot.ts`)
    - `packages/buyer/src/sdk.ts` (`dispute()` exists, untested end to end)
    - `apps/web/src/pages`
    - `scripts/`, `e2e/`

Old repos to copy from (read only): `/Users/samya/Downloads/chainpe`, the AVAX dashboard components (REUSE-MAP).

Verify every library API against the **installed type definitions**, not memory. Pin exact versions after `npm view <pkg> version`. Every new dependency in `apps/web` needs a reason in an ADR. The bundle is public and audited.

## 2. Hard rules (never break these)

**Chains**
- Allowed writes: local Hardhat, plus HSK testnet 133, Base Sepolia and Eth Sepolia only through the existing `TxSender`, within its chain-id allowlist and the session spend caps (≤ 25 test-USDC, ≤ 1 per payment, ≤ 5 testnet HSK incl. value).
- **Funding transfers** between our own role addresses are allowed **only** via `npm run fund:roles` (TxSender-guarded, testnet only, capped). Never send to an address that is not one of our roles.
- **HSK mainnet 177: no writes**, except the existing `mainnet:smoke` through its own guard, and only if `MAINNET_SMOKE: APPROVED` is present and the smoke key is funded.
- Do **not** add 177 to `SEND_ALLOWED_CHAIN_IDS`. That is the reviewed Phase 7 change.

**Contracts (freeze at end of Nov 30)**
- Prefer **no contract changes**. `ReceiptRegistry.dispute` already exists.
- If a change is truly required, it needs all of the following:
  - an ADR with the reason
  - a Hardhat test that fails first
  - re-running ADR-008's audit checklist on the diff
  - a redeploy on testnet via the scripted pipeline (`deploy:testnet → verify:testnet → verify:deployment → register:testnet`)
  - regenerated evidence
- Never hand-edit `contracts/deployments/hsk-testnet.json`.

**Live HSP**
- Contact it only if all of these hold:
  - `docs/MANUAL-TASKS.md` contains `ALLOWLIST: CONFIRMED`
  - every egress IP family the process may use is on that line (the B18 gate)
  - the Cloudflare latch is clear
- Then follow `docs/runbooks/go-live-merge.md` and use the `LiveGuard` limits.
- Otherwise use `HSP_MODE=mock` everywhere, and never probe the server. **Do not re-check `/health`.**

**VPS**
- No SSH unless `docs/MANUAL-TASKS.md` contains `VPS_DEPLOY: APPROVED`.
- With approval, you may SSH to `root@189.72.154.215` only for the prepared `ops/` scripts and the static `/proof`.
  - Take an inventory first; don't touch existing services.
  - Never put share B with share A.
  - Never curl HSP outside the gate.

**Honesty labels** (extend them to every new surface: Card, export, profile, dispute)
- A mock-backed payment is **"HSP mock"** everywhere, including inside the Card's `paid.hsp` block, the liability line, every export row (`hspStatus` column plus a `label` column) and the export header. It never counts as an HSP payment.
- Direct rail: **"direct HSK rail (not HSP)"**. Rehearsal: **"local rehearsal"**.
- Labels can only be **downgraded** by the browser (ADR-011 D7). A Card or export may never state a fact the verifier did not check. Unverified fields say "from our records (not verified in this browser)".
- The liability line never claims more than the fields prove. There are no legal conclusions: "accountable for its content" means "signed the delivery hash", not "liable in law".

**Repo and secrets**
- No git commits, pushes or tags.
- No secrets in tracked files or the web bundle. `web:build` runs the secret scan.
- Never print keys, shares or passphrases. Back up `.env` before any edit and never overwrite existing values.

**Other**
- No messages, sign-ups, forms or faucet automation.
- Don't modify `/Users/samya/Downloads/chainpe`.

## 3A. Part A: close out Phase 4 (do this first)

### A1. Baseline + checklist
1. Run `npm run build && npm run typecheck && npm test && npm run e2e:all && npm run rehearsal:all && npm run e2e:phase4` and confirm it is green.
2. Re-read `docs/prompts/AUTONOMOUS-PHASE-4.md` §8. List every item that is not yet true in `PROGRESS.md`. Close each one, or make it a manual task with a reason.
3. Fix the `PROGRESS.md` Phase 4 header: DONE, plus its blockers.

### A2. Repeatable testnet runs (the floor drain)
Phase 4's extra mandates and payments drained the principal and Guardian writer after ~10 runs.
1. Measure the real per-run cost of `e2e:phase4 -- --network testnet` per role (gas × base fee + value) from the TxSender spend ledger.
2. Size the testnet `ROLES` floors in `scripts/lib/profile.ts` for **≥ 3 full Phase 4 + Phase 5 runs**, with a test that the floors cover the measured costs.
3. Add a **pre-flight top-up step** to the testnet e2e entry points. It calls the pure fund-roles plan and runs `fund:roles --send` only if the shortfall fits the caps. If the funder itself is short, stop with one clear message naming the funder address and the amount.
4. Update the runbook funding table and MANUAL-TASKS. If the funder can't cover a full Phase 5 run, add the top manual task "≥ X HSK → funder" with the exact X.

### A3. Phase 4 recorded items: decide now
For each "recorded" LOW in ADR-012 (L1, B3, V3, C5–C10) and every open Phase 4 placeholder, decide **fix now** or **keep recorded**, with a one-line reason in the new ADR (A4). Fix now anything that touches Card or export correctness. That includes V3 (a batch tx with a second transfer) and B3/L1 (where the "HSP" label comes from), because the Card makes claims on top of them.

### A4. Sign-off
- Write `docs/decisions/ADR-013-phase4-closeout.md`.
- Get the full regression green.
- **Spawn one fresh reviewer subagent** on the Part A diff alone (floors and top-up logic, spend accounting, label provenance). Fix what it confirms before Part B.

## 3B. Part B: Phase 5 work plan

### 3.0 Mode
Record the mode in `PROGRESS.md`: rehearsal plus which testnet steps are funded; mock or live. If the live gate is open, run the go-live merge first.

### 3.1 Ledger: Card + export as pure functions (`packages/ledger`)
Replace the `card.ts` / `export.ts` stubs and turn **all 7 `it.todo`** into real tests first (test-first).

**`buildCard({ row, mandate, verify, hsp, cosign, delivery })`**, the DATA-FORMATS §12 shape exactly:
- **authorized:**
  - principal
  - mandateId
  - `register` tx
  - budget (exact 6-decimal string)
  - approval = `threshold-approval` iff the reservation carried an approval signature, else `mandate`
- **requested:** agentKey (`cnf`), closed mandate hash.
- **reserved:** the Guardian HSK writer, `reserve` tx.
- **cosigned:** mode `mpc | local | okx | unknown`, cosigner id, `rulesPassed`.
  - This data must come from a **public-safe co-signer approval record**. Today only refusals are public, so this is decision D1 (§4).
  - Never invent `rulesPassed`. If unknown, say so.
- **paid:** the payment tx, plus for the HSP rail the paymentRequestId, flowId, status and `attributionVerified`, with the honest label.
- **delivered:** seller agentId, deliveryHash, acknowledged, disputed (+ dispute tx and reason hash).
- **anchored:** the `anchor` tx.
- **liability:** fixed templates keyed by (rail, label, approval, acknowledged, disputed, verified). Each template is snapshot-tested. No free text from on-chain strings enters the sentence except validated hex and integers.

Every field records its **provenance**: `chain` (verified in this session, with step id and block) or `records` (from our snapshot or Guardian). The UI shows that difference.

**`auditExport({ mandate, rows, verify?, now, verifierVersion })`** → `{ json, csv }`, the DATA-FORMATS §13 columns exactly, plus `label`:
- **Header block:**
  - mandate fields
  - principal
  - budget / spent / remaining, which must equal the on-chain `MandateRegistry` numbers (tested)
  - export time
  - verifier version (package version + git-free build id)
  - honest-scope labels
- In CSV the header goes in `#` comment lines.
- **Determinism:** the same inputs give byte-identical outputs: stable row order, fixed number formatting, LF, UTF-8, no locale. A golden-file test covers this, and another proves the browser path (`apps/web`) and the node path (`ledger:cron`) produce identical bytes.
- **CSV safety:** `csvCell` is used for every cell (formula neutralisation already exists). Add a fuzz test over hostile seller names.
- **Re-verifiable:** each row carries `receiptHash` and every tx hash. A `verify-export` script re-runs the 5 steps for each row of an exported file and reports per row.

### 3.2 Disputes v1 end to end
- **Buyer:** test `sdk.dispute()` against the contract on rehearsal. Cover:
  - the window, inclusive (`≤ anchoredAt + 24h`)
  - one per receipt
  - only the paying mandate's agent key
  - the reason codes
  - the reason file is hashed by `reasonHash`, stored next to the buyer's records, and treated as untrusted
- Add a CLI entry: `chainpe-buyer dispute <receiptHash> --code … --note …`.
- **Contract behaviour** (already there; prove it on rehearsal with real-semantics mining):
  - `AlreadyDisputed`
  - `DisputeWindowClosed` (use `evm_increaseTime` on rehearsal)
  - a bad signature
  - an unknown receipt
- **Guardian:** the payment record gets the `DISPUTED` state from the `ReceiptDisputed` event (PAYMENT-LIFECYCLE). It is idempotent and survives a restart. A test covers it.
- **Ledger:**
  - `chain-index` already records disputes; the rows, Card, export and reputation consume them
  - DATA-FORMATS §9: a dispute adds `v = 0` with `w = min(amountUsd, 5)`
  - only a dispute by the paying mandate's agent key counts
  - T22 griefing tests: a stranger, a second dispute, after the window
- **e2e `e2e/dispute.ts`** (+ root `e2e:dispute`, included in `e2e:all`):
  1. a happy purchase
  2. positive feedback
  3. a dispute
  4. assert the backed score drops by exactly the §9 amount, the row and Card show disputed, and the export row has `disputed=true`
- Also add a testnet variant, `--network testnet`.

### 3.3 Full agent profiles (`apps/web` `/agents/:id`)
- **Identity:**
  - agentId
  - owner
  - `agentWallet` (with "rotated since" from ADR-012 V2)
  - the registration file, parsed and rendered as **text only**, with `https:` links only
  - the services and endpoints listed
  - "outside seller (identity not vetted)" where it applies
- **Reputation:**
  - raw count vs payment-backed count
  - score
  - volume
  - distinct paying mandates
  - disputes
  - the wash flag
  - "payment-backed, not Sybil-proof"
  - a short "how this is computed" note that links DATA-FORMATS §9
- **Recent receipts:** each with Verify (the 5 steps, in the browser) and **Card**.
- **The reviewer-set filter** (`getSummary(agentId, clientAddresses[])`, PRD P0-16): selecting reviewers recomputes the backed score from chain.
- Make it projector-readable. Rows become cards below 640 px.

### 3.4 `/proof` + export UI
- The `Card` placeholder becomes a real Card view (a modal or `/proof/card/:receiptHash`):
  - the signer chain as a vertical timeline with tx links
  - a provenance badge per field
  - the liability line
  - copy-as-JSON
- The audit-export placeholder becomes "Download statement" per mandate (JSON + CSV, generated in the browser from chain data). The cron also publishes `export/<mandateId>.json|.csv` into the snapshot generation (content-addressed, ADR-011 D4).
- A disputed row shows an amber **disputed** badge plus the dispute tx. Counters stay as specified; add "disputes" if DEMO §4 allows. Otherwise put it on the profile only.
- Add the mandate-page view of the principal's own statement (budget / spent / remaining and the download).

### 3.5 Tests
- Unit tests for every Card template and provenance case, the export determinism and golden files, the CSV fuzz, the dispute rules (incl. T22) and the profile reputation maths.
- **Playwright** (rehearsal static build):
  - a Card opens and matches the ledger
  - the export download is byte-equal to the cron's file
  - a disputed receipt shows on `/proof` and on the profile with the lower score
  - the reviewer-set filter changes the score
  - hostile registration strings render inert
- Root `e2e:phase5`:
  1. purchase on each rail
  2. feedback
  3. dispute
  4. cron (cards + exports)
  5. `verify-export`
  6. Playwright
- It must pass on rehearsal, and on testnet when funded (`--network testnet`). Regenerate `docs/evidence/phase5.md` from the testnet run: the Card JSON, the export files and the dispute tx, with labels.

### 3.6 Quality loop
- Work in small steps; test and typecheck after each one.
- `npm test`, `e2e:all`, `rehearsal:all` and `e2e:phase4` stay green throughout.
- Update `PROGRESS.md` every 1–2 hours and before long tasks. After a context compaction, re-read `PROGRESS.md`, `MANUAL-TASKS.md` and the ADRs first.
- **End-of-phase review:** spawn **three fresh reviewer subagents in parallel**, with no access to your reasoning:
  - **(a) Compliance correctness:**
    - Does every Card or export field match chain truth and DATA-FORMATS §12/§13?
    - Can the liability line or a label overstate anything (mock as HSP, unverified as verified, threshold approval when there was none)?
    - Do budget, spent and remaining equal the contract?
  - **(b) Disputes and reputation:**
    - §9 maths, T22 griefing, window edges
    - wrong-key disputes
    - wash or self-review interaction with disputes
    - the reviewer-set filter
  - **(c) Web security:**
    - XSS from registration files and reason notes
    - CSV / formula injection
    - export determinism across browsers
    - bundle secrets
    - RPC trust (block-pinned reads)

  Verify each finding yourself, fix the confirmed ones, and record them in `docs/decisions/ADR-0NN-phase5-review-fixes.md`.

## 4. Decision protocol (research → debate → decide → implement)

Use it for real design decisions the docs don't settle. Cap: about 6; batch related ones. Likely candidates:
- **D1: where the Card's `cosigned` facts come from.**
  - Options:
    - a public-safe co-signer approval feed (`GET /v1/approvals`: reservationKey, rule ids passed, mode, cosigner id; no signature material) merged like the refusal feed
    - an approval record the co-signer signs, carried in the Guardian record
    - "unknown" plus a link to the reservation
  - Consider: the Card must stay verifiable without our VPS, and must never leak share or session data.
- **D2:** export determinism across node and browser (number and date formatting, row order, the hash of the file as its identity).
- **D3:** dispute reason storage (buyer-local, seller-visible, published in the snapshot) and how much of it `/proof` shows.
- **D4:** PDF export (do it only if a zero-dependency or tiny path exists; otherwise record it as cut).
- **D5:** the reviewer-set filter UX and its chain reads (`getSummary` cost vs the cached ledger).

**Steps**
1. **Frame** the decision in 3–6 lines: options, doc constraints (cite sections), and what "best" means. Best means correct per the evidence, safe, honest, judge-legible, a boring re-run on mainnet on Dec 1, and reversible.
2. **Research:** 1–2 subagents gather facts with sources: installed types, docs, `docs/reference/`, measured read-only calls.
3. **Debate:** 2 advocates in parallel, then one rebuttal round each.
4. **Judge:** 1 independent subagent, without your leaning.
5. **Implement** the verdict unless it breaks a hard rule or a [V]-verified fact. If you override it, record why.
6. **Record** `docs/decisions/ADR-014-…` onward (ADR-013 is Part A) and update the affected docs (DATA-FORMATS §12/§13 if a field's meaning gets pinned down).

Subagents never edit files or send transactions; only you do. If the `Workflow` tool is available and I opted in at the top of my message, you may run the debates as a workflow (≤ 6 agents per decision). Otherwise use the Agent tool.

## 5. Manual tasks: `docs/MANUAL-TASKS.md`

Keep my notes and ticks. Add items in deadline order, each with: what, why, exact commands or links, the deadline, and what it unblocks. Expected:
- **commit** (nothing has been committed in five phases)
- top up the testnet funder (exact amount from A2)
- **by Nov 28:** `MAINNET_SMOKE: APPROVED` + 0.2 HSK to the smoke key → `npm run mainnet:smoke`
- the allowlist → `go-live-merge.md`
- deploy the static `/proof` (or `VPS_DEPLOY: APPROVED`)
- **mainnet HSK ≥ 25 by Dec 1**, ≥ 5 Bridged USDC on 177 by Nov 30
- Phase 6 inputs due Nov 29: captcha keys for `/try`, the OKX developer API key
- review the Phase 5 ADRs before the Nov 30 contract freeze

Never block on these.

## 6. Progress log: `docs/PROGRESS.md`

Add a Phase 5 section at the top, and keep a short "Phases 0–4 summary". It covers:
- the mode
- done, with test counts per package
- in progress
- the next 3 steps (Phase 6 on Nov 30: `/try`, open registry, OKX signer, MCP, A2A card, the full test sweep, **contract freeze**)
- blockers, each linked to a manual task
- ADRs
- deviations from the docs

## 7. Conventions

As in Phase 4:
- Node ≥ 22.15, npm workspaces, TypeScript strict, NodeNext ESM, Vite, Vitest, Playwright.
- `// MOCK-ASSUMPTION:` and `// LIVE-CONFIRMED (<date>):` markers.
- Every on-chain, registration-file or dispute-reason string is untrusted in the UI.
- Reuse code per REUSE-MAP; never import the old repos.

**New root scripts**
- `e2e:dispute`
- `e2e:phase5`
- `verify-export`
- `buyer:dispute` (or the `chainpe-buyer` bin)

## 8. Definition of Done

Stop only when everything below is true, or the remaining items are blocked by manual tasks.

**Part A: Phase 4 close-out**
- [ ] The baseline is green; the Phase 4 §8 checklist is closed (or each open item is a manual task with a reason); the `PROGRESS.md` header is correct.
- [ ] The testnet floors are sized from measured per-run cost (tested); testnet e2e tops up automatically within the caps or stops with one clear funder message.
- [ ] Every ADR-012 recorded LOW is decided (ADR-013); those that touch the Card or export are fixed with tests.
- [ ] The Part A reviewer's confirmed findings are fixed.

**Accountability Card + audit export**
- [ ] All 7 former `it.todo` tests are real and pass; `buildCard` and `auditExport` are pure; the liability templates are snapshot-tested.
- [ ] Every Card field carries provenance; nothing unverified is shown as verified; mock, direct and rehearsal labels are correct inside the Card and the export.
- [ ] The export is byte-identical between browser and cron (tested); budget / spent / remaining equal the contract; CSV injection fuzz passes; `verify-export` re-verifies every row.
- [ ] The Card's `cosigned` facts come from the D1 decision, with no secret or session material exposed.

**Disputes + reputation**
- [ ] The dispute rules are tested on rehearsal (window edges, one per receipt, agent-key only, unknown receipt); the Guardian reaches `DISPUTED`; T22 tests pass.
- [ ] The §9 dispute weight is applied; `e2e:dispute` passes on rehearsal and is part of `e2e:all`.
- [ ] **On testnet** (if funded): a real `ReceiptRegistry.dispute` tx; a dispute visible on a profile; a Card and an export generated for that payment; `docs/evidence/phase5.md` written.

**Web**
- [ ] Full profiles, including the reviewer-set filter and inert rendering of hostile strings.
- [ ] The Card view and the statement download on `/proof` and the mandate page; the disputed badge.
- [ ] Playwright covers all of §3.5; `e2e:phase5` passes on rehearsal (and on testnet if funded).

**Regressions and hygiene**
- [ ] `npm run build && npm run typecheck && npm test && npm run e2e:all && npm run rehearsal:all && npm run e2e:phase4 && npm run e2e:phase5` is green.
- [ ] There are no contract changes, or each one followed the §2 freeze rule (ADR, failing test first, audit checklist, testnet redeploy, evidence).
- [ ] No secrets are tracked or in the bundle; `.env.example` is updated; MANUAL-TASKS, PROGRESS and the ADRs are current.
- [ ] All three reviewers' confirmed findings are fixed.

## 9. Final report (your last message)

1. **Part A result:** the checklist closed, the floors and top-up, the LOWs decided, anything still open, actual spend vs caps.
2. **Mode used:** rehearsal / testnet; mock / live.
3. **What was built**, per package and app.
4. **Test counts** plus the commands to reproduce them.
5. **Card + export:** one example Card JSON (testnet, labelled), the export file paths, and the determinism proof.
6. **Dispute:** the testnet dispute tx link, the score before and after, and where it's visible.
7. **Contract changes:** none, or the list with ADR and redeploy links.
8. **ADRs**, one line each.
9. **Deviations** from the docs.
10. **My top manual tasks**, by deadline (smoke test by Nov 28, Phase 6 inputs by Nov 29, mainnet HSK by Dec 1).
11. **What Phase 6 should start with** (Nov 30): `/try`, the open registry plus `register-external.ts`, the OKX signer, Claude Desktop MCP, the A2A agent card, the full sweep and the **contract freeze**.

Keep it concise. Details belong in the files.
