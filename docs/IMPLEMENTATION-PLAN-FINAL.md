# ChainPe × HSP: final implementation plan (v3, Nov 30, about 19:45 IST)

**This file supersedes FINAL-PLAN-2026-11-30.md.** It merges:
- the audit ([AUDIT-2026-11-30.md](./AUDIT-2026-11-30.md));
- the ≤ 24 HSK `lean` tier ([ADR-027](./decisions/ADR-027-lean-tier-24-hsk.md));
- the OKX fix plan ([OKX-PLAN-2026-11-30.md](./OKX-PLAN-2026-11-30.md));
- the gaps found in a second check (§1).

**Clock:** all times are **IST**.
- Deadline: **Dec 3, 09:30 IST** (13:00 KST). Our own submit target is **Dec 3, 05:00 IST**.
- Pitch list Dec 4 · Demo Day Dec 5 (Seoul) · winners Dec 6.

**Owners:**
- **YOU** marks owner-only work: money, hosts, logins, accounts, people, recording, approval lines in MANUAL-TASKS.
- **CLAUDE** marks repo work and runs a session may do once the matching approval line exists.

**Rules for the last 60 hours:**
- no contract changes (they are frozen);
- no new features;
- every step has a check and a fallback;
- never call anything mainnet, live or prevention unless it is.

---

## 1. Second check: what else is missing (verified in the code, Nov 30)
Status after the gaps session (branch `gaps-g1-g12`, Nov 30): ✓ done · ⏳ owner = gated on an owner action (docs/MANUAL-TASKS.md, top section) · ✗ not done.

| # | Gap | Evidence | Fix (step) |
|---|---|---|---|
| G1 ⏳ owner | **The stack has never run on the VPS.** Every earlier session ran without the `VPS_DEPLOY` approval, so the first real deploy would happen on mainnet day | PROGRESS.md (VPS_DEPLOY gate never given); ops/vps untested on the host | Deploy the **testnet** stack to the VPS first (D1-1) |
| G2 ⏳ owner | **Topology (b) has never run** across two real hosts. The MPC payer key has only ever been on one machine | ADR-007 D7, ADR-023 D1 | Second host + keygen tonight (D0-A3), one co-signed testnet payment through (b) (D1-1) |
| G3 ⏳ owner | **Eth Sepolia has never had a live HSP payment.** The lean plan's `first-sepolia` gate depends on it | PROGRESS (funder 0 Sepolia funds) | Fund Sepolia tonight; one live testnet payment on Sepolia (D1-1) |
| G4 ✓ code (real run ⏳ owner) | **The OKX real-payment path is not implemented** (it returns early off rehearsal; the checks always use the mock) | `e2e/okx.ts` | OKX-PLAN, steps D0-C6 and D1-1 |
| G5 ✓ | `npm run e2e:okx` is referenced in docs but **doesn't exist** in package.json | grep of the runbooks | D0-C6 |
| G6 ✓ | The **Next.js landing is not hosted anywhere**: the Caddyfile has sellers / guardian / proof / try, but no landing site | ops/vps/caddy/Caddyfile | D0-C5: serve the landing at the proof host's root, with the explorer under it, or give it its own host block |
| G7 ✓ | A **fresh clone's `/proof` is empty**: the snapshot data is git-ignored | `.gitignore` `data/` | D0-C3 |
| G8 ✓ (TODO(Dec 1) left) | Submission text is unfinished: **9 ⟨…⟩ placeholders** in the BUIDL text, 3 in the deck outline, 2 in the judge quickstart. The README status still reads Nov 24 | `docs/submission/*` | D0-C2, D2 |
| G9 ✓ | Landing numbers and `LIVE_RECEIPT` point at the **testnet**. The Caddyfile is all `example.org` | apps/landing/lib/links.ts, Caddyfile | D0-C5, D1-9 |
| G10 ✓ | `.env` keys are reused on mainnet (they have sat in a dev `.env`). Acceptable at about 24 HSK, but contract **ownership must go to a cold wallet** (`MAINNET_OWNER`) | profile.ts, mainnet-day.md | D0-B2 |
| G11 ✓ (keyed RPC ⏳ owner) | The co-signer must read a **keyed** 177 RPC (the public one banned our IP). The code accepts any URL, but ADR-023 D3 said "official RPC only" | cosigner config.ts, ADR-025 O7 | D0-A4: use the keyed RPC as `COSIGNER_HSK_RPC_URL` and the official one as `_2`, and record it in an ADR line |
| G12 ✓ | The LLM planner (Claude) exists but nothing a judge sees uses it | packages/buyer/src/agent/llm.ts | Don't build anything. The **Claude Desktop MCP hire** is the AI beat (D1-8, D2) |
| ✓ | Unlock patch applies cleanly · no secrets in tracked files or in git history · the co-signer's remote keygen exists (WSS) · Caddy has `/try` + sandbox routes | checked | — |

