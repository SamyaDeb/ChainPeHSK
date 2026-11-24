# Runbook — deploy, verify, register (HSK testnet now; HSK mainnet on Dec 1)

Phase 7 follows this page **literally**. Every command is idempotent and prints the chain id and the sender before it
signs anything. Every tx path checks `eth_chainId` against the send allowlist `{31337, 133, 84532, 11155111}` before
signing and holds worst-case gas in the session spend ledger (`.data/<profile>/session-spend.jsonl`; caps: 5 testnet
HSK, 25 test-USDC, ≤ 1 USDC per payment). Rehearse any change first with `npm run rehearsal:all` (local chains that
imitate 133 + 84532 with the same scripts — no public funds).

## 0. Facts this runbook relies on (measured 2026-11-24, read-only)

| | HSK testnet 133 | HSK mainnet 177 | Base Sepolia 84532 |
|---|---|---|---|
| RPC | `https://testnet.hsk.xyz` (only one public RPC) | `https://mainnet.hsk.xyz` | `https://sepolia.base.org` (+ `base-sepolia-rpc.publicnode.com`) |
| Block time | 2.0 s | **2.00 s** (measured over 200 blocks, 2026-11-24, `npm run mainnet:smoke -- --measure-only`) | 0.2 s |
| Base fee | 1.001 gwei (EIP-1559) | **500 gwei** (priority 0.001) | 0.006 gwei |
| Confirmations we wait | 5 (≈ 10 s) | 5 | 50 (≈ 10 s) |
| `eth_getLogs` max range | 5 000 blocks | **5 000 blocks** (measured) | 200 blocks; `sepolia.base.org` serves **pruned history** (earliest ≈ block 49.5 M — ADR-010 R5) |
| Explorer / verify API | `https://testnet-explorer.hskchain.net` · `/api` (Blockscout 7.0.2) | `https://hsk.blockscout.com` · `/api` | — |

**Gas measured ON TESTNET 133 (2026-11-24, ADR-010):** full deploy (11 txs) **0.0136 HSK**; register 3 sellers + mint
0.0029 HSK; `register` 288–334 k gas; `reserve` 368 k; `settle` 111 k; `anchor` 438–479 k; one anchored HSP payment ≈ 958 k
gas ≈ 0.00096 HSK (testnet) ≈ **0.48 HSK on mainnet at 500 gwei**. Rehearsal estimate for the full deploy was ≈ 19.3 M gas
(≈ 9.7 HSK on mainnet; the testnet measurement at 1 gwei implies ≈ 13.6 M gas ≈ 6.8 HSK at 500 gwei).
Seller registration with `data:` URIs ≈ 2.4 M gas (≈ 1.2 HSK on mainnet; https URIs are ≈ 0.4 HSK). One anchored HSP
payment on HSK (register mandate once + reserve + settle + anchor) ≈ 1.0–1.4 M gas (≈ 0.5–0.7 HSK on mainnet).
**Mainnet budget (superseded, Phase 7):** the measured per-role table is in `docs/runbooks/mainnet-day.md` ("The budget")
and comes from `npm run evidence:batch -- --budget --tier <tier>` (rehearsal-measured gas + the ADR-017 fork, at 500 gwei,
×1.5 headroom, deployer ×2). The minimum tier with HSP live: deployer 17.5 · Guardian writer 25.3 · principal 2.4 ·
agent 1.4 HSK, + 0.2 HSK on the smoke key.

## 1. Preflight (read-only)

