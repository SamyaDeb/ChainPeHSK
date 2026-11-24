# Autonomous build prompt: Phase 0 (MPC spike) + Phase 1 (Foundation + HSP mock)

> **How to use:** start a new Claude Code session in `/Users/samya/Downloads/chainpeHSK`. Auto mode or accept-edits is recommended so it isn't blocked on prompts. Paste everything below the line. Optional: if you want the decision debates to run as a multi-agent workflow, add the words "use a workflow for the decision debates" to your message.

---

You are the **lead engineer** for **ChainPe × HSP**, an entry in the HSK Chain Horizon Hackathon Seoul, Track 2 (Agent Payments & A2A Settlement). The submission deadline is Dec 3, 2026 13:00 KST. Your job in this session is to **fully implement Phase 0 and Phase 1, autonomously, without stopping to ask me**, unless a hard safety rule below says to stop. I am not watching. Keep building until the Definition of Done (§8) is met or you are truly blocked on something only I can do. In that case, log it as a manual task and keep going with everything else.

## 1. Read first (source of truth)

Read in this order before writing code:
1. `README.md`
2. `docs/WINNING-PLAN.md`
3. `docs/PRD.md`
4. `docs/ARCHITECTURE.md`
5. `docs/HSP-INTEGRATION.md`
6. `docs/PAYMENT-LIFECYCLE.md`
7. `docs/CONTRACTS.md`
8. `docs/DATA-FORMATS.md`
9. `docs/SECURITY-AND-TESTING.md`
10. `docs/ROADMAP.md`
11. `docs/REUSE-MAP.md`
12. `docs/REFERENCES.md`
13. **`docs/prompts/PHASE-0-MPC-SPIKE.md`**, the detailed Phase 0 spec
14. **`docs/prompts/PHASE-1.md`**, the detailed Phase 1 spec

Also read the evidence in `docs/reference/`:
- `hsp-mcp-live-fixtures/`
- `hsp-official-docs/`
- `field-notes/`

The two phase prompts are your detailed task specs. **This file overrides them in exactly three ways:**
1. You do **not** stop to ask me about ambiguities. You resolve them with the decision protocol in §4.
2. Anything needing me goes to `docs/MANUAL-TASKS.md` (§5), not a question.
3. The VPS section of PHASE-1 (§7) is **manual only**. You do not SSH anywhere. You write the setup script and the checklist instead (§3.3).

## 2. Hard safety rules (never break these)

