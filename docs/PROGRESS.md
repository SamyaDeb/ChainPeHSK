# Progress log

> Memory across context compaction. Re-read this, docs/MANUAL-TASKS.md and docs/decisions/ before continuing.

## Lean batch trimmed to current balances (2026-12-02) — HSP units DONE: 9 live HSP on mainnet /proof, all 5/5
- Owner: "manage it under what it have currently" (no top-up) → ADR-036: journal rows `dropped` (skip, no retry) free their
  planned cost from the ADR-032 floor. Dropped: hsp-base-kr, hsp-sepolia-translate, outside + m-outside, hsp-cancel, refusals.
  Writer floor 11.24 → 8.36, principal 1.27 → 0.92 → preflight hspE2e GO. Direct units NOT dropped (pending USDC.e).
- Ran (`evidence:batch --tier lean --only <unit>`): hsp-base-sanctions [`0x1dac530e…`](https://proof.chainpe.tech/#/proof/card/0x1dac530e5bb8244e0cfab72352e890467c88d19ca26a13ac7f6aec678923ee54),
  hsp-base-translate [`0x792d6a4f…`](https://proof.chainpe.tech/#/proof/card/0x792d6a4fa9b31892495f460ebcb8f8266c1941d9c2be8d7fc3c8d2dad77feae9), hsp-approval (mandate m-approval
  `0x0c8e96…165b`, principal-signed approval) [`0x548f4d32…`](https://proof.chainpe.tech/#/proof/card/0x548f4d329ab865d5ce2aacb6ceb79ccc70265c06f566751a19f2820514802f3e), a2 (its hire
  is a live HSP row), a4 (0 HSK; tampered copies fail step 1).
- **Mistake:** a4 first stopped on the tier cap (with `--only a4` the cap is a4's own budget, 1.53 < the 1.84 session spend), so
  it ran in a full batch pass. That pass also ran `outside#1:fallback` (the outside item's HSP fallback, a different unit id than
  the dropped `outside#1`): one extra live HSP payment [`0x383d0689…`](https://proof.chainpe.tech/#/proof/card/0x383d06893df75887ffa1ecf22ade39223a0121ebf7d72cc3c91ff5d11034e652)
  (~0.49 HSK). VPS LiveGuard is now **8/10** → 2 slots left for the judge `/try` runs (planned 3).
- Batch speed: the Mac's 177 RPC order was swapped for the run (official first: 5000-block getLogs; dRPC free caps at 100 →
  ~10 min per discovery scan), then restored (`.data/env.bak-pre-rpc-swap-20261202`).
- Ledger: the Mac's copy of the VPS HSP snapshot store (`packages/guardian/.data/mainnet/hsp-snapshots.jsonl`) was stale
  (Dec 1) → new rows read "HSP (unverified)"; re-synced from `/var/lib/chainpe/guardian/hsp-snapshots.jsonl` (append-only,
  old file a prefix; backup kept) → all 9 rows HSP live, verified. Published generation `20261202145446-9c184e` (data only).
- Counters: HSP 9 (Base Sepolia 7, Eth Sepolia 2), attacks A1–A5 + ROGUE_B, violations 4 (2 are the testnet OKX artefacts),
  approvals counter 0 → resolved by PR #11 (co-signer feed https://chainpe.tech/api/cosigner/v1/…): after pulling it, generation
  `20261202152600-74400d` (published, network.json sha 518dcae9…) shows 8 co-signer approvals (the 9th row is OKX: no co-signer), 0 refusals.
- Balances: writer@177 8.8127 → 6.4101, principal 1.2468 → 0.9358 HSK.

## OKX unit S1-4 (2026-12-02) — DONE: real OKX Agentic Wallet payment, anchored on HSK mainnet, Card 5/5
- Read first: the OKX CLI is only called for `wallet addresses` and `wallet sign-message --type eip712`; HSP's relayer
  submits the payment and the payment writer the rogue transfer → the OKX wallet `0xbf67…486b` needs no gas (it has 0 ETH).
- **Testnet** (`OKX_MODE=cli npm run e2e:okx -- --network testnet`, local stack, live HSP via the tunnel): 5/5. Payment
  `0x0a6d51…931c` (Eth Sepolia), receipt `0xd64313b2…32f1` anchored on 133, rogue VIOLATION `0x4ccc28…a0ed`. No e-mail /
  approval code was asked. docs/evidence/okx-testnet.md.
- **Mainnet** (`CHAINPE_NETWORK=mainnet EVIDENCE_TIER=lean OKX_MODE=cli … --network mainnet`, OKX_MAIN_GUARDIAN_URL =
  `http://127.0.0.1:8870` via ssh -L (the Guardian has no public host), OKX_MAIN_SANDBOX_URL = https://try.chainpe.tech): 5/5.
  Mandate `0x3c96c3…2c92`, payment `0xce6cff…6b4f` (Eth Sepolia, 0.500151 USDC), anchor `0xe620be…ef8d`, receipt
  `0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76`, rogue VIOLATION `0xa9faf3…1616`.
  [Card](https://proof.chainpe.tech/#/proof/card/0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76): label HSP (hsp-live), signer okx (detection only), all 5 steps verified in the browser. docs/evidence/okx-mainnet.md.
- VPS Guardian stopped 12:28:05Z, started 13:36:29Z (68 min: the buyer's ERC-8004 + ReceiptRegistry discovery scans on the
  free dRPC plan, 100-block cap, ≈ 10 min per full scan). `/try` unpaused 13:36:37Z (it had been PAUSED since Dec 1 14:27).
- **Owner decision: floor bypass for this unit only.** The writer held 9.30 HSK vs the lean remaining-batch floor 11.24
  (budget 12.26 − done 1.02; ~1.5 HSK of writer spend is in neither spend ledger). `runPreflight({ unitFloors })`: e2e/okx.ts on
  mainnet gates on writer ≥ 0.75 / principal ≥ 0.30 HSK. The batch keeps its floors → the remaining HSP units are still
  NO-GO hspE2e until the writer is topped up or the plan trimmed.
- Fixes: ledger:cron also reads the OKX Guardian's HSP snapshot store (`packages/guardian/.data/<net>/okx/hsp-snapshots-cli.jsonl`),
  else the OKX row was "HSP (unverified)"; `.env` COSIGNER_SEPOLIA_RPC_URL=https://1rpc.io/sepolia (Tenderly gateway timing out);
  the Mac now has `packages/guardian/.data/mainnet/env/guardian.env` (copy of the VPS env, Mac counter / spend paths + SOCKS proxy).
- Published: ledger generation `20261202135010-7e3c6a` → `/var/lib/chainpe/web/data/mainnet/` only (the VPS serves a newer
  frontend from PRs #7/#8 than local main, so the app files were NOT replaced). Docs: "okx (mock)" → "OKX Agentic Wallet: real
  payment on mainnet (detection only)" + Card + receipt (README :54/:100, deck, BUIDL, quickstart, video script); README:110 kept.
- **Known artefact:** mainnet /proof lists 4 VIOLATIONs: the testnet OKX payment `0x0a6d51…` and testnet rogue `0x4ccc28…`
  show as mainnet violations (their reservations are on 133, the mainnet alarm watches the same OKX payer on Sepolia).
- LiveGuard: Mac 2/10 (testnet + mainnet OKX), VPS 3/10 unchanged.
- Balances (before → after): OKX 20 → 18.979798 USDC (0 ETH); writer@177 9.3017 → 8.8127 HSK; principal@177 1.3908 → 1.2468;
  payment writer 2.49 Sepolia ETH (≈ 0); testnet writer 0.1063 → 0.1053, principal 0.0052 → 0.0049.

## Phase B Stage 1 (2026-12-01 → 02) — Eth Sepolia seller on the VPS; first-sepolia started; Mac LiveGuard file moved aside
- first-sepolia needs an Eth Sepolia seller in the stack; the VPS ran none. Added `chainpe-seller@translate-en-kr-sepolia`
  (enabled; agentId 1, HSP on 11155111, 127.0.0.1:8816; config /var/lib/chainpe/sellers/translate-en-kr-sepolia/, env copied
  from translate-en-kr.env). `.data/mainnet/stack.json` + `sepoliaSellers` / `sepoliaUsdc` (backup `stack.json.bak-pre-sepolia`);
  the Mac reaches it with an extra `ssh -L 8816:127.0.0.1:8816`.
- Preflight (mainnet lean, Dec 1 23:51 IST): sepoliaE2e GO (MPC payer 20 Eth Sepolia USDC; writer + relayer gas), HSK roles GO.
- `evidence:batch --only first-sepolia`: mandate m-sepolia `0x74b6c0bb5a…` registered on 177; the payment was still in the
  ERC-8004 discovery scan when Stage 1 moved to the "ChainPe HSK Phase B prep" session (that session owns the rest).
  **first-sepolia DONE** (HSP live · translate-en-kr-sepolia #1 · chain 11155111 · receipt `0xe6801ba4f5…`): HSP live counted 2/9.
- LiveGuard: the enforcing counter is the VPS one (`/var/lib/chainpe/hsp-guard/hsp-live-payments.json`, 1/10 after first-hsp).
  The Mac file (3 testnet payments of Nov 25) moved aside on the owner's yes → `.data/hsp-live-payments.testnet-2026-11-25.json`.
- Notes: A2's first hire is a live HSP payment (one slot); hsp-cancel skips itself under live HSP (pending).

## Phase B step 1 (2026-12-01) — floors + direct rail scripts-only fixes (ADR-033); PHASE-B-PROMPT.md rewritten
- Preflight (read-only, mainnet lean): the 4 HSK roles GO as `budget − done` (deployer 7.94 − 7.6939 deploy+sellers = 0.2461;
  writer 12.26; principal 2.18 − 0.1655 a1 = 2.0145; agent 0.77), actual ledger spend printed beside it (principal 0.1439).
  GO hspE2e, register, rogue, refusal, mainnetRpc. NO-GO direct (pending USDC.e), deploy (frozen floor, no redeploy), sepoliaE2e.
- ADR-032 amended: lean-mainnet only (minimum/testnet/rehearsal unchanged); deploy readiness keeps the frozen floor; the tier
  cap and the per-role actual spend share one ledger function. Owner: keep PLANNED cost (not actual).
- Direct rail: no USDC.e before Dec 3. Direct units are `retry` skips before any spend; report line "direct HSK rail: proven on
  testnet (10 receipts, 1 disputed), mainnet pending USDC.e" (owner chose 10, not 33: 33 is the whole snapshot). With it the
  dispute and the lean reviews (all on direct units) are pending too.
- PHASE-B-PROMPT.md (repo root): Stage 0 (no USDC) + Stage 1 (test USDC); no Stage 2. No on-chain writes this session.

## Phase B Stage 0 (2026-12-01) — a1 DONE on mainnet; a3 guard → ADR-032
- Batch runs on the Mac against the VPS stack (`.data/mainnet/stack.json` + ssh -L tunnel, owner OK); co-signer VM on keyed
  dRPC (preflight mainnetRpc GO). a1 4/4 (PAYEE_NOT_ALLOWED; tx 0x901faf…33ef, principal −0.144).
- a3 refused (preflight hspE2e NO-GO: lean floors = whole-batch budget). Owner chose the fix: ADR-032, floors lowered by
  the PLANNED cost of done journal units (never actual spend, never raised). Ledger: docs/evidence/mainnet-evidence.md.

## Merge into main (2026-12-01) — `main` = G1–G12 + OKX CLI fix + ADR-031 + the whole phase7-mainnet line
- Merged `okx-cli-addresses` (onchainos 4.6.13 signer fix) and `phase7-mainnet` (unlock, mainnet deploy, sellers, Guardian,
  co-signer (b), hosts, Turnstile) into `main`. The lean-tier files both lines added (plan, ADR-027, evidence plan, profile,
  tests) took main's newer version (ADR-030 + ADR-031: writer floor 12.26). Not pushed.

## Phase A steps 5–7 (2026-12-01) — hosts DONE, Turnstile DONE, OKX --sign-only PASSES (fix on okx-cli-addresses)
- Branch `phase7-hosts` (off phase7-mainnet; ff-merge is the owner's). proof / try / guardian / landing.chainpe.tech → VPS,
  nginx sites + certs (other projects' sites checked before/after; reload only). `chainpe.tech` untouched (owner's site).
- OKX: CLI 4.6.13 logged in, wallet `0xbf67…486b`, 20 Sepolia USDC. `e2e:okx --sign-only` (run from main) stopped at the
  address lookup, then at EIP-712 (no types.EIP712Domain); both fixed on branch okx-cli-addresses (off main) → 1/1 PASS. MANUAL-TASKS A5/A6/A9.

## Guardian on the VPS (2026-12-01) — DONE
- `chainpe-guardian` running on 127.0.0.1:8870: mpc, prevention=true, payer 0xCA83…430c, HSP live. mTLS to the co-signer VM
  proven (101 with the cert, refused without). Fixed before first use: HSP live-guard dir (`HSP_GUARD_DIR`) for Guardian +
  sellers. Local tooling: `MPC_PAYER_ADDRESS` / `COSIGNER_HEALTH_URL` (preflight co-signer ✓, refusal GO). No payment yet.

## Co-signer + production keygen (2026-12-01) — DONE (ADR-028)
- Share B in a Multipass VM on the owner's Mac, share A on the VPS, mTLS over Tailscale (8548 only from the VPS tailnet IP).
- **Mainnet MPC payer `0xCA8356cf09B1A3Fb1A331706940d0f59D429430c`**; restore test OK on both hosts; co-signer service up,
  `/health` OK from the VPS. Open: owner backups, Guardian deploy (adapt preflight/mpcAddress to remote shares), USDC.e.

## Keyed 177 RPC (2026-11-30) — DONE
- dRPC free key = primary (`HSK_MAINNET_RPC_URL`), official `mainnet.hsk.xyz` = fallback; VPS sellers switched and restarted.
  Free plan caps `eth_getLogs` at 100 blocks: the chunked reader copes (correct, slower). Preflight RPCs all ✓.

## Phase 7: sellers live on the VPS (2026-11-30) — DONE (sellers only)
- `VPS_DEPLOY: APPROVED`. https://sellers.chainpe.tech serves 6 seller instances (3 HSP live + 3 direct rail; agents 0, 1, 3)
  behind nginx + certbot on the shared VPS; served registration files == on-chain agentURIs. docs/evidence/vps-sellers.md.
- Host facts that change the runbook: shared host, nginx (not Caddy) owns :80/:443, node at /opt/node, no build tools
  (better-sqlite3 → Guardian needs build-essential or a prebuilt). Guardian/sandbox/proof/cron not deployed.

## Phase 7: HSK mainnet deploy (2026-11-30, interactive session) — DONE (branch phase7-mainnet, not pushed)
- **Gates:** `MAINNET_SMOKE: APPROVED`, `MAINNET_DEPLOY: APPROVED`, `MAINNET_OWNER: 0x34557D84775E5bb74ce92450eBe8ac6E104506c6`
  (cold wallet, given in chat; not any `.env` key). Role balances re-checked first: all 5 matched their `.env` keys and the sheet.
- **Smoke:** SmokeTest `0x07172c850cC15110D6c64FD2a7B082AbDB9004E4`, verified, 0.060 HSK (docs/evidence/mainnet-smoke.md).
- **Unlock committed** (`fe87b65`): 177 in both allowlist twins, 50 HSK cap. Five tests that asserted the *pre*-unlock state
  (unlock-patch ×2, smoke-guard ×2, contracts Guard ×1) now assert the unlocked state (owner OK'd). Vitest 96/96, contracts 113.
- **Preflight (mainnet, lean):** GO deploy + the 4 HSK roles. NO-GO as expected: MPC payer (no production keygen), co-signer,
  Eth Sepolia gas, live HSP gate (tunnel down). Lean budget 23.58 HSK with headroom.
- **Deploy:** IdentityRegistry `0xC4893c…2783`, ReputationRegistry `0xC025cf…63b6`, MandateRegistry `0x84120F…849f`,
  ReceiptRegistry `0xeF5736…15D0`; both proxies' `owner()` = cold wallet (read on-chain); verify-deployment 23/23;
  `freeze check --onchain mainnet` OK 6/6. Deployer spent 6.16 HSK.
- **Sellers** (`https://sellers.chainpe.tech/<slug>`, not served yet): agentId 0 kr-market-data, 1 translate-en-kr complete;
  **sanctions-screen = agentId 3** (complete, 35/35). First run: setAgentURI refused by the RPC (upfront gas × maxFee ≈ 1.15
  HSK > 0.663 balance). Owner moved 0.6 HSK writer → deployer. The agentId-2 manifest entry was overwritten by a concurrent
  `verify:testnet` run before commit, so the re-run minted agentId 3; **agentId 2 is an unused orphan** (+0.047 HSK).
  Lesson: never edit the manifest while a deploy/verify/register script is running; re-read it before a re-run.
  Sellers cost ≈ 0.52 HSK each (sheet assumed 0.47). Left: deployer 0.738, writer 12.269.
- **Verification: all 8 addresses verified** and shown as verified on Blockscout (4 via Blockscout, 4 via Sourcify exact_match after Blockscout 429s).
- **Next sessions:** see MANUAL-TASKS "After the mainnet deploy".

## Gaps G1–G12 (2026-11-30, autonomous session; branch `gaps-g1-g12`, not pushed, not merged)
Prompt: docs/prompts/AUTONOMOUS-GAPS-G1-G12.md. Base: `phase7-open-items` @ 705f863 + the audit worktree's uncommitted plan
docs (commit G0). Contracts untouched (`freeze:check --onchain` OK: 8 contracts, 7/7). No gate line except `ALLOWLIST`
exists, so nothing touched the VPS, a co-signer host, HSK mainnet or live HSP.

| Gap | Status | What |
|---|---|---|
| G5 | ✓ | `npm run e2e:okx` (self-contained rehearsal; `--network testnet\|mainnet`, `--sign-only`); rehearsal 3/3 green |
| G4 | ✓ code · ⏳ real run | real-CLI probe + redacted record, K3 confirm wait (≤ 4 min → REFUSED OKX_CONFIRM_TIMEOUT), K4 drain gate + main Guardian stopped for the window, live Eth Sepolia hire + rogue VIOLATION, 177 only with the real CLI (ADR-030); lean budget 9 batch HSP + 1 OKX, principal 2.18, **23.97 HSK**. No `OKX_MODE=cli` in `.env` → the probe is an owner task (G4 f) |
| G7 | ✓ | the testnet `/proof` snapshot is tracked (33 receipts, secret-scanned); a fresh clone keeps `network.json` |
| G6 + G9 | ✓ | `ops/vps/hosts.env` → `npm run vps:caddy`; the landing on its own host so every `#/…` judge link stays valid (ADR-029); `landing:refresh -- --network <net>` |
| G11 | ✓ · ⏳ keyed RPC | co-signer: keyed 177 RPC first, official as `_2` (ADR-028); mainnet preflight `mainnetRpc` NO-GO on public-only RPCs |
| G10 | ✓ | the mainnet deploy refuses without the cold `MAINNET_OWNER`; `verify:deployment` checks proxy owners, ERC-1967 admin, unowned impls / registries (local Hardhat deploy proves it) |
| G8 + G12 | ✓ | README rewrite; submission ⟨…⟩ filled or `TODO(Dec 1)`; 6-slide deck text; 3-min video script with the 20-s Claude Desktop hire |
| G1, G2, G3 | ⏳ owner | `scripts/vps-testnet-rehearsal.sh` (plan; `--run` → inventory then stop; `--run --after-inventory`). Gates absent: `VPS_DEPLOY`, `COSIGNER_HOST`; G3: preflight `sepoliaE2e` NO-GO (0 Sepolia ETH on the payment writer + mock relayer) |

**Reviews:** G4 reviewer (0 HIGH, 4 MED, 7 LOW) and final reviewer (0 HIGH, 6 MED, 11 LOW): every MED fixed, LOWs fixed or
recorded (L4 mainnetRpc is a warning row, not in `ready`; L8 the VPS cron has no `.env`; L9 `cosignerRefusalsUrl` is
loopback in the testnet snapshot).

**Verification (Nov 30):**
- `npm run regress`: **ALL 8 STAGES GREEN** (17 m 49 s): contracts 113 · Vitest 526 + 1 skipped · e2e:all · rehearsal:all ·
  e2e:phase4/5/6 (Playwright 5 / 5 / 3). The first run stopped at phase4 only because the Playwright browser was not
  installed (installed with the owner's OK).
- `freeze:check --onchain`: OK.
- `npm run clean-browser`: **not green: blocked by the public testnet RPC.** Tests 1–2 (landing + axe, `/try` recorded + axe)
  pass; test 3 passed in run 1, test 4 (statement download) timed out; runs 2–3 failed test 3. A direct probe of
  `testnet.hsk.xyz` returned **Cloudflare 1015** (this IP rate-limited after two regress runs). Re-run later from a cool IP.

## Phase 7 open items closed (2026-11-26, interactive session) — DONE (ADR-025; not committed)
- **Final `npm run regress`: ALL 8 STAGES GREEN** (17 m 25 s): contracts 113 · Vitest 460 · e2e:all · rehearsal:all ·
  e2e:phase4/5/6 (Playwright 5 / 5 / 3; judge run 16.5 s). `regress.test.ts` 6/6 (was 2 red).
- **`fork:mainnet -- --services`:** every service step passes on the 177 fork (A1–A5, refusals, rogue, direct, /try API,
  cron, verify-export, web build) and **fork.spec: clean browser → Card verified in the browser in 18–19 s** (was FAIL).
  The last run's final read-only guard proof failed only because this IP got rate-limited by mainnet.hsk.xyz (O7; now
  fails over to the second RPC; not re-run while banned).
- **Fixes (ADR-025 O1–O7):** throttled-RPC verification retried only for transient `error` (A4 cause), CORS on the fork's
  counting proxy (the Card's "no public RPC reachable"), pinned `fork` Playwright stage + shared judge-run helper, the live
  HSP counter checked before reserving + a fresh counter before Dec 1 session 1, real-chain semantics on the services fork
  node (A2 flake), the tier cap spans the batch session, fork read-only checks fail over.
- **Read-only checks:** all 33 anchored testnet receipts re-verify 5/5; `freeze:check --onchain` OK (8 contracts, 7/7).
- **Owner-side done:** local tag `contracts-frozen-2026-11-30` (not pushed). README status, landing roadmap, BUIDL text
  (context, merchant, honest scope, built-vs-reused, repo link) updated.
- **HSP egress via the VPS (ADR-026):** `HSP_EGRESS_PROXY` + `npm run hsp:tunnel` (ssh -D). Gate OPEN through it
  (`189.72.154.215`), closed without it (`<later home IP, redacted>`). HSP not contacted.
- **New owner items (MANUAL-TASKS):** home IP changed (<later home IP, redacted> ≠ allowlisted <home IP, redacted>); a keyed 177 RPC is
  now required; the repo is PRIVATE; the spike-key delete (blocked for Claude).

## HSP live on testnet (2026-11-25, interactive session) — DONE (branch hsp-live-testnet)
- **Allowlist:** HSP confirmed. `/health` once per host: Mac `<home IP, redacted>` v4 200; VPS `189.72.154.215` v4 200; VPS v6
  `2a02:4780:63:daeb::1` **403**. The gate line has the IPv4 addresses only; `.env` has `HSP_IP_FAMILY=4`;
  `HSP_MODE=mock` is commented out; `HSP_MCP_URL` is explicit. The preflight gate is OPEN.
- **Live runs (from the Mac):**
  - `go-live` #1 was REFUSED `ORDER_MISMATCH` (no money moved) → fixed (ADR-024 L1).
  - `go-live` #2 passed **13/13**:
    - Base Sepolia payment `0x20acc46c…587d`, payment-safe, `attribution_verified` true;
    - settled + anchored on 133;
    - golden hashes `plain`;
    - M-table: 11 confirmed, 2 corrected (M11, M15 → ADR-024 L3), 15 unobservable.
- **`e2e:phase4 --hsp live`:**
  - The live HSP purchase passed 13/13, the direct rail 4/4, A4 2/2, A5 2/2, rogue (a) 1/1 and rogue (b) 2/2.
  - A1–A3 failed on **HSP QA gateway outages** (ADR-024 L2). Rerun live: A1 4/4, A2 3/3, A3 4/4.
  - Live payments used: see `.data/hsp-live-payments.json` (cap 10).
- **Code (ADR-024):**
  - `checkOrder` handles both row shapes and also requires the cart-mandate row.
  - `HspUnavailableError`: seller → 503 `hsp_unavailable`; Guardian → ≤ 3 re-prepares, then a logged `REFUSED HSP`.
  - Mock: flat `get_order` rows, M11 `trimDecimal`, M15 submit shape, fault `unavailableNext`.
  - Golden M11/M15 checks; HSP-INTEGRATION §15.
- **Tests:** full vitest 454 → all pass except 2 tests in `scripts/test/regress.test.ts`. Those were **already failing
  before today**: `scripts/fork-mainnet.ts` calls Playwright outside `playwrightArgs()` (the file is unchanged since the
  commit). Not fixed here.
- **Open:** Eth Sepolia live (funder has 0 Sepolia ETH/USDC); VPS deploy (`VPS_DEPLOY` gate) so the fixed VPS IP is the
  HSP egress; merge the branch.

## Phase 7 — HSK mainnet readiness (autonomous session, 2026-11-25) — PART A ONLY (Part B gated out), IN PROGRESS
**Mode:**
- Part A only. **Nothing was written to 177.** No commit or tag exists, and no `MAINNET_DEPLOY` / `MAINNET_OWNER` /
  `COSIGNER_HOST` / `VPS_DEPLOY` / `ALLOWLIST` line is present.
- HSP mock.
- The session hit its usage limit before the final regress and the Part A reviewer.

### Readiness gate (§2)
| Gate | Status | Owner action |
|---|---|---|
| `MAINNET_DEPLOY: APPROVED` line | ✗ absent | add it on Dec 1 after the unlock commit |
| unlock applied + committed by the owner, on top of the tag `contracts-frozen-2026-11-30` | ✗ no commits at all | commit + tag today; the unlock on Dec 1 (mainnet-day.md 08:00) |
| `freeze:check --onchain` | not re-run this session (Phase 6: 7/7) | — |
| mainnet preflight GO | ✗ the roles are unfunded on 177 | fund the measured budget (below) |
| `MAINNET_OWNER: 0x…` | ✗ absent | a cold wallet |

### Done this session
- **A2 `evidence:batch`** (`scripts/evidence-batch.ts`, data plan `ops/phase7/evidence-plan.json`, journal, resume, tiers,
  stop conditions, fee guard, `--budget`, `--reconcile`):
  - Tests: `evidence-plan.test.ts` 6, `proof-reconcile.test.ts` 4.
  - **Rehearsal: the full minimum tier** — 11 direct, 19 HSP-mock rows (labelled, never counted), 3 reviews per seller,
    1 dispute, A1–A5, 3 refusals, rogue, 3 `/try`, approval + 30043 cancel (mock). `--reconcile` ✓, verify-export
    14/14 files ✓.
  - **Testnet ×0.25:** it stopped at A2/A3 when the principal fell below its floor. Fixed with a per-unit top-up and resumed:
    **20 units ran on public testnet** — 6 direct, 7 HSP-mock rows, 1 dispute, A1/A2/A3/A5, 3 refusals, rogue, 1 `/try`,
    approval + 30043 cancel (mock). **A4 (tampered receipt) failed (exit 1, not yet diagnosed)**; Sepolia units were
    skipped (retryable, no funds).
- **Measured budget**, 500 gwei, ×1.5, deployer ×2:

  | Tier | Deployer | Guardian writer | Principal | Agent | Total |
  |---|---|---|---|---|---|
  | **minimum, HSP live (fund this)** | 17.5 | 25.3 | 2.4 | 1.4 | ≈ 46.6 HSK |
  | minimum, HSP mock | — | — | — | — | 31.5 |
  | target | — | — | — | — | 59.6 (> the 50 cap) |
  | reduced | — | — | — | — | 27.2 |

- **A3 Eth Sepolia:** a multi-chain HSP mock, the Sepolia seller instances, the co-signer and seller Sepolia RPCs,
  fund-roles `--sepolia`, preflight `sepoliaE2e`, the ledger network. **Rehearsal ✓. Testnet blocked: the funder has 0
  Sepolia ETH/USDC** (top manual task).
- **A4 `fork:mainnet -- --services`:** all steps passed **except the Playwright /try judge run (open)**. 429 finding F16
  (ADR-021). Evidence: docs/evidence/mainnet-fork-services.md.
- **A5 / D1–D5:** research → 2 advocates + rebuttal → judge. ADR-023. Topology **(b)**, fallback **(c)**. Ops steps:
  ops/cosigner/README §8.
- **A6:** the Caddy `/try` route, the direct-seller routes, `chainpe-sandbox.service`.
- **A7:** recorded items decided (ADR-021); outside-seller 177 re-sign + outreach notes; the Bridged USDC route
  (docs/reference/phase7/bridged-usdc.md); the preflight direct-payer check.
- **A8:** mainnet-day.md rewritten; MANUAL-TASKS Phase 7 section.
- **Fixes:** ADR-021 F1–F16. Among them: the D7 loopback bypass, the agent key under-budget, verify-export / web:build
  defaulting to testnet under the mainnet profile, and the Sepolia fee vs the 3% cap.

### Not done (next session)
1. Diagnose the fork Playwright `/try` judge run.
2. Diagnose the testnet A4 attack failure (scratchpad log / re-run `npx tsx e2e/attacks/a4-tampered-receipt.ts`).
3. `npm run regress` (baseline: build/typecheck/test/e2e:all green; rehearsal stages not re-run after the changes) +
   `freeze:check --onchain`.
4. The Part A reviewer subagent.
5. Update the submission drafts once Part B runs.

### ADRs
- ADR-021: Part A fixes.
- ADR-023: D1–D5 decisions.

## Phase 6 — Judge experience + ecosystem, then the contract freeze (autonomous session, 2026-11-25) — DONE (blockers → MANUAL-TASKS)

### Mode
- **Chains:** rehearsal (local chains imitating 133 + 84532) **and public testnet** (HSK 133 + Base Sepolia). Every testnet
  step was funded; one top-up from the funder (1 test-USDC to the MPC payer) during the run.
- **Services:** HSP **mock** (no `ALLOWLIST: CONFIRMED`; `/health` not probed). OKX **mock** ("okx (mock — no API key)":
  OKX has no API-key signing endpoint, and no `onchainos` login exists). Turnstile **official test keys** (no
  `TURNSTILE_*` in `.env`).
- **Gates:** no `VPS_DEPLOY: APPROVED` (no SSH), no `MAINNET_SMOKE: APPROVED`. Nothing was written to 177: the
  mainnet-fork rehearsal is a local Hardhat fork only.
- **Contracts:** **no contract changes**. They are **frozen** (`contracts/FROZEN.json`, ADR-018).

### Part A — Phase 5 close-out: DONE (ADR-016)
- `npm run regress`: one pass, Playwright pinned per stage (tested), with a summary table.
- Baseline green: contracts 110 · Vitest 378 + 1 skipped · e2e:all · rehearsal:all · e2e:phase4 (Playwright 5) ·
  e2e:phase5 (Playwright 5). The only red test was the new regress test asserting `e2e:phase6` exists, which was expected
  until Phase 6 landed.
- **Decisions:** the Base Sepolia L1 data fee is **fixed** (receipt `l1Fee` / GasPriceOracle, a 2× hold, fail closed on
  real chains). The scan race, the export bytes and C5–C8 / C10 stay recorded.
- `MANUAL-TASKS.md` is deduplicated and ordered by deadline; the old file is kept verbatim as History.
- **Part A reviewer:** 2 MED + 7 LOW, all fixed.

### Final regression — `npm run regress`, ONE pass, ALL 8 STAGES GREEN (16 m 31 s, 2026-11-24 22:43 UTC)
| Suite | Result | Counts |
|---|---|---|
| build · typecheck | PASS | — |
| test | PASS | contracts **113** · Vitest **434** + 1 skipped (golden-live), 48 files |
| e2e:all | PASS | 18/18 · 14/14 · 19/19 · 13/13 · 9/9 · 5/5 · 6/6 · 10/10 |
| rehearsal:all | PASS | 13/13 · 4/4 · 6/6 · 3/3 · 4/4 |
| e2e:phase4 | PASS | Playwright 5 (proof.spec) |
| e2e:phase5 | PASS | Playwright 5 (phase5.spec) |
| e2e:phase6 | PASS | 5/5 · 4/4 · 3/3 · 3/3 · 3/3 · 3/3 · Playwright 3 (phase6.spec; judge run 16 s) |

Plus `npm run clean-browser` 4/4 (axe 0 serious), `npm run fork:mainnet` all steps, `freeze:check --onchain` 7/7.

### Part B — Phase 6: DONE
| Area | What | Tests |
|---|---|---|
| `/try` backend (`packages/sandbox`, ADR-020 D1/D2) | A separate service holding ONLY the sandbox agent key. Hires run through the buyer SDK → Guardian `/v1/pay`. Turnstile is verified server-side (retries keep the same idempotency key; fails closed). Per-IP (/64 for IPv6) + global limits in SQLite (salted IP hashes; fail closed). The captcha is checked before a hit is recorded. Kill switch (env + file), fixed task list, input capped / stripped / body-only. The price is bounded by the task's listed price. SSE relay of public-safe events | sandbox 16 |
| `/try` page (`#/try`) | Task picker, explicit Turnstile widget (CSP allows only challenges.cloudflare.com), live timeline with explorer links, the signing step named by signer, budget / paused / rate-limited states. Ends on the Card (verified in the browser) + the `/proof` row. Without a backend: "needs the live backend" + the recorded run | Playwright phase6 3 · clean-browser 4 |
| Sandbox mandate (`npm run sandbox:mandate`) | register / show / rotate. ≤ 1 test-USDC (refused above), ≤ 0.52 per payment, payees = the 3 task sellers, MPC payer. One live mandate per key | e2e |
| Open registry (`register:external`, `chainpe register --open`, ADR-020 D4) | Chain-bound EIP-712 RegisterRequest (24 h TTL) → mint + unset wallet (never payable to the registrar) → the seller's AgentWalletSet (checked off-chain first) → bound. One per wallet per network, 10/day, 1.5 M gas per tx, ≤ 3 failed binds, mutex + pending rows, kill switch, SSRF guard, a 16 KiB streamed cap. `--serve` HTTP mode. Outside-seller counter: bound + not ours + not self-test | seller phase6 6 · ledger outside 1 · ssrf 2 · e2e |
| OKX (`signers/okx.ts`, ADR-020 D3) | The `onchainos` CLI (argv only, version pin) or the recorded-contract mock "okx (mock — no API key)". Journal: one signature per (kind, authorizer, nonce). Retries only on transport errors, recovery check, numeric testnet chain allowlist. Detection only; labelled on rows and Cards | guardian okx 6 · e2e (rehearsal: the config-only Guardian switch + a rogue VIOLATION) |
| MCP (`packages/mcp`, ADR-020 D5) | stdio, 4 tools. `hire_agent` needs `confirm: true` + a server-held single-use quoteId (5 min, bound to seller / route / body / price), and the seller's checkout must not exceed the quoted price. Budget / per-payment refusals; untrusted data envelope; refuses payer / share env | mcp 6 · e2e (real stdio hire) |
| A2A (ADR-020 D6) | v0.3.0 Agent Card (validated against the saved schema) + JSON-RPC `message/send` via a self-call on the same paid route (exact delivery bytes). `a2aTransport` for `BuyerSdk.hire`. Registration file lists A2A | seller phase6 · e2e round trip |
| Public presence | Landing: four questions, what's different, honest scope (signer modes, OKX, A2A), public roadmap 0–8, CTA. AA contrast in both themes | Playwright + axe |
| Submission drafts | `docs/submission/` (BUIDL text, 6-slide outline, teaser storyboard, judge quickstart; also in the README) | — |
| L1 fee, regress, freeze, fork, unlock | see Parts A and C | node-kit l1fee 3 · fork-guard 4 · regress 6 · freeze 4 · unlock 2 · profile 3 · contracts Frozen 3 |

**Rehearsal:** `npm run e2e:phase6` — every step passed:
- /try hire **13 s** (API);
- abuse + the on-chain race (1 of 3 paid, spent 0.20006 ≤ budget 0.25);
- self-test outside seller registered + hired;
- A2A; MCP real hire; OKX switch + VIOLATION;
- cron; verify-export; web build;
- Playwright phase6 3/3 — **judge run from a clean browser to a verified Card: 16 s**.

**Public testnet (HSK 133 + Base Sepolia, HSP mock):** `npm run e2e:phase6 -- --network testnet` — all 13 steps passed. It
ran in three resumed pieces: a testnet-only https rule for the self-test seller, and a 1-USDC top-up of the MPC payer.
- **/try hire → anchored receipt: 84 s** (target < 120 s);
- race: 1 of 3 paid;
- the self-test outside seller is **agentId 3** (open registry, our gas: mint
  [0x2876e531…](https://testnet-explorer.hskchain.net/tx/0x2876e531d4deae75260624ff8af0d3eff64e1bd999109dfb15f44ddec79768e7),
  bind [0xe1a56c1c…](https://testnet-explorer.hskchain.net/tx/0xe1a56c1ccc08de00342d62f526bd1fefdd5fdcd963ae3ca29d9876cb440ddc4d)),
  hired once;
- A2A + MCP real hires; OKX signer-level checks (no payment: no OKX login, no Sepolia USDC).
- `docs/evidence/phase6.md`: 17 public txs. **Outside sellers counted: 0** (1 self-test).

### Part C — sweep, fork, freeze: DONE
- **Clean browser** (testnet static build, no backend): 4/4. Axe WCAG 2 A/AA: **0 serious / critical** on `/`, `/try`,
  `/proof` (the warn colour was darkened to ≥ 5.9:1; the CTA link colour fixed). Bundle secret scan: 0 found.
- **Mainnet-fork rehearsal** (`npm run fork:mainnet`, ADR-017): the full Phase 7 pipeline on a LOCAL fork of 177 at block
  30 605 293 (500 gwei), with nothing broadcast. Both receipts 5/5, plus an export.

  | Step | Gas | HSK @ 500 gwei |
  |---|---|---|
  | deploy (10 txs) | 12 247 686 | 6.124 |
  | 3 sellers | 2 838 387 | 1.419 |
  | 1 outside seller | 466 237 | 0.233 |
  | 1 mandate | 334 055 | 0.167 |
  | 1 HSP-rail payment | 958 061 | 0.479 |
  | 1 direct-rail payment | 999 767 | 0.500 |

  **Mainnet budget (2×): deployer 17.5 · Guardian writer 29 · principal 1.4 · agent 0.1 HSK** (+ smoke 0.2).
- **Unlock patch:** `ops/phase7/mainnet-unlock.patch` (177 in both allowlist twins, a 50 HSK cap, the 3 guard tests),
  tested on a temp copy, **NOT applied**. `docs/runbooks/mainnet-day.md` written. Profile switch `CHAINPE_NETWORK=mainnet`
  + `e2e:mainnet` + remote co-signer settings.
- **Freeze:** `contracts/FROZEN.json`: 8 contracts, solc 0.8.28 viaIR cancun. The testnet runtime equals the frozen
  runtime for **7/7** deployments (immutable-aware, proxies via EIP-1967). `freeze:check` and the test fail on any drift;
  the deploy guard refuses unfrozen bytecode. ADR-018. **Tag for the owner:** `git tag contracts-frozen-2026-11-30`.
- **End-of-phase review** (3 reviewers): 5 HIGH, 9 MED, 16 LOW. All HIGH / MED fixed (one is an owner action: commit +
  tag). ADR-019.

### Next 3 steps (Phase 7, Dec 1 — follow `docs/runbooks/mainnet-day.md`)
1. Owner: commit + tag; mainnet HSK per the budget; ≥ 5 Bridged USDC; smoke test (Nov 28); co-signer host (or
   `CHAINPE_SIGNER=local`, labelled).
2. Apply the unlock patch → `CHAINPE_NETWORK=mainnet` deploy → verify → sellers → sandbox mandate → stack → `e2e:mainnet`.
3. Publish `/proof` + `/try` (VPS or a static host + a sandbox host) → the submission (`docs/submission/`).

### Blockers (→ MANUAL-TASKS, by deadline)
Commit (today) · funder 0.1 HSK (Nov 26) · ADR review (Nov 29) · `MAINNET_SMOKE: APPROVED` + 0.2 HSK (Nov 28) · real
Turnstile keys / OKX login / recruit outside sellers / A9 (Nov 29) · tag + Bridged USDC + hosting + co-signer host (Nov 30)
· mainnet HSK + the allowlist (Dec 1) · DKLs licence.

### ADRs
- ADR-016 Phase 5 close-out (regress, L1 fee, MANUAL-TASKS, Part A review)
- ADR-017 mainnet-fork rehearsal (gas table, six surprises, fidelity limits)
- ADR-018 contract freeze
- ADR-019 Phase 6 review fixes
- ADR-020 Phase 6 decisions D1–D8 (batched debate + judge; two judge refinements overridden, with reasons)

### Deviations from the docs
- **The `/try` backend is a separate service, not a Guardian module** (ADR-020 D1). The browser follows the sandbox's
  public-safe relay of the Guardian SSE.
- **OKX:** there is no HMAC / API-key signing; the CLI after a browser login (PRD A5 disproved). Testnet ran the mock.
- **Open registry:** requests are chain-bound (re-sign for 177) rather than replayable (allowed by the plan: "or document
  the re-sign step").
- **Fork rehearsal:** contract-level for the payment flows. The service processes are not run against the fork. The
  direct-rail payer was funded by a fork-only storage write (no Bridged USDC holder found). ADR-017.
- **The testnet self-test seller** advertises `https://selftest-outside.chainpe.invalid` (testnet https rule; honestly not
  hosted).
- **Decision research:** primary-source research by two subagents (saved under `docs/reference/`), then a batched debate
  for all eight decisions.

## Phases 0–5 summary
- **Phase 0:** MPC spike; DKLs23 GO.
- **Phase 1:** contracts + HSP mock.
- **Phase 2:** core payment flow.
- **Phase 3:** testnet + live-ready HSP.
- **Phase 4:** the accountability layer (`/proof`, alarm, attacks).
- **Phase 5:** Accountability Card, audit export, disputes, profiles.
- All done and green. Detailed logs follow (historical).

## Phase 5 — Trust + compliance (autonomous session, 2026-11-24) — DONE (blockers → MANUAL-TASKS)

### Mode
- **Rehearsal** (local chains imitating 133 + 84532) **and public testnet** (HSK 133 + Base Sepolia). Every testnet step
  was funded; the pre-flight top-up found nothing to send.
- **HSP mock** everywhere: there is no `ALLOWLIST: CONFIRMED` line, and `/health` was not re-checked.
- No `MAINNET_SMOKE: APPROVED`, no `VPS_DEPLOY: APPROVED`.
- **No contract changes.**

### Part A — Phase 4 close-out: DONE (ADR-013)
- **Baseline:** green at the start (110 contracts · Vitest 350 + 1 skipped + 7 todo · e2e:all · rehearsal:all ·
  e2e:phase4 + Playwright 5/5).
- **Phase 4 §8 checklist:** closed. Three items are manual tasks with reasons (mainnet smoke, the `/proof` deploy, live
  HSP).
- **The floor drain:** measured, not guessed. No role was empty: native top-ups went to floor + 20 % only, so a role fell
  back below its floor after about 1.5 runs.
  - `nativeTarget` is now separate from the floor: Guardian writer 0.012 → 0.025, principal 0.005 → 0.010, agent
    0.002 → 0.005 HSK.
  - The measured per-run cost per role (from the TxSender spend ledger) is in `MEASURED_RUN_COST`, and a test checks
    floor ≥ 1.5 runs and target ≥ 3 runs.
  - Pre-flight top-up `fund:roles --auto` (pure `decideTopUp`) runs in every testnet e2e entry point.
  - New `measure:run-cost`.
- **ADR-012 LOWs:** fixed V3 (Transfer bound to its AuthorizationUsed), B3 (per-field provenance) and L1 (relayer by
  address). C5–C8 and C10 stay recorded.
- **Found during this work:** the cron's HSK head was overwritten by the direct-token scan. Fixed.
- **Part A reviewer:** 1 MED + 3 LOW. Fixed 3 (the direct-token scan capped at the as-of block, ISO window compare,
  malformed relayer address); 1 recorded (Base L1 fee).

### Part B — Phase 5: DONE
| Area | What | Tests |
|---|---|---|
| Accountability Card (`packages/ledger/src/card.ts`) | Pure `buildCard`, §12 shape + `label`, `verified`, and per-field `provenance` (chain-verified with step, block and RPC host / chain / config / records). Approval = threshold-approval iff a non-empty `approvalSig` and amount > threshold. `closedMandate` = digest of the ClosedMandate decoded from reserve() calldata. `cosigned.status` chain-proven only for our MPC payer with step 4 verified. `rulesPassed` only from a matching co-signer approval record, else null. Liability line from fixed fragments (288 combinations snapshot-tested; only validated hex / ints / decimals) | card.test.ts |
| Audit export (`export.ts`) | Pure `auditExport` → canonical JSON + CSV (§13 + `label`). Header: mandate fields, principal, budget / spent / reserved / remaining at the as-of block, exportTime = block time, asOf, generationId, `VERIFIER_VERSION`, honest-scope labels. `csvCell` handles = + − @, also after whitespace and in full-width forms, and line breaks. Golden files + 400-name fuzz | card.test.ts |
| Shared collectors (`collect.ts`) | `collectCard` / `collectMandateExport` (reads pinned at `asOf.hskBlock`), `reserveCallFacts`, `parseRegistrationFile` (untrusted: caps, control/bidi stripped, https only), `checkedReason` (hash-gated) | card.test.ts |
| Reputation | `paymentBackedScore({reviewers})` (P0-16 filter); `reputationInputs` split out for the browser recompute; §9 dispute weight tests, T22 (scorer level), wash × dispute | phase5.test.ts |
| Disputes | Buyer `dispute()`: code check, note ≤ 280, agent key = the mandate's agentKey pre-check, the exact reason bytes returned (`buildDisputeReason`) and stored (`saveDisputeReason`). `npm run buyer:dispute`. Guardian `syncDisputes()` RECEIPTED → DISPUTED (boot + sweep; idempotent; restart-safe). Co-signer `GET /v1/approvals` (allowlisted fields) | engine.test.ts "Phase 5" · cosigner integration |
| Cron | Snapshot kinds `cards`, `approvals`, `disputes` (hash-checked); per-mandate exports `export/<mandateId>.<sha12>.json\|.csv` in each generation (`latest.json` → `exports`) | e2e:phase5 |
| `verify-export` | Re-runs the 5 steps per row of a file (or `--latest`) and checks the file's fields against the chain | e2e:phase5 |
| Web | Card page `#/proof/card/<receiptHash>` (vertical timeline, provenance badges, liability, copy-as-JSON, print). Amber "⚑ disputed" badge + dispute tx on `/proof`. "Download statement" per mandate on `/proof` and `#/mandate/<id>` (byte-identical to the cron's file, badge). Full profiles `#/agents/<id>`: identity, registration file as text, services, raw vs backed, score, volume, paying mandates, disputes + hash-checked reasons, wash count, "how this is computed", reviewer-set filter with raw on-chain `getSummary`, recent receipts with Verify and Card. Print stylesheet (D4) | web 7 · Playwright 10 |
| e2e | `e2e/dispute.ts` (`e2e:dispute`, in `e2e:all`; `--network testnet`): purchase → feedback → T22 (stranger / unknown / after window via time travel) → dispute at exactly anchoredAt + 24 h → AlreadyDisputed → §9 score drop computed independently → Guardian DISPUTED → row / Card / export disputed. `e2e:phase5` (rehearsal + `--network testnet`) | 10/10 |

**Rehearsal:** `npm run e2e:phase5` — all steps passed in 212 s:
- deploy 23/23, sellers 35/35, HSP rail 13/13, direct 4/4
- dispute 10/10
- attacks 7/7
- cron: 4 Cards, 4 exports
- verify-export: every published row 5/5 steps
- web build + secret scan
- Playwright 10/10 (5 Phase 4 + 5 Phase 5)

**Public testnet (HSK 133 + Base Sepolia, HSP mock):** `npm run e2e:phase5 -- --network testnet` — all steps passed in
542 s (2026-11-24 18:14–18:24 UTC):
- **Pre-flight top-up:** nothing needed.
- **Purchases:** HSP rail 13/13, direct rail 4/4.
- **Dispute 10/10:** a real `ReceiptRegistry.dispute` tx
  [0x23e91ad8…55d6](https://testnet-explorer.hskchain.net/tx/0x23e91ad85fa628c765c1d0eb58a752b1bfd78b090cec52fe0052d4aa157355d6),
  30 s after anchoring.
  - T22 stranger → BadDisputeSignature; unknown receipt → NoReceipt.
  - Seller #0: backed 4 → 3, disputes 0 → 1, **score 92.5 → 67.5** (= the independent §9 computation).
  - The Guardian reached DISPUTED.
- **Cron:** 9 Cards, 9 exports; verify-export 18/18 files re-verified.
- **Output:** web build + secret scan; `docs/evidence/phase5.md` written.
- **Measured run cost:** Guardian writer 0.0029, principal 0.00096, agent 0.00038 HSK.
- **Session spend (whole testnet ledger):** 2.72 / 25 test-USDC, 0.041 / 5 testnet HSK.

**Final regression (after ADR-015):** green, run as two pieces:
- `npm run build && npm run typecheck && npm test && npm run e2e:all && npm run rehearsal:all` passed. Its `e2e:phase4`
  stage then failed: Playwright now also picked up the Phase 5 spec. Fixed by pinning `e2e:phase4` to `proof.spec.ts`.
- Re-run: `npm run e2e:phase4 && npm run e2e:phase5` → EXIT 0.

| Suite | Result |
|---|---|
| contracts | **110** |
| Vitest | **375** passed + 1 skipped (golden-live), **0 todo**, in 36 files |
| e2e:all | 18 / 14 / 19 / 13 / 9 / 5 / 6 / **10** (dispute) |
| rehearsal:all | green |
| e2e:phase4 | Playwright 5/5 |
| e2e:phase5 | Playwright 10/10 |

Vitest per package: guardian 99 · ledger 45 · hsp-mock 42 · core 38 · hsp 35 · node-kit 34 · cosigner 30 · scripts 23 ·
seller 11 · web 7 · buyer 6 · mpc 6.

The testnet snapshot was regenerated with the fixed code (`audit-export/2`; read-only):
- 9 Cards, 9 exports, 3 co-signer approval records, 1 hash-checked dispute reason
- verify-export 18/18
- `docs/evidence/phase5.md` rewritten

### Next 3 steps (Phase 6, Nov 30)
1. `/try` (captcha), the open registry + `register-external.ts`, the OKX signer, Claude Desktop MCP, the A2A agent card.
2. The full test sweep, then the **contract freeze** (end of Nov 30). Phase 5 changed no contract.
3. Owner: commit; mainnet smoke (by Nov 28); fund the testnet funder; deploy `/proof`; mainnet HSK.

### Blockers (→ MANUAL-TASKS "Phase 5")
Commit · testnet funder top-up (≥ 0.05 HSK) · `MAINNET_SMOKE: APPROVED` + 0.2 HSK · `/proof` deploy · HSP allowlist ·
Phase 6 inputs (captcha, OKX key) · mainnet HSK ≥ 25 · co-signer host + production keygen · DKLs licence.

### ADRs
- ADR-013 Phase 4 close-out: the floor drain (measured), the pre-flight top-up, the ADR-012 LOW decisions, the Part A review
- ADR-014 Phase 5 decisions D1–D5 (batched debate + judge; one interpretation (D3: the buyer stores the reason) and one
  deviation (the D1 join key))
- ADR-015 Phase 5 review fixes: 3 reviewers, 0 HIGH / 7 MED / 17 LOW; all MED fixed with tests, LOWs fixed or recorded

### Deviations from the docs
- **Card shape:** §12 is extended (`label`, `verified`, `provenance`, `cosigned.status`, `rulesPassed: number|null`,
  `paid.hsp.label`). DATA-FORMATS §12 is updated.
- **Export columns:** the 20 §13 columns + `label`. "Export time" is the as-of block's timestamp (no wall clock).
- **Co-signer approval join:** by (payer, nonce, reservationKey) against step-4 facts, not by recomputing the EIP-3009
  digest (ADR-014).
- **PDF:** a printed browser view only (`window.print`), not a generated PDF file (ADR-014 D4).
- **Decision research:** done by the lead with code reads, not a research subagent (as in ADR-011).

## Phases 0–4 summary
- **Phase 0:** MPC spike; DKLs23 GO.
- **Phase 1:** contracts + HSP mock.
- **Phase 2:** core payment flow on local chains.
- **Phase 3:** testnet + live-ready HSP; deployed and verified on 133.
- **Phase 4:** the accountability layer — reconcile, alarm < 10 s, 5-step verify in node and browser, snapshots,
  `/proof`, attacks A1–A5 + rogue, mainnet smoke tooling.
- All are done and green. Detailed logs follow (historical).

## Phase 4 — Accountability layer (autonomous session, 2026-11-24) — DONE
(Closed out by the Phase 5 session, ADR-013. Still open, each a manual task: the mainnet smoke run (needs
`MAINNET_SMOKE: APPROVED` + 0.2 HSK), the static `/proof` deploy (or `VPS_DEPLOY: APPROVED`), and live HSP (the allowlist).)

### Mode
Rehearsal (local chains imitating 133 + 84532) **and public testnet** (HSK 133 + Base Sepolia, funded). HSP **mock** everywhere
(no `ALLOWLIST: CONFIRMED` line). No `MAINNET_SMOKE: APPROVED`, no `VPS_DEPLOY: APPROVED`.

### Part A — Phase 3 close-out: DONE
- Baseline green at start (105 contracts · 286 Vitest · e2e:all · rehearsal:all).
- Phase 3 §8 gaps closed: deployed on 133 (verify-deployment 23/23; sellers 35/35), all contracts verified (Blockscout; 4 via
  **Sourcify** exact_match because the 133 explorer caps bodies at ~100 KB — ADR-010 R1), `e2e/testnet-hsp` 13/13,
  `testnet-direct` 4/4, `testnet-cosigner-refusal` 6/6, `testnet-rogue` 3/3, `testnet-restart` 4/4 on public chains;
  `docs/evidence/phase3.md` regenerated from the real runs.
- Real-chain bugs R1–R4 + deferred A17/B18/B17/B19/A14/A16 fixed with tests; Part A reviewer: 7 findings fixed (ADR-010).
- Measured: one anchored HSP payment ≈ 958 k gas (0.00096 HSK @ 1 gwei; ≈ 0.48 HSK @ mainnet 500 gwei); RESERVED→SIGNED 2.6 s;
  full purchase 87 s. HSK mainnet (read-only): 2.00 s blocks, base fee 500 gwei, getLogs ≤ 5 000.
- Spend so far: 0.71 / 25 test-USDC; gas 133 ≈ 0.021 HSK (cap 5).

### Part B — Phase 4: DONE (review fixed — ADR-012)
| Area | What | Tests |
|---|---|---|
| Live-ready seams (§3.1) | HSP status snapshot store (`packages/ledger/src/hsp-store.ts`, JSONL, same shape mock/live, `mode` = CONFIGURED mode, marker only a cross-check; Guardian hook `HSP_SNAPSHOT_FILE`); Guardian + seller label mock from creation by configured mode (audit fix); contract test of the store's field paths against the recorded LIVE tools/list schemas; go-live observes M25/M26; `--hsp live\|mock` on every testnet e2e; `docs/runbooks/go-live-merge.md` (zero-code switch) | ledger phase4 + engine "§3.1 audit" |
| `@chainpe/core` logs | chunked scanner moved here (browser-safe; node-kit wraps it with the cursor file); `blockAtOrBefore` bounded (pruned RPCs, ADR-010 R5); uncached head (R6) | node-kit tests |
| `packages/ledger` | browser-safe main + `./node`: reconcile (OK / VIOLATION / PENDING_SETTLE / STALE / INCONSISTENT incl. ADR-004 #7, evidence links), event-only chain index, `RpcPool` (per-check pinned block, which RPC said so), 5-step `verifyReceipt` (both rails; delivery sig from anchor calldata), `AlarmWatcher` (browser + node), downgrade-only `labelOf` (mock relayer ⇒ mock), rows + counters (HSP counter = live AND verified only), refusal feed merge, reputation volume fields + wash flag, snapshot generations (content-addressed + latest.json), card/export stubs | **24** + 7 todo |
| Scripts | `ledger:cron` (+ `--loop`, `--config-only`, `LEDGER_OUT_DIR`), `ledger:alarm` (long-poll), `web:build` (one network + secret scan), `e2e:attacks`, `e2e:phase4` (`--network testnet`, `--hsp`), `mainnet:smoke` (+ guard) | smoke-guard 6, fund-plan 8, … |
| Guardian | public read-only `/v1/public/payments` + SSE (no token, no failure texts, CORS only `GUARDIAN_WEB_ORIGIN`) | api-public 3 |
| `apps/web` | Vite 8 + React 19 + Tailwind 4 static site: landing (four questions, honest scope), `/proof` (verifies from public RPCs; rogue banner from the in-page alarm; counters; rows + 5-step trail + tamper demo; findings; refusals; attack panel; audit placeholder), attacks, agents (raw vs backed, volume), mandate (plain viem: sign/register/revoke/threshold approval with exact preview). Hash router, CSP | web unit 5 · **Playwright 5** |
| Attacks | A1 injected payee · A2 over budget (real reverted reserve, OverBudget) · A3 pay_to swap (Guardian + PayToMismatch) · A4 tampered receipt (fails step 1) · A5 fake review (raw +1, backed unchanged) · rogue a (co-signer refuses) · rogue b (alarm) | 7/7 on rehearsal |
| Ops | `chainpe-ledger-cron` / `chainpe-ledger-alarm` units, Caddy `proof.` block (static + `/api/v1/public/*`), ops/vps README §7 | prepared |
| Mainnet smoke | `SmokeTest.sol`, narrow guard (177 only, that bytecode only, ≤ 0.5 HSK), read-only 177 measured: 2.00 s, 500 gwei, getLogs 5 000; NOT run (no approval) | 6 |

**Public testnet (HSK 133 + Base Sepolia, HSP mock):** `e2e:phase4 -- --network testnet` — HSP rail 13/13, direct rail
4/4, rogue a (co-signer refused PRINCIPAL/AMOUNT/NO_RESERVATION) and rogue b (**alarm 1.0 s**), then A1–A5 after two
`fund:roles` top-ups (the Phase 3-sized floors were drained by Phase 4's extra mandates/payments): all passed, incl. a real
reverted `reserve` (OverBudget) on 133 `0x794c59343525d0e6f213cc678180b862edcfaa6ff6ce1b29c5328da052dab108`.

**Results:** `npm run e2e:phase4` (rehearsal, HSP mock) — all steps passed in 185 s (deploy 23/23, sellers 35/35, HSP rail
13/13, direct 4/4, attacks 7/7, cron, web build + secret scan, Playwright 5/5). **Alarm latency: 2.0 s (node AlarmWatcher),
1.8 s (rogue banner in the browser)** — target < 10 s. Real testnet: browser verified all 3 Phase 3 receipts from public RPCs;
labels: the two Base Sepolia rows "HSP mock" (payment tx sent by the mock relayer), direct row "direct HSK rail (not HSP)".

**Final regression (after ADR-012):** `npm run build && npm run typecheck && npm test && npm run e2e:all && npm run
rehearsal:all && npm run e2e:phase4` → all green: contracts **110** · Vitest **350** passed + 1 skipped (golden-live) + 7 todo
(Phase 5) in 34 files — per package: guardian 98 · hsp-mock 42 · core 37 · hsp 35 · ledger 34 (incl. 7 todo) · node-kit 34 ·
cosigner 30 · scripts 18 · seller 11 · buyer 6 · mpc 6 · web 5 — · e2e:all 18/14/19/13/9/5/6 · rehearsal:all 23/23/35 +
13/4/6/3/4 · e2e:phase4 (132 s) + Playwright 5/5.

**End-of-phase review (ADR-012):** 3 reviewers, 34 findings (3 HIGH: reputation counted unverified/foreign receipts; the
cron read the wrong snapshot path; HSP_CANONICAL never reached the Guardian) — all HIGH/MED fixed with tests, LOWs fixed or
recorded.

### Next 3 steps
1. Owner: `MAINNET_SMOKE: APPROVED` + 0.2 HSK to the smoke key → `npm run mainnet:smoke`; deploy the static /proof; allowlist → go-live-merge.
2. Raise the testnet floors for Phase 4-sized runs (principal / Guardian writer drained after ~10 mandates) — or keep `fund:roles` between runs (funder ≈ 0.035 HSK left: top it up from the faucet).
3. Phase 5 (Nov 29): Accountability Card + audit export over these ledger records (stubs + todo tests in place), disputes, full profiles.

### Blockers (→ MANUAL-TASKS)
HSP allowlist (go-live) · `MAINNET_SMOKE: APPROVED` + 0.2 HSK to the smoke key · VPS deploy of /proof (or `VPS_DEPLOY: APPROVED`) ·
co-signer host + production keygen · mainnet HSK (≥ 25) · DKLs licence.

### ADRs
- ADR-010 Phase 3 close-out: real-testnet fixes R1–R6 + deferred A17/B18/B17/B19/A14/A16 + Part A review (7 fixed)
- ADR-011 Phase 4 web + ledger design (batched debate D1–D4/D7 + judge; one override: mock relayer ⇒ mock)
- ADR-012 Phase 4 review fixes (34 findings; 3 HIGH fixed)

### Deviations from the docs
- Explorer verification of 4 large contracts is on **Sourcify** (exact match), not the 133 Blockscout (413 body cap) — ADR-010 R1.
- `/proof` counters count only rows verified in the viewer's session; violations = browser-found + snapshot (marked).
- Decision research done by the lead with measured read-only calls instead of a research subagent (ADR-011, as ADR-003).
- Attack "Re-run" buttons need a separately run attack runner (`VITE_ATTACK_RUNNER_URL`); none is deployed by default.
- `/try`, the Accountability Card and the audit export are placeholders (Phase 5/6).

## Phases 0–2 summary
Phase 0 (MPC spike, DKLs23 GO), Phase 1 (contracts + HSP mock) and Phase 2 (core payment flow on local chains: Guardian,
co-signer, seller, buyer, ledger; ADR-005/006) are done and green. Their logs are kept at the bottom (historical).

## Phase 3 — Testnet + live HSP (autonomous session, 2026-11-24)

### Phase / step
Everything that does not need funds or HSP access is **built, tested and rehearsed end to end**. Public-chain steps are
**blocked only on funding** (all role addresses unfunded; top manual task) and live HSP on the **allowlist** (gate closed —
no `ALLOWLIST: CONFIRMED` line). Next action when funds arrive: `npm run deploy:testnet && npm run verify:testnet &&
npm run register:testnet && npm run testnet:up && npm run e2e:testnet && npm run e2e:testnet:restart` (runbook docs/runbooks/deploy.md).

### Done
| Area | What | Tests |
|---|---|---|
| Contracts (ADR-008) | Pre-deploy audit fixed: reservationKey binds mandateId + `ReservationExists`; per-mandate namespaces (checkout, closed nonce, receipt lookups); `reservationOf` returns the principal; `MandateTerms` + richer events. `release` unchanged (ADR-007 D1) | **105** (97 → +4 audit regressions, +4 guard-twin) |
| `packages/node-kit/src/chain` | `TxSender` (chain-id allowlist + RPC check before every signature, spend-cap hold/actual, persisted pending set + nonce-gap recovery, EIP-1559 detection/legacy, gas buffer, fee ceiling, wall-clock replacement, RPC failover with single-RPC checks, reorg-aware depth), `SpendLedger` (25 USDC / 1 per payment / 5 HSK), shared confirmation table, chunked indexer (`scanLogs`, `getEventsChunked`, `blockAtOrBefore`) | 18 (real Hardhat node: dropped-tx replacement, reorg, stale-nonce RPC proxy, failover, persisted pending, topic-filter regression) |
| Everything that sends txs | Guardian writers, hsp-mock relayer, buyer agent key, seller registration, all testnet scripts → TxSender; every `getContractEvents(fromBlock 0)` → bounded chunked scans (public RPCs cap getLogs: 133 = 5 000, 84532 = 200) | existing suites green |
| Co-signer | rule 11 `PRINCIPAL` (audit HIGH-1), depth from the shared table, refuses an unknown chain, journal guard (refuses to start without its journal), bounded rule-10 scans | +2 |
| Guardian | D1 sentinel rule (fail closed), USDC spend cap before every signature, payment-chain depth, mainnet gate (no loopback co-signer on 177), `HSK_FROM_BLOCK`, `/v1/payments/:h/snapshots` | engine suite green |
| HSP adapter | `LiveGuard`: ≤ 1 req/s across processes, ≤ 10 live payments, persisted Cloudflare latch, unexpected-HTML stop; golden checker + M1–M24 observer + token stripping | +5 (+1 skipped until live fixtures) |
| Sellers (P0-8, ADR-007 D4) | `examples/sellers/kr-market-data` (Upbit/Bithumb/ECB, Korean brief), `sanctions-screen` (OFAC SDN, 91 ETH addresses, dated + hashed), `translate-en-kr` (Claude via Vercel AI SDK when keyed, labelled glossary otherwise); committed snapshots + live mode | +3 |
| Testnet tooling | `preflight` (+ `--init` key generation and MPC keygen), `deploy:testnet`, `verify:testnet` (Blockscout), `verify:deployment` (23–35 read-back checks), `register:testnet` (data: URIs naming their agentId), `testnet:up/down`, `e2e:testnet` (4 scripts), `e2e:testnet:restart`, `go-live` (+ `--dry-run-mock`), `rehearsal:up/down/all` | rehearsed end to end (below) |
| Ops (prepared, not run) | `ops/deploy-testnet.sh`, systemd units (Guardian, seller@, backend@), Caddyfile, ops/vps + ops/cosigner README sections | `bash -n` |

**Rehearsal (local chains imitating 133 + 84532, same scripts):** deploy 11 txs + 23/23 checks, idempotent re-run; register 3
sellers, 35/35 checks, idempotent; `testnet-hsp` 13/13 (RESERVED → SIGNED 0.4–0.6 s); `testnet-direct` 4/4;
`testnet-cosigner-refusal` 6/6 (NO_RESERVATION, AMOUNT, PRINCIPAL); `testnet-rogue` 3/3 (VIOLATION); `testnet-restart` 4/4
(paid exactly once); `go-live --dry-run-mock` golden ✓ (self-consistency only) + M1–M24 table.

**Final local regression (after the ADR-009 fixes):** `npm run build && npm run typecheck && npm test && npm run e2e:all &&
npm run rehearsal:all` → EXIT 0: contracts **105** passing · Vitest **286** passed + 1 skipped (golden-live, waits for live
fixtures) in 24 files · e2e:all 18/18, 14/14, 19/19, 13/13, 9/9, 5/5, 6/6 · rehearsal deploy 23/23, verify 23/23,
register 35/35, testnet-hsp 13/13, direct 4/4, refusal 6/6, rogue 3/3, restart 4/4.

### Testnet addresses
Not deployed yet (deployer unfunded). Role addresses (`npm run preflight`): deployer `0xc0110E892fe14c9f71E5F5E3F3416c054f40eDB9`,
Guardian HSK writer `0xE488E269fb61eb7F465a9A3c508AE5063DDd2bDF`, MPC payer (testnet key) `0x23c1c6544b8544859fb8615301c1A9b5F55e590B`
— full table in MANUAL-TASKS. The manifest will be `contracts/deployments/hsk-testnet.json`.

### Live vs mock
**No live HSP call was made** (gate closed). No public tx was sent (unfunded). Everything run so far is local (rehearsal /
e2e:all) and labelled HSP mock where it involves HSP.

### Measured
HSK testnet: 2.0 s blocks, 1 gwei, getLogs ≤ 5 000, safe/finalized ≈ 50 min behind. Base Sepolia: 0.2 s blocks, getLogs ≤ 200.
HSK **mainnet base fee 500 gwei** ⇒ full deploy ≈ 9.7 HSK (≈ 19.3 M gas) — the budget is raised in MANUAL-TASKS.

### Review
Two fresh reviewers (chain security; live-integration correctness): 36 findings, all verified; 26 fixed with tests, 10 LOW
recorded with reasons (ADR-009). Highlights: an unguarded Hardhat registration path (now local-only), TxSender duplicate-execution
on a replaced tx, co-signer stale-height reads (+ latest re-check, serialised transfers), validAfter skew that would have refused
the first live purchase, HSP canonical variant switch, seller one-payment-many-deliveries, OFAC parser coverage (90 → 94 addresses).

### Next 3 steps
1. Owner funds the addresses → run the testnet pipeline (one command line above); evidence fills `docs/evidence/phase3.md`.
2. Allowlist line → `npm run go-live` (fixtures, golden hash, M1–M24).
3. Phase 4 (Nov 28): mainnet smoke test (measure 177, the documented "mainnet unlock" change, one throwaway verified contract),
   accountability layer on top of the chunked indexer.

### Blockers (→ MANUAL-TASKS)
Funding (top) · HSP allowlist (go-live) · co-signer host + production keygen · VPS deploy · mainnet HSK (≥ 25) · DKLs licence.

### ADRs
- ADR-007 Phase 3 decisions (batched debate D1–D7 + judge; implemented without override, one recorded interpretation in D1)
- ADR-008 Pre-deploy contract audit (2 HIGH, 2 MED, 3 LOW fixed/recorded)
- ADR-009 Phase 3 review fixes (36 findings: 26 fixed, 10 recorded)

### Deviations from the docs
- Co-signer runs as a **local separate process** on testnet (ARCHITECTURE §4 prefers a separate host) — labelled "not 2-of-2
  security"; mainnet refuses it (ADR-007 D7).
- Testnet registration files are **`data:` URIs** (ADR-005 D7 said https off-local) — ADR-007 D5 amends D7.
- The co-signer necessarily shares the HSK RPC provider with the Guardian on testnet (only one public HSK testnet RPC);
  it uses a different Base Sepolia provider (publicnode) for rule 10.
- Root `scripts/register-sellers.ts` (viem + TxSender) is the testnet/mainnet registration path; `contracts/scripts/register-sellers.ts`
  stays the local Hardhat one.
- MockUSDC "Bridged USDC"/"2" is our own test token on 133 (minted by the deployer) — never shown as real USDC.
- The Phase 2 prompt's "commit Phases 0–2" precondition was not met (no commits in the repo); this session does not commit.
- `verify-deployment` / the testnet profile are 133-specific; parametrising them for 177 is part of the documented mainnet unlock (runbook §6).


---

## Phase 2 log (previous session) — Core payment flow (local) — DONE (autonomous session, 2026-11-24)

### Phase / step
Phase 2 **done, all green** (after the end-of-phase review fixes, ADR-006). Last full run: `npm run build && npm run typecheck &&
npm test && npm run e2e:all` → EXIT 0. Next: Phase 3 (Nov 27).

### Done
| Package | Tests | What |
|---|---|---|
| `contracts` | **97** (unchanged) | `hardhat.config.ts`: `HARDHAT_REAL_CHAIN_SEMANTICS=1` for dev/e2e nodes (reverting txs are mined, as on a real chain); `deploy.ts` honours `CHAINPE_DEPLOYMENTS_FILE` on local networks only |
| `packages/core` | **38** (+1) | typed ABIs generated from artifacts (`npm run abis`, staleness test), `decodeCancelAuthorization` / `buildCancelAuthorization` |
| `packages/hsp` | 27 | unchanged |
| `packages/hsp-mock` | 42 | one Phase 1 test made deterministic (it polled a 15 ms transient status) |
| `packages/node-kit` (new) | **7** | redacting JSON logger, `Secret`, fail-closed zod config loader, durable files / JSON-lines (torn tail), bearer check, dev PKI (openssl) |
| `packages/mpc` (new) | **6** | DKLs23 drivers ported from the spike; bounded channel (queues/tags/frame size, waiter removal on timeout, abort on close); encrypted share store (refuses overwrite / weak KDF) + `ShareHolder` idle zeroing |
| `packages/cosigner` (new) | **26** | all 9 DATA-FORMATS §11 rules + rule 10 (UNSETTLED_RELEASE, ADR-006) from real `reservationOf` reads on its own RPC (≥ 1 confirmation, optional 2nd RPC must agree), cancel kind, fsync'd signed set before S4, co-signer-issued session ids, mTLS WSS + pinned Guardian cert, public `/health` + `/v1/refusals`, one-shot keygen CLI, env isolation check |
| `packages/guardian` (new) | **89** | better-sqlite3 store (rule 7 unique indexes), persisted state machine with write-ahead intent states + boot recovery, pre-sign checks, both rails, 30043 rule, cancel/release paths, approval threshold, receipt anchoring (ack + unack), signer backends `mpc` / `local` / `okx` (stub), HTTP API (+ SSE), config loader |
| `packages/seller` (new) | **8** | `chainpe init / register / start --settlement hsp\|direct-hsk --price`, proxy: 402 + signed checkout, own HSP query **and** own RPC check, persisted served set (409), 410 expiry, delivery signature, registration file |
| `packages/buyer` (new) | **6** | SDK `discover` (ERC-8004 + file + agentWallet + payment-backed score) / `hire` / `feedback` (agent key, real proof) / `dispute`; offline planner (default), optional LLM planner (`claude-opus-5-5`, Vercel AI SDK) |
| `packages/ledger` (new) | **6** | pure `reconcile()` (VIOLATION / STALE / INCONSISTENT incl. missing cancel) + DATA-FORMATS §9 scorer + on-chain `reputationOf` + scanners |
| **Vitest total** | **255** | `npx vitest run` (includes local-chain tests: engine state machine incl. crash + restart at all 14 persisted states, seller) |

E2E (`npm run e2e:all`, each script starts an isolated local stack): `e2e:phase1` 18/18 · `e2e:phase2` 14/14 · `e2e:30043`
19/19 · `e2e:cosigner-refusal` 13/13 · `e2e:direct-hsk` 9/9 · `e2e:rogue-local` 5/5 · `e2e:restart` 6/6.

Also: `scripts/devenv.ts` + `dev:up` / `dev:down` / `cosigner` / `guardian` / `seller` root scripts (verified),
`examples/sellers/translate-en-kr`, `THIRD_PARTY_NOTICES.md` + `third_party/` licence copy, `ops/cosigner/` (setup.sh + runbook),
`.env.example` + `.env.cosigner.example`, `ops/vps/setup.sh` → Node 22, `e2e/smoke-llm-planner.ts` (optional, skips without key).

### Review (end of phase) — ADR-006
Security reviewer: 8 findings (1 HIGH: release-after-co-sign budget bypass → co-signer rule 10; 3 MED: confirmation not bound
to the reservation, RPC URL in the public refusal feed, session timeout not ending the session; 4 LOW). Correctness reviewer: 18
findings (1 HIGH: transient RPC at step 13 → stuck; MED: no retry sweep, pending reserve at recovery, 10-min cancel, reputation not
wired, WAIT_VALID_BEFORE race, seller 410 after cart expiry; LOW: 11). All verified; 24 fixed with tests, 2 open
(contract-level release hardening before the freeze; score volume fields → Phase 4).

### Next 3 steps (Phase 3, Nov 27)
1. Owner: co-signer host + production mTLS certs + keygen ceremony + backups (MANUAL-TASKS, ops/cosigner/README.md); fund the MPC
   payer on Base Sepolia.
2. HSK testnet deploy (`CONFIRM_PUBLIC_DEPLOY=yes … --network hskTestnet`, owner), then point `devenv`-style env files at testnet
   (`GUARDIAN_ALLOW_PUBLIC=yes`) and run the happy path against **live HSP** the day the allowlist is confirmed; golden-hash tests
   from the first live responses (M1–M24 re-check).
3. Measure cross-host MPC latency (ADR-001 open item) and the co-signer's confirmation wait on HSK testnet block times.
   Before the Nov 30 freeze decide ADR-006 S1 "open": restrict Guardian `release` with a non-zero cancel hash (co-signer
   attestation or only after `validBefore`) — the co-signer's rule 10 already bounds the exposure.

### Blockers (→ MANUAL-TASKS.md)
HSP allowlist · DKLs licence decision (Phase 2 proceeded per prompt default) · co-signer host + production keygen + backups ·
testnet/mainnet HSK, Base Sepolia USDC/ETH · VPS Node 22 · `.playwright-mcp/` + old spike data deletion.

### ADRs
- ADR-005 Phase 2 decisions (batched debate D1–D9, judge verdict implemented without override)
- ADR-006 Phase 2 review fixes (26 findings, 24 fixed, 2 open)

### Deviations from the docs (all documented in the docs/ADRs named)
- `POST /v1/pay` takes optional pre-signed `retries` ClosedMandates: `reserve` consumes the closed-mandate nonce, so a 30043
  re-attempt needs a fresh one (DATA-FORMATS §7, PAYMENT-LIFECYCLE §3 "Implementation").
- The co-signer also co-signs `CancelAuthorization` (ADR-005 D8; DATA-FORMATS §11) — otherwise MPC payments could not use rule 2.
- Co-signer protocol: `reqId` + `kind` + `claimedDigest` in the request; `sessionId` issued by the co-signer (DATA-FORMATS §11).
- Extra intent states RESERVING / SIGNING / SUBMITTING / SETTLING / RELEASING / ANCHORING (write-ahead), and the Guardian
  record is per `checkoutHash` with one attempt row per `reservationKey` (PAYMENT-LIFECYCLE §3 "Implementation").
- Node ≥ 22.15 (was ≥ 20) — ADR-005 D9.
- Local registration files are served by `chainpe start` over http on loopback; agentURI points there (ADR-005 D7).
- The seller proxies with `fetch` (it must buffer the body to hash and sign it) instead of http-proxy-middleware (REUSE-MAP).
- Two local sellers (hsp + direct-hsk) register the same stub backend; the three P0-8 sellers are Phase 3+.
- A mandate past `validUntil` is refused by the co-signer as `REVOKED` with detail "mandate expired"; RPC failures as
  `NO_RESERVATION` with a "fail closed" detail (no new codes).
- Mock assumptions M22–M24 added to HSP-INTEGRATION §15.
- Co-signer rule 10 + refusal code `UNSETTLED_RELEASE` (ADR-006); the co-signer reads its own payment-chain RPCs.

---

## Phase 0 + 1 log (previous session)

## Phase / step
Phase 0 **done (GO)**. Phase 1 **done, all green**. Both reviewer subagents ran; confirmed findings fixed (ADR-001 review section, ADR-004). Session complete — next is Phase 2.

## Done
**Phase 0 — MPC spike (`spikes/mpc/`, standalone, not a workspace member)**
- 2-of-2 DKLs23 (`@silencelaboratories/dkls-wasm-ll-node` 1.2.0) in two processes over a local WebSocket; 65-byte sig recovers
  to the MPC address and settles `MockUSDC.transferWithAuthorization` on local Hardhat (chainId 84532). Co-signer stub refuses
  NO_RESERVATION / AMOUNT / DIGEST / NOT_MY_KEY / REPLAY. Sign median ≈ 30–34 ms. Re-run and verified by the lead.
- Licence: Silence Labs **Non-Commercial** → manual task. ADR-001.
- Run: `npm --prefix spikes/mpc install && npm run spike:mpc`.

**Phase 1 — foundation + HSP mock**
| Package | Tests | What |
|---|---|---|
| `contracts` (Hardhat 2.22.19) | **97** passing | MandateRegistry (v2 `reservationByAuthNonce` / `reservationOf`), ReceiptRegistry (`rail`, `dispute`, ADR-002 rail rules), ERC-8004 v2.0.0 vendored, MockUSDC (full EIP-3009, configurable domain; `"USDC"/"2"` + `"Bridged USDC"/"2"`), MockERC1271Wallet; EIP-712 vector file |
| `packages/core` | **37** | networks + `get_chain_config` parsing, EIP-712 types/hashes (== Solidity, via `contracts/test-vectors/eip712.json`), `decodeTransferWithAuthorization`, canonical JSON + cart/payment hash, ids, amounts, AP2 export |
| `packages/hsp` | **27** | `HspClient` (8 tools, suffix matching, structuredContent/text, ADR-002 error parsing, Cloudflare latch, live-mode mock-marker rejection, snapshot hook, 30 s / 120 s timeouts) |
| `packages/hsp-mock` | **42** | low-level MCP server with byte-identical live tools/list; validation, quote lock, 30043, status progression, query quirks, faults, chain/simulate settlement, CLI |
| `e2e/phase1-mock-flow.ts` | 18/18 steps | all 8 tools + real local EIP-3009 transfer + injected-30043 recovery |
- Root: `npm install && npm run build && npm run typecheck && npm test` clean (97 Hardhat + 106 Vitest). `npm run e2e:phase1` 18/18.
- `deploy.ts` / `register-sellers.ts` ran twice on `localhost` (idempotent); refuse public networks without `CONFIRM_PUBLIC_DEPLOY=yes`.
- `ops/vps/setup.sh` + `ops/vps/README.md` (manual), `.env.example`, `docs/MANUAL-TASKS.md`.
- `docs/reference/dorahacks/dh_api_clean.json` copied, REFERENCES.md updated. **`.playwright-mcp/` deletion blocked by the
  permission classifier → manual task** (it is git-ignored).
- Docs updated: HSP-INTEGRATION §15 "Mock assumptions" (M1–M19) + adapter parsing; CONTRACTS §1–3 implementation notes;
  DATA-FORMATS §5 rail rules, §11 refusal codes + `reservationOf` returns.

## Review fixes (end of phase)
- Phase 0 reviewer: share-B overwrite via keygen on the signing socket, passphrase stored beside the share, crash on
  ≥ 2^256 uints / bad frames, no restart recovery → fixed in the spike; remaining Phase 2 must-fix list in ADR-001.
- Phase 1 reviewer: 10 findings → ADR-004 (raw tools/call + snapshot first, decoder domain strictness, mock one-payment-per-order
  and finalize-time 30043, `RELEASE_UNSIGNED` sentinel, `reserve` validBefore bound, chainId-0 env bug, settlement loopback
  guard, error-code precedence). #7 (principal release of an in-flight reservation) kept per spec → ledger flag in Phase 4.

## Next 3 steps (Phase 2, Nov 26)
1. `packages/cosigner` from `spikes/mpc/src/lib/{mpc,dkls,wire,share-store,rules}.ts` + real `reservationOf` reads (own RPC,
   ≥ 1 confirmation), authenticated channel, `GET /v1/refusals`, `THIRD_PARTY_NOTICES.md`.
2. `packages/guardian`: persisted state machine (PAYMENT-LIFECYCLE §3), both rails, signer backends `mpc` / `local`;
   rail-1 `cartHash == 0` check before reserve (ADR-002); 30043 rule (query first, re-sign only on table-confirmed 30043).
3. Seller CLI `--settlement hsp` + buyer SDK; full purchase against `hsp-mock` (chain mode) on local Hardhat.

## Blockers (all → MANUAL-TASKS.md)
- HSP allowlist (live HSP) · DKLs licence decision · testnet/mainnet HSK, test USDC · co-signer host · `.playwright-mcp/` deletion.

## ADRs
- ADR-001 Prevention-mode signer: DKLs23 GO (licence open)
- ADR-002 HSP error model, adapter parsing, ReceiptRegistry rail rules, mock marker (full debate + judge)
- ADR-003 Module system (NodeNext ESM packages, CJS contracts), Hardhat 2.22 peer pins, low-level MCP Server
- ADR-004 Phase 1 review fixes (contracts: RELEASE_UNSIGNED, BadValidBefore; adapter/mock/decoder hardening)

## Deviations from the docs
- Event `Revoked(mandateId)` → `MandateRevoked` (name clash with error `Revoked()`).
- `reservationOf` also returns `mandateRevoked`, `mandateValidUntil` (rule 7 in one call).
- Extra custom errors (listed in CONTRACTS.md); `anchor` also checks mandateId/payer/paymentChainId.
- Rail rules: rail-1 `cartHash == 0` NOT enforced on-chain (stuck-state risk); rail-0 `hspStatus ∈ {6,7}` enforced (ADR-002).
- ERC-8004 upstream licence header is MIT, not CC0.
- Hardhat plugin peers pinned to 2.22-compatible versions (ADR-003). NodeNext chosen (PHASE-1 allowed bundler|nodenext).
- ADR-003 recorded from research only (no advocate debate) because measurements excluded the alternatives.
- Refusal codes `MALFORMED`, `NOT_MY_KEY` added to DATA-FORMATS §11.
- `HARDHAT_CHAIN_ID` env added to hardhat.config so local nodes can imitate a payment chain (e2e uses 84532).
- `.playwright-mcp/` not deleted (permission denied) — manual task.
- `reserve` now requires `now < validBefore ≤ now + 1 day` (`BadValidBefore`); `RELEASE_UNSIGNED` sentinel (ADR-004).
- HspClient reads results via raw `tools/call` instead of `callTool` (SDK strict validation would drop real responses).
