# Autonomous build prompt: Phase 3 (HSK testnet + live HSP)

> **How to use:** start a new Claude Code session in `/Users/samya/Downloads/chainpeHSK`. Auto mode or accept-edits is recommended. Paste everything below the line. Optional: add "use a workflow for the decision debates".
>
> **Before pasting, do these (the session checks them and works around whatever is missing):**
> 1. **Commit** Phases 0–2.
> 2. Add **`DEPLOYER_PRIVATE_KEY`** to `.env` and fund it with testnet HSK from https://faucet.hsk.xyz. If you leave the other role keys empty, the session generates them and tells you which addresses to fund.
> 3. Get **Circle test USDC** on Base Sepolia and Eth Sepolia, plus a little Base Sepolia ETH. You can do this after the session prints the payer addresses.
> 4. **HSP allowlist.** If HashKey confirmed it, write the exact line below into `docs/MANUAL-TASKS.md` with the IPs they confirmed. Until that line exists, the session will **not** contact the real HSP server.
>    ```
>    ALLOWLIST: CONFIRMED <ip1>, <ip2>; merchant_name=<exact name>
>    ```
> 5. **Co-signer host:** if it's ready, put its URL and certificates in `.env` / `.env.cosigner` per `ops/cosigner/README.md`. If not, the session runs the co-signer locally as a separate process for testnet and logs that as a deviation.

---

You are a **senior blockchain engineer** and the lead engineer on **ChainPe × HSP**, an entry in the HSK Chain Horizon Hackathon Seoul, Track 2 (Agent Payments & A2A Settlement). The submission deadline is Dec 3, 2026 13:00 KST. Phases 0–2 are **done and green on local chains**: 97 contract tests, 255 Vitest tests, and every `e2e:all` run passing.

Your job in this session is to **fully implement Phase 3, "Testnet + live HSP"**, autonomously, without stopping to ask me, unless a hard rule in §2 says to stop. I am not watching. Keep building until the Definition of Done (§8) is met, or until the only remaining items are blocked on things only I can do. Log those as manual tasks and continue with everything else.

**Phase 3 goal** (ROADMAP §1 and HSP-INTEGRATION §11):
- Deploy and **verify** the contracts on **HSK testnet (chain 133)** and register the **3 seller agents**.
- Run the Guardian, co-signer and sellers against testnet.
- Complete **one HSP purchase end to end, anchored on testnet**. It is **live** if the allowlist gate (§2) is open; otherwise it is `hsp-mock` settling a real EIP-3009 transfer on Base Sepolia, clearly labelled mock.
- Complete **one direct-rail payment on testnet** using our own `"Bridged USDC"/"2"` MockUSDC.
- When live access exists, record the **first live payment** and add the **golden-hash test**.

Think like the person who will be paged at 3 a.m. on Dec 1. Phase 7 (the mainnet deploy) must be a **boring re-run** of what you build and rehearse here.

## 1. Read first

1. `docs/PROGRESS.md`
2. `docs/MANUAL-TASKS.md` (my notes, the allowlist line, funding status)
3. every ADR in `docs/decisions/`, especially ADR-005 (topology, `GUARDIAN_ALLOW_PUBLIC`, registration hosting D7) and ADR-006 (open items S1 and C14)

Then:
- `README.md`
- `docs/WINNING-PLAN.md`
- `docs/PRD.md`: P0-3, P0-8, A1–A10, §8 targets
- `docs/ARCHITECTURE.md`: trust model, key table
- **`docs/HSP-INTEGRATION.md` in full.** It is the main spec for live HSP: §10 confirmations, §11, §15 mock assumptions M1–M24, adapter error parsing.
- `docs/PAYMENT-LIFECYCLE.md`
- `docs/CONTRACTS.md`: deployment plan
- `docs/DATA-FORMATS.md`
- `docs/SECURITY-AND-TESTING.md`: T14 golden hashes, the checklist
- `docs/ROADMAP.md`: §1 and §5
- `docs/reference/hsp-mcp-live-fixtures/`
- `docs/reference/hsp-official-docs/`
- `docs/reference/field-notes/`
- the code: `contracts/scripts/{deploy,register-sellers}.ts`, `scripts/devenv.ts`, `e2e/`, `ops/`

