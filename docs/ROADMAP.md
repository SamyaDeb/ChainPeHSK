# Roadmap (Nov 24 → Dec 2, submit Dec 2 evening)

Hard deadline: **Dec 3, 2026, 13:00 KST = 09:30 IST**. Pitch list Dec 4 · Demo Day Dec 5 (Seoul) · Winners Dec 6.

Strategy (v2, see [WINNING-PLAN.md](./WINNING-PLAN.md)):
- **Mainnet last, once.** Build on a local Hardhat chain (Phases 1–2), integrate on **HSK testnet 133** (Phases 3–6), freeze contract code on Nov 30, then deploy to **HSK mainnet (177) on Dec 1** and run the **final evidence batch** there. A throwaway mainnet smoke deploy on Nov 28 de-risks the toolchain.
- **HSP mock first, live HSP the day access arrives.** Switching is configuration (`HSP_MODE=live`), not code.
- **Prevention mode is P0.** Spike the 2-of-2 MPC signer on Nov 24–25 and decide go/no-go on Nov 25.
- HSP payments settle on Base Sepolia (+ Eth Sepolia for OKX). The direct rail runs on HSK mainnet.
- Build capacity is not the constraint. Every P0 ships complete and polished; stretch items are ordered by judge impact.

## 0. Owner actions

| Action | Needed by |
|---|---|
| **HSP QA allowlist**, on every channel: India-edition allowlist form (REFERENCES.md) noting "Seoul hackathon", DM @w3frances, email dingyunpeng@hashkey.com, Seoul Telegram group. IPs `189.72.154.215`, `2a02:4780:63:daeb::1`, `<home IP, redacted>`. Ask HSP to confirm our registered `merchant_name`. **Ask swiftbotlabs (hsk-meter) how they got access.** **Chase daily until confirmed** | **Start Nov 24** · needed Nov 27 · absolute cut-off Dec 1 morning (the final batch runs that afternoon) |
| Ask in the Telegram group: (1) is a remote pitch allowed, and can a recorded video be played? (2) may outside builders' sellers run HSP orders under our `merchant_name`? (3) confirm Q25 (QA payments + mainnet contracts) still holds | Nov 24 |
| **Decide the in-person presenter for Dec 5 (Seoul)** and book travel if possible | Nov 26 |
| Register the BUIDL on DoraHacks (registration closes with submission) | Nov 24 |
| Create the X account and landing domain | Nov 24–25 |
| **~15 HSK on HSK mainnet** (exchange withdrawal on the HSK Chain network, or bridge.hashkeychain.net). Get it early: withdrawals and bridges can be slow | Nov 27 (smoke test Nov 28) |
| Testnet HSK from faucet.hsk.xyz | Nov 26 |
| Test USDC (faucet.circle.com): Base Sepolia + Ethereum Sepolia; a little Base Sepolia ETH (for `cancelAuthorization`) | Nov 26 |
| **≥ 5 Bridged USDC on HSK mainnet** for the direct rail + sandbox | Nov 30 |
| Second host or isolated user for the co-signer (share B) | Nov 26 |
| OKX Developer Portal API key (P1 OKX signer) | Nov 29 |
| Captcha keys (Cloudflare Turnstile or hCaptcha) for `/try` | Nov 29 |

## 1. Phases