## 2. Budget (fund exactly this; ≤ 24 HSK)
`lean` tier + the OKX run. Every address is derived from `.env`, and each held 0 HSK on 177 on Nov 30.

| Role | Address (HSK mainnet 177) | HSK |
|---|---|---|
| smoke | `0x272f1E7d8D0e65062C72a1D61CaA2bd0B6eAf5C4` | 0.20 |
| deployer | `0xc0110E892fe14c9f71E5F5E3F3416c054f40eDB9` | 7.94 |
| Guardian HSK writer | `0xE488E269fb61eb7F465a9A3c508AE5063DDd2bDF` | 12.88 |
| principal | `0x476410BeD24520F0649530204E9B6f6B9c34bee0` | 2.18 (2.01 without OKX) |
| agent | `0x30CCd3EE7aAcd2723b0C9bd62Af05c5C12699dA1` | 0.77 |
| **Total** | | **23.97** |

Plus these, which are not HSK:
- **≥ 5 USDC.e on 177** to the new mainnet MPC payer;
- on that same payer, **≈ 6 Base Sepolia USDC + ≈ 2 Eth Sepolia USDC**;
- **1.5 Sepolia USDC** on the OKX wallet;
- **Sepolia ETH:** 0.002 (Base) + 0.005 (Eth) on the payment writer `0x5E242a2c57C176648E77eC6013488B2d9453ff54`, plus the
  testnet funder top-ups.

---

## 3. Day 0: tonight, Nov 30 (19:45 → 01:00)

### A. YOU: money and infrastructure (start first; these have the longest lead time)
| # | Step | Check |
|---|---|---|
| A1 | Buy **≈ 24 HSK** on an exchange that withdraws on HashKey Chain. Withdraw to your own wallet, then send **0.20 to the smoke key first**. Send the role amounts from §2 once A7 passes | balances on hsk.blockscout.com |
| A2 | **USDC.e bridge:** a 1 USDC test deposit Ethereum → HSK (docs/reference/phase7/bridged-usdc.md). Bridge ≥ 5 once it lands. It goes to the MPC payer from A3, so hold it until A3 prints the address | the test deposit arrives on 177 |
| A3 | **Second host for the co-signer** (the cheapest VPS, with public IPv4). Add `COSIGNER_HOST: <name> APPROVED` to MANUAL-TASKS. Then `ops/cosigner/README.md` §2–§5 and §8: firewall, offline CA + certificates, **production keygen across the two hosts**, four separate backups. Write down the new MPC payer | the keygen prints the payer; restore test OK |
| A4 | **Keyed HSK 177 RPC** (any provider). In `.env`: `HSK_MAINNET_RPC_URL=<keyed>`. In the co-signer env: `COSIGNER_HSK_RPC_URL=<keyed>`, `COSIGNER_HSK_RPC_URL_2=https://mainnet.hsk.xyz` (G11) | `eth_chainId` = 0xb1 |
| A5 | **Domains:** pick the hosts (`proof.`, `try.`, `sellers.`, `guardian.`) and point their A records at `189.72.154.215` | `dig` resolves |
| A6 | **Turnstile:** a Cloudflare Turnstile site for the `try.` / `proof.` host; keep the site key and secret | — |
| A7 | **Smoke test:** add `MAINNET_SMOKE: APPROVED`, then `npm run mainnet:smoke`. This proves deploy + verify on 177 before Dec 1 | `docs/evidence/mainnet-smoke.md` exists |
| A8 | **Sepolia funds** (faucets, by hand): 0.05 Sepolia ETH + 10 Sepolia USDC to the testnet funder `0xC58D4bd2505fCeA07419ccde1E2C9d83BD607b45`; 0.1 HSK testnet from faucet.hsk.xyz | `npm run preflight` → `sepoliaE2e` GO |
| A9 | **OKX** (OKX-PLAN step 1): install `onchainos`, `onchainos wallet login` on this Mac, put the 4 `OKX_*` lines in `.env`, send 1.5 Sepolia USDC to the OKX wallet | `onchainos --version` noted |