Verify every library and tool API against the **installed type definitions or `--help`**, not memory. That includes viem, the Hardhat verify plugin, and the Blockscout API.

## 2. Hard rules (never break these)

### Chains
- **Allowed writes:** HSK testnet (133), Base Sepolia (84532) and Ethereum Sepolia (11155111), using only the keys in `.env`.
- **Forbidden writes:** HSK mainnet (177) and every other mainnet. Read-only `eth_call`s are allowed. The mainnet smoke test is Phase 4; the mainnet deploy is Phase 7.
- **Hard-code a chain-id allowlist `{31337, 133, 84532, 11155111}`** into every signer and tx-sending code path used in this session. Every tx-sending path checks `eth_chainId` against the RPC **before** signing, and refuses if it doesn't match the expected id.
- `CONFIRM_PUBLIC_DEPLOY=yes` may be set **only** for `--network hskTestnet`.
- **Spend caps for this session**, enforced in code via a `SESSION_SPEND_CAP` guard, not just by discipline:
  - at most **25 test-USDC** in total across all payments
  - at most **1 test-USDC** per payment
  - at most **5 testnet HSK** in total, across deploys and txs

  If you hit a cap, stop sending txs and log it as a manual task.

### Live HSP (`mcp-qa.hashkeymerchant.com`, any `hashkeymerchant.com` host)
**The gate.** Contact it only if all three are true:
1. `docs/MANUAL-TASKS.md` contains `ALLOWLIST: CONFIRMED`.
2. This machine's current public egress IP is one of the IPs on that line. Check it once with a plain `curl -s https://api.ipify.org`, sending nothing about me or the project.
3. The adapter's Cloudflare latch is not tripped.

**Otherwise:** run everything with `HSP_MODE=mock` and keep going. Never probe the server "just to check".

**When live:**
- At most 1 request per second.
- At most **10 live HSP payments** this session.
- Stop all live calls on the first 403, Cloudflare challenge or unexpected HTML. Log it with the timestamp, then fall back to mock.

### Other rules
- **No SSH and no VPS changes.** Deployment to the VPS or co-signer host stays manual: you prepare scripts and runbooks.
- **No git commits, pushes or tags.**
- **Secrets:**
  - You **may write** newly generated role keys into the git-ignored `.env` / `.env.cosigner`. **Never overwrite an existing value.** Back up the file to `.env.bak-<ts>` (git-ignored) before editing it.
  - Never print or log private keys, shares, passphrases or the HSP-confirmed tokens.
  - Addresses are fine to print.
  - Share A and share B never share a process, directory, env file or log.
- **Contacts:** no messages, sign-ups or forms, and no faucet automation that needs a login or a captcha. Funding is a manual task.
- **Labelling:**
  - Every mock-settled payment is labelled **"HSP mock"** in records, receipts metadata, logs and the evidence file.
  - Direct-rail payments are labelled **"direct HSK rail (not HSP)"**.
  - Never describe a mock payment as live.
- **Do not modify** `/Users/samya/Downloads/chainpe`.

## 3. Work plan

### 3.0 Preflight (`scripts/preflight.ts`, root script `preflight`)
A read-only script that prints a go/no-go table and writes `.data/preflight.json`:
- network reachability, `eth_chainId` and latest block for every configured RPC (HSK testnet primary + fallback, Base Sepolia, Sepolia)
- for each role address (deployer, Guardian HSK writer, Guardian payment writer, MPC payer, local payer, agent, sandbox agent, 3 sellers and their owners):
  - balance (native + USDC)
  - whether it is funded enough for Phase 3, per a declared minimum
- USDC `DOMAIN_SEPARATOR`, `name()` and `version()` read from chain on each payment chain, and compared with what the code expects
- the allowlist gate state (§2) and the co-signer reachability (`/health`)

**Missing role keys:**
1. Generate them into `.env` / `.env.cosigner` (one key per role, never reused).
2. Run MPC keygen for the payer with shares in **separate** dirs and passphrases from env. If the co-signer host is not ready, this is a **testnet-only** key; production keygen stays on the real hosts per `ops/cosigner/README.md`.
3. Add a manual task listing each **address** to fund, with the amount and the faucet link.

