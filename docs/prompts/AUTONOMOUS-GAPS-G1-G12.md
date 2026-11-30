# Prompt: close gaps G1–G12 (paste into a new Claude Code session at the repo root)

You are continuing ChainPe × HSP, an entry in the HSK Chain Horizon Hackathon (Seoul, Track 2).
- Submission deadline: **Dec 3, 09:30 IST** (13:00 KST).
- The mainnet deploy is **Dec 1**.

Your job is to close the gaps **G1–G12** in `docs/IMPLEMENTATION-PLAN-FINAL.md` §1. Do every gap you can do from the
repo; prepare and gate the ones that need the owner.

## 0. Read first (in this order, before any change)
1. `docs/IMPLEMENTATION-PLAN-FINAL.md`: the plan; §1 is your task list, §2 the budget, §3–§4 where each gap fits.
2. `docs/OKX-PLAN-2026-11-30.md`: the detailed spec for G4/G5.
3. `docs/AUDIT-2026-11-30.md` and `docs/decisions/ADR-027-lean-tier-24-hsk.md`.
4. `docs/PROGRESS.md` (top sections), `docs/MANUAL-TASKS.md` (gate lines + funding sheet), `docs/runbooks/mainnet-day.md`,
   `ops/vps/README.md`, `ops/cosigner/README.md`, `ADR-020` (D3 OKX), `ADR-023`, `ADR-025`, `ADR-026`.

## 1. Hard rules (non-negotiable)
- **Contracts are frozen** (`contracts/FROZEN.json`, tag `contracts-frozen-2026-11-30`). No change under `contracts/`.
  `npm run freeze:check` must stay OK.
- **Payment policy is unchanged:** fee cap, mandate rules, co-signer rules, LiveGuard cap (10 per session), the 50 HSK
  session cap. OKX stays **detection only** and is never called Prevention.
- **Gate lines** in `docs/MANUAL-TASKS.md` are the only authority for these actions. Each must be a line of its own:
  - **VPS:** you touch the VPS only with `VPS_DEPLOY: APPROVED`. Inventory it first: it hosts other projects; never
    touch anything that isn't ChainPe's.
  - **The co-signer host:** only with `COSIGNER_HOST: <name> APPROVED`.
  - **HSK mainnet 177:** nothing is written there without `MAINNET_SMOKE: APPROVED` / `MAINNET_DEPLOY: APPROVED`.
  - **Live HSP:** only with the `ALLOWLIST: CONFIRMED` line AND the egress check passing (`npm run hsp:tunnel` from the Mac).
- **You never:**
  - spend or move money;
  - use faucets;
  - sign up for anything;
  - contact anyone;
  - post anything;
  - push;
  - make the repo public;
  - run `onchainos wallet login`.

  Those are owner actions. Put each in `docs/MANUAL-TASKS.md` with what / why / how / deadline / what it unblocks.
- **Honesty labels everywhere:**
  - "HSP mock" is never counted as HSP;
  - "okx (mock — no API key)" until a real OKX payment exists;
  - "direct HSK rail (not HSP)";
  - signer `local` = detection only.
- **Git:** work on a new branch `gaps-g1-g12` created from the current HEAD.
  - Commit once per gap with a clear message.
  - Never commit `.env*` (except the examples), `.data/`, `packages/*/.data/`, `apps/web/dist/`, `apps/landing/out/`,
    keys or shares.
  - Do not push and do not merge into `main`; the owner does that.
- Keep every `data-testid` in `apps/web`; Playwright and axe stay green.

