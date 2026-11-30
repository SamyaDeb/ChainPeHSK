# Mainnet day: Dec 1 (Phase 7), step by step

Phase 7 changes **no contract and no payment logic**. The contracts are frozen (`contracts/FROZEN.json`, tag
`contracts-frozen-2026-11-30`, ADR-018). The day does three things:
- applies the reviewed unlock patch;
- switches the profile with `CHAINPE_NETWORK=mainnet`;
- runs ONE command, `npm run evidence:batch`, which executes the data plan `ops/phase7/evidence-plan.json` from a journal it
  can resume.

Every number below is **measured**: the gas comes from the rehearsal batch and the ADR-017 fork (`ops/phase7/gas-table.json`),
priced at the 177 base fee of 500 gwei. The service-level fork rehearsal
(`docs/evidence/mainnet-fork-services.md`) ran this exact order against a local fork of 177.

Decisions: ADR-023 (D1 topology, D2 batch, D3 RPC, D4 HSP mid-day, D5 hosting). Fixes: ADR-021.

## The budget (HSK on 177, with headroom ×1.5 and the deployer ×2; `npm run evidence:batch -- --budget --tier <t>`)
| Tier (`EVIDENCE_TIER`) | Deployer | Guardian writer | Principal | Agent | Total | What it is |
|---|---|---|---|---|---|---|
| **lean** (ADR-027; `export EVIDENCE_TIER=lean`) | **7.94** | **12.88** | **2.18** | **0.77** | **23.77 (+0.2 smoke = 23.97)** | every §4 category, less volume: 9 batch HSP + 1 OKX payment (ADR-030; one LiveGuard session), 8 direct, 2 reviews per seller; the 3 public `/try` runs budgeted. **Owner-chosen cap ≤ 24 HSK. The funding sheet is in MANUAL-TASKS** |
| **minimum, HSP live** (the default; fund this) | **17.5** (15.1 + ≤ 5 outside sellers) | **25.3** | **2.4** | **1.4** | **≈ 46.6** | every ROADMAP §4 item |
| minimum, HSP still mock | 15.1 | 13.0 | 2.1 | 1.4 | 31.5 | the same, with 2 labelled mock rows instead of the HSP block |
| target | 15.1 | 41.0 | 2.1 | 1.4 | **59.6 > the 50 HSK session cap** | + 20 judge `/try` runs + a reserved 20-payment live segment. Needs a second session ledger, which is your decision |
| reduced | 15.1 | 9.4 | 2.1 | 0.6 | 27.2 | **reported as below ROADMAP §4** |

Plus: the smoke key 0.2 HSK (Nov 28). The direct-rail payer needs **≥ 5 Bridged USDC** on 177: the plan spends 3.7 and the
rest is headroom. The preflight floors under `CHAINPE_NETWORK=mainnet` are the first row.

## T-1 (Nov 30, evening): every gate must already be true
| Gate | Check | If not |
|---|---|---|
| Committed + tagged | `git describe --exact-match contracts-frozen-2026-11-30` succeeds; `git status --porcelain contracts/ packages/node-kit/src/chain/` is empty | commit + tag first (the rollback below needs a commit) |
| Frozen | `npm run freeze:check -- --onchain` → OK, 7/7 testnet deployments | stop: nothing deploys unfrozen bytecode |
| `MAINNET_DEPLOY: APPROVED` and `MAINNET_OWNER: 0x…` | both lines are in docs/MANUAL-TASKS.md | Claude does not write to 177 |
| Topology (D1) | (b): `COSIGNER_HOST: <name> APPROVED`, production keygen done on the two hosts, `COSIGNER_REMOTE_URL` + cert pin in `.env`, the A4 rehearsal of (b) green. Otherwise (c): `CHAINPE_SIGNER=local` in `.env` | (c), labelled **detection only** |
| HSK on the roles | the first row of the budget | fund, or pick a lower tier (`EVIDENCE_TIER`) |
| ≥ 5 Bridged USDC | on the payer the topology uses: the **new mainnet MPC payer** for (b), the `PAYER_PRIVATE_KEY` address for (c). `CHAINPE_NETWORK=mainnet npm run preflight` prints "Direct-rail payer ✓" | the direct rail is skipped. Then the HSP-mock rail is the only mainnet payment path: run the batch with `--hsp-mock all` (labelled, never counted; ADR-023 D2 exception) |
| Smoke | `docs/evidence/mainnet-smoke.md` exists | `npm run mainnet:smoke` first |
| HSP | `ALLOWLIST: CONFIRMED` covering **every** egress IP family (the VPS has IPv4 and IPv6) | HSP stays **mock**; see "HSP" below |
| HSP egress (if the services run on the Mac) | `npm run hsp:tunnel` running in its own terminal; `scripts/hsp-tunnel.sh --check` prints `189.72.154.215` (ADR-026) | gate closed → HSP **mock** |