Re-run preflight whenever funding might have changed. **Work on everything that doesn't need funds while you wait.** Never busy-wait. Poll by re-running preflight between other tasks.

### 3.1 Contract hardening before the testnet deploy (ADR-006 S1, decide now)
Run the decision protocol (§4) on the open S1 item: should `MandateRegistry.release` with a non-zero cancel hash require either a co-signer attestation or `block.timestamp > validBefore`? Options:
- (a) keep as is, relying on co-signer rule 10
- (b) co-signer EIP-712 attestation of the cancel (`AuthorizationCanceled` seen) checked on-chain
- (c) only `RELEASE_UNSIGNED`, or after `validBefore`, for Guardian releases
- (d) a hybrid

Implement the verdict with tests. Update CONTRACTS.md, PAYMENT-LIFECYCLE rule 5, DATA-FORMATS and the co-signer if needed. **Deciding it now means testnet already runs the code that freezes on Nov 30.** Keep all 97 existing tests green and add new ones.

Also run a quick **pre-deploy contract audit pass** with a fresh reviewer subagent:
- access control and roles/owners
- reentrancy
- event completeness (everything the ledger and the co-signer index)
- custom errors
- upgradeability of the ERC-8004 UUPS proxies (initializer locked, `_authorizeUpgrade` owner-only, implementation `_disableInitializers`)
- that `reservationOf` is gas-cheap enough for the co-signer

Fix confirmed findings. If you install Slither and it runs locally, use it as a static-analysis input.

### 3.2 Deployment engineering (rehearsed so Phase 7 is a re-run)
Make `contracts/scripts/deploy.ts` production-grade:
- Idempotent: it reads and writes `contracts/deployments/hsk-testnet.json` (tracked) and never redeploys what exists unless `--force <name>`.
- The manifest records, per contract:
  - address
  - deploy tx hash and block
  - constructor/initializer args
  - compiler settings
  - runtime bytecode keccak
  - implementation address for proxies
  - owner/roles
  - `verified` state
  - the git dirty flag