## 2. The work, in this order
| # | Gap | What to do | Done when |
|---|---|---|---|
| 1 | **G5** | Add `"e2e:okx": "npm run build && tsx e2e/okx.ts"` to package.json (match the style of the other e2e scripts); fix every doc that names it | `npm run e2e:okx` runs the rehearsal path green |
| 2 | **G4** | Implement OKX-PLAN step 2 exactly: **(a)** `--sign-only` probe against the REAL `onchainos` CLI when `OKX_MODE=cli` (address list, self-addressed Eth Sepolia `TransferWithAuthorization` signs + recovers, journal one-per-nonce, Base Sepolia refused). It records the raw CLI output shape, redacted, to `docs/reference/okx/live-cli-output.json`. **(b)** A confirmation wait: if the CLI answers `confirming` / `approval_code_sent`, wait ≤ 4 min with a clear prompt, then fail closed as `REFUSED OKX_CONFIRM_TIMEOUT`. **(c)** The real payment path outside rehearsal: a second Guardian (`SIGNER_BACKEND=okx OKX_MODE=cli`, own port + DB, `OKX_CHAIN_IDS=11155111`). A **drain gate**: refuse unless the main Guardian has no non-final record and `/try` is paused, because they share the HSK writer key. A mandate with payer = OKX wallet, chain 11155111, payee translate-en-kr (0.50), budget 1, cap 0.6. One live hire → settled + anchored → Card labelled `okx`, detection only. Then the rogue proof: the OKX wallet signs a 0.01 USDC transfer with no reservation, the payment writer submits it on Sepolia, and the alarm shows VIOLATION. Journal rows as evidence, never mixed into the MPC counters. Works with `--network testnet` and `CHAINPE_NETWORK=mainnet`. **(d)** The budget swap: in `ops/phase7/evidence-plan.json` set lean `hsp-base-sanctions` 2 → 1 and update `tiers.lean.requirements.hspPayments` to 9 (the OKX payment is the 10th, run separately). In `scripts/lib/profile.ts` set `MAINNET_FLOORS.lean.principal` = 2.18 (+ the mandate). Update the ADR-027 tests so the total incl. smoke is ≤ 24 HSK (expected 23.97). **(e)** Tests: config refusals, the drain gate, the confirm timeout, parsing real-shaped CLI output. **(f)** If `OKX_MODE=cli` is not in `.env`, run only the rehearsal path and record the probe as an owner task | unit tests green; rehearsal `e2e:okx` green; `--budget --tier lean` total + 0.2 ≤ 24 |
| 3 | **G7** | A fresh clone's `/proof` must show data. Add a `.gitignore` exception for `apps/web/public/data/testnet/` (and `mainnet/` for Dec 1), then commit the current testnet snapshot. Before committing, scan it for secrets / private data (`scripts/web-build.ts` has a scanner: reuse it) | a clean checkout + `npm run web:dev` shows the 33 testnet receipts and they verify |
| 4 | **G6 + G9** | One source of hostnames: `ops/vps/hosts.env.example` (PROOF_HOST, TRY_HOST, SELLERS_HOST, GUARDIAN_HOST, ACME_EMAIL). A small script renders `ops/vps/caddy/Caddyfile` from it (keep the current file as the template; no `example.org` in the rendered output). **Add the landing:** serve `apps/landing/out` at `https://<PROOF_HOST>/` and the explorer under a path that keeps hash routes working, OR a separate LANDING_HOST block. Choose the one that keeps every existing judge link (`#/proof`, `#/proof/card/<hash>`, `#/try`) valid, and record the choice in an ADR. Wire `NEXT_PUBLIC_APP_URL` and `VITE_SANDBOX_API_URL` from the same file into `landing:build` / `web:build`. Add a `landing:refresh` step that sets the landing's numbers and `LIVE_RECEIPT` from the published `counters` / snapshot of a network, so Dec 1 is one command, not hand edits | `caddy validate` on the rendered file (or an equivalent unit test if caddy isn't installed); both static builds succeed with test hosts; the landing shows numbers from the testnet snapshot |
| 5 | **G11** | The co-signer reads a **keyed** 177 RPC as primary (`COSIGNER_HSK_RPC_URL`) and the official `https://mainnet.hsk.xyz` as `COSIGNER_HSK_RPC_URL_2`. Write a short ADR that amends ADR-023 D3, with the reason (ADR-025 O7: the public RPC banned the IP). Update `ops/cosigner/README.md` §8 and `.env.cosigner.example`. Add a mainnet preflight check: warn NO-GO if the Guardian or the co-signer has only `mainnet.hsk.xyz` | preflight test covers it; docs updated |
| 6 | **G10** | Verify that the mainnet deploy hands ownership of every contract and proxy to `MAINNET_OWNER` / `OWNER_ADDRESS`, and that `verify:deployment` checks it. If not, add the check (scripts only; no contract change). Document in the README honest scope that the operational role keys are hot keys with small balances | a test or a fork run proves the owner = the cold wallet |
| 7 | **G8 + G12** | **README rewrite:** one-liner → "Live links" (placeholders marked TODO Dec 1) → the 60-second judge path → the four questions → one architecture diagram (mermaid) → honest scope, including the DKLs non-commercial licence line + the production path → Developers (a Claude Desktop MCP config snippet from docs/runbooks/claude-desktop.md, the seller command) → the doc index last. Fill every ⟨…⟩ in `docs/submission/*` that doesn't need mainnet numbers; mark the rest `TODO(Dec 1)`. Write the **6-slide deck text** (one acronym per slide at most) and the **3-minute video script** with a 20-second **Claude Desktop MCP hire** beat (G12: no LLM work in `/try`) | no ⟨…⟩ left except the TODO(Dec 1) ones |
| 8 | **G1, G2, G3** (gated) | **Prepare, then run only if the gate exists.** Write `scripts/vps-testnet-rehearsal.sh` (or an npm script) that deploys the **testnet** stack to the VPS per `ops/vps/README.md` §7 in topology (b) and prints each check. **G1:** only with `VPS_DEPLOY: APPROVED`; inventory first. **G2:** only with `COSIGNER_HOST: … APPROVED` and the production keygen done by the owner; then one co-signed live HSP payment through (b) on testnet. **G3:** only with `npm run preflight` → `sepoliaE2e` GO; then one live HSP payment on Eth Sepolia (`evidence:batch --only first-sepolia` on testnet, or the go-live path), anchored on 133. Without the gate: leave each as a precise MANUAL-TASKS item with the exact commands | evidence in `docs/evidence/` for each that ran; else MANUAL-TASKS items |
| 9 | verify | `npm run regress` (all 8 stages green) + `npm run freeze:check -- --onchain` + `npm run clean-browser` | green |
| 10 | report | Update `docs/PROGRESS.md` (a new top section: what closed, what is gated and why, test counts) and `docs/MANUAL-TASKS.md` (the owner items added, ordered by deadline). Tick G1–G12 in `docs/IMPLEMENTATION-PLAN-FINAL.md` §1 with ✓ / ⏳ owner / ✗ | — |

## 3. How to work
- Use the task list. Work the gaps in the order above; commit after each.
- **Spawn subagents for independent work** (e.g. G7 + G11 while you do G4). Review their diffs; never let two touch the
  same file.
- **After G4 and again at the end, run a reviewer subagent** on the diff: correctness, honesty labels, gate bypasses,
  secrets. Fix every HIGH / MED.
- If a step needs an owner action, don't stop: record it, skip to the next gap, and come back if the owner adds the line.
- Ask the owner only for decisions that are really theirs. Everything else is decided by this prompt.

## 4. Final message to the owner
- A table of G1–G12: done / gated (the exact owner action) / not done (why).
- Test counts.
- The branch name with its commits.
- The next 3 owner actions in deadline order (from MANUAL-TASKS).
