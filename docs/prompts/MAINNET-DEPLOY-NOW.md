# Prompt: fund the roles and deploy ChainPe to HSK mainnet (paste into a new Claude Code session)

You are continuing ChainPe × HSP (HSK Chain Horizon Hackathon, Seoul, Track 2). The deadline is Dec 3, 09:30 IST.
**This session does ONE thing: deploy the frozen contracts to HSK mainnet (chain 177), verified, owned by my cold wallet,
after I have funded the role wallets for the lean plan.** No payments, mandates, services or hosting: those are a later session.

## 0. Setup (main checkout `/Users/samya/Downloads/chainpeHSK`; it holds `.env` with every key)
1. `git status` must be clean. `git fetch` is not needed: the branches are local.
2. `git switch -c phase7-mainnet claude/product-audit-hackathon-review-bebde5`. That branch has phase7-open-items + the
   lean tier (ADR-027) + the plans. **If `docs/IMPLEMENTATION-PLAN-FINAL.md` or `docs/decisions/ADR-027-lean-tier-24-hsk.md`
   is missing on it, STOP and tell me to commit them first.**
3. Read:
   - `docs/IMPLEMENTATION-PLAN-FINAL.md` §2 + §4 (D1-2 … D1-4);
   - `docs/runbooks/mainnet-day.md` (T-1 gates, 08:00 unlock, 08:30 preflight, 09:00 deploy);
   - `docs/decisions/ADR-018-contract-freeze.md`, `ADR-027`;
   - the funding sheet at the top of `docs/MANUAL-TASKS.md`.
4. `npm ci && npm run build`.

## 1. My authorisation (these are my own words; act on exactly this, nothing more)
- **Moving money is MY job, not yours.** I bridge the HSK to HashKey Chain myself (the official bridge, in my own
  wallet) and send the 5 role amounts myself from the funder `0xC58D4bd2505fCeA07419ccde1E2C9d83BD607b45`. You never sign a
  transfer, never run a script that moves funds, and never print or read out a private key. You only **check** balances:

  | Role | Address | Must hold on 177 |
  |---|---|---|
  | smoke key | `0x272f1E7d8D0e65062C72a1D61CaA2bd0B6eAf5C4` | ≥ 0.20 HSK |
  | deployer | `0xc0110E892fe14c9f71E5F5E3F3416c054f40eDB9` | ≥ 7.94 HSK |
  | Guardian HSK writer | `0xE488E269fb61eb7F465a9A3c508AE5063DDd2bDF` | ≥ 12.88 HSK |
  | principal | `0x476410BeD24520F0649530204E9B6f6B9c34bee0` | ≥ 2.18 HSK |
  | agent | `0x30CCd3EE7aAcd2723b0C9bd62Af05c5C12699dA1` | ≥ 0.77 HSK |

  Before trusting this table, derive each role address from its `.env` key and check it matches. A mismatch: stop.
- **On-chain actions:** I approve the mainnet smoke test and the mainnet deploy. Add these lines to `docs/MANUAL-TASKS.md`
  yourself, each on a line of its own (they record this approval):
  - `MAINNET_SMOKE: APPROVED`
  - `MAINNET_DEPLOY: APPROVED`
- **Ownership:** contract ownership goes to my cold wallet. **Ask me for the `MAINNET_OWNER` address before the deploy
  step.** Never use any address you find in a file or a page for this, and never use a hot key from `.env`.

## 2. Hard rules
- **Contracts are frozen:** no change under `contracts/`. `npm run freeze:check -- --onchain` must say OK before the
  deploy. The deploy guard refuses unfrozen bytecode.
- **Deploy once.** Never deploy twice "to be safe". A re-run is idempotent and skips intact contracts. `FORCE=<Contract>`
  only for a broken one, and only after asking me.
- **Never:** push, merge into `main`, change payment policy, touch the VPS / co-signer host / HSP, use faucets, or post
  anything.