**Decision at 01:00:** if A3 isn't done by then, choose fallback (c) on purpose: put `CHAINPE_SIGNER=local` in `.env` and
tell Claude, who rewrites the pitch to "detected, not prevented". Don't let it slip silently.

### B. YOU: approval lines, accounts, people (30 min)
| # | Step |
|---|---|
| B1 | In MANUAL-TASKS: `VPS_DEPLOY: APPROVED` (needed for D1-1). The VPS hosts other projects, so the session inventories first and touches nothing existing |
| B2 | `MAINNET_OWNER: 0x<cold wallet>` (G10) |
| B3 | Message 3–4 builders with docs/runbooks/outside-seller.md, aiming for **1–2 outside sellers** on Dec 1 ~11:30. Ask the organisers in Telegram about A9 (`merchant_name=ChainPe` for outside sellers) and whether a remote pitch may play a video |
| B4 | Decide **who presents in Seoul on Dec 5**. Register / update the **DoraHacks BUIDL**. Create the **X account** and post once (a testnet Card screenshot) |

### C. CLAUDE: repo work in this session (about 5 h; runs while you do A and B)
| # | Step | Check |
|---|---|---|
| C1 | Merge `phase7-open-items` + this branch (audit, lean tier, plans) into `main`. You push `main` + the tag `contracts-frozen-2026-11-30` | `git log main` |
| C2 | **README rewrite** (G8): one-liner → a "Live links" block (filled on Dec 1) → the 60-second judge path → the four questions → a one-diagram architecture → honest scope (+ the DKLs licence line) → developers (an MCP config snippet + the seller command) → the doc index last | renders on GitHub |
| C3 | **Fresh clone shows data** (G7): track `apps/web/public/data/testnet/` (a `.gitignore` exception); after Dec 1, `mainnet/` too | `/proof` on a clean checkout shows 33 receipts |
| C4 | **Explorer branding** = the landing's logo, accent and font; nav "Try it · Proof · Attacks · Agents" (CSS + header only; every `data-testid` kept) | Playwright + axe green |
| C5 | **Hosting config** (G6, G9): Caddy serves the landing at `https://<proof host>/` and the explorer at `/app/`, or the landing gets its own host block. `NEXT_PUBLIC_APP_URL` and `VITE_SANDBOX_API_URL` come from one `ops/vps/hosts.env`; the Caddyfile is templated from it | `caddy validate` |
| C6 | **OKX code** (G4, G5; OKX-PLAN step 2): the `npm run e2e:okx` script; a `--sign-only` probe against the real CLI that records the output shape; a confirmation wait (≤ 4 min, then fail closed); the real payment path (second Guardian, drain gate, mandate with payer = OKX, one live hire on Eth Sepolia, rogue VIOLATION); the lean tier `hsp-base-sanctions` 2 → 1 and the principal floor 2.18 | unit tests; `--sign-only` passes once A9 is done |
| C7 | **Submission drafts** (G8): fill every ⟨…⟩ that doesn't depend on mainnet. Write the 6-slide deck text (one acronym per slide at most) and the 3-minute video script with the **MCP beat** and the honest-scope line | no ⟨…⟩ left except the live links / counts |
| C8 | `npm run regress` (≈ 17 min) + `freeze:check --onchain` | 8 stages green; 8 contracts, 7/7 |

