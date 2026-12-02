# Manual tasks (owner only) — ONE list, ordered by deadline

Rewritten by the Phase 6 session on 2026-11-25 (ADR-016 A3). The previous file, with every note and tick of yours, is
kept **verbatim** under "History" at the bottom. Claude never commits, tags, posts, signs up, spends money, funds from a
faucet, or touches HSK mainnet or the real HSP server outside the gates below.

**Gate lines** (Claude acts on these exact lines anywhere in this file, nothing else; each one must be a line of its own,
without the backticks):
- `MAINNET_SMOKE: APPROVED`
- `VPS_DEPLOY: APPROVED`
- `ALLOWLIST: CONFIRMED <every egress IP>; merchant_name=<name>`
- Phase 7: `MAINNET_DEPLOY: APPROVED` · `MAINNET_OWNER: 0x<cold wallet you control>` · `COSIGNER_HOST: <name> APPROVED`

Each item says: what · why · how (command / link) · deadline · what it unblocks.

Owner approvals (2026-11-30, given in chat for the Phase 7 mainnet deploy session):

MAINNET_SMOKE: APPROVED
MAINNET_DEPLOY: APPROVED
MAINNET_OWNER: 0x34557D84775E5bb74ce92450eBe8ac6E104506c6
VPS_DEPLOY: APPROVED
COSIGNER_HOST: mac-vm APPROVED

## ✅ After the mainnet deploy (2026-11-30) — what is next, in order
Done: smoke, unlock (`fe87b65`), deploy + owner = cold wallet, sellers 0, 1, 3. Evidence: docs/evidence/mainnet-deploy.md.
Left on 177: smoke 0.140 · deployer 0.738 · writer 12.269 · principal 2.18 · agent 0.77.
- [x] **Deployer top-up + sanctions-screen** (done 2026-11-30: you moved 0.6 HSK writer → deployer; sanctions-screen is
  **agentId 3**; agentId 2 is an unused orphan, docs/evidence/mainnet-deploy.md). The deployer's 0.738 covers the outside seller.
- [x] **Finish source verification** (done 2026-11-30: all 8 verified, 4 via Sourcify): `CHAINPE_NETWORK=mainnet npm run verify:testnet`
  (no gas; idempotent). Status per contract: docs/evidence/mainnet-deploy.md.
- [x] **Co-signer host + production keygen** (done 2026-12-01, ADR-028): share B in the Multipass VM `chainpe-cosigner`
  on your Mac, share A on the VPS, over Tailscale. **Mainnet MPC payer: `0xCA8356cf09B1A3Fb1A331706940d0f59D429430c`** —
  the direct-rail USDC.e (≥ 5) and the Base/Eth Sepolia test USDC go HERE. docs/evidence/cosigner-keygen.md.
- [x] **Guardian on the VPS** (done 2026-12-01): `chainpe-guardian` up, `prevention=true`, mTLS to the co-signer VM proven;
  docs/evidence/vps-guardian.md. Reach its API from the Mac with `ssh -N -L 8870:127.0.0.1:8870 root@189.72.154.215`.
