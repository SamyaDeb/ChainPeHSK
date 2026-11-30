# Final plan: fix, ship, submit (Nov 30 → Dec 3)

> **Superseded by [IMPLEMENTATION-PLAN-FINAL.md](./IMPLEMENTATION-PLAN-FINAL.md) (v3, Nov 30 evening).** Kept for history.

This plan follows [AUDIT-2026-11-30.md](./AUDIT-2026-11-30.md).
- **Deadline:** Dec 3, 13:00 KST = **09:30 IST** (04:00 UTC). Our own target is to submit by **Dec 3, 05:00 IST**.
- **Times below are IST.**
- **Owners:**
  - **YOU** marks owner-only work: money, hosts, keys, accounts, people, recording.
  - **CLAUDE** marks repo work a session can do.
- **Rule for the next 60 hours:** no new features. Every task below either fixes an audit finding, ships a P1 item that
  is already built, or gets the entry in front of the judges.

---

## Part 1 — What to fix (from the roast) and how

| # | Finding | Fix | Owner | When |
|---|---|---|---|---|
| R1 | Judges can see nothing: no URL, no video, no mainnet | Mainnet deploy (Part 3, Dec 1) · public `/proof` + `/try` + landing · 3-min video + deck (Dec 2) | YOU + CLAUDE | Dec 1–2 |
| R2 | Prevention mode isn't real anywhere visible (both shares on one machine) | A second host for the co-signer, topology (b). Fallback (c) only as a conscious decision **with the pitch rewritten** | YOU | **today** |
| R3 | Live HSP is thin (3 payments, 1 network) | Fresh LiveGuard counter. Session 1: 10 on Base Sepolia. Session 2: 10 on Eth Sepolia (needs Sepolia funds) | YOU funds, CLAUDE runs | Dec 1 |
| R4 | The live demo has about 7 ways to fail | Default demo = **a recorded run + a pre-completed Card link**; live `/try` is the bonus. A "sandbox offline" state already exists. Keep a backup video file on the laptop and a USB stick | CLAUDE + YOU | Dec 2 |
| R5 | No real money moves on mainnet without USDC.e | Start the bridge **today** with a test deposit. If it hasn't landed by Dec 1 12:00, say so in honest scope: "mainnet holds identity, reservations and receipts; value moves on HSP QA" | YOU | today |
| R6 | The "agent" is thin | Make the **Claude Desktop MCP hire** a 20-second beat in the video and the pitch ("I ask Claude… it hires 2 agents under my mandate"). Put a copy-paste MCP config in the README | CLAUDE (README) + YOU (record) | Dec 1–2 |
| R7 | Acronym soup; README stale (Nov 24) | Rewrite the README top: one-liner → **Live links** → 60-second judge path → the four questions → architecture diagram → honest scope. Move "read in this order" to the bottom | CLAUDE | today |
| R8 | Self-dealing, 0 outside sellers | Recruit 2 builders today (friends or Seoul teams), runbook `outside-seller.md`. Ask the organisers A9 in Telegram | YOU | today → Dec 1 |
| R9a | A fresh clone's `/proof` is empty (snapshot git-ignored) | Track `apps/web/public/data/testnet/` (a `.gitignore` exception) and later the mainnet snapshot. Or make the explorer point to the hosted data | CLAUDE | today |
| R9b | Landing and explorer look like two products | Explorer gets the landing's logo, accent colour, font and nav ("Try it · Proof · Attacks · Agents"). CSS only, keeping every `data-testid` | CLAUDE | today |
| R10 | DKLs non-commercial licence | One honest-scope line + a roadmap line ("commercial licence or an Apache-licensed threshold-ECDSA library"). Email Silence Labs for the record | CLAUDE (text) + YOU (email) | today |
| R11 | You are the critical path | Do every YOU item in Part 3 Day 0 before anything else. Write each gate line in MANUAL-TASKS the moment it's true | YOU | today |

---

## Part 2 — P1 items: ship or cut