### T-1 gate check (01:00, against the mainnet-day.md table)
- tag ✓ · freeze ✓ · `MAINNET_DEPLOY` + `MAINNET_OWNER` lines;
- topology (b) or (c) decided;
- smoke ✓;
- HSK on the roles;
- USDC.e arrived or explicitly given up;
- keyed RPC ✓;
- `export EVIDENCE_TIER=lean`.

Add `MAINNET_DEPLOY: APPROVED` only when every row is true. Then sleep.

---

## 4. Day 1: Dec 1, testnet dress rehearsal on the real hosts, then mainnet
| IST | # | Step | Owner | Done when / fallback |
|---|---|---|---|---|
| 07:00 | D1-1 | **Dress rehearsal on testnet, on the real hosts** (G1–G4): deploy the testnet stack to the VPS (`ops/vps/README.md` §7) with the co-signer on host 2 (b). Then: one co-signed live HSP payment on **Base Sepolia**, one on **Eth Sepolia**, and `OKX_MODE=cli npm run e2e:okx -- --network testnet` from the Mac with the tunnel. Publish the testnet `/proof` + `/try` + landing on the real domains | CLAUDE + YOU | All green → go. VPS deploy broken → services on the Mac with the HSP tunnel, static site on any static host. (b) broken → (c). Sepolia broken → lean without `first-sepolia` / `hsp-sepolia-translate` (one network; say so). OKX broken → "okx (mock)" |
| 08:30 | D1-2 | Unlock (`git switch -c phase7-mainnet`, apply `ops/phase7/mainnet-unlock.patch`, tests, commit) | YOU | guard tests green |
| 09:00 | D1-3 | `mainnet:smoke --measure-only` → `CHAINPE_NETWORK=mainnet EVIDENCE_TIER=lean npm run preflight` → `evidence:batch -- --budget --tier lean` | CLAUDE | every role GO, base fee ≤ 1000 gwei |
| 09:30 | D1-4 | **Deploy + verify** (≈ 6.1 HSK) → `freeze:check --onchain mainnet` → commit `hsk-mainnet.json` | CLAUDE | verified on hsk.blockscout.com |
| 10:30 | D1-5 | Register the 3 sellers (`SELLER_BASE_URL=https://sellers.<domain>`) → `register:external -- --serve` (outside sellers bind within 5 min) → sandbox mandate → stack up on the VPS in (b) | CLAUDE + outside builders | agentWallets match; "co-signer remote: <host>" |
| 11:30 | D1-6 | Gate units `first-direct`, `first-hsp`, `first-sepolia` → cron → local `/proof` Cards 5/5 | CLAUDE | labels correct; stop + ADR on any mismatch |
| 12:00 | D1-7 | **Fresh LiveGuard counter** on the VPS → `evidence:batch --tier lean` (session 1 = the 9–10 live HSP) | CLAUDE | report: every lean requirement met, no halts |
| 15:00 | D1-8 | **MCP hire** in Claude Desktop on mainnet (keep the receipt hash for the video) | YOU + CLAUDE | Card on `/proof` |
| 15:30 | D1-9 | `ledger:cron` → `verify-export --latest` → `--reconcile` → `web:build --network mainnet` → `landing:refresh -- --network mainnet` → `landing:build` → publish (hosts from `ops/vps/hosts.env`, ADR-029; runbook 13:30) | CLAUDE | public `/proof` 5/5 with the VPS stopped |
| 16:30 | D1-10 | Move the counter aside (session 2) → **3 public `/try` runs** from a clean browser (`npm run clean-browser` against the public URL) | YOU + CLAUDE | 3 Cards verified |
| 18:00 | D1-11 | **OKX on mainnet** (60-minute box): pause `/try`, drain, run `CHAINPE_NETWORK=mainnet OKX_MODE=cli npm run e2e:okx -- --network mainnet` from the Mac, unpause | YOU + CLAUDE | okx Card + rogue VIOLATION; else "okx (mock)" |
| 20:00 | D1-12 | README "Live links" + BUIDL counts + honest scope with **real numbers**. X post with the first mainnet Card | CLAUDE drafts, YOU post | — |
| 21:00 | D1-13 | **Freeze everything.** Commit `hsk-mainnet.json`, the mainnet snapshot and the evidence. Make the **repo public** after a last secret scan | YOU | public repo opens logged-out |