| Phase | Date | Chain for contracts | Real HSP needed? | Goals | Exit criteria |
|---|---|---|---|---|---|
| **0. Kick-off** | Nov 24 | — | — | Owner actions above; **DKLs23 2-of-2 spike** (keygen + sign an EIP-712 digest in Node, verify against a local USDC `transferWithAuthorization`) | Spike result recorded (go / Lit fallback / no-go) |
| **1. Foundation + HSP mock** | Nov 25 | local Hardhat | ❌ | Monorepo; `core`; `hsp` adapter; `hsp-mock`; contracts v2 (`reservationOf`, disputes, rail) + Hardhat tests; MockUSDC ×2 (`"USDC"`, `"Bridged USDC"`); idempotent `deploy.ts`; VPS setup. **Landing page + roadmap + X live** | Contract tests + adapter-vs-mock tests green; site live |
| **2. Core payment flow (local)** | Nov 26 | local Hardhat | ❌ | Guardian state machine + both rails; **`cosigner` package + MPC signer backend**; seller CLI `--settlement hsp`; buyer SDK + LLM agent; full A2A purchase against the mock on the local chain | One purchase reserved → co-signed → paid → settled → delivered locally; co-signer refuses an unreserved session |
| **3. Testnet + live HSP** | Nov 27 | **HSK testnet 133** | ⚪ → ✅ | Deploy + verify on testnet (Blockscout); register 3 sellers; point Guardian / co-signer / sellers at testnet; **first live HSP payment + golden hash test** (as soon as access arrives); direct rail on testnet with our own `"Bridged USDC"` mock token | One live (or mock) HSP purchase end to end anchored on testnet; one direct-rail testnet payment |
| **4. Accountability layer** | Nov 28 | testnet | ✅ | Receipts (seller `deliveryHash`, anchor); ledger (snapshots, reconciliation, rogue alarm, co-signer refusal feed); `/proof` with browser verification; attacks A1–A5; mandate page (sign, revoke, threshold approval). **Mainnet smoke test:** deploy one throwaway contract on 177 and verify it on hsk.blockscout.com (~0.05 HSK) to prove toolchain, RPC, gas and verification work | Rogue alarm fires; 5 attacks show evidence; mainnet smoke contract verified |
| **5. Trust + compliance** | Nov 29 | testnet | ✅ | Payment-backed reputation + disputes; agent profiles (raw vs backed); Accountability Card; audit export | Card + export generated for live payments; a dispute visible on a profile |
| **6. Judge experience + ecosystem** | Nov 30 | testnet | ✅ | `/try` sandbox (captcha, rate limits, kill switch, SSE timeline); open registry + `register-external.ts` (outside builders register on testnet now, re-registered on mainnet by script in Phase 7); OKX signer; Claude Desktop MCP; A2A agent-card; full test sweep; **contract code freeze at end of day** | A judge-style run from a clean browser < 2 min on testnet; ≥ 1 outside seller registered; all tests green |
| **7. Mainnet + evidence** | **Dec 1** | **HSK mainnet 177** | ✅ **Critical** | Morning: `deploy.ts` on mainnet + Blockscout verification; `register-sellers.ts` + `register-external.ts`; regenerate mandates / sandbox mandate / configs; switch Guardian, co-signer, sellers, ledger, web to mainnet (`HSK_NETWORK=mainnet`); fund the direct rail. Afternoon: smoke purchase on each rail, then the **final evidence batch** (§4); every attack once on mainnet; Playwright checks of `/proof` + `/try` | `deployments/hsk-mainnet.json`; all contracts verified; counters at target (PRD §8) |
| **8. Submission** | Dec 2 | mainnet | ✅ | Morning: buffer for any Phase 7 spill-over. Then record video + teaser; deck; README; submission text; pitch rehearsal; **submit by evening** | Submitted |
| Buffer | Dec 3 (until 13:00 KST) | | | Fixes only; BUIDL text updates | — |
| Pitch | Dec 4–5 | | | Pitch list; Demo Day (in person if possible) | — |

Why mainnet is last: nothing before Phase 7 needs it. Mainnet is required for demo selection and prize claim, and the evidence must sit on the final addresses. Deploying once, after the code freeze, avoids redeploys and re-registrations. The Phase 4 smoke test removes the "mainnet surprises" risk early, at almost no cost.

## 2. Priority order if anything slips

Stretch work is cut first, in this order (lowest judge impact first):
1. Claude Desktop MCP
2. A2A JSON-RPC `message/send` (keep the agent-card)
3. OKX signer
4. Audit export PDF (keep JSON/CSV)
5. Third seller

**Never cut:**
- live HSP payments
- mainnet contracts
- Guardian lifecycle
- **Prevention mode (or its documented fallback)**
- receipts
- `/proof`
- `/try`
- rogue alarm
- 5 attacks
- payment-backed reputation
- Accountability Card
- website / roadmap / X

## 3. Fallbacks