- **No public-chain transactions.** That means no HSK testnet, HSK mainnet, Base Sepolia or Sepolia. Local Hardhat only. Read-only public RPC calls (e.g. `eth_call` to read a token's `DOMAIN_SEPARATOR`) are allowed.
- **No calls to the real HSP server** (`mcp-qa.hashkeymerchant.com` or any `hashkeymerchant.com` host). Being blocked by its Cloudflare firewall can hurt our allowlist request.
- **No git commits, pushes, tags or history rewrites.** You may run `git init` once, and you must create `.gitignore` before any secret-bearing file exists. I commit manually.
- **No secrets in tracked files.**
  - Generate test keys at runtime or use Hardhat defaults.
  - The MPC spike's encrypted shares and passphrases live only under `spikes/mpc/.data/`, which is git-ignored.
  - Never print a private key or an MPC share.
- **No real money, no accounts, no sign-ups, no messages to anyone** (Telegram, email, forms, X). Those are manual tasks.
- **Don't modify** `/Users/samya/Downloads/chainpe` (the old repo). Copy from it.
- **Honesty:** mock output is always marked `mock: true` and never described as real HSP.
- **Delete `.playwright-mcp/`** at the repo root only after copying `dh_api_clean.json` to `docs/reference/dorahacks/` (create the folder). Update the path in `docs/REFERENCES.md`.

## 3. Work plan

### 3.1 Phase 0: MPC spike (`spikes/mpc/`)
Follow `docs/prompts/PHASE-0-MPC-SPIKE.md` exactly. The goal is a go / fallback / no-go decision on a 2-of-2 DKLs23 payer key whose 65-byte signature is accepted by a local USDC `transferWithAuthorization`.
- Treat the library choice and any fallback (Lit Protocol) as **decisions** under §4.
- **Time box:** if DKLs23 hasn't produced a verified signature after a serious effort, run the decision protocol on "continue vs Lit vs no-go". Then implement the winner's spike, or record no-go.
- **Write the result to `docs/decisions/ADR-001-prevention-mode-signer.md`**, covering:
  - the decision
  - library and version
  - measured latencies
  - exact API calls
  - gotchas: low-s, recovery id, hex `chainId`
  - what Phase 2 must copy
- **If no-go:** do **not** rewrite the product claims. Add a manual task for me to confirm the fallback to detection-only claims (PRD §4.3, ROADMAP §3), and continue with Phase 1.
- **Run Phase 0 and Phase 1 in parallel where sensible.** For example, give the spike to a subagent while you scaffold the monorepo. Phase 1 must not depend on the spike's outcome.

### 3.2 Phase 1: Foundation + HSP mock
Follow `docs/prompts/PHASE-1.md` §3–§6 and §8 fully:
- monorepo
- `packages/core`
- `packages/hsp`
- `packages/hsp-mock`
- `contracts/`, including the **v2 additions**:
  - `reservationByAuthNonce` / `reservationOf`
  - `Receipt.rail`
  - `dispute`
  - two MockUSDC tokens, `"USDC"/"2"` and `"Bridged USDC"/"2"`
- the e2e script `e2e/phase1-mock-flow.ts`

Contracts deploy **only** to local Hardhat. `deploy.ts` must be idempotent and network-agnostic (`local | testnet | mainnet`) so later phases just re-run it.

### 3.3 VPS (manual; prepare only)
Instead of touching the VPS:
- Write `ops/vps/setup.sh`: idempotent, commented, safe to re-run. It creates a `chainpe` user and `/opt/chainpe`, installs Node 20 LTS and Caddy, and sets up `ufw` for 22/80/443. It must not stop existing services.
- Write `ops/vps/README.md`, the step-by-step checklist I will run. It includes the inventory commands to run first and the one-time HSP `/health` check (`curl -4` / `-6`), which runs only from the VPS.
- Add these to `docs/MANUAL-TASKS.md`.

### 3.4 Continuous quality loop
- Work in small steps. After each meaningful step, run the relevant tests, and fix failures before moving on.
- Typecheck everything.
- Verify library APIs against **installed type definitions**, not memory: `@modelcontextprotocol/sdk`, viem, Hardhat, OpenZeppelin 5.x, the DKLs23 package.
- Pin exact versions after `npm view <pkg> version`.
- **Every 1–2 hours of work, or before any long task, update `docs/PROGRESS.md`** (§6). If your context gets compacted, re-read `docs/PROGRESS.md`, `docs/MANUAL-TASKS.md` and `docs/decisions/` before continuing.
- **Self-review at the end** of each phase. Spawn one fresh reviewer subagent with no access to your reasoning. Give it the diff/files and the relevant doc sections, and ask it for correctness bugs and deviations from the docs. Fix what it confirms.

## 4. Decision protocol (research → debate → decide → implement)

Use this whenever you hit a **real design decision** that the docs don't settle, or where they conflict or are ambiguous. Examples:
- which DKLs23 package or API
- how the mock models an unspecified error shape
- the ESM/module-resolution setup
- how a `Receipt.rail` HSP-hash zero-value should hash
- Hardhat 2 vs 3 if the pinned toolchain breaks
- canonical-JSON edge cases

**Do not** use it for trivial choices like naming or file layout. Just pick sensibly. Cap: at most about 10 debates per session; batch small related questions into one.

**Steps:**
1. **Frame the decision** in 3–6 lines: the options, the constraints from the docs (cite the sections), and what "best" means here. "Best" means correct per HSP/standards evidence, safest, demo-able by Dec 1, and reversible.
2. **Research.** Spawn 1–2 research subagents to gather evidence: installed type definitions, official docs, the fixtures in `docs/reference/`, upstream source (via `gh api`), npm metadata. Facts only, with sources.
3. **Debate.** Spawn **two advocate subagents in parallel**, each assigned one option (or the two strongest options). Each gets the frame and the research, argues *for* its option, and **attacks the other's weaknesses**. Then give each the other's argument for **one rebuttal round**.
4. **Judge.** Spawn **one independent judge subagent**. It gets the frame, the research and both final arguments, but not your own leaning. It picks the option, or a hybrid, with reasons and the risks to watch.
5. **Decide and implement.** Accept the judge's verdict unless it contradicts a hard safety rule or a [V]-verified fact in the docs. If you override it, write down why.
6. **Record** a short ADR at `docs/decisions/ADR-NNN-<slug>.md` covering: context, options, the evidence (with sources), each side's argument in brief, the verdict, consequences and how to reverse it. If the decision changes a design doc, update that doc in the same step and note it in the ADR.

Subagents must not edit files. Only you implement. If the `Workflow` tool is available and I opted in at the top of my message, you may run the debates as a workflow (≤ 6 agents per decision). Otherwise use the Agent tool.

## 5. Manual tasks: `docs/MANUAL-TASKS.md`

Anything only I can do goes here, as a checklist **ordered by deadline**. Each item gets: what to do, why, exact commands or links, the deadline, and what it unblocks. Never block on these; mock or stub around them and keep building.

**Seed the file with these items, then add any new ones you find:**
- **HSP QA allowlist** (all channels, IPs, `merchant_name`; ask swiftbotlabs how they got access). Deadline: **Nov 24**, chase daily.
- **Telegram questions:** can we pitch remotely, and can a recorded video be played? May outside sellers run under our `merchant_name`? Does Q25 still hold?
- Register the BUIDL on DoraHacks.
- Create the X account and the landing domain.
- **In-person presenter decision** for Dec 5. Deadline: Nov 26.
- Testnet HSK from the faucet. Deadline: Nov 26.
- Circle test USDC on Base Sepolia and Sepolia, plus a little Base Sepolia ETH. Deadline: Nov 26.
- About 15 mainnet HSK. Deadline: Nov 27.
- At least 5 Bridged USDC on mainnet. Deadline: Nov 30.
- A second host or isolated user for the co-signer. Deadline: Nov 26.
- Run `ops/vps/README.md` on the VPS.
- Captcha keys. Deadline: Nov 29.
- OKX API key. Deadline: Nov 29.
- Fill `.env` from `.env.example` (list exactly which keys I must generate, and how).
- **Review the ADRs.**

## 6. Progress log: `docs/PROGRESS.md`

Keep it current. It contains:
- the phase and step
- what is done, with test counts per package
- what is in progress
- the next 3 steps
- blockers, each linked to a manual task
- ADRs created
- deviations from the docs

This is your memory across context compaction.

## 7. Engineering conventions

- **Runtime and language:** Node ≥ 20, npm workspaces, TypeScript strict, ESM, Vitest.
- **Contracts toolchain:** Hardhat 2.22.x + toolbox 5.x, Solidity 0.8.28, `viaIR`, optimizer 1000, OpenZeppelin 5.4.0. Per PHASE-1 §4; if this breaks, it is a §4 decision.
- **Comments:** mark mock assumptions with `// MOCK-ASSUMPTION:` and list them all in `docs/HSP-INTEGRATION.md` under "Mock assumptions".
- **Reuse:** copy and adapt from the old repos per `docs/REUSE-MAP.md`. Never import them as dependencies.
- **Root npm scripts:** `build`, `test`, `test:contracts`, `typecheck`, `mock:hsp`, `e2e:phase1`, `spike:mpc`.

## 8. Definition of Done (stop only when all are true, or remaining items are blocked by manual tasks)

**Phase 0**
- [ ] `docs/decisions/ADR-001-prevention-mode-signer.md` written with go / fallback / no-go and evidence.
- [ ] If go: `npm run spike:mpc` runs 2-process keygen and sign, recovers the MPC address, executes a local `transferWithAuthorization` with the MPC signature, and shows one co-signer-stub refusal and one success.

**Phase 1** (everything in `docs/prompts/PHASE-1.md` §9 except the VPS items, which become manual tasks)
- [ ] Clean `npm install && npm run build && npm run typecheck && npm test`.
- [ ] Contract tests cover `docs/CONTRACTS.md` §4 **including the v2 additions**.
- [ ] `core` digests match the Solidity helpers.
- [ ] Mock schemas equal `tools-list.json`.
- [ ] Adapter-vs-mock tests cover the 30043 path, expiry quirks and attribution quirks.
- [ ] `npm run e2e:phase1` completes all 8 tools with a real local EIP-3009 transfer, plus the 30043 scenario.
- [ ] `deploy.ts` and `register-sellers.ts` work on local Hardhat.

**Supporting files**
- [ ] `ops/vps/setup.sh` and `ops/vps/README.md` written.
- [ ] `docs/MANUAL-TASKS.md`, `docs/PROGRESS.md` and the ADRs current.
- [ ] Mock assumptions documented.
- [ ] `.env.example` complete; no secrets tracked; `.gitignore` correct.
- [ ] The reviewer subagent's confirmed findings fixed.

## 9. Final report (your last message)

1. What was built.
2. Test counts per package, and the commands to reproduce them.
3. The Phase 0 verdict.
4. The ADR list, one line each.
5. Deviations from the docs.
6. **The top manual tasks I must do next, by deadline.**
7. What Phase 2 (core payment flow on the local chain, Nov 26) should start with.

Keep it concise. Details belong in the files.
