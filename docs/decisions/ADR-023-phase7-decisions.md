# ADR-023 — Phase 7 decisions D1–D5 (co-signer topology, evidence batch, 177 reads, HSP mid-day, hosting)

- **Status:** accepted (2026-11-25)
- **Process (AUTONOMOUS-PHASE-7 §4):** one research subagent (fact sheet: `docs/reference/phase7/decision-facts.md`), two
  advocates in parallel (A: boring / reversible; B: strongest story) plus one rebuttal round each
  (`docs/reference/phase7/debate.md`), then one independent judge without the lead's leaning. The lead implemented the
  verdicts, with one partial override (D2-ii, below). No subagent edited a file, touched a host or sent a transaction.

## D1 — mainnet co-signer topology
**Verdict:** **(b)** is the primary: Guardian, sellers, sandbox, web and cron on the VPS `189.72.154.215`, the co-signer
(share B) on a **second host** the owner approves. The fallback is **(c)**, `CHAINPE_SIGNER=local`, labelled **detection
only** everywhere, with the pitch adjusted per ROADMAP §3 ("detected, not prevented") and the refusal item dropped.
**(a) is rejected at every point.**

| Gate | Deadline | What |
|---|---|---|
| Owner inputs | **Nov 29 23:59** | a `COSIGNER_HOST: <name> APPROVED` line + that host provisioned; and either `VPS_DEPLOY: APPROVED` or the owner runs the `ops/vps` steps himself (ops/vps/README §7 allows it) |
| Technical | **Nov 30 23:59** | the A4 fork rehearsal of (b) green (non-loopback mTLS co-signer); production keygen on the two real hosts (co-signer `keygen --port 8550`, Guardian `keygen --cosigner wss://<ip>:8550`) with separate backups; one co-signed testnet payment through (b) |
| Otherwise | Dec 1 08:00 | (c), labelled |

Reasons:
- `packages/guardian/src/config.ts` refuses a loopback co-signer on 177.
- `ops/cosigner/setup.sh` already pins `GUARDIAN_IP=189.72.154.215`.
- The VPS is "the only machine that talks to HSP", which gives one egress to allowlist, and judges can reach `/try` there.
- (a) generates the mainnet share A on a laptop, which `ops/cosigner/README.md` forbids. A time box cannot undo a keygen.
- (a) also pins a dynamic home IP in ufw, and lid-close sleep beats `caffeinate`.

What both advocates missed:
- `VPS_DEPLOY` is not a hard gate.
- The VPS also has **IPv6** `2a02:4780:63:daeb::1`. The allowlist line must cover it, or `HSP_IP_FAMILY=4` must be set (B18).

## D2 — the evidence batch (`npm run evidence:batch`, `ops/phase7/evidence-plan.json`)

**(i) HSP-mock rows on mainnet.** While HSP is mock, run exactly **2** labelled "HSP mock" rows, one per network (Base
Sepolia and Eth Sepolia). They are the gate units that §3B.5 requires ("per rail and per network") and are **never
counted**. They are not the full 20.
- The direct rail goes through the same co-signer path, so mock rows add no Prevention evidence.
- DEMO says nothing from the mock appears in the judged material.
- ROADMAP §4's "≥ 20 HSP QA payments" is reported as **not met: HSP QA access pending**.
- Implemented as `--hsp-mock smoke`, the default under `CHAINPE_NETWORK=mainnet`. `--hsp-mock all` runs the whole HSP
  block (the default on rehearsal and testnet). `none` runs no HSP units.
- *Exception:* if the owner cannot get ≥ 5 Bridged USDC by Dec 1, the direct rail is skipped and the mock HSP rail is the
  only mainnet reserve → co-sign → anchor path. Then run `--hsp-mock all` (labelled, still never counted).

**(ii) Order.**
1. Deploy, sellers and identities, the sandbox mandate (mainnet-day.md).
2. Gate units: 1 direct payment and 1 HSP-rail payment per network, each verified 5/5 in the browser.
3. The 3 co-signer refusals, A1–A5 and the rogue run. They are cheap, need no HSP, and the rogue VIOLATION is
   attributable by its single-key payer.