| If | Then |
|---|---|
| No allowlist by Nov 28 | Keep building on the mock; direct HSK rail carries the live evidence; chase daily |
| No allowlist by **Dec 1 morning** | Submit with an honest label: "built against HSP's live tool schemas; HSP QA access pending". Mock runs clearly labelled; Prevention mode, direct HSK rail, contracts, receipts and `/try` (direct rail) still on mainnet |
| DKLs23 2-of-2 doesn't work in Node | Fallback 1: Lit PKP + Lit Action that reads HSK and enforces the same rules. Fallback 2: single-key `local` signer + rogue alarm; update claims to "detected, not prevented" everywhere (PRD §4.3) |
| Golden hashes don't match | Field-level checks; document |
| `cancelAuthorization` unsupported | Release only after `validBefore` (≈ 1 h); keep budgets roomy |
| Mainnet deploy problems on Dec 1 (gas, RPC, verification) | Nov 28 smoke test should catch them early; on Dec 1, verification can lag (submit the evidence batch anyway, verify later); Dec 2 morning absorbs spill-over before recording |
| Contract bug found on testnet | Redeploy on testnet (scripted) any time before the Nov 30 code freeze; mainnet is deployed only once, from the frozen code |
| Contract bug found after the mainnet deploy | Fix + redeploy on mainnet on Dec 1 and re-run the batch (scripted); only if critical |
| Organizers say no to outside sellers under our `merchant_name` | Outside sellers settle on the direct HSK rail only |
| No in-person presenter | Online slot + live `/try` + recorded backup |
| OKX headless signing fails | Leave OKX on the roadmap |
| HSK RPC flaky | Fallback RPC for the Guardian; separate RPC for the co-signer; idempotent state machine retries |

## 4. Final evidence batch (Dec 1 afternoon, on mainnet)

- ≥ 20 HSP QA payments across Base Sepolia + Eth Sepolia, covering:
  - all 3 sellers
  - ≥ 1 outside seller
  - ≥ 1 payment above the approval threshold
  - ≥ 1 cancel/release
- ≥ 10 direct HSK-mainnet payments.
- ≥ 1 dispute; ≥ 3 payment-backed reviews per seller.
- A1–A5 once each on mainnet (reverted tx for A2); ≥ 3 co-signer refusals; 1 rogue-alarm violation (single-key wallet).
- ≥ 3 `/try` runs from a clean browser.

## 5. Configuration (`.env.example` keys)

```
# HSP
HSP_MODE=mock                  # mock | live
HSP_MCP_URL=https://mcp-qa.hashkeymerchant.com/
HSP_MOCK_URL=http://127.0.0.1:8787/
HSP_MERCHANT_NAME=ChainPe
# HSK (contracts)
HSK_NETWORK=testnet            # local | testnet | mainnet (mainnet from Dec 1)
HSK_RPC_URL=https://testnet.hsk.xyz          # mainnet: https://mainnet.hsk.xyz
HSK_RPC_FALLBACK_URL=
IDENTITY_REGISTRY= REPUTATION_REGISTRY= MANDATE_REGISTRY= RECEIPT_REGISTRY=   # filled from deployments/hsk-<network>.json
HSK_USDC=                      # direct rail token: our mock "Bridged USDC" on testnet; 0x054ed45810DbBAb8B27668922D110669c9D88D0a on mainnet
# Payment chains
BASE_SEPOLIA_RPC_URL=https://sepolia.base.org
SEPOLIA_RPC_URL=
# Keys (never commit)
DEPLOYER_PRIVATE_KEY= GUARDIAN_HSK_WRITER_KEY= PAYER_PRIVATE_KEY= AGENT_KEY= SANDBOX_AGENT_KEY=
SELLER_KR_DATA_KEY= SELLER_TRANSLATE_KEY= SELLER_SANCTIONS_KEY=
# Guardian
GUARDIAN_API_TOKEN= MAX_FEE_BPS=300 GUARDIAN_DB_PATH=./data/guardian.db
SIGNER_BACKEND=mpc             # mpc | local | okx
MPC_SHARE_A_PATH= MPC_SHARE_A_PASSPHRASE= COSIGNER_URL= COSIGNER_TOKEN=
# Co-signer (separate env file / host — never alongside share A)
COSIGNER_MPC_SHARE_B_PATH= COSIGNER_MPC_SHARE_B_PASSPHRASE= COSIGNER_HSK_RPC_URL= COSIGNER_HSK_RPC_URL_2= COSIGNER_DB_PATH= COSIGNER_TOKEN=
# Sandbox (/try)
SANDBOX_MANDATE_ID= SANDBOX_RATE_PER_IP_PER_HOUR=3 SANDBOX_GLOBAL_PER_HOUR=30 TURNSTILE_SECRET= SANDBOX_ENABLED=true
# OKX (P1)
OKX_API_KEY= OKX_SECRET_KEY= OKX_PASSPHRASE=
# LLM for the buyer planner
ANTHROPIC_API_KEY=
```