- [ ] **🔴 Fund the new MPC payer `0xCA8356cf09B1A3Fb1A331706940d0f59D429430c`** (preflight's remaining NO-GOs):
  ≥ 5 Bridged USDC (USDC.e) on HSK 177 (docs/reference/phase7/bridged-usdc.md), ≈ 6 test USDC on Base Sepolia and ≈ 2 on
  Eth Sepolia (faucet.circle.com). Sepolia gas for the payment writer `0x5E24…ff54` / relayer as in the funding sheet.
- [ ] **🔴 Backups (do today), four different places, never a share next to its own passphrase:**
  - share B + journal → e.g. a USB stick:
    `multipass exec chainpe-cosigner -- sudo tar -C /var/lib/chainpe-cosigner -cz share-b.enc.json journal.json signed.jsonl cosigned.jsonl > /Volumes/<USB>/chainpe-share-b.tgz`
  - share A → somewhere else (a second USB / cloud drive): `ssh root@189.72.154.215 'tar -C /var/lib/chainpe -cz share-a.enc.json' > <other place>/chainpe-share-a.tgz`
  - passphrase B → password-manager entry 1: `multipass exec chainpe-cosigner -- sudo grep PASSPHRASE /etc/chainpe-cosigner/cosigner.env`
  - passphrase A → a different vault/entry: `ssh root@189.72.154.215 grep PASSPHRASE /etc/chainpe/guardian.env`
  - `~/chainpe-ca/ca.key` → offline (USB), then delete it from the Mac.
- [ ] **Keep the Mac awake and online** whenever payments run (incl. Dec 3–5): System Settings → Battery → Options →
  "Prevent automatic sleeping when the display is off" (on power), or `caffeinate -dims` in a terminal. After a reboot:
  `multipass start chainpe-cosigner` (Tailscale and the co-signer service start by themselves inside it).
- [x] **VPS sellers** (done 2026-11-30, `VPS_DEPLOY: APPROVED`): 6 seller instances live at https://sellers.chainpe.tech (HSP live, nginx + certbot), docs/evidence/vps-sellers.md. Guardian/sandbox/proof/cron still open.
- [x] **DNS:** A record `sellers` → the VPS (`189.72.154.215`) in Hostinger for `chainpe.tech` (done 2026-11-30; `dig` resolves on Hostinger's NS and 1.1.1.1).
- [x] **A5 domains** (done 2026-12-01): A records `proof`, `try`, `guardian`, `landing` → `189.72.154.215` (owner, Hostinger;
  `dig` @1.1.1.1 / @8.8.8.8 / Hostinger NS). `chainpe.tech` stays the owner's main website (another host, not touched); the
  Next.js landing is `landing.chainpe.tech` (ADR-029). nginx sites + Let's Encrypt certs (expiry 2027-02-28) for all four;
  today proof 403 / try 502 / guardian 404 (site CLOSED once the Guardian went live: it stays loopback-only) / landing 404 (nothing deployed behind them yet). `ops/vps/hosts.env` filled
  (git-ignored, on main). Rows in ops/vps/README.md. Note: the box's ACME account has no contact e-mail.
- [x] **A6 Turnstile** (done 2026-12-01): widget "ChainPe try", hostnames `proof.chainpe.tech` + `try.chainpe.tech`, Managed
  (owner). `.env`: `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET`, `TURNSTILE_HOSTNAME`, `SANDBOX_TURNSTILE_TEST=no`. Checked:
  siteverify with a dummy token → `invalid-input-response` (secret accepted; a made-up secret → `invalid-input-secret`);
  sandbox unit tests 16/16; the sandbox schema raises no Turnstile issue with `SANDBOX_NETWORK=mainnet`; not a test key.
  The site key reaches the web build at runtime (sandbox `/status` → `captcha.siteKey`), so no `VITE_*` variable is needed.
  Phase B copies these 4 lines into `/etc/chainpe/sandbox.env` on the VPS.
  **`TURNSTILE_HOSTNAME=proof.chainpe.tech`** (Cloudflare reports the page where the widget ran = the explorer's `#/try`;
  the `<try host>` hint in `chainpe-sandbox.service` would refuse every mainnet run as `hostname-mismatch`).
- [x] **A9 OKX CLI** (done 2026-12-01): `onchainos 4.6.13` installed + logged in on this Mac (owner's OKX account, Google
  login); EVM wallet `0xbf673d09973b0121b835ac27d7cf0f399ad9486b` (confirmed by the owner); `.env` has `OKX_MODE=cli`,
  `OKX_WALLET_ADDRESS`, `OKX_CLI_VERSION=onchainos 4.6.13`, `OKX_CHAIN_IDS=11155111`; 20.0 Sepolia USDC (Circle faucet).
  Wallet policy: no double confirmation, single-tx limit 3000 USD, no whitelist → keep only small balances there.
  - [x] **K2 `--sign-only` PASSES** (2026-12-01, after a fix on branch `okx-cli-addresses` off main, `e31f44b`). The first
    real probe found two wrong OKX-ASSUMPTIONs (both failed closed, nothing signed): (1) `wallet status --format json` does
    not exist → the address now comes from `wallet addresses --chain 11155111` (`data.evm[].address`); (2) `sign-message
    --type eip712` needs eth_signTypedData_v4 JSON with `types.EIP712Domain`, else "missing msgHash in gen-msg-hash
    response". Re-run: 1/1 PASS, one self-transfer signature (never submitted) recovers to the OKX wallet. Redacted record:
    docs/reference/okx/live-cli-output.json (identical on both branches). Merging `okx-cli-addresses` is the owner's call.
- [ ] Later sessions: co-signer second host + production keygen → new mainnet MPC payer → USDC.e ≥ 5 + Base/Eth Sepolia
  test USDC · keyed 177 RPC · VPS deploy + domains + Turnstile · mandates, lean evidence batch, HSP live sessions, /try,
  OKX (docs/OKX-PLAN-2026-11-30.md) · gaps G1–G12 (branch claude/nice-ellis-233b9e, merge is yours).

## 🎯 Gaps G1–G12 — owner items (added by the gaps session, 2026-11-30; deadline order, IST)
Branch `gaps-g1-g12` (not pushed, not merged). What closed and why the rest is gated: docs/PROGRESS.md (top section).
- [x] **(Nov 30, now) Merge + push.** (merged into `main` 2026-12-01 with phase7-mainnet + okx-cli-addresses; **push still yours**) What: review `gaps-g1-g12`, merge it into `main`, push `main` and the tag
  `contracts-frozen-2026-11-30`. Why: every later step (VPS deploy, mainnet day) runs from `main`. How:
  `git switch main && git merge --no-ff gaps-g1-g12 && git push origin main contracts-frozen-2026-11-30`. Unblocks: C1, D1-1.
- [x] **(Nov 30, 23:00) `MAINNET_OWNER: 0x<cold wallet>`** (done; see the gate lines above) on its own line (G10). Why: `deploy:testnet` under
  `CHAINPE_NETWORK=mainnet` now **refuses** without it, and `verify:deployment` checks both ERC-8004 proxies are owned by
  it (single-step ownership: no `acceptOwnership` needed). Unblocks: D1-4. Optional later: move the seller agent NFTs to it
  too (ADR-008 MED-4; not done by the deploy).
- [x] **(Nov 30, 23:00) Keyed HSK 177 RPC, twice if you can** (done: dRPC primary, official fallback) (G11, ADR-028). `.env`: `HSK_MAINNET_RPC_URL=<keyed>`. The
  co-signer host's env: `COSIGNER_HSK_RPC_URL=<keyed, ideally another provider>`, `COSIGNER_HSK_RPC_URL_2=https://mainnet.hsk.xyz`.
  Check: `CHAINPE_NETWORK=mainnet npm run preflight` shows the `mainnetRpc` row GO (it is NO-GO while either side's
  primary is public). Unblocks: D1-3.
- [x] **(Nov 30, 23:30) OKX login + the real-CLI probe** (done 2026-12-01: K2 `--sign-only` passes) (G4, OKX-PLAN step 1). Why: the real `onchainos` output has never
  been seen (no `OKX_MODE=cli` in `.env`), so the OKX row stays "okx (mock — no API key)". How:
  `npx -y @okxweb3/onchainos-installer install` → `onchainos --version` → `onchainos wallet login` (browser, this Mac) →
  `.env`: `OKX_MODE=cli`, `OKX_WALLET_ADDRESS=<addr>`, `OKX_CLI_VERSION=<exact output>`, `OKX_CHAIN_IDS=11155111` →
  1.5 Sepolia USDC to `<addr>` (faucet.circle.com, Ethereum Sepolia) → tell Claude, who runs
  `npm run e2e:okx -- --network testnet --sign-only` (writes nothing on chain; records docs/reference/okx/live-cli-output.json).
  Unblocks: the testnet OKX payment (D1-1) and the mainnet one (D1-11).
- [ ] **(Nov 30, 23:59) G3 — Sepolia funds** (faucets, by hand; Claude never uses faucets). Preflight on Nov 30: payment
  writer `0x5E242a2c57C176648E77eC6013488B2d9453ff54` and mock relayer `0x9BA8242E209f7B9F500dbAbD24255E6Ad1486acE` hold
  **0 Sepolia ETH** → `sepoliaE2e` NO-GO. How: 0.05 Sepolia ETH + 10 Sepolia USDC to the testnet funder
  `0xC58D4bd2505fCeA07419ccde1E2C9d83BD607b45` → `npm run fund:roles -- --send --sepolia` → `npm run preflight`
  (`sepoliaE2e` GO). Then `bash scripts/vps-testnet-rehearsal.sh --run` runs G3: `npm run hsp:tunnel` check →
  `testnet:up` → `evidence:batch -- --tier lean --only first-sepolia` → cron + verify. Unblocks: the lean `first-sepolia`
  gate unit on Dec 1.
- [x] **(Nov 30, 23:59) G2 — the co-signer host.** (done 2026-12-01: Mac VM + Tailscale, ADR-028) Add `COSIGNER_HOST: <name> APPROVED`, provision the host, then
  ops/cosigner/README.md §2–§5 + §8 yourself (the **production keygen** across the two real hosts and the four separate
  backups are owner-only). Put `COSIGNER_REMOTE_URL` + the cert pin in `.env`. Then `bash scripts/vps-testnet-rehearsal.sh`
  prints and (with `--run`) runs the (b) checks and one co-signed live testnet payment. Not done by 01:00 → fallback (c)
  `CHAINPE_SIGNER=local` on purpose (detection only; tell Claude to reword the pitch).
- [ ] **(Dec 1, 07:00) G1 — `VPS_DEPLOY: APPROVED`** (gate line + hosts.env + DNS done; the testnet rehearsal itself not run yet) on its own line, plus `ops/vps/hosts.env` (copy
  `ops/vps/hosts.env.example`, real hostnames + ACME e-mail; **five** DNS A records → `189.72.154.215`: proof, try,
  sellers, guardian and the landing's own host `LANDING_HOST` (ADR-029)). Then
  `bash scripts/vps-testnet-rehearsal.sh` (plan) → `--run`: inventory first (the VPS hosts other projects; nothing of theirs
  is touched), deploy the testnet stack, publish `/proof` + landing, health checks; evidence to
  docs/evidence/vps-testnet-rehearsal.md. Unblocks: D1-1 and every public link.
- [~] **(Dec 1, 21:00, before making the repo public) Scrub your home IP.** Owner decided 2026-12-01: replace. Done on
  `phase-b-prep`: every doc now reads `<home IP, redacted>` / `<later home IP, redacted>`, EXCEPT the `ALLOWLIST: CONFIRMED`
  line below and `scripts/test/preflight.test.ts` (3 lines), which the preflight gate + its test parse; change those two
  together after Step 1 lands. Git history (11 commits) still holds the IP; rewriting it is a separate owner decision.
  Secret scan of the same branch (gitleaks + every `.env` value searched in all history): no secret in tree or history.
- [ ] **(Dec 1, any time before publishing) Re-run `npm run clean-browser`** once `testnet.hsk.xyz` stops answering
  Cloudflare 1015 to this IP (Nov 30: rate-limited after two full regress runs). Nov 30: landing + `/try` axe passed; the
  `/proof` rows and the statement download need the public RPC.
- [x] **(done 2026-12-02: testnet 5/5, mainnet 5/5, [Card](https://proof.chainpe.tech/#/proof/card/0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76); floor bypass for this unit only, owner OK; Guardian down 12:28–13:36Z; /try unpaused) (Dec 1, 18:00) OKX on mainnet (60-min box), only if the testnet OKX payment went green.** Pause `/try`, let the VPS
  Guardian drain, `npm run hsp:tunnel`, then `CHAINPE_NETWORK=mainnet EVIDENCE_TIER=lean npm run e2e:okx -- --network mainnet`
  with `OKX_MAIN_GUARDIAN_URL=https://<GUARDIAN_HOST>` (or `https://<PROOF_HOST>/api` if you dropped the guardian host block)
  and `OKX_MAIN_SANDBOX_URL=https://<TRY_HOST>` (the drain gate reads both; unreachable = refused). When the script says so,
  stop the VPS Guardian (`systemctl stop chainpe-guardian`); it waits for `/health` to go away and tells you when to start it again. Needs `MAINNET_DEPLOY: APPROVED`. Unpause `/try` after. No-go → keep "okx (mock — no API key)".

- [x] **(resolved 2026-12-02: ADR-036 trim, no top-up; HSP units done, writer 6.41 HSK left) (Dec 2) Writer short of the lean floor for the remaining HSP units.** `guardianHskWriter` holds 8.81 HSK on 177
  (after the OKX unit); the remaining-batch floor was 11.24 before it. ~1.5 HSK of writer spend since the 12.27 snapshot is in
  neither spend ledger (Mac / VPS). Top up or trim the plan before `evidence:batch` (preflight hspE2e NO-GO until then).
- [ ] **(Dec 2, open) Mainnet /proof shows the two TESTNET OKX transfers as VIOLATIONs** (`0x0a6d51…`, `0x4ccc28…`: reserved on
  133, not 177). Decide: leave (honest, explained) or start the alarm's Sepolia window for the OKX payer after its first mainnet mandate.

- [ ] **(Dec 2) Judge `/try` runs: only 2 live-HSP slots left on the VPS LiveGuard (8/10)** after the batch (an extra
  outside-fallback payment ran, see PROGRESS). Writer 6.41 HSK covers them (~0.49 each) and the direct units later (~4.2).
- [x] **(resolved 2026-12-02 by PR #11: the mainnet co-signer feed was a dead loopback URL; generation 20261202152600-74400d shows 8 co-signer approvals, Cards read "co-signed (chain-proven)") (Dec 2) Ledger `approvals` counter reads 0** although hsp-approval (`0x548f4d32…`) carries a principal-signed approval:
  check what the counter counts before quoting "approval on both rails".

## 💰 Mainnet funding sheet: the `lean` tier, ≤ 24 HSK in all (ADR-027, 2026-11-30)
Use this instead of the 46.6 HSK figures below.
- Each address is derived from the matching key in `.env`, and the same keys are used on mainnet.
- On Nov 30 every one of them held **0 HSK on 177** (checked on `mainnet.hsk.xyz`).
- Put `export EVIDENCE_TIER=lean` in the shell before `preflight`, `fund:roles` and `evidence:batch`. The preflight floors
  are then exactly these amounts.

| # | Role (`.env` key) | Address on HSK mainnet 177 | Send | Pays for |
|---|---|---|---|---|
| 1 | smoke (`MAINNET_SMOKE_KEY`) | `0x272f1E7d8D0e65062C72a1D61CaA2bd0B6eAf5C4` | **0.20 HSK** | `npm run mainnet:smoke` (**do this first, Nov 30**) |
| 2 | deployer (`DEPLOYER_PRIVATE_KEY`) | `0xc0110E892fe14c9f71E5F5E3F3416c054f40eDB9` | **7.94 HSK** | deploy 6.12 · 3 sellers 1.42 · 1 outside seller 0.23 |
| 3 | Guardian HSK writer (`GUARDIAN_HSK_WRITER_KEY`) | `0xE488E269fb61eb7F465a9A3c508AE5063DDd2bDF` | **12.88 HSK** → **12.26 floor** (ADR-031: it holds 12.2695 after 0.6 went to the deployer; no top-up needed) | every reserve / settle / anchor: 8 direct + 9 HSP + OKX + refusals + A2 + 3 public `/try`, about 1.08 margin |
| 4 | principal (`PRINCIPAL_KEY`) | `0x476410BeD24520F0649530204E9B6f6B9c34bee0` | **2.18 HSK** (sent; sheet said 2.01, +0.17 for OKX) | 7 mandates (incl. the `/try` sandbox) + A1–A3 + refusals + the OKX mandate (ADR-030) |
| 5 | agent (`AGENT_KEY`) | `0x30CCd3EE7aAcd2723b0C9bd62Af05c5C12699dA1` | **0.77 HSK** | 6 reviews, 1 dispute, A5 |
| | **Total** | | **23.97 HSK** sent (floors now 23.35, ADR-031) | expected spend 21.6; the rest is margin and stays in the wallets |

Not HSK, but needed for the same plan:
- **Bridged USDC (USDC.e) on 177: ≥ 5** to the direct-rail payer. Under topology (b) that is the **new mainnet MPC
  payer** printed by the production keygen; under (c) it is the `PAYER_PRIVATE_KEY` address
  `0xE870Ee80a9F04232A2e0c343cd14aF409c6ed02d`. Lean spends about 3 USDC; preflight checks ≥ 5.
- **Test USDC for the HSP payments, on the same MPC payer:** ≈ 6 USDC on **Base Sepolia** (8 batch payments + the
  `/try` sandbox ≤ 1) and ≈ 2 USDC on **Eth Sepolia** (2 payments). Free from faucet.circle.com.
- **Sepolia gas:**
  - Guardian payment writer `0x5E242a2c57C176648E77eC6013488B2d9453ff54`: 0.002 Base Sepolia ETH and 0.005 Eth Sepolia
    ETH (cancelAuthorization);
  - local payer `0xE870…d02d`: 0.05 Base Sepolia USDC (the rogue demo).

**Order:**
1. Smoke key, then `npm run mainnet:smoke`.
2. Deployer.
3. The other three roles, after `CHAINPE_NETWORK=mainnet EVIDENCE_TIER=lean npm run preflight` prints them.

**Send a small test transfer to each address first.**

**HSP live sessions under lean** (the LiveGuard caps 10 live payments per session; `/try` counts too):
- **Session 1** is the batch's 10.
- Then move `.data/hsp-live-payments.json` aside on purpose.
- **Session 2** is the 3 public `/try` runs + up to 7 judge hires Dec 3–5.

## ⚡ Phase 7 — mainnet readiness (added by the Phase 7 Part A session, 2026-11-25; deadline order)
Part B (mainnet) did **not** run: none of the Phase 7 gate lines exist and nothing is committed. Readiness report:
docs/PROGRESS.md (Phase 7). Decisions: ADR-023. Fixes: ADR-021. Runbook: docs/runbooks/mainnet-day.md (rewritten).

- [x] **(today, Nov 25) Commit everything + tag the freeze.** Done: committed (main = origin/main); 2026-11-26
  `freeze:check --onchain` OK (8 contracts, 7/7) and the **local** annotated tag `contracts-frozen-2026-11-30` on a4e0207
  (not pushed: `git push origin contracts-frozen-2026-11-30` when you want it on GitHub).
  - How: `git add -A && git status` (no `.env*` except the two `.example`, no `.data/`, `packages/*/.data/`, `apps/web/dist/`,
    `.playwright-mcp/`, `*.bak-*`, `*.key`), then `git commit`. Then `npm run freeze:check -- --onchain` (OK, 7/7) and
    `git tag contracts-frozen-2026-11-30`.
  - New tracked files this session: `ops/phase7/{evidence-plan.json,gas-table.json}`, `scripts/evidence-batch.ts`,
    `scripts/lib/{evidence-plan,proof-reconcile}.ts`, ADR-021/023, `docs/reference/phase7/`, `docs/evidence/mainnet-fork-services.md`,
    `ops/vps/systemd/chainpe-sandbox.service`.
- [ ] **(by Nov 26) Eth Sepolia funds for the testnet funder** `0xC58D4bd2505fCeA07419ccde1E2C9d83BD607b45`: **0.05 Sepolia
  ETH + 10 Sepolia USDC**. It holds 0 of both today, so the second HSP network never ran on the public testnet.
  - How: USDC from https://faucet.circle.com (network "Ethereum Sepolia"), ETH from any Sepolia faucet (never automated by
    Claude). Then `npm run fund:roles -- --send --sepolia` → `npm run preflight` (`sepoliaE2e` GO) → `npm run testnet:up` →
    `npm run evidence:batch -- --tier minimum --scale 0.25` (the skipped Sepolia units re-run).
  - Sizing: the relayer gets 0.015 ETH, the payment writer 0.005 ETH, the MPC payer 3 USDC. Only the 0.50 seller can be
    paid on Sepolia (ADR-021 F3: Sepolia charges the payer the network fee, and the Guardian's 3% fee cap is unchanged).
- [ ] **(by Nov 26) Top up the testnet funder with 0.1 HSK** (https://faucet.hsk.xyz). It holds ≈ 0.03 HSK.
- [ ] **(by Nov 29 23:59) The co-signer topology (ADR-023 D1).**
  - The primary is **(b)**: the Guardian, sellers, sandbox, web and cron on the VPS, and the co-signer on a **second host**.
  - Add `COSIGNER_HOST: <name> APPROVED` on its own line and provision that host. Claude never creates paid resources.
  - Either add `VPS_DEPLOY: APPROVED`, or run `ops/vps/README.md` §7 yourself.
  - Then follow `ops/cosigner/README.md` §8:
    - certificates from an offline CA;
    - **production keygen on the two real hosts** (never a laptop);
    - four separate backups;
    - one co-signed testnet payment through (b);
    - `npm run fork:mainnet -- --services` green.
  - **Fallback (c)**, if this is not done by Nov 30: put `CHAINPE_SIGNER=local` in `.env`. That is **detection only**,
    labelled everywhere, the pitch reads "detected, not prevented", and the refusal item is skipped. Never (a), a Guardian
    on this Mac.
  - The VPS has IPv6 too: the allowlist line must list `2a02:4780:63:daeb::1`, or set `HSP_IP_FAMILY=4`.
- [ ] **(by Nov 29) Real Turnstile keys for a judge-reachable `/try`.** Cloudflare → Turnstile → a site for the `/try` host.
  - Put these in the sandbox env on the VPS: `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET`, `TURNSTILE_HOSTNAME=<try host>`,
    `SANDBOX_WEB_ORIGIN=https://<proof host>`, `SANDBOX_TRUST_PROXY=yes`, `SANDBOX_NETWORK=mainnet`.
  - The test keys are refused on mainnet. The routes are prepared: Caddyfile `try.example.org`, `chainpe-sandbox.service`.
- [ ] **(by Nov 30) ≥ 5 Bridged USDC (USDC.e) on HSK mainnet** `0x054ed45810DbBAb8B27668922D110669c9D88D0a`, on the
  payer **your topology uses**: the NEW mainnet MPC payer printed by the production keygen for (b), or the
  `PAYER_PRIVATE_KEY` address for (c). `CHAINPE_NETWORK=mainnet npm run preflight` prints it as "Direct-rail payer".
  - The only confirmed route is Circle's Bridged USDC Standard from **Ethereum mainnet**:
    - native USDC goes into the L1 adapter `0xa5939F60212C3DB032032C1176e5Ac00bCEFc60E`;
    - the HSK adapter `0x7BC37573d5CC18E9C42AC5c48FbE6BBFD95A68b1` mints the USDC.e;
    - the official bridge UI is https://bridge.hashkeychain.net. That it lists USDC is unverified.
  - No exchange withdraws USDC on HSK, and there is no DEX liquidity. Checks before and after, step by step:
    docs/reference/phase7/bridged-usdc.md. **Send a small test deposit first.**
  - Without it, the direct rail is skipped and the batch runs `--hsp-mock all` (labelled, never counted).
  - **Dec 1 (ADR-033): not before the hackathon.** The 8 lean direct units stay in the plan; the batch skips each one before
    any spend (`retry` skip) and reports "direct HSK rail: proven on testnet (10 receipts, 1 disputed), mainnet pending
    USDC.e". They run on a later batch run if USDC.e ever arrives.
- [ ] **(by Nov 30) Mainnet HSK, the measured budget** (`npm run evidence:batch -- --budget --tier minimum --assume-hsp live`;
  500 gwei, ×1.5, deployer ×2). It **replaces** the "Dec 1" figures below:
  - **deployer 17.5 HSK** (deploy 6.1 + sellers 1.4, × 2, + ≤ 5 outside sellers);
  - **Guardian HSK writer 25.3 HSK**;
  - **principal 2.4 HSK**;
  - **agent 1.4 HSK** (was 0.1: 9 reviews + 1 dispute cost 0.93 HSK, ADR-021 F13);
  - plus the smoke key 0.2.
  - Total ≈ 46.6 HSK, under the unlock patch's 50 HSK session cap. With HSP still mock, 31.5 is enough.
  - `EVIDENCE_TIER=target` needs 59.6 HSK, above the cap. That means a second session ledger, which is your decision.
- [x] **(by Nov 30) `MAINNET_OWNER: 0x…`** (done 2026-11-30: `0x34557D84775E5bb74ce92450eBe8ac6E104506c6`, owns both proxies) on its own line: a cold wallet you control. Contract ownership goes there.
- [x] **(Dec 1, morning) `MAINNET_DEPLOY: APPROVED`** (done 2026-11-30: unlock `fe87b65`, contracts deployed, docs/evidence/mainnet-deploy.md) on its own line, after the unlock commit (mainnet-day.md 08:00: the
  three commands, run by you on `phase7-mainnet`).
- [x] **(2026-11-26) Your home IP changed** (`<later home IP, redacted>`, allowlist has `<home IP, redacted>`). **Fixed via the VPS
  (ADR-026):** live HSP now leaves from `189.72.154.215` through an SSH tunnel; `.env` has
  `HSP_EGRESS_PROXY=socks5://127.0.0.1:1080` (+ `HSP_IP_FAMILY=4`). **Before any live HSP run: `npm run hsp:tunnel`** in
  its own terminal (check: `scripts/hsp-tunnel.sh --check` → `189.72.154.215`). Tunnel down = gate closed = HSP mock.
  Verified: gate OPEN through the tunnel, closed without it. Nothing changes on the VPS.
- [x] **Keyed 177 RPC** (done 2026-11-30): dRPC free key in `.env` as `HSK_MAINNET_RPC_URL`, `HSK_MAINNET_RPC_FALLBACK_URL=https://mainnet.hsk.xyz`;
  the VPS sellers use it too. Checked: chain 177, same block hash, 30 parallel requests OK. **Limit: `eth_getLogs` ≤ 100 blocks
  on the free plan** (official: 5000) — the chunked reader halves to 100 and stays correct, but long history scans are slow
  (2085 blocks = 51 calls, 17 s). The key was pasted in chat once: rotate it in the dRPC dashboard if that matters, then
  update `.env` and `/etc/chainpe/sellers/*.env` on the VPS. Still open: `COSIGNER_HSK_MAINNET_RPC_URL` for the co-signer host.
- [ ] ~~(superseded)~~ **🔴 NEW (2026-11-26): a keyed HSK mainnet RPC is now REQUIRED, not optional.** The fork rehearsal measured the
  services' own read load at up to **23 req/s**; replaying that against `mainnet.hsk.xyz` gave 57 % HTTP 429 and then a
  **temporary Cloudflare ban of the IP (error 1015)**. On Dec 1 that would stall the Guardian and, worse, the co-signer
  (it reads the official RPC only, so it would refuse to sign). Get a keyed 177 RPC (any provider with chain 177), put it
  in `.env` as `HSK_MAINNET_RPC_URL` (primary) and in the co-signer env as `COSIGNER_HSK_RPC_URL`; keep `mainnet.hsk.xyz`
  as the fallback. ADR-025 O7.
- [ ] **A second 177 RPC (optional):** `HSK_MAINNET_RPC_FALLBACK_URL` is now `https://hashkey.drpc.org` by default.
  Checked: chain 177 and the same block hash as the official RPC. Set a keyed one if you have it. The co-signer now reads a
  **keyed** 177 RPC first (`COSIGNER_HSK_RPC_URL`) and the official one as `COSIGNER_HSK_RPC_URL_2` (ADR-028).
- [ ] **A9 + outside sellers:** docs/runbooks/outside-seller.md now has the 177 re-sign steps and the outreach notes. Claude
  sends nothing. Today there are 0 outside sellers.


## Now (Nov 25–26)
- [x] **Commit everything** (done; see the Phase 7 item above).
  - How: `git add -A && git status`. No `.env*` (except the two `.example`), `.data/`, `packages/*/.data/`,
    `apps/web/dist/`, `.playwright-mcp/`, `*.bak-*`, `*.key`. Then `git commit`.
  - Deadline: today. Unblocks: the freeze tag and every review.
- [ ] **Top up the testnet funder** `0xC58D4bd2505fCeA07419ccde1E2C9d83BD607b45` with **0.1 HSK** (it holds 0.036 HSK).
  - How: https://faucet.hsk.xyz. Base Sepolia is fine (0.085 ETH, 16 USDC).
  - Deadline: Nov 26. Unblocks: the remaining testnet e2e runs (each full Phase 4–6 testnet run costs about 0.015 HSK
    across the roles; `fund:roles --auto` tops them up).
- [ ] **Review ADR-016 … ADR-020 — above all ADR-018 (the freeze) and `ops/phase7/mainnet-unlock.patch`.**
  - ADR-020 has the D1–D8 decisions. Two judge refinements are overridden, with reasons.
  - ADR-019 has the review fixes. ADR-017 has the fork rehearsal and its six surprises.
  - Deadline: Nov 29. Unblocks: the tag and Dec 1.

## Nov 28
- [ ] **Mainnet smoke test:** add the line `MAINNET_SMOKE: APPROVED` here.
  - Send **0.2 HSK** on HSK mainnet to the smoke key `0x272f1E7d8D0e65062C72a1D61CaA2bd0B6eAf5C4`, then
    `npm run mainnet:smoke`.
  - Unblocks: proof that deploy + verify work on 177 before Dec 1.

## Nov 29
- [ ] **Real Turnstile keys for `/try`** (optional; without them the sandbox runs Cloudflare's TEST keys, labelled, and
  they are **refused on mainnet**).
  - How: Cloudflare dashboard → Turnstile → add a site for the `/try` host. Put `TURNSTILE_SITE_KEY`,
    `TURNSTILE_SECRET`, `TURNSTILE_HOSTNAME=<host>` and `SANDBOX_WEB_ORIGIN=https://<host>` in `.env`.
  - Unblocks: a public `/try`.
- [ ] **OKX (optional, P1):** OKX has **no API-key signing endpoint**; signing needs the `onchainos` CLI after a browser
  login (docs/reference/okx/README.md). Without it everything shows "okx (mock — no API key)", detection only.
  - How: `npx -y @okxweb3/onchainos-installer install` → `onchainos wallet login` on THIS Mac → send 1 Sepolia USDC to the
    OKX wallet → put `OKX_MODE=cli` and `OKX_WALLET_ADDRESS=<addr>` in `.env` → `npm run e2e:okx -- --network testnet --sign-only` (the probe), then `npm run e2e:okx -- --network testnet` (the payment)
    (one real Eth Sepolia payment).
- [ ] **Recruit ≥ 2 outside sellers** with `docs/runbooks/outside-seller.md` (a one-pager to send to builders). Claude does
  not contact anyone.
  - A hosted registrar URL needs the VPS: `npm run register:external -- --serve` behind Caddy. Until then sellers send
    you `register-request.json` and you run `--request` / `--bind` within 5 minutes.
  - Today: **0 outside sellers** (1 self-test seller, never counted).
- [ ] **Ask the organisers (A9):** may outside sellers' HSP orders run under our `merchant_name` ("ChainPe")? Until they
  answer, outside sellers settle through the HSP mock (labelled).

## Nov 30
- [x] **Commit + tag the freeze:** `git tag contracts-frozen-2026-11-30` (done 2026-11-26, local tag). First run
  `npm run freeze:check -- --onchain` and expect "OK — 8 contracts" and 7/7 testnet deployments.
- [ ] **≥ 5 Bridged USDC on HSK mainnet** (`0x054ed45810DbBAb8B27668922D110669c9D88D0a`) on the direct-rail payer.
  - **Critical path:** the fork rehearsal found no holder in 60 000 blocks, so the token is thinly traded. Buy or bridge
    early.
  - Unblocks: the direct rail on mainnet (else HSP rail only).
- [ ] **Hosting for `/proof` + `/try`:** add `VPS_DEPLOY: APPROVED` here (a later session deploys the Guardian, sellers,
  sandbox and the static site per `ops/vps/README.md`; inventory first, nothing existing touched), or deploy yourself:
  - `npm run web:build -- --network testnet` (secret-scanned) → upload `apps/web/dist/`;
  - set `VITE_SANDBOX_API_URL=https://<sandbox host>` at build time for a live `/try`.
  - Unblocks: the submission's live URLs.
- [ ] **Co-signer host + production keygen for mainnet** (ADR-007 D7: the Guardian refuses a loopback co-signer on 177).
  - How: `ops/cosigner/README.md` §2–§5 (separate host, mTLS, keygen ceremony, backups of share B + journal, never with
    share A).
  - Without it: mainnet runs `SIGNER_BACKEND=local`, i.e. **detection only**, labelled.
- [ ] **A second HSK mainnet RPC** (optional): the public `mainnet.hsk.xyz` answered HTTP 429 to about 40 % of a burst
  (ADR-017). Put any keyed 177 RPC in `.env` as `HSK_MAINNET_RPC_FALLBACK_URL`.

## Dec 1 (morning, before mainnet-day.md 08:00)
- [ ] **Mainnet HSK, from the fork rehearsal (≥ 2× headroom; docs/evidence/mainnet-fork-rehearsal.md):**
  - **deployer 17.5 HSK** (deploy 6.12 · 3 sellers 1.42 · ≤ 5 outside sellers 1.17);
  - **Guardian HSK writer 29 HSK** (26 HSP-rail payments × 0.479 + 4 direct-rail × 0.500);
  - **principal 1.4 HSK** (4 mandates × 0.167);
  - **agent 0.1 HSK**.
  - The earlier "≥ 20 + ≥ 5" estimate is replaced. The unlock patch caps 177 at 50 HSK per session.
- [ ] **Run `docs/runbooks/mainnet-day.md`:** apply `ops/phase7/mainnet-unlock.patch` (reviewed; it is NOT applied today),
  then the same scripts with `CHAINPE_NETWORK=mainnet`.
- [ ] **The HSP allowlist → `docs/runbooks/go-live-merge.md`.** Zero code changes. Absolute cut-off Dec 1 morning.
  - Until then every HSP row is "HSP mock" and is never counted.
  - **2026-11-25: HSP says the IPs are allowlisted; IPv4 is verified (see Notes). The VPS IPv6 is still 403, so
    `HSP_IP_FAMILY=4` is in `.env` and the gate line below lists the IPv4 addresses only.** Next: run `npm run preflight`
    (the gate must say OPEN), then `npm run go-live`, preferably from the VPS, because the home IP is dynamic.

ALLOWLIST: CONFIRMED 189.72.154.215, 223.185.33.100; merchant_name=ChainPe

## Ongoing / any time
- [ ] **DKLs licence** (ADR-001): the Silence Laboratories *Non-Commercial* licence. Decide or ask
  info@silencelaboratories.com. If "no": `SIGNER_BACKEND=local` (detection-only claims).
- [ ] **Make the GitHub repo public before submitting** (`SamyaDeb/ChainPeHSK` is PRIVATE today; the BUIDL text links it).
- [ ] **DoraHacks BUIDL registration + the X account / domain** (judging Q13/Q17). The drafts are in `docs/submission/`;
  fill the ⟨…⟩ after Dec 1.
- [ ] **In-person presenter decision** for Dec 5 (Seoul).
- [ ] **Clean-ups:** the old `.env.bak-*` files once you trust `.env`, and the spike files listed in History
  (`.playwright-mcp` is already gone). The spike shares are a throwaway key `0x452080E1…842b`, NOT the testnet payer —
  checked 2026-11-26; Claude's delete was blocked by the permission classifier:
  `rm -f spikes/mpc/.data/*.passphrase spikes/mpc/.data/*.share.enc.json spikes/mpc/.data/cosigner.signed.jsonl`.
- [ ] **MetaMask for the demo:** HSK testnet (133, `https://testnet.hsk.xyz`) / mainnet (177).

## Notes / results (fill in)
- See History → "Notes / results" for the values recorded so far (HSP `/health` codes, testnet MPC payer address).
- Self-test outside seller on testnet: agentId 3, wallet `0xe3FA3eCF2F06E0ddfb847cC6f5bEeA8635F0158B` (labelled self-test).
- **HSP `/health`, 2026-11-25 (one check from each host, no retries):** Mac `<home IP, redacted>` gave IPv4 200 (the Mac has no
  separate IPv6 egress). VPS `189.72.154.215` gave IPv4 200. VPS IPv6 `2a02:4780:63:daeb::1` gave **403**. Fix:
  `HSP_IP_FAMILY=4` in `.env`, and `testnet:up` carries it into the generated guardian/seller env files that are copied to
  the VPS. Optionally ask HSP to add the IPv6 address as well. A 200 only proves the Cloudflare edge lets the IP through;
  MCP access is proven by `go-live`.

---

# History (verbatim, the file as it stood before the Phase 6 rewrite)

# Manual tasks (owner only) — ordered by deadline

Written by the autonomous Phase 0+1 session on 2026-11-24 and extended by the Phase 2 session (same day; new items are marked
**(Phase 2)**). Claude never contacts anyone, signs up, spends money, touches a public chain or the real HSP server. Tick items
off and add notes inline; the next session reads this file.

## ⚡ Phase 5 — top priority (added by the Phase 5 session, 2026-11-24; deadline order)

- [ ] **(today) Commit.** Nothing has been committed in five phases, and Claude never commits.
  - Run `git add -A && git status`. Check that no `.env*` appears (except `.env.example` / `.env.cosigner.example`), and
    no `.data/`, `apps/web/dist/`, `.playwright-mcp/` or `*.bak-*`.
  - Then commit. The new `.gitattributes` keeps the export golden files LF (they are byte-compared).
  - The tracked `apps/web/public/data/<network>/` snapshot files are build inputs. Commit them or not as you prefer; the
    cron rewrites them.
- [ ] **(before Phase 6, Nov 29) Top up the testnet funder** `0xC58D4bd2505fCeA07419ccde1E2C9d83BD607b45` with
  **≥ 0.05 HSK** from https://faucet.hsk.xyz.
  - Measured: one full Phase 4 + Phase 5 testnet run costs ≈ 0.011 HSK across the roles (ADR-013 A2). The funder had
    0.0358 HSK, about 3 top-ups.
  - Every testnet e2e now tops the roles up automatically (`fund:roles --auto`). It stops with one message naming the
    funder and the exact amount when the funder is short.
  - Base Sepolia: the funder still holds ≈ 0.085 ETH and 16 USDC (enough).
- [ ] **(by Nov 28) Mainnet smoke: `MAINNET_SMOKE: APPROVED` + 0.2 HSK to the smoke key** (unchanged; see the Phase 4 item
  below) → `npm run mainnet:smoke`.
- [ ] **(by Nov 29) Review ADR-013 (Phase 4 close-out) and ADR-014 (Phase 5 decisions)** before the Nov 30 contract
  freeze. Phase 5 made **no contract change**.
  - ADR-014 D1 adds a public `GET /v1/approvals` route to the **co-signer**. It is read-only, has allowlisted fields and
    no session ids or signatures.
  - The judge's gate: it goes on the mainnet co-signer host only if you are happy with it by Nov 29. Otherwise remove
    the route; Cards then show "rules passed: unknown".
- [ ] **(by Nov 29) Phase 6 inputs:** captcha keys for `/try` (`TURNSTILE_SECRET`) and the OKX Developer Portal API key
  (`OKX_API_KEY`, `OKX_SECRET_KEY`, `OKX_PASSPHRASE`). Unchanged; see "Nov 29" below.
- [ ] **(by Nov 30) Deploy the static `/proof`**, or add `VPS_DEPLOY: APPROVED`.
  - It now includes the Card pages (`#/proof/card/<receiptHash>`), the statements (`#/mandate/<mandateId>`) and the
    full profiles (`#/agents/<id>`).
  - Command: `npm run web:build -- --network testnet` → upload `apps/web/dist/`.
  - On a VPS without the hsp-mock relayer key, set `HSP_MOCK_RELAYER_ADDRESS=0x9BA8242E209f7B9F500dbAbD24255E6Ad1486acE`
    in the cron's `.env` (ADR-013 L1).
- [ ] **(by Dec 1) Mainnet HSK ≥ 25** on the deployer + Guardian writer, and **≥ 5 Bridged USDC on 177** by Nov 30.
  Unchanged; see below.
- [ ] **The allowlist → `docs/runbooks/go-live-merge.md`** (unchanged). The Card, export and dispute code is the same for
  live HSP. Live rows get the "HSP" label only if the 5 steps pass and the HSP snapshot is `live`.

## ⚡ Phase 4 — top priority (added by the Phase 4 session, 2026-11-24; deadline order)

- [ ] **(by Nov 28) Mainnet smoke test — approve + fund.** Unblocks: proof that deploy, gas and verification work on HSK 177
  before the Dec 1 deploy (ROADMAP Phase 4).
  - Fund the **dedicated smoke key `0x272f1E7d8D0e65062C72a1D61CaA2bd0B6eAf5C4`** (generated into your `.env` as
    `MAINNET_SMOKE_KEY`; not any other role) with **0.2 HSK on HSK mainnet (177)**. Measured worst case 0.15 HSK; the code
    refuses anything over 0.5 HSK.
  - Add this exact line anywhere in this file: `MAINNET_SMOKE: APPROVED`
  - Run: `npm run mainnet:smoke` → one `SmokeTest` contract (a constant + an event, nothing of value), verified on
    hsk.blockscout.com, evidence in `docs/evidence/mainnet-smoke.md`. Read-only re-measure any time: `npm run mainnet:smoke -- --measure-only`.
- [ ] **The moment HSP confirms the allowlist: add the gate line, then follow `docs/runbooks/go-live-merge.md`.** Zero code
  changes: `npm run preflight` (gate OPEN) → `npm run go-live` → `npm run testnet:up` → `npm run e2e:phase4 -- --network testnet --hsp live`.
  The gate now checks BOTH IPv4 and IPv6 egress (ADR-010 B18): list every address HashKey confirms, e.g.
  `ALLOWLIST: CONFIRMED 189.72.154.215, 2a02:4780:63:daeb::1, <home IP, redacted>; merchant_name=ChainPe` — or, if only one family is
  allowlisted, put `HSP_IP_FAMILY=4` in `.env`. Absolute cut-off Dec 1 morning.
- [x] **VPS HSP check** (done 2026-11-25: IPv4 200, IPv6 403; see the Notes at the top): run the 3 `curl` lines of `ops/vps/README.md` §2 once ON THE VPS and paste the codes into "Notes"
  below (the Mac already got 403; the VPS result is still unknown).
- [ ] **Deploy `/proof` as a static site** (any static host works; it verifies from public RPCs with no VPS):
  `npm run web:build -- --network testnet` (fails if any secret would ship) → upload `apps/web/dist/`. On the VPS:
  `ops/vps/README.md` §7 (Caddy `proof.<domain>`, `chainpe-ledger-cron` + `chainpe-ledger-alarm`, `GUARDIAN_WEB_ORIGIN=https://proof.<domain>`).
  Or add `VPS_DEPLOY: APPROVED` here and a later session does it (inventory first; nothing existing is touched).
- [ ] **MetaMask for the demo:** add HSK testnet (chain 133, RPC `https://testnet.hsk.xyz`, symbol HSK) — the mandate page
  offers to add it; for the local rehearsal: chain 133, RPC `http://127.0.0.1:8645` + a Hardhat test account (never a real key).
- [ ] **Top up the testnet funder** `0xC58D4bd2505fCeA07419ccde1E2C9d83BD607b45` with ~0.1 HSK from https://faucet.hsk.xyz
  (≈ 0.035 HSK left after Phase 4 drained the Guardian writer / principal twice). Then `npm run fund:roles -- --send` before
  each `npm run e2e:phase4 -- --network testnet`.
- [ ] **Commit** (Claude never commits): new Phase 4 files + the **tracked** `contracts/deployments/hsk-testnet.json` (the
  real testnet deployment) + `docs/evidence/phase3.md`. Before `git add -A`, check `git status` shows no `.env*`
  (except the two `.example`), no `.data/`, no `apps/web/dist/`, no `.playwright-mcp/`.
- [ ] **Mainnet HSK budget (updated from measurement):** deployer ≥ 20 HSK, Guardian writer ≥ 5 HSK, smoke key 0.2 HSK.
  HSK mainnet base fee is 500 gwei (measured 2026-11-24): one anchored HSP payment ≈ 0.48 HSK (docs/runbooks/deploy.md §0).
- [ ] **Review the Phase 4 ADRs:** ADR-010 (testnet fixes + deferred items + Part A review), ADR-011 (web/ledger design
  debate, one override), ADR-012 (end-of-phase review fixes).

## ⚡ Phase 3 — top priority (added by the Phase 3 session, 2026-11-24)

- [ ] **🔴 The moment HSP confirms the allowlist: add the gate line, then run `npm run go-live`.**
  - Why: the only remaining Phase 3 item that needs HSP (first live payment, golden-hash test T14, M1–M24 re-check).
    Absolute cut-off Dec 1 morning.
  - Do: write this exact line anywhere in this file (with the IPs HashKey confirmed and the exact registered name):
    `ALLOWLIST: CONFIRMED 189.72.154.215, <home IP, redacted>; merchant_name=ChainPe` — then, from a machine whose egress IP is
    on that line: `npm run preflight` (gate must say OPEN) → `npm run go-live`.
  - It refuses unless the gate is open, makes **one** live purchase (≤ 1 req/s, ≤ 10 live payments/session, stops on the
    first 403/challenge), writes fixtures to `docs/reference/hsp-mcp-live-fixtures/live-<date>/`, runs the golden-hash check
    (fails closed) and prints the M1–M24 diff. If anything says **corrected** or the golden hash fails: send the fixture
    folder's `assumptions.md` / `golden.json` to HashKey (Telegram @w3frances) and ask — a new session fixes the mock/adapter.
  - Optional (budget permitting): one more live payment on **Ethereum Sepolia** (fund the MPC payer with 1 Sepolia USDC).
  - If a Cloudflare 403 happens: `.data/hsp-cloudflare-latch.json` appears and everything stops; fix the allowlist, then
    delete that file.

- [x] **Fund the Phase 3 testnet addresses** — done 2026-11-24 (see below); deployed + all testnet e2e ran (Phase 4 session) (generated by `npm run preflight -- --init`; keys are in your git-ignored `.env`,
  backed up to `.env.bak-*` before every edit; the MPC payer is a **testnet-only** 2-of-2 key — shares in
  `packages/guardian/.data/testnet/share/` and `packages/cosigner/.data/testnet/share/`). Re-check any time with
  `npm run preflight` (read-only). Unblocks: testnet deploy, seller registration, all of `npm run e2e:testnet`.

  | Role | Address | Needs | Faucet |
  |---|---|---|---|
  | deployer | `0xc0110E892fe14c9f71E5F5E3F3416c054f40eDB9` | 0.5 HSK (testnet 133) | https://faucet.hsk.xyz |
  | Guardian HSK writer | `0xE488E269fb61eb7F465a9A3c508AE5063DDd2bDF` | 0.3 HSK (133) | https://faucet.hsk.xyz |
  | principal (testnet demo) | `0x476410BeD24520F0649530204E9B6f6B9c34bee0` | 0.05 HSK (133) | https://faucet.hsk.xyz |
  | buyer agent key | `0x30CCd3EE7aAcd2723b0C9bd62Af05c5C12699dA1` | 0.05 HSK (133) | https://faucet.hsk.xyz |
  | MPC payer (testnet key) | `0x23c1c6544b8544859fb8615301c1A9b5F55e590B` | 3–10 test USDC on **Base Sepolia** (+ optional 1 on Eth Sepolia) | https://faucet.circle.com |
  | local single-key payer (rogue demo) | `0xE870Ee80a9F04232A2e0c343cd14aF409c6ed02d` | 1 test USDC on Base Sepolia | https://faucet.circle.com |
  | Guardian payment writer | `0x5E242a2c57C176648E77eC6013488B2d9453ff54` | 0.002 Base Sepolia ETH | https://docs.base.org/base-chain/tools/network-faucets |
  | hsp-mock relayer | `0x9BA8242E209f7B9F500dbAbD24255E6Ad1486acE` | 0.002 Base Sepolia ETH | same |

  The three seller agentWallets need **no** gas. Session caps (enforced in code): ≤ 5 testnet HSK, ≤ 25 test-USDC in total,
  ≤ 1 USDC per payment. Then run, in order (each step is idempotent and prints the chain id + sender):
  `npm run deploy:testnet && npm run verify:testnet && npm run register:testnet && npm run testnet:up && npm run e2e:testnet`
  (docs/runbooks/deploy.md has the expected output of each step).


- [ ] **(Phase 3) Review ADR-007 D1 (S1 release hardening) and ADR-008 (audit fixes) before the Nov 30 freeze.** The contract
  `release` stays as is (judge verdict); the S1 control is co-signer rule 10 + the Guardian's sentinel rule + the journal
  guard. If you want the on-chain `arm()` variant instead, it must land and be tested by Nov 28 (ADR-007 "How to reverse").
- [ ] **(Phase 3) Mainnet HSK budget is higher than planned: ≥ 20 HSK on the deployer + ≥ 5 on the Guardian writer.**
  Measured: HSK mainnet base fee is **500 gwei** and the full deploy is ≈ 19.3 M gas ≈ **9.7 HSK**; seller registration
  ≈ 0.4–1.2 HSK; each anchored HSP payment on HSK ≈ 0.5–0.7 HSK (docs/runbooks/deploy.md §0). The earlier "≈ 15 HSK" is not enough
  for the deploy + the Dec 1 evidence batch. Deadline: Nov 27 (exchange withdrawals can be slow).
- [ ] **(Phase 3) Deploy the Guardian + sellers to the VPS** (prepared, not run): `VPS=root@189.72.154.215 ./ops/deploy-testnet.sh`
  (dry run) → `APPLY=yes` → env files by scp (ops/vps/README.md §5) → Caddy with your DNS names → then switch the agents to
  https: `SELLER_BASE_URL=https://sellers.<domain> npm run register:testnet` (one `setAgentURI` each). Unblocks public seller
  endpoints and the VPS as the HSP-allowlisted egress.
- [ ] **(Phase 3) Co-signer host + production keygen + backups** (unchanged from Phase 2, now also: set
  `COSIGNER_ALLOWED_PRINCIPALS` to your principal address, and back up the co-signer **journal** (`signed.jsonl`,
  `cosigned.jsonl`, `journal.json`) together with share B — the co-signer refuses to start without it). Until then testnet
  runs the co-signer locally (labelled "not 2-of-2 security"); **mainnet MPC is blocked without the separate host**.
- [ ] **(Phase 3) Delete the throwaway `.env.bak-*` backups** once you have checked `.env` (they contain the same keys; git-ignored).

## Today — Nov 24

- [x] **Testnet funding done (2026-11-24)** — funder received 0.09 Base Sepolia ETH; `fund:roles --send` funded guardianPaymentWriter + hspMockRelayer (0.0024 ETH each, txs 0xdf50f865…, 0x4c33c721…), localPayer 1 USDC (0x212f652f…), mpcPayer 3 USDC (0xea9c793e…). Preflight: every role ✓; remaining NO-GOs are only 'not deployed yet' / 'co-signer not running' (the Phase 4 session handles both).
  Done already: HSK testnet (deployer 0.1; Guardian writer / principal / agent topped up from the funder: txs 0x2a6de498…, 0xab34952d…, 0x72a6b148…),
  20 test USDC on the funder. Without Base Sepolia ETH the funder cannot pay gas to forward USDC/ETH, so the payment writer, mock relayer
  and both payers stay unfunded (blocks e2e testnet-hsp / rogue / restart). Faucets: https://docs.base.org/base-chain/tools/network-faucets
  (Coinbase CDP, Alchemy, QuickNode…). Then: `npm run fund:roles -- --send` (or let the Phase 4 session do it). Optional: 1 USDC on
  **Ethereum Sepolia** straight to the MPC payer `0x23c1c6544b8544859fb8615301c1A9b5F55e590B`.

- [ ] **HSP QA allowlist — chase on every channel, daily until confirmed.**
  - Why: PRD A1; live HSP is needed from Nov 27 (absolute cut-off Dec 1 morning). Unblocks Phase 3 golden-hash test and all live payments.
  - Send IPs `189.72.154.215`, `2a02:4780:63:daeb::1` (VPS) and `<home IP, redacted>` (home, dynamic); team label + ask them to
    confirm the exact registered `merchant_name` (we use `ChainPe`, PRD A4).
  - Channels: India-edition allowlist form https://docs.google.com/forms/d/e/1FAIpQLScPgTst1_F8mBFrIo1M3tuXkkVODpVyrfc3i-KsXovHFt7Vcg/viewform
    (note "Seoul hackathon") · Telegram @w3frances · dingyunpeng@hashkey.com · Seoul group https://t.me/+o8jNDBE_cf44NWFl.
  - **Ask swiftbotlabs (hsk-meter) how they got access** (they have 14 live payments).
  - After confirmation: run ops/vps/README.md step 2 once and record the codes here.
- [ ] **Telegram questions** (Seoul group): (1) is a remote pitch allowed, and can a recorded video be played? (2) may outside
  builders' sellers run HSP orders under our `merchant_name`? (PRD A9) (3) does Q25 (QA payments + mainnet contracts) still hold?
  Unblocks: pitch plan, P1-2 open registry design.
- [ ] **Register the BUIDL on DoraHacks** (registration closes with submission): https://dorahacks.io/hackathon/hskchainseoul/detail
- [ ] **Decide the MPC library licence question (new, from ADR-001).** `@silencelaboratories/dkls-wasm-ll-node` is under the
  *Silence Laboratories Non-Commercial Use License*. Decide whether a prize-bearing hackathon entry counts as non-commercial
  for you; if unsure or if ChainPe continues as a product, email info@silencelaboratories.com for permission / a commercial
  licence. Until then Phase 2 adds `THIRD_PARTY_NOTICES.md` with the licence's NOTICE text. If the answer is "no": choose the
  Lit PKP fallback or detection-only claims (ADR-001 "How to reverse"). Deadline: before Phase 2 integrates it (Nov 26).
  - **(Phase 2 note)** The item was still unanswered, so Phase 2 proceeded with DKLs23 as the prompt instructs and added
    `THIRD_PARTY_NOTICES.md` (NOTICE text verbatim) + a full licence copy in `third_party/`. If your answer is "no": set
    `SIGNER_BACKEND=local` (detection-only claims, ADR-001 "How to reverse") — the `mpc` backend stays behind the same interface.
- [ ] **Delete `.playwright-mcp/`** at the repo root. Claude copied `dh_api_clean.json` to `docs/reference/dorahacks/` and
  updated REFERENCES.md, but the auto-mode permission classifier blocked `rm -rf`. It is git-ignored, so it cannot be committed
  by accident. Command: `rm -rf /Users/samya/Downloads/chainpeHSK/.playwright-mcp`.
- [ ] **Delete the pre-review spike data**: `spikes/mpc/.data/*.passphrase` and `spikes/mpc/.data/*.share.enc.json` (top level,
  from the first spike runs, which stored passphrases next to shares). They are throwaway local test keys (never funded on any
  public chain) and git-ignored; newer runs live in `.data/run-<ts>/<party>/` without passphrase files. Command:
  `rm -f spikes/mpc/.data/*.passphrase spikes/mpc/.data/*.share.enc.json spikes/mpc/.data/cosigner.signed.jsonl`.
- [ ] **Review the ADRs** in `docs/decisions/` (ADR-001 signer GO + licence, ADR-002 error model + rail rules, ADR-003 toolchain).
- [ ] **First commit** (Claude does not commit). Suggested: `git add -A && git status` — check that no `.env`, `.data/` or
  `spikes/mpc/.data/` appears — then commit.

## Nov 24–25

- [ ] **(Phase 2) Review the Phase 2 work before committing.** ADR-005 (batched design debate + judge) and ADR-006 (review fixes);
  `npm install && npm run build && npm run typecheck && npm test && npm run e2e:all` should all pass locally (≈ 10 min).
  Before `git add -A`, check `git status` shows **no** `.data/`, `packages/*/.data/`, `.env`, `.env.cosigner`, `*.key`, `*.pem`.
- [ ] **(Phase 2) Node ≥ 22.15 everywhere** (ADR-005 D9: better-sqlite3 13, ai 7). Your Mac runs v24 (fine). On the VPS:
  `ops/vps/setup.sh` now installs Node 22; if you already ran the Phase 1 version (Node 20), upgrade:
  `curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash - && sudo apt-get install -y nodejs`, then `node -v`.
  Run `npm ci` on the VPS early to confirm the better-sqlite3 prebuilt binary loads (judge risk in ADR-005 D2).

- [ ] **Create the X account and the landing domain** (P0-17; judging Q13/Q17). Daily progress posts tagging @HashKeyHSK.
- [ ] **Run `ops/vps/README.md` on the VPS** (inventory → one-time `/health` check → `setup.sh`). Paste results below.
  Unblocks Phase 3 deployment of Guardian/sellers.

## Nov 26

- [ ] **In-person presenter decision for Dec 5 (Seoul)** and travel booking if possible (in-person teams get demo priority).
- [ ] **Testnet HSK** from https://faucet.hsk.xyz to the deployer address (and a little to the Guardian writer). Unblocks the
  Nov 27 testnet deploy (`CONFIRM_PUBLIC_DEPLOY=yes npx hardhat run scripts/deploy.ts --network hskTestnet`).
- [ ] **Circle test USDC** (https://faucet.circle.com) on **Base Sepolia** and **Ethereum Sepolia** for the payer addresses
  (the MPC address from Phase 2 keygen and the `local` fallback payer), plus a little **Base Sepolia ETH** (for
  `cancelAuthorization`). Unblocks the first live HSP payment.
- [ ] **A second host or an isolated user for the co-signer** (MPC share B must not share a process, env file or backup with
  share A). Unblocks Phase 2/3 co-signer deployment. Simplest: a separate Linux user `cosigner` on another small VPS.
  - **(Phase 2)** Prepared: `ops/cosigner/setup.sh` (user, dirs, Node 22, disabled systemd unit, ufw: 8548 only from the
    Guardian IP, 8549 public read-only) and `ops/cosigner/README.md` (§2 bootstrap, §3 code + mTLS certs, §4 keygen, §5 backups).
    Command: `scp ops/cosigner/setup.sh <host>:/tmp/ && ssh <host> 'sudo GUARDIAN_IP=189.72.154.215 bash /tmp/setup.sh'`.
- [ ] **(Phase 2) Production certificates + MPC keygen ceremony on the real hosts** (never on the laptop; the `dev:up` keys are
  throwaway local test keys). Follow `ops/cosigner/README.md` §3 (offline CA → co-signer server cert with SAN = its IP, Guardian
  client cert; record both SHA-256 fingerprints) and §4 (`chainpe-cosigner keygen` on the co-signer host, `chainpe-guardian keygen
  --cosigner wss://<ip>:8550` on the VPS, temporarily open 8550 from the Guardian IP only). Record the **MPC payer address** below.
  Deadline Nov 26 evening. Unblocks: every Prevention-mode payment in Phase 3 (Nov 27).
- [ ] **(Phase 2) Back up both MPC shares encrypted, in different places (T23)** — right after the ceremony, per
  `ops/cosigner/README.md` §5: share B file → one location, its passphrase → another; share A file → a third, its passphrase → a
  fourth. Never both shares (or a share and its passphrase) in one vault/folder. Do the restore test in §5.
- [ ] **(Phase 2) Generate the Phase 2/3 env values** (one key per role; `cast wallet new` or
  `node -e "console.log('0x'+require('crypto').randomBytes(32).toString('hex'))"`; secrets with `openssl rand`):
  - VPS `.env` (Guardian; template `.env.example`): `GUARDIAN_API_TOKEN` (`openssl rand -hex 32`), `GUARDIAN_HSK_WRITER_KEY`,
    `GUARDIAN_PAYMENT_WRITER_KEY` (new key; needs ~0.01 Base Sepolia ETH for `cancelAuthorization` txs), `PAYER_PRIVATE_KEY`
    (local fallback payer), `MPC_SHARE_A_PATH` + `MPC_SHARE_A_PASSPHRASE` (`openssl rand -base64 32`), `COSIGNER_URL`,
    `GUARDIAN_TLS_CERT/KEY/CA`, `COSIGNER_CERT_SHA256`, `PAYMENT_RPC_URLS=84532=https://sepolia.base.org`, `HSK_CHAIN_ID=133`
    (testnet), `GUARDIAN_ALLOW_PUBLIC=yes` **only from Phase 3**, `SELLER_KEY` per seller, `AGENT_KEY`.
  - Co-signer host `.env.cosigner` (template `.env.cosigner.example`): `COSIGNER_MPC_SHARE_B_PASSPHRASE`
    (`openssl rand -base64 32`), `COSIGNER_HSK_RPC_URL` (its own provider — not the Guardian's), optional `COSIGNER_HSK_RPC_URL_2`,
    `COSIGNER_HSK_CHAIN_ID`, `COSIGNER_PAYMENT_RPC_URLS=84532=<an RPC of its own>` (rule 10, ADR-006),
    `COSIGNER_MANDATE_REGISTRY`, TLS paths, `COSIGNER_GUARDIAN_CERT_SHA256`.
  - VPS `.env` also: `REPUTATION_REGISTRY` (from the deployment file; needed for mandates with `minReputation > 0`).
  - Nothing is needed for local Phase 2: `npm run dev:up` generates throwaway values into git-ignored `packages/*/.data/dev/env/`.


## Nov 27

- [ ] **(Phase 2 → 3) Fund the MPC payer address** (from the ceremony) with Circle test USDC on Base Sepolia (and Ethereum
  Sepolia for P1), and `GUARDIAN_PAYMENT_WRITER_KEY` with a little Base Sepolia ETH. The MPC address itself never needs gas.

- [ ] **≈ 15 mainnet HSK → now ≥ 25 HSK, see the Phase 3 item above** (exchange withdrawal on the HSK Chain network, or https://bridge.hashkeychain.net) to the deployer.
  Get it early; withdrawals can be slow. Unblocks the Nov 28 smoke deploy and the Dec 1 mainnet deploy.

## Nov 29

- [ ] **Captcha keys** (Cloudflare Turnstile or hCaptcha) for `/try` → `TURNSTILE_SECRET`.
- [ ] **OKX Developer Portal API key** (P1 OKX signer) → `OKX_API_KEY`, `OKX_SECRET_KEY`, `OKX_PASSPHRASE`.

## Nov 30

- [ ] **≥ 5 Bridged USDC on HSK mainnet** (`0x054ed45810DbBAb8B27668922D110669c9D88D0a`) for the direct rail + sandbox (PRD A10).

## Optional

- [ ] **(Phase 2) `ANTHROPIC_API_KEY`** in `.env` only if you want the LLM planner smoke run: `npm run smoke:llm` (one small paid
  call; model `claude-opus-5-5`, override with `BUYER_LLM_MODEL`). Tests and e2e always use the deterministic offline planner.

## Fill `.env` from `.env.example` (do when each phase needs it)

Copy: `cp .env.example .env` (git-ignored). Phase 1 needs **nothing** — tests and e2e use Hardhat's public test accounts.
Generate fresh keys with Foundry `cast wallet new`, or `node -e "console.log('0x'+require('crypto').randomBytes(32).toString('hex'))"`
(then derive the address with `cast wallet address <key>`). One key per role, never reused:

| Variable | Needed from | How |
|---|---|---|
| `DEPLOYER_PRIVATE_KEY` | Phase 3 (Nov 27) | new key; fund with testnet HSK, later ~15 mainnet HSK. Keep on your machine only |
| `GUARDIAN_HSK_WRITER_KEY` | Phase 2/3 | new key (≠ deployer); ~3 HSK |
| `PAYER_PRIVATE_KEY` | Phase 3 | new key; `local` fallback / single-key rogue demo; small test USDC |
| `AGENT_KEY`, `SANDBOX_AGENT_KEY` | Phase 2 | new keys; small HSK for feedback/dispute txs |
| `SELLER_KR_DATA_KEY`, `SELLER_TRANSLATE_KEY`, `SELLER_SANCTIONS_KEY` | Phase 3 | three new keys (= ERC-8004 agentWallets) |
| `GUARDIAN_API_TOKEN` | Phase 2/3 | `openssl rand -hex 32` (the co-signer channel uses mTLS instead of a token — ADR-005 D3) |
| `GUARDIAN_PAYMENT_WRITER_KEY` | Phase 3 | new key; tiny Base Sepolia ETH (gas for `cancelAuthorization`) |
| `MPC_SHARE_A_PASSPHRASE` / `COSIGNER_MPC_SHARE_B_PASSPHRASE` | Phase 2 | `openssl rand -base64 32` each; store in **different** places; back up both shares encrypted (T23) |
| `SELLER_BASE_URL` | Phase 3 | the public URL Caddy serves the sellers on |
| `TURNSTILE_SECRET` | Nov 29 | captcha dashboard |
| `OKX_*` | Nov 29 | OKX Developer Portal |
| `ANTHROPIC_API_KEY` | Phase 2 | console.anthropic.com |

## Notes / results (fill in)

- HSP `/health` codes, checked 2026-11-24: VPS 189.72.154.215 / 2a02:4780:63:daeb::1 → ipv4 403, ipv6 403 (Cloudflare HTML) · Mac <home IP, redacted> → 403. **Not allowlisted yet.** Do not re-probe; wait for HashKey to confirm. (This Mac's key `samya@local` was added to the VPS root via the Hostinger API on 2026-11-24.)
- VPS inventory summary: …
- HSP-confirmed `merchant_name`: …
- MPC payer address (production ceremony): …
- MPC payer address (Phase 3 **testnet-only** key, generated on the laptop): `0x23c1c6544b8544859fb8615301c1A9b5F55e590B`
- Co-signer host IP / Guardian client-cert fingerprint / co-signer server-cert fingerprint: …
- Telegram answers: …