4. The direct rail carrying all 3 sellers: 11 payments with the 9 reviews, one above the approval threshold (signed with
   the principal key, the mandate page's flow) and one disputed.
5. The HSP block, only if live or `--hsp-mock all`.
6. `/try`.
7. Cron, then `verify-export --latest`.

**Partial override — cancel/release.** The judge put "one cancel/release" into the bulk direct payments. The direct rail
has no 30043 path (it is an HSP error), so there is no honest direct-rail cancel to make. The plan keeps:
- the **HSP 30043 cancel** in the HSP block. It is skipped when HSP is live, because it needs the mock's fault injection.
- the refusal script's **on-chain release of a never-signed reservation** (AMOUNT case) as the mainnet release evidence.
  It is counted separately as `releases` and **never** reported as an HSP cancel. `requirementGaps` says exactly that.

To support the direct rail for all 3 sellers, `testnet:up` now also starts `kr-market-data-direct` and
`sanctions-screen-direct` (same agentIds, same agentWallets). `CHAINPE_EXTRA_DIRECT=off` disables them.

**(iii) Tiers** (`EVIDENCE_TIER`, default `minimum`):
- **minimum:** every §4 item that can honestly exist. That is 11 direct payments, ≥ 3 reviews per seller, 1 dispute, the
  approval, A1–A5, 3 refusals, rogue and 3 `/try` runs, plus the HSP block when live (21 units, or 20 plus the fallback
  when no outside seller is bound).
- **target:** minimum + budget for 20 judge `/try` runs + a reserved 20-payment live-HSP segment (budget only).
- **reduced:** **reported as below ROADMAP §4.** It keeps deploy, sellers, A1–A5, refusals, rogue, 6 direct payments,
  ≥ 1 review per seller, 1 dispute, the approval and 3 `/try` runs. It drops 5 direct payments, 6 reviews, the cancel,
  the `/try` headroom and the live reserve.

**(iv) Mandate reuse.** Yes, with one mandate per plan mandate, budgeted tightly. It saves about 0.17 HSK plus feedback
gas per purchase compared with `e2e:mainnet`. It is proven on the rehearsal and on testnet before Part B, and A4 runs it
on the fork.

## D3 — HSK mainnet (177) reads
**Verdict, in order:**
1. **The env-name drift.** On mainnet only `HSK_MAINNET_RPC_FALLBACK_URL` counts. A testnet `HSK_RPC_FALLBACK_URL` can
   never become a 177 RPC (tested: `scripts/test/profile-network.test.ts`).
2. **Pacing on mainnet.** `GUARDIAN_SWEEP_MS` goes to 30 s and the live HSP poll to 30 s. The local mock's poll stays at
   2 s. The alarm goes to 5 s.
3. **`https://hashkey.drpc.org` as the failover** for the Guardian, the scripts and `/proof`, always as the second entry.
   Checked 2026-11-25: `eth_chainId` = 177 and the same block hash as the official RPC at block 0x1d2a000. **The
   co-signer stays on the official `https://mainnet.hsk.xyz` alone**: it is the security boundary, and a lying
   third-party RPC could fake a reservation for it. The judge noted that being listed on DefiLlama's chainlist is not an
   endorsement by HashKey.
   **Amended by ADR-028 (2026-11-30):** the co-signer now reads a **keyed** 177 RPC as `COSIGNER_HSK_RPC_URL` and the
   official RPC as `COSIGNER_HSK_RPC_URL_2`, which every reservation read is cross-checked against. The reason is
   ADR-025 O7: the public RPC rate-limited and banned our IP.
4. **The caching read proxy** is built only if the A4 services rehearsal still shows 429s (see ADR-021).

## D4 — HSP goes live mid-day
**Verdict:** allowed only when **all** of these hold:
- `ALLOWLIST: CONFIRMED` covers every egress IP family;
- the Cloudflare latch is clear;
- the switch happens at a batch step boundary after a drain (`testnet:up` refuses a switch with payments in flight).

How the live segment runs, as its own step:
1. 1 live payment, verified 5/5.
2. **Session 1:** ≤ 10 payments on Base Sepolia, covering the approval, cancel and outside-seller variants.
3. **The owner** moves the LiveGuard counter file aside.
4. **Session 2:** ≤ 10 payments on Eth Sepolia.

All of it runs on the VPS, and `/try` stays on the direct rail. Any latch stops HSP for the day, with no retry. The last
start time is **Dec 2 10:00 KST**. In the batch, `--only` / the journal let the HSP block run as a later, separate
invocation without redoing anything.

## D5 — hosting without `VPS_DEPLOY`
**Verdict:** the owner runs the `ops/vps` §7 steps himself, either a static `/proof` behind Caddy on the VPS or a static
host he names and uploads `apps/web/dist/` to. `/proof` verifies from public RPCs either way.
- A **live `/try`** needs the sandbox on the VPS with real Turnstile keys, `TURNSTILE_HOSTNAME` and `SANDBOX_WEB_ORIGIN`.
  The Caddyfile gains a `/try` API route (A6).
- Without a live sandbox, `/try` is the recorded replay, labelled, and **never counted**.
- The ≥ 3 counted `/try` runs are real clean-browser mainnet runs against the **public** URL (Part B step 7). The batch's
  API `/try` units are evidence of the backend, not of the clean-browser requirement.
- A presenter-machine Hire happens only over screen share, never on a judge-reachable home endpoint.

## How to reverse
- D1: point `COSIGNER_REMOTE_URL` at another host, or set `CHAINPE_SIGNER=local`.
- D2: edit `ops/phase7/evidence-plan.json` (it is data) or pass `--hsp-mock all`.
- D3: set `HSK_MAINNET_RPC_FALLBACK_URL`. Pacing is env-overridable (`GUARDIAN_SWEEP_MS`, `LEDGER_ALARM_INTERVAL_MS`).
- D5: set `VITE_SANDBOX_API_URL` at build time.