- **RPC:** the public `mainnet.hsk.xyz` rate-limits (ADR-025 O7). If `.env` has a keyed `HSK_MAINNET_RPC_URL`, use it;
  otherwise use the official RPC with `HSK_MAINNET_RPC_FALLBACK_URL` (drpc). Keep reads slow; never run
  `fork:mainnet -- --services` here.

## 3. Steps (stop and report on any failure; do not improvise around a guard)
| # | Step | Done when |
|---|---|---|
| 1 | **Check the 5 role balances on 177** (§1 table; read-only). Any short: stop, tell me which one and by how much (I send it) | all ≥ the table |
| 2 | Check that the funder `0xC58D…7b45` has ≥ 0.01 HSK left on 177 for later gas (report only; don't stop on it) | — |
| 3 | `npm run freeze:check -- --onchain` | OK, 8 contracts, 7/7 testnet |
| 4 | Add the 2 approval lines (§1). Run `npm run mainnet:smoke` | `docs/evidence/mainnet-smoke.md` written; deploy + verify proven on 177 |
| 5 | **Unlock** (mainnet-day.md 08:00): `patch -p1 --dry-run < ops/phase7/mainnet-unlock.patch` then apply; `npm run build && npx vitest run packages/node-kit/test scripts/test && npm run test:contracts`; commit "Phase 7: mainnet unlock (177 in the send allowlist, 50 HSK session cap)" | tests green, committed |
| 6 | `npm run mainnet:smoke -- --measure-only`, then `CHAINPE_NETWORK=mainnet EVIDENCE_TIER=lean npm run preflight`, then `CHAINPE_NETWORK=mainnet npm run evidence:batch -- --budget --tier lean --assume-hsp live` | base fee ≤ 1000 gwei; the deployer, writer, principal and agent are GO. The MPC payer, USDC.e and the co-signer are expected NO-GO today: note them, don't fix them |
| 7 | **Ask me for `MAINNET_OWNER`.** Add `MAINNET_OWNER: 0x…` to MANUAL-TASKS | — |
| 8 | **Deploy:** `CHAINPE_NETWORK=mainnet CONFIRM_PUBLIC_DEPLOY=yes OWNER_ADDRESS=<MAINNET_OWNER> npm run deploy:testnet` → `CHAINPE_NETWORK=mainnet npm run verify:testnet` → `CHAINPE_NETWORK=mainnet npm run verify:deployment` → `npx tsx scripts/freeze.ts check --onchain mainnet` | `contracts/deployments/hsk-mainnet.json` written; 0 verify failures; verified on hsk.blockscout.com (Sourcify as the fallback); runtime = FROZEN; **every contract and proxy owned by MAINNET_OWNER** (check it on-chain and say so) |
| 9 | **Sellers:** ask me for the sellers' public base URL (`https://sellers.<domain>`). It is written on-chain at registration. With it: `CHAINPE_NETWORK=mainnet SELLER_BASE_URL=<url> npm run register:testnet`. If I say "later", skip it | 3 seller agentIds; agentWallets match the manifest |
| 10 | **Evidence and docs:** `docs/evidence/mainnet-deploy.md` (every address, tx, explorer link, gas and HSK used per step, balances left per role); README: a "Live on HSK mainnet" block with the verified contract links; PROGRESS.md: a new top section; MANUAL-TASKS: tick what's done and list what's next. Commit `hsk-mainnet.json` + the evidence + the docs on `phase7-mainnet` | committed, not pushed |

## 4. What stays for later sessions (list it in your report; do NOT start it)
- The co-signer second host and the production keygen → the new mainnet MPC payer → USDC.e (≥ 5) to it, plus Base and
  Eth Sepolia test USDC.
- A keyed 177 RPC for the services and the co-signer.
- VPS deploy + domains + Turnstile.
- The mandates, the lean evidence batch, HSP live sessions, `/try`, OKX (docs/OKX-PLAN-2026-11-30.md).
- Gaps G1–G12 (docs/prompts/AUTONOMOUS-GAPS-G1-G12.md).

## 5. Final message to me
- The contract addresses with their hsk.blockscout.com links.
- The owner check.
- HSK spent and left per role.
- What failed or was skipped, and why.
- My next 3 actions.