## 08:00: unlock (a reviewed code change, never configuration; the owner runs it)
```bash
git switch -c phase7-mainnet
patch -p1 --dry-run < ops/phase7/mainnet-unlock.patch && patch -p1 < ops/phase7/mainnet-unlock.patch
npm run build && npx vitest run packages/node-kit/test scripts/test && npm run test:contracts   # all green
git add -A && git commit -m "Phase 7: mainnet unlock (177 in the send allowlist, 50 HSK session cap)"
```
**Expected:** 177 is in both allowlist twins with the 50 HSK cap, and the three guard tests pass. **Rollback:** `git revert HEAD`.

## 08:30: measure (read-only) + preflight
```bash
npm run mainnet:smoke -- --measure-only                  # block time, base fee (expect ≈ 500 gwei), getLogs limit
CHAINPE_NETWORK=mainnet npm run preflight                # every role GO on 177 (the floors = the budget), Direct-rail payer ✓, the HSP gate
CHAINPE_NETWORK=mainnet npm run evidence:batch -- --budget --tier $EVIDENCE_TIER --assume-hsp mock   # the plan vs the balances
```
**Go:** the base fee is ≤ 1000 gwei, and every role the tier needs is GO. **No-go:** a lower tier, or stop (MANUAL-TASKS).

## 09:00: deploy + verify (≈ 6.1 HSK, 10 txs)
```bash
CHAINPE_NETWORK=mainnet CONFIRM_PUBLIC_DEPLOY=yes OWNER_ADDRESS=<MAINNET_OWNER> npm run deploy:testnet
CHAINPE_NETWORK=mainnet npm run verify:testnet && CHAINPE_NETWORK=mainnet npm run verify:deployment
npm run freeze:check && npx tsx scripts/freeze.ts check --onchain mainnet
```
**Expected:**
- 4 contracts + 2 proxies, with the real Bridged USDC `0x054e…8D0a` recorded;
- `verify-deployment` reports 0 failures;
- the 177 code equals FROZEN (immutable-aware);
- verified on hsk.blockscout.com, or Sourcify as the fallback (ADR-010 R1);
- `contracts/deployments/hsk-mainnet.json` written. You commit it.

**A stuck tx:** TxSender replaces it at the same nonce. A re-run of the deploy is idempotent and skips intact contracts.
**Never deploy twice "to be safe".**

## 10:00: identity (≈ 1.4 HSK + 0.23 per outside seller)
```bash
CHAINPE_NETWORK=mainnet SELLER_BASE_URL=https://sellers.<domain> npm run register:testnet
CHAINPE_NETWORK=mainnet npm run register:external -- --serve   # outside sellers re-sign for 177 (outside-seller.md), bind within 5 min
```
**Go:** `verify:deployment` shows each seller's agentWallet equals the manifest's.

## 10:30: stack up in the D1 topology + the sandbox mandate (≈ 0.17 HSK)
```bash
CHAINPE_NETWORK=mainnet npm run sandbox:mandate -- register    # ≤ 1 USDC, sandbox agent key
CHAINPE_NETWORK=mainnet npm run testnet:up                     # Guardian, sellers (3 HSP + 3 direct), sandbox; NO local co-signer on 177
curl -s http://<COSIGNER_IP>:8549/health                       # (b): the co-signer answers from its own host
```
**Expected:** "co-signer NOT started here (remote: <host>)" for (b), or "SIGNER_BACKEND=local — DETECTION ONLY" for (c).
**No-go:** the Guardian refuses a loopback co-signer on 177 (ADR-007 D7, ADR-021 F1). Fix the URL; never work around it.

## 11:00: the gate units, verified in the browser
```bash
CHAINPE_NETWORK=mainnet npm run evidence:batch -- --tier $EVIDENCE_TIER --only first-direct
CHAINPE_NETWORK=mainnet npm run evidence:batch -- --tier $EVIDENCE_TIER --only first-hsp
CHAINPE_NETWORK=mainnet npm run evidence:batch -- --tier $EVIDENCE_TIER --only first-sepolia
CHAINPE_NETWORK=mainnet npm run ledger:cron && CHAINPE_NETWORK=mainnet npm run web:build -- --network mainnet && npm run web:preview
```
Open each receipt's Card on the local `/proof`, as a clean browser. **Go:** 5/5 steps from public RPCs. The labels must
be "direct HSK rail (not HSP)" and "HSP mock" (or "HSP" when live), with the signer mode `mpc` = Prevention or
`local` = detection only. **No-go:** any label mismatch. Stop and write an ADR.