**During the day:**
- HSP QA down or a Cloudflare latch: stop HSP for the day. The last start for live HSP is Dec 2, 06:30 IST.
- A batch halt: read the reason, fix it, re-run the same command (finished units are skipped).
- No outside seller by 14:00: drop the claim and show the self-test seller, labelled.

## 5. Day 2: Dec 2, the story (no on-chain work after 06:30 IST)
| IST | Step | Owner |
|---|---|---|
| 08:00 | Final video script + shot list (mainnet links only; the MCP beat; the outside seller; the OKX Card if it went live; one honest-scope line) | CLAUDE |
| 09:00 | **The 6-slide deck**: four questions → what HSP lacks → one architecture diagram → demo → proof numbers + honest scope → roadmap (TEE / independent co-signer, HSK-native HSP, AP2 SD-JWT, KRW/HKD once licensed, the DKLs licence path) | CLAUDE drafts, YOU review |
| 10:00–13:00 | **Record the 3-minute video.** Also record a separate `/try` run and the MCP hire as on-stage backups | YOU |
| 14:00 | Edit; cut the 60-s teaser if time allows; upload (unlisted is fine) | YOU |
| 15:00 | **Q&A drill**, 15-second answers each: "you run both services", "nothing real moved on HSK?", "why Sepolia", "non-commercial licence", "is it AP2", "Sybil-proof?", "why OKX is detection only" | YOU (Claude quizzes) |
| 16:00 | BUIDL page complete (video, links, numbers); README final | CLAUDE + YOU |
| 18:00 | **Dry-run the submission:** open every link logged-out, on a phone and in a clean browser | YOU |
| 20:00 | Final `npm run regress` on `main`, commit, push | CLAUDE / YOU |

## 6. Day 3 → Demo Day
- **Dec 3, 05:00 IST: submit on DoraHacks.** Then post on X with the video and the `/try` link.
- **Dec 3–6:**
  - Keep the VPS, the co-signer host and the sandbox running.
  - Watch the sandbox mandate (≤ 1 USDC) and the Guardian writer's HSK. Pause with the `PAUSED` file if needed.
  - Session 2 has about 7 live HSP slots left for judges.
- **Dec 5:** live demo = the **recorded run + a pre-made Card link first**; a live `/try` press is the bonus.

## 7. Final "done" checklist
- [ ] Contracts deployed on 177, verified, owned by the cold wallet; addresses in the README
- [ ] Lean evidence met: about 10 live HSP (2 networks), 8 direct, 2 reviews per seller, approval ×2, cancel, dispute, A1–A5, refusals, rogue
- [ ] ≥ 1 outside seller hired, or the claim removed
- [ ] OKX: a real Card, or labelled "okx (mock)" everywhere
- [ ] Public landing + `/proof` (verifies with the VPS down) + `/try` (3 clean-browser runs) on real domains
- [ ] An MCP hire in the video and on `/proof`
- [ ] README current; honest scope matches reality (signer mode, networks, outside sellers, OKX, licence); repo public
- [ ] Video, deck, BUIDL, X post; presenter / remote slot confirmed

**Cut (decided):** the Console / Developers pages, PDF statements, the `target` tier, npm publishing, the LLM planner in
`/try`, and any new attacks or features.