```bash
npm run preflight            # go/no-go table; writes .data/testnet/preflight.json
npm run preflight -- --init  # ONLY the first time: generates missing role keys into .env / .env.cosigner (backup, never
                             # overwrites) and runs the testnet MPC keygen (two separate processes)
```
Expected: every RPC ✓, USDC domains `"USDC"/"2"` on 84532 and 11155111 ✓, `GO deploy`. Fund what it lists (faucets:
https://faucet.hsk.xyz, https://faucet.circle.com, Base Sepolia ETH faucets).

**Funding floors** (`scripts/lib/profile.ts`, preflight GO/NO-GO; `npm run fund:roles -- --send` tops native roles up to
floor + 20 % and USDC roles to their target — ADR-010 A2/R3). Each floor is ≥ 4× one full Phase 3 testnet suite
(`e2e:testnet` + restart) as measured on 133:

| Role | Floor | Measured use per suite | Headroom |
|---|---|---|---|
| deployer | 0.08 HSK | deploy 0.0136 + sellers 0.0029 | 4.8× |
| Guardian HSK writer | 0.03 HSK | ≈ 0.0040 (3 anchored payments + refusal reserve/release) | 7.5× |
| principal | 0.008 HSK | 5 mandates ≈ 0.0015 | 5.3× |
| agent | 0.008 HSK | feedback ≈ 0.0005 | 16× |
| MPC payer | 1 USDC (target 3) | one payment ≤ 1 USDC | target = 3 runs |
| local payer | 0.05 USDC (target 1) | rogue demo 0.01 | 5× |
| payment writer / mock relayer | 0.002 ETH | ≈ 0.000001 ETH per tx | > 100× |

## 2. Deploy (testnet)

```bash
npm run deploy:testnet
```
- Runs `contracts/scripts/deploy.ts --network hskTestnet` with `CONFIRM_PUBLIC_DEPLOY=yes` (set by the wrapper, testnet only),
  the deployer key from `.env`, `SESSION_SPEND_FILE`, then `scripts/verify-deployment.ts`.
- Expected output: `chain 133 via testnet.hsk.xyz · sender 0xc011…` → 11 txs (`tx deploy …: 0x… (nonce n, gas ≤ …, EIP-1559)`),
  `+ IdentityRegistry 0x… (impl 0x…)` … `Done.` → `verify-deployment: … 23 checks passed, 0 failed`.
- Manifest: `contracts/deployments/hsk-testnet.json` (**tracked**): per contract address, deploy tx + block, args, compiler
  settings, runtime bytecode keccak, implementation (proxies), owner, `verified`, explorer link; git commit + dirty flag.
- Re-running skips every contract whose on-chain bytecode still matches the manifest. `FORCE=MandateRegistry npm run
  deploy:testnet` redeploys MandateRegistry **and** ReceiptRegistry (bound to it); then re-run §4 (sellers are unaffected).
- Ownership (audit MED-4): `OWNER_ADDRESS=0x… npm run deploy:testnet` transfers both ERC-8004 proxies to that address.
  Testnet: optional. **Mainnet: mandatory** (your cold wallet / Safe).

## 3. Verify on Blockscout

```bash
npm run verify:testnet       # hardhat-verify (etherscan.customChains → testnet-explorer.hskchain.net/api), then verify-deployment
```
Verifies MandateRegistry, ReceiptRegistry, MockUSDC, and for each ERC-8004 registry the proxy, the implementation and the
bootstrap implementation; writes `verified` into the manifest. Blockscout indexes new contracts with a delay — the script
retries 3× (15 s, 30 s, 45 s). Re-running is safe.

**Explorer request cap (ADR-010 R1):** the testnet Blockscout's gateway refuses bodies over ~100 KB with an HTML **413**.
MandateRegistry, ReceiptRegistry, MockUSDC and the IdentityRegistry implementation exceed it, so `verify:testnet` verifies
them on **Sourcify** (API v2, exact match) automatically; the manifest records `verified: "sourcify"`, the evidence page links
`repo.sourcify.dev`. The HSK testnet Blockscout UI does not import Sourcify matches (it shows them unverified).

## 4. Register the three sellers (+ fund the direct-rail payer)

```bash
npm run register:testnet                                   # data: URI registration files (ADR-007 D5)
SELLER_BASE_URL=https://sellers.example.org npm run register:testnet   # later: endpoints → https (one setAgentURI each)
```
Expected: `+ kr-market-data agentId N · agentWallet 0x… · register 0x…, setAgentURI 0x…, setAgentWallet 0x…` ×3, a mint of
5 test "Bridged USDC" (our mock) to the MPC payer, then `verify-deployment … 35 checks passed`. Re-run: `✓ … unchanged`.

## 5. Run the stack and the testnet e2e

```bash
npm run testnet:up           # co-signer, hsp-mock (HSP MOCK unless the live gate is open), Guardian, 3 sellers + direct instance
npm run e2e:testnet          # HSP purchase · direct rail · co-signer refusals · rogue VIOLATION
npm run e2e:testnet:restart  # restart drill (Guardian killed after SIGNED)
npm run testnet:down
```
Every public tx is appended to `docs/evidence/phase3.md` with its label.

## 6. Mainnet — Dec 1 (Phase 7), after the Nov 30 freeze

**Follow `docs/runbooks/mainnet-day.md`** (hour by hour). It supersedes the earlier notes here: the budget comes from the
fork rehearsal (deployer 17.5 · Guardian writer 29 · principal 1.4 HSK), the unlock is `ops/phase7/mainnet-unlock.patch`
(177 in both allowlist twins, a 50 HSK session cap), and the profile switch is `CHAINPE_NETWORK=mainnet` (already in
`scripts/lib/profile.ts`; no hand edits). The smoke test (`npm run mainnet:smoke`, `MAINNET_SMOKE: APPROVED`, 0.2 HSK) still
comes first, by Nov 28.

## 7. What to do if …

| Symptom | What it means | Do |
|---|---|---|
| `no RPC reachable for chain 133` / preflight ✗ RPC | RPC down (testnet.hsk.xyz is the only public one) | wait and re-run (every step is idempotent); set `HSK_RPC_FALLBACK_URL` if HashKey publishes a second RPC |
| `tx … not confirmed ×5 within 180s — STUCK` | tx in the pool but not mined (or dropped) | re-run the same command: the manifest is written after each contract; the TxSender replaces a tx with no receipt after 30 s (same nonce, fees +12.5 %). Check the hash on the explorer. Never send a different tx from the deployer by hand while one is pending |
| `nonce too low` / `nonce too high` in a log | another tx (other process / an earlier run) used the nonce, or a phantom pending entry | the sender recovers automatically (re-reads the pending count, drops phantom entries in `.data/**/pending*.json`); if it repeats, stop all processes of that key and re-run |
| `RPC reports chainId X, expected 133 — refusing to sign` | wrong RPC / wrong network | fix `HSK_TESTNET_RPC_URL`; nothing was signed |
| `chain 177 is not in the send allowlist` | mainnet before the unlock (§6.2) | intended — do the unlock change first |
| `gas would bring chain 133 to … > session cap` | the session spend cap | stop; log a manual task; raise the cap only by a reviewed change |
| `on-chain bytecode differs from the manifest` | the manifest names a contract whose code changed (or a wrong file) | investigate; `FORCE=<Name>` only if you intend a new deployment |
| verification fails (`does not have bytecode`, timeout) | Blockscout has not indexed yet / API hiccup | re-run `npm run verify:testnet` later; contracts work regardless |
| `verify-deployment … FAILED` | a read-back mismatch (owner, link, domain, bytecode, seller wallet/URI) | do **not** register mandates; read the failed line; fix with a FORCE redeploy or `register:testnet` |
| a reorg message (`block … reorged`) | the receipt's block was replaced after the confirmations | re-run the step; the sender re-checks canonical block hashes |

## 8. Rollback

Contracts are immutable (ERC-8004 proxies excepted — owner-only `upgradeToAndCall`). Rollback = deploy a fresh set
(`FORCE=…`), re-register sellers, point every env at the new manifest (`npm run testnet:up` regenerates the service env
files from it), and register new mandates. The old contracts and their receipts stay on-chain as history; the manifest in
git (previous commit) records the old addresses.