| P1 | State | Decision | What "shipped" means | Time box |
|---|---|---|---|---|
| **P1-2 Open registry / outside sellers** | Code ✅, 0 outside sellers | **SHIP.** It's your two-sided proof | ≥ 1 (target 2) outside seller registered on **177** and hired once; shown on `/proof` and in the video | Recruit today; bind Dec 1 10:00 |
| **P1-3 Claude Desktop MCP** | ✅ works (4 tools, confirm + quote binding) | **SHIP as a demo beat** | A video segment + a README config snippet + one mainnet receipt made through MCP. Skip publishing to npm | 1 h (Dec 1 evening) |
| **P1-4 A2A agent card** | ✅ | **SHIP as is** | Each mainnet seller serves `/.well-known/agent-card.json` on the public host; one line in the deck and the BUIDL text | 10 min check |
| **P1-5 Teaser + 6-slide deck** | outline only | **SHIP the deck; the teaser only if time allows** | The deck (6 slides) and the 3-min demo video are mandatory. The 60-s teaser is a cut of the demo video | Dec 2 |
| **P1-1 OKX Agentic Wallet** | mock only. **The real-payment path is not implemented** (`e2e/okx.ts` returns early off rehearsal) | **FIX, then ship (time-boxed).** Full plan: [OKX-PLAN-2026-11-30.md](./OKX-PLAN-2026-11-30.md) | One real OKX-signed live HSP payment on Eth Sepolia, anchored on HSK mainnet, + 1 rogue VIOLATION; labelled "okx · detection only". No-go after the Dec 1 testnet rehearsal → keep "okx (mock)" | You: login + 1.5 Sepolia USDC today. Claude: 2–3 h code today. Mainnet run: 60 min, Dec 1 ~18:00 IST |