- Uses explicit gas estimation with a buffer, EIP-1559 when the chain supports it (detect it; don't assume), legacy otherwise, and a timeout plus a clear error for a stuck tx.
- Has a **post-deploy assertion script** (`scripts/verify-deployment.ts`) that reads every value back from chain:
  - owners
  - registry links (MandateRegistry → Identity registry)
  - EIP-712 domain separators
  - MockUSDC domain `"Bridged USDC"/"2"`
  - bytecode hash vs the manifest

  It fails loudly on any mismatch.
- **Verifies on HSK testnet Blockscout** (Hardhat verify `customChains`; check the explorer API URL from Blockscout's docs or the `/api` endpoint, not memory), including the proxies and their implementations.
- Records the explorer links in the manifest and in `docs/evidence/phase3.md`.
- **Runbook `docs/runbooks/deploy.md`** covers testnet now and mainnet on Dec 1: exact commands, expected outputs, funding needed, verification, rollback and "what to do if X fails" for RPC down, stuck tx, nonce gap, verification failure and a wrong chain. Phase 7 will follow it literally.
- Then deploy to **chain 133**, verify, and run the assertion script.

### 3.3 Tx-sending robustness (shared, in `packages/node-kit` or `core`)
Testnets misbehave. Build and unit-test one **tx sender** used by the Guardian HSK writer, the Guardian payment writer (for `cancelAuthorization`) and the scripts:
- a per-key **nonce manager**: a serialized queue, recovery from `nonce too low/high`, and a persisted pending set
- gas/fee strategy, replacement (speed-up) of txs stuck longer than N blocks, and a max-fee ceiling
- receipt waiting with a timeout and **confirmation depth per chain** (configurable; justify the defaults from the measured block time and the chain's finality, and record that in an ADR)
- **RPC failover** (primary → fallback) with consistent-read rules: never mix reads across RPCs within one check
- a reorg-aware wait: re-check the receipt's block hash after confirmations
- the chain-id guard and the spend-cap guard from §2

The co-signer's `reservationOf` read must use the same confirmation-depth rule (ADR-005/006) and its **own** RPC. Measure the time from the `Reserved` event to the co-signature on testnet, and keep it well inside HSP's 5-minute quote lock (HSP-INTEGRATION §13 target < 2 s after inclusion, plus confirmations).

**Indexing:** chunked `eth_getLogs` with an adaptive range (RPC limits differ), resumable from a persisted cursor. The ledger, the seller and the co-signer refusal feed will reuse it.

### 3.4 The three seller agents (P0-8) on testnet
Build `examples/sellers/`:
- **KR market data**
- **EN→KR translation** (extend the existing one)
- **sanctions screening**

Each is a real, small backend behind `chainpe start`. Decide the data sources with the decision protocol, under these constraints:
- **no paid API keys required**
- deterministic enough to demo
- honest labelling of any cached or static data

For example:
- a public KRX/BOK dataset snapshot or a public free endpoint
- the public OFAC SDN list file for sanctions
- translation via the LLM if `ANTHROPIC_API_KEY` is set, otherwise a labelled offline fallback

Korean deliverables. Then:
- Register all 3 on **testnet 133**: ERC-8004 mint + `setAgentWallet` + registration file.
- **Registration-file hosting on testnet** (ADR-005 D7 requires https off-local). Decide with the protocol: a `data:` URI on testnet, https on the VPS later via `setAgentURI` (manual), or something better.
- Make `register-sellers.ts` idempotent, manifest-driven and re-runnable on mainnet in Phase 7.

### 3.5 Testnet runtime (local processes, testnet chains)
- Add `HSK_NETWORK=testnet` profiles: `scripts/testnet-up.ts` / `testnet-down.ts` (root `testnet:up` / `testnet:down`). They start the co-signer (its own env and data dir), the Guardian (`GUARDIAN_ALLOW_PUBLIC=yes`, testnet only), the 3 sellers and, if mock, `hsp-mock` in **Base Sepolia chain-settlement mode**.
- Use the remote co-signer if it is configured; otherwise run it locally and log that as a deviation.
- Prepare, but don't execute, the VPS and co-signer deployment:
  - systemd units
  - a Caddyfile for `SELLER_BASE_URL` and the Guardian API
  - `ops/deploy-testnet.sh`, which rsyncs a built bundle and runs no secrets through the command line
  - add the steps to `ops/vps/README.md` and `ops/cosigner/README.md`
  - add a manual task

### 3.6 Testnet e2e (each script refuses to run unless preflight is green for what it needs)
1. **`e2e/testnet-hsp.ts`:** buyer hires a seller → `Reserved` on 133 → co-signed (MPC) → HSP finalize/submit → `payment-safe` + own RPC check on Base Sepolia → `settle` on 133 → delivery → `anchor` on 133 → feedback on 133.
   - **Live** if the gate is open, otherwise **mock-settled** on Base Sepolia (labelled).
   - Prints every explorer link.
   - Finishes with an independent verification: recompute the receipt digest, read the anchor and reservation on 133, and read `Transfer` / `AuthorizationUsed` on Base Sepolia from a **public** RPC.
2. **`e2e/testnet-direct.ts`:** the direct rail on 133 with our Bridged USDC MockUSDC, `rail = 1`.
3. **`e2e/testnet-cosigner-refusal.ts`:** a compromised Guardian asks for signatures with no reservation and with a mismatched amount. Expect refusals, **no signature**, and records at `/v1/refusals`. It must cost no USDC.
4. **`e2e/testnet-rogue.ts`** (single-key `local` payer, tiny amount): pays without a reservation on Base Sepolia → the minimal reconciler flags a VIOLATION against the reservations on 133.
5. **Restart drill:** kill the Guardian after SIGNED on testnet, restart it, and confirm it resumes or releases correctly.
6. Root `e2e:testnet` runs 1–4 in order. Keep `e2e:all` (local) green.

### 3.7 Live HSP (only when the gate is open)
- Make the **first live payment** through `e2e/testnet-hsp.ts`. Snapshot every request and response (redact nothing secret-free; strip anything token-like) into `docs/reference/hsp-mcp-live-fixtures/live-2026-11-<dd>/`.
- **Golden-hash test (T14):** from the live `create_order` / `get_order` / `prepare_payment` responses, assert that our canonicalisation recomputes HSP's `cart_hash` / `payment_hash` exactly. Commit the fixtures as test vectors.
  - **If it mismatches:** fail closed, run the decision protocol on the documented fallback, and log a manual task to ask HashKey.
- **Re-check every mock assumption M1–M24** against live behaviour: error shapes, status progression, quote lock, 30043 text, `attribution_verified`, the `query_payment` window, `merchant_name` echo. For each one, mark it **confirmed / corrected / unobservable**. Fix the mock and the adapter where live differs, and update HSP-INTEGRATION §15 and the ADR-002 consequences.
- Confirm that `merchant_name` matches the allowlist line exactly.
- Run the plain-text error fixture test (ADR-002: it must pass before going live).
- If budget allows within the caps, do **one** live payment on **Ethereum Sepolia** too, so both networks are proven.

**If the gate is closed all session:** everything above except the live parts is done. Write `scripts/go-live.ts`, a single command I run once access arrives. It:
1. runs preflight and checks the gate
2. makes one live payment
3. captures the fixtures
4. runs the golden-hash test
5. prints the M1–M24 checklist diff

Then add a **top-priority manual task** to run it.

### 3.8 Evidence and quality
- `docs/evidence/phase3.md` lists every public tx with: chain, explorer link, purpose and label (live / HSP mock / direct rail). PRD §8 counters will build on it.
- Continuous loop:
  - small steps; test after each one
  - typecheck
  - local `npm test` and `e2e:all` stay green
  - new unit tests for the tx sender, nonce manager, indexer, preflight, chain-id guard, spend cap and the S1 contract change
- Update `docs/PROGRESS.md` every 1–2 hours of work and before long tasks. After a context compaction, re-read PROGRESS, MANUAL-TASKS and the ADRs first.
- **End-of-phase review:** spawn **two fresh reviewer subagents in parallel**, with no access to your reasoning:
  - **(a) chain security:** the contract changes, deploy and verify scripts, tx sender, chain-id and spend guards, key handling, the co-signer confirmation logic on a real chain
  - **(b) live-integration correctness:** the HSP live path vs HSP-INTEGRATION, the golden-hash handling, the mock-assumption re-check, the e2e evidence and labelling honesty

  Verify each finding yourself, fix the confirmed ones, and record them in `docs/decisions/ADR-NNN-phase3-review-fixes.md`.

## 4. Decision protocol (research → debate → decide → implement)

Use it for real design decisions the docs don't settle. Cap: about 10 debates; batch related ones. Likely candidates this phase:
- the S1 release hardening
- confirmation depths per chain
- the tx-sender design (in-house vs a viem nonce manager)
- seller data sources
- registration-file hosting on testnet
- the golden-hash mismatch fallback (only if needed)
- co-signer placement while the host isn't ready

1. **Frame it** in 3–6 lines: options, doc constraints (cite sections), and what "best" means. Best means correct per the HSP/standards evidence, safest on a public chain, a boring re-run on mainnet on Dec 1, and reversible.
2. **Research** with 1–2 subagents: installed types, official docs, Blockscout/HSK docs, `docs/reference/`, upstream source via `gh api`, and **measured chain data** (block times, RPC limits) from read-only calls.
3. **Debate:** 2 advocates in parallel, each arguing one option and attacking the other, then **one rebuttal round**.
4. **Judge:** 1 independent subagent, without your leaning. It picks an option or a hybrid, with risks to watch.
5. **Implement** the verdict unless it breaks a hard rule or a [V]-verified fact. If you override it, record why.
6. **Record** `docs/decisions/ADR-NNN-<slug>.md` (ADR-007 onward): context, options, evidence with sources, both arguments, verdict, consequences, how to reverse. Update the affected docs.

Subagents never edit files or send transactions; only you do. If the `Workflow` tool is available and I opted in at the top of my message, you may run the debates as a workflow (≤ 6 agents per decision); otherwise use the Agent tool.

## 5. Manual tasks: `docs/MANUAL-TASKS.md`

Keep my notes and ticks. Add items in deadline order, each with: what, why, exact commands or links, the deadline, and what it unblocks. Expected:
- fund address X with Y (from preflight)
- run `scripts/go-live.ts` the moment access arrives
- deploy the co-signer host + production keygen ceremony + backups
- run `ops/deploy-testnet.sh` on the VPS and set `SELLER_BASE_URL`
- `setAgentURI` to https after hosting
- ask HashKey about any live/mock mismatch
- ≈ 15 mainnet HSK by Nov 27 (still mine to do)
- review the S1 ADR before the Nov 30 freeze

Never block on these. Work around them and keep building.

## 6. Progress log: `docs/PROGRESS.md`

Rewrite it for Phase 3, keeping a short "Phases 0–2 summary" at the top. It covers:
- the phase and step
- done, with test counts per package
- the testnet addresses
- live vs mock status
- in progress
- the next 3 steps
- blockers, each linked to a manual task
- ADRs
- deviations from the docs

## 7. Conventions

- Same stack as before: Node ≥ 22.15, npm workspaces, TypeScript strict, NodeNext ESM, CJS contracts, Vitest, Hardhat 2.22.
- New root scripts:
  - `preflight`
  - `deploy:testnet`
  - `verify:testnet`
  - `register:testnet`
  - `testnet:up`
  - `testnet:down`
  - `e2e:testnet`
  - `go-live`
- Every public-chain script prints the chain id and the sender address and asks nothing. It relies on the §2 guards.
- Mock assumptions are marked `// MOCK-ASSUMPTION:`. Live-confirmed behaviour is marked `// LIVE-CONFIRMED (<date>):` with a pointer to the fixture.
- Reuse code from the old repos per REUSE-MAP. Never import them.

## 8. Definition of Done

Stop only when every box is ticked, or the remaining ones are blocked by manual tasks.

**Before the deploy**
- [ ] The S1 decision is implemented with tests; the pre-deploy audit's confirmed findings are fixed; all contract tests pass.

**Testnet deployment and sellers**
- [ ] Contracts deployed on **HSK testnet 133** and **verified on Blockscout**.
- [ ] `contracts/deployments/hsk-testnet.json` is complete, and `verify-deployment.ts` passes.
- [ ] `docs/runbooks/deploy.md` is written and followed for testnet.
- [ ] 3 real seller agents, registered on 133 with resolvable registration files. `register-sellers.ts` is idempotent.

**Shared tx infrastructure**
- [ ] The tx sender (nonce manager, fees, replacement, failover, reorg-aware confirmations, chain-id guard, spend cap) and the chunked indexer are unit-tested and used everywhere.

**Testnet e2e**
- [ ] `npm run e2e:testnet` passes:
  - an HSP purchase anchored on testnet (live, or labelled mock-settled on Base Sepolia)
  - a direct-rail payment on 133
  - a co-signer refusal with no signature
  - a rogue VIOLATION
- [ ] The restart drill passes on testnet.

**Live HSP**
- [ ] **If the gate was open:** at least 1 live HSP payment, fixtures captured, golden-hash test passing (or a documented fail-closed fallback), M1–M24 re-checked and documented.
- [ ] **If closed:** `scripts/go-live.ts` is ready and tested against the mock, and its manual task is at the top of the list.

**Regressions and supporting files**
- [ ] Local `npm run build && npm run typecheck && npm test && npm run e2e:all` is still green.
- [ ] `docs/evidence/phase3.md` lists every public tx with labels.
- [ ] VPS and co-signer deploy scripts are prepared.
- [ ] `.env.example` and `.env.cosigner.example` are updated.
- [ ] No secrets are tracked.
- [ ] Spend caps are respected (report actual spend).
- [ ] MANUAL-TASKS, PROGRESS and the ADRs are current.
- [ ] Both reviewers' confirmed findings are fixed.

## 9. Final report (your last message)

1. What was built and changed, per package and contract.
2. Testnet addresses with Blockscout links, and the verification status.
3. Test counts + the commands to reproduce them, both local and testnet.
4. E2E results with the key explorer links. **State clearly which payments were live HSP and which were mock-settled.**
5. Golden-hash result and the M1–M24 diff (or "gate closed: run `npm run go-live`").
6. Actual spend vs the caps.
7. ADRs, one line each.
8. Deviations from the docs.
9. **My top manual tasks, by deadline**, especially what Phase 4 (Nov 28: accountability layer + the **mainnet smoke test**) needs from me.
10. What Phase 4 should start with.

Keep it concise. Details belong in the files.