## 11:30: the evidence batch (the D2 order)
```bash
CHAINPE_NETWORK=mainnet npm run evidence:batch -- --tier $EVIDENCE_TIER     # default --hsp-mock smoke on mainnet
```
The order is: refusals (3; skipped under (c)), A1–A5 (A2 = a real reverted reserve), the rogue alarm (≤ 0.05 test-USDC on
Base Sepolia), then 11 direct payments carrying all 3 sellers (9 reviews, 1 above the approval threshold signed by the
principal, 1 disputed), then the HSP block (live only), then 3 `/try` runs.

It prints each unit, then a report of the §4 counters and gaps. **It halts by itself** on:
- the tier cap;
- two consecutive failures of one kind;
- a VIOLATION it did not cause;
- a label mismatch;
- a co-signer refusal of an honest payment;
- the fee guard (> 2× the start base fee, or > 1000 gwei: it pauses and re-measures for 10 min, then stops).

**After a halt:** read the reason, fix it, then re-run the same command. Finished units are skipped and nothing is redone.

## 13:00: cron, exports, the honesty reconciliation
```bash
CHAINPE_NETWORK=mainnet npm run ledger:cron
CHAINPE_NETWORK=mainnet npm run verify-export -- --latest
CHAINPE_NETWORK=mainnet npm run evidence:batch -- --reconcile     # /proof counters == the journal, receipt by receipt
```
**Go:** every row 5/5 and "✓ every journal receipt is a verified /proof row of the same category".

## 13:30: publish
Host names come from `ops/vps/hosts.env` (git-ignored; from `ops/vps/hosts.env.example`, ADR-029). The explorer stays at
`https://$PROOF_HOST/` (every `#/proof`, `#/proof/card/<hash>`, `#/try` link holds); the landing is on `$LANDING_HOST`.
```bash
npm run vps:caddy                                                    # Caddyfile from hosts.env (only if hosts changed)
CHAINPE_NETWORK=mainnet npm run web:build -- --network mainnet       # VITE_SANDBOX_API_URL=https://$TRY_HOST; secret scan
npm run landing:refresh -- --network mainnet                         # landing numbers + LIVE_RECEIPT from the mainnet snapshot
npm run landing:build                                                # NEXT_PUBLIC_APP_URL=https://$PROOF_HOST
# owner, or a session with VPS_DEPLOY: APPROVED:
rsync -a --delete apps/web/dist/ root@189.72.154.215:/var/lib/chainpe/web/
rsync -a --delete apps/landing/out/ root@189.72.154.215:/var/lib/chainpe/landing/
npm run clean-browser                                                # against the public URL
```
`landing:refresh` refuses when the mainnet snapshot is missing, tampered with (sha256) or its counters disagree with the
rows. The page then reads "HSK mainnet" (the network label), never counts HSP mock as HSP, and features the first
verified live-HSP receipt, or a direct one labelled "Not HSP".
Then run ≥ 3 `/try` hires from a clean browser on the PUBLISHED site. Those are the ROADMAP §4 runs; the batch's API `/try`
units do not replace them.

## HSP (ADR-023 D4)
- **Still mock:**
  - every HSP-rail row says "HSP mock" and is never counted;
  - the submission keeps the honest-scope box: "built against HSP's live tool schemas; HSP QA access pending";
  - the direct rail is the real on-chain evidence.
- **The allowlist lands mid-day:**
  - switch only at a step boundary, after a drain (`testnet:up` refuses otherwise);
  - follow `go-live-merge.md`;
  - then run `npm run evidence:batch -- --tier $EVIDENCE_TIER --hsp-mock all` as its own step;
  - **before session 1, start a fresh LiveGuard counter:** `.data/hsp-live-payments.json` already holds the 3 testnet
    go-live payments of Nov 25, so without this session 1 stops after 7. Move it aside on purpose
    (`mv .data/hsp-live-payments.json .data/hsp-live-payments.testnet-2026-11-25.json`) and confirm
    `npm run evidence:batch -- --budget` (or the batch's start line) shows `0/10 live payments used`;
  - session 1 is ≤ 10 live payments on Base Sepolia; the owner then moves the LiveGuard counter file aside;
  - session 2 is ≤ 10 on Eth Sepolia;
  - any Cloudflare latch stops HSP for the day;
  - the last start time is Dec 2 10:00 KST.

## Rollback
Nothing on chain can be undone. To stop the spend:
- **The batch:** Ctrl-C. The journal keeps every finished unit.
- **`/try`:** `touch .data/mainnet/sandbox/PAUSED`. On the VPS it is `/var/lib/chainpe/sandbox/PAUSED`; the page then shows "paused".
- **The services:** `npm run testnet:down`.
- **Mandates:** `npm run sandbox:mandate -- rotate` for the sandbox mandate; the principal can also revoke any mandate.
- **The open registry:** `touch .data/mainnet/registry.PAUSED`.
- **A wrong deploy:** `FORCE=<Contract>` redeploys FROZEN bytecode only (the same code).
- **The unlock:** revert the unlock commit to return to testnet-only sends.