**Cut, decided (don't revisit):**
- the Console and Developers pages (docs/frontend.md §3.3–3.4);
- PDF statements;
- the `target` evidence tier;
- new attacks or features;
- publishing to npm.

---

## Part 3 — Step by step

### Day 0 — today, Nov 30: unblock everything with lead time
Start money and hosts **first**: they take hours to arrive.

**Block A — money and infrastructure (YOU, start now, in parallel)**
1. **HSK for mainnet: 23.80 HSK in all** (the `lean` tier, ADR-027: every evidence category, less volume).
   - Buy on an exchange that withdraws HSK on HashKey Chain.
   - Send it per the **funding sheet at the top of MANUAL-TASKS** (5 addresses, smoke key first).
2. **USDC.e on HSK (≥ 5):** follow docs/reference/phase7/bridged-usdc.md.
   - First send a **1 USDC test deposit** Ethereum → HSK. When it arrives, bridge the rest.
   - It goes to the payer your topology uses: under (b), the NEW mainnet MPC payer from step 5 (so the full amount
     waits for step 5); under (c), the local payer.
3. **Second host for the co-signer:** rent the cheapest VPS from any provider, Ubuntu, with a public IPv4.
   - Add `COSIGNER_HOST: <name> APPROVED` to MANUAL-TASKS.
   - **Decision gate (tonight 23:00):** if the host isn't up by then, choose (c), put `CHAINPE_SIGNER=local` in `.env`,
     and tell Claude so the pitch gets rewritten.
4. **Keyed HSK mainnet RPC** from any provider that serves chain 177. It goes in `.env` as `HSK_MAINNET_RPC_URL`;
   `mainnet.hsk.xyz` stays as the fallback.
5. **Co-signer setup (b):** `ops/cosigner/README.md` §2–§5 and §8:
   - certificates from an offline CA;
   - **production keygen on the two real hosts**;
   - four separate backups;
   - write down the new MPC payer address.

   Then send the USDC.e (step 2) to that payer.
6. **Sepolia funds** for the second HSP network and OKX: 0.05 Sepolia ETH (any faucet) + 10 USDC from
   faucet.circle.com → funder `0xC58D4bd2505fCeA07419ccde1E2C9d83BD607b45`. Also top up the testnet funder with 0.1 HSK
   from faucet.hsk.xyz.
7. **Turnstile:** Cloudflare → Turnstile → a site for your `/try` host. Keep the site key and secret for the sandbox env.
8. **Domains:** choose 3 hostnames (landing, `proof` / explorer, `try` / sandbox API, plus `sellers.`) and point the
   DNS at the VPS `189.72.154.215`.

**Block B — smoke test and gates (YOU, then CLAUDE)**

9. Add `MAINNET_SMOKE: APPROVED` to MANUAL-TASKS, send 0.2 HSK to `0x272f1E7d8D0e65062C72a1D61CaA2bd0B6eAf5C4`, then
   run `npm run mainnet:smoke`. This proves deploy and verify work on 177 **before** Dec 1.
10. Add `MAINNET_OWNER: 0x<cold wallet>` to MANUAL-TASKS.
11. Add `VPS_DEPLOY: APPROVED` (or follow `ops/vps/README.md` §7 yourself).

**Block C — people (YOU, 30 min)**

12. Send `docs/runbooks/outside-seller.md` to 3–4 builders, aiming for 2 who say yes. Ask the organisers A9 (outside
    sellers' HSP orders under `merchant_name=ChainPe`) in Telegram.
13. Decide who presents in Seoul on Dec 5. If it's remote, ask in Telegram whether a recorded video may be played.
14. Register the DoraHacks BUIDL (draft text in `docs/submission/buidl-description.md`). Create the X account, then
    write a first post with a screenshot of a testnet Card.

**Block D — repo fixes (CLAUDE, this session, about 3 h)**

15. Merge `phase7-open-items` → `main`; push the tag `contracts-frozen-2026-11-30`. **YOU** make the repo public just
    before submitting, or now.
16. R7: README rewrite (structure in Part 1).
17. R9a: track the testnet snapshot data so a fresh clone's `/proof` isn't empty.
18. R9b: align the explorer's branding with the landing (CSS only; keep the `data-testid`s; axe stays green).
19. R6 + R10: MCP config snippet in the README; licence line in honest scope and on the landing roadmap.
20. Run `npm run regress` (about 17 min) and `freeze:check --onchain`. Both must be green before tomorrow.

**T-1 gate check (tonight, 23:00) against the mainnet-day.md "T-1" table:**
- tag present;
- freeze OK;
- `MAINNET_DEPLOY` / `MAINNET_OWNER` lines;
- topology (b) or (c) decided;
- HSK on the roles;
- USDC.e arrived, or explicitly given up;
- smoke done;
- tunnel or VPS egress OK.

Add `MAINNET_DEPLOY: APPROVED` only when every row is true.

---

### Day 1 — Dec 1: mainnet day (follow `docs/runbooks/mainnet-day.md` exactly; no UI work)
| IST | Step | Owner | Done when |
|---|---|---|---|
| 08:00 | Unlock: `git switch -c phase7-mainnet`, apply `ops/phase7/mainnet-unlock.patch`, build + guard tests, commit | YOU | tests green |
| 08:30 | `mainnet:smoke --measure-only` → `CHAINPE_NETWORK=mainnet npm run preflight` → `evidence:batch --budget` | CLAUDE | every role GO |
| 09:00 | Deploy + verify (≈ 6.1 HSK, 10 txs) → `freeze:check --onchain mainnet` | CLAUDE | verified on hsk.blockscout.com; `hsk-mainnet.json` committed |
| 10:00 | Register the 3 sellers + `register:external --serve` → **outside sellers re-sign for 177 and bind** | CLAUDE + outside builders | agentWallets match |
| 10:30 | Sandbox mandate → `testnet:up` in topology (b) → co-signer health from its own host | CLAUDE + YOU (hosts) | "co-signer remote: <host>" |
| 11:00 | Gate units: first-direct, first-hsp, first-sepolia → cron → local `/proof` Card 5/5 | CLAUDE | labels correct |
| 11:30 | **Fresh LiveGuard counter** (move `.data/hsp-live-payments.json` aside), then `evidence:batch --tier minimum` | CLAUDE | batch report, no halts |
| 13:00 | HSP live session 1 (≤ 10, Base Sepolia); session 2 (≤ 10, Eth Sepolia) if funded | CLAUDE | ≥ 10 live, target 20 |
| 14:00 | Hire each outside seller once on mainnet (P1-2) | CLAUDE | outside-seller counter ≥ 1 |
| 14:30 | `ledger:cron` → `verify-export --latest` → `evidence:batch --reconcile` | CLAUDE | every row 5/5 |
| 15:00 | Publish: `web:build --network mainnet` with `VITE_SANDBOX_API_URL`; rsync to the VPS; landing build with `NEXT_PUBLIC_APP_URL`; update the landing numbers + `LIVE_RECEIPT` to mainnet | CLAUDE (YOU if no VPS gate) | public URLs load |
| 16:00 | `npm run clean-browser` against the **public** URL; **3 `/try` judge runs** from a clean browser on the public site; stop the VPS and confirm `/proof` still verifies | CLAUDE + YOU | 3 Cards verified |
| 17:00 | P1-3: one real MCP hire in Claude Desktop on mainnet (keep the receipt hash for the video) | YOU + CLAUDE | receipt on `/proof` |
| 18:00 | P1-1 OKX, **60 min time box** (only if everything above is green) | YOU (login) + CLAUDE | one OKX payment, or "mock" stays |
| 20:00 | Update BUIDL text, README "Live links", honest scope with **real numbers**; post on X with the first mainnet Card | CLAUDE drafts, YOU post | — |
| 21:00 | **Freeze everything.** Commit the deployment + snapshots. No more on-chain work except fixes | YOU | committed |

**Fallbacks during Dec 1:**
- HSP QA down or the Cloudflare latch trips: stop HSP for the day. The mock rows stay labelled; the last start for
  live HSP is Dec 2 10:00 KST (06:30 IST).
- USDC.e missing: the direct rail is skipped. Say so in honest scope.
- A batch halt: read the reason, fix it, re-run the same command. Finished units are skipped.
- No outside seller by 14:00: drop the claim. Show the self-test seller labelled "self-test".

---

### Day 2 — Dec 2: the story (nothing on chain except a last HSP top-up before 06:30 IST)
| IST | Step | Owner |
|---|---|---|
| 08:00 | Final demo script (DEMO-AND-SUBMISSION §2), updated: + the MCP beat (2:15–2:35), + the outside seller. Every link a mainnet link | CLAUDE |
| 09:00 | **Deck, 6 slides**: four questions → what HSP lacks → one architecture diagram → demo → proof numbers + honest scope → roadmap. Max 1 acronym per slide | CLAUDE drafts, YOU review |
| 10:00–13:00 | **Record the 3-min video** (1080p, large font, explorer tabs visible). Record the `/try` run and the MCP hire separately as backups | YOU |
| 14:00 | Edit; cut the 60-s teaser from the same footage (optional) | YOU |
| 15:00 | Q&A rehearsal: 15-second answers to "you run both services", "nothing real moved", "why Sepolia", "non-commercial licence", "is it AP2", "Sybil-proof?" | YOU (Claude can quiz you) |
| 16:00 | Fill every ⟨…⟩ in `buidl-description.md`; upload the video to YouTube (unlisted is fine); README links | CLAUDE + YOU |
| 18:00 | **Dry-run submission:** open every link from a phone and a clean browser; check the repo is public | YOU |
| 20:00 | Final `npm run regress` on `main`; commit; push | CLAUDE / YOU |

---

### Day 3 — Dec 3: submit
- **05:00 IST:** submit on DoraHacks (the deadline is 09:30 IST; keep the buffer).
- After submitting: post on X with the video and `/try` link, tagging @HashKeyHSK.
- Keep the VPS, the co-signer host and the sandbox running through Dec 6 (pitch list Dec 4, Demo Day Dec 5, winners
  Dec 6). Watch the sandbox budget, and pause with the `PAUSED` file if needed.

---

## Part 4 — Definition of done (check before you submit)
- [ ] Mainnet contracts deployed, verified on hsk.blockscout.com, addresses in the README
- [ ] ≥ 10 live HSP payments anchored on 177 (target 20, 2 networks); ≥ 10 direct HSK payments if USDC.e arrived
- [ ] A1–A5 + rogue + co-signer refusals run on 177 (refusals only under (b))
- [ ] ≥ 1 outside seller hired, or the claim removed
- [ ] Public `/proof` verifies with the VPS down; public `/try` works; 3 clean-browser judge runs
- [ ] An MCP hire on `/proof` and in the video
- [ ] README current, honest-scope box matches reality (signer mode, HSP networks, outside sellers, licence)
- [ ] Repo public · BUIDL complete · video · deck · X post
- [ ] Presenter confirmed for Dec 5 (or the remote slot booked)
