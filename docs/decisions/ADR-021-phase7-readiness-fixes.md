# ADR-021 — Phase 7 Part A: readiness surprises, fixes, recorded items

- **Status:** accepted (2026-11-25)
- **Scope:** **no contract change and no payment-logic change.** The Guardian's fee cap, the co-signer's rules and the
  contracts are untouched. Each fix below has a regression test or a rehearsal run that exercised it.
- **Found by:** writing and running the evidence batch on the rehearsal (A2), adding Eth Sepolia (A3), the
  service-level fork rehearsal (A4) and the hosting preparation (A6).

## Surprises → fixes
| # | Found by | Surprise | Fix | Proof |
|---|---|---|---|---|
| F1 | A4 design | The Guardian's ADR-007 D7 gate ("on 177 the co-signer is on a separate host") matched only four exact strings, so `127.0.0.2`, `0.0.0.0`, `[::ffff:127.0.0.1]` or `x.localhost` passed it while still being this machine | `isLoopbackHost` covers 127/8, 0.0.0.0, `::`/`::1`, IPv4-mapped/compatible loopback (dotted and hex) and `*.localhost` | `packages/guardian/test/config-loopback.test.ts`; A4 checks it against the running 177 Guardian |
| F2 | A2 | `e2e:mainnet` registered a **new mandate per purchase**, plus a review: about +0.17 HSK + feedback gas per payment on 177, outside the budget | `evidence:batch` registers ONE mandate per plan mandate, lazily and journalled, and reuses it | rehearsal batch: 6 mandates for 40+ units |
| F3 | A2 rehearsal | **Eth Sepolia makes the payer pay the network fee** (HSP field notes, `gas_fee_advanced` false on sepolia; the mock's 0.01 USD). With the Guardian's unchanged 3% fee cap, the 0.20 and 0.30 sellers are refused (`FEE_CAP`: 210 063 > 206 000 raw), and two in a row hit the batch's stop condition, as designed | The plan pays on Eth Sepolia only through the 0.50 seller (2%). The cap is NOT raised (payment policy). **Question for HashKey:** the live Sepolia `gas_fee` value | rehearsal journal: 2 `FEE_CAP` refusals, then the re-planned units |
| F4 | A3 rehearsal | The rehearsal funded only `ROLES`, so the mock relayer had no ETH on the Eth Sepolia node and the first Sepolia payment's broadcast failed | `rehearsal.ts` also funds `SEPOLIA_ROLES` | rehearsal: the Sepolia gate unit 5/5 |
| F5 | A2 rehearsal | A plan mandate with maxPerPayment > budget makes `MandateRegistry.register` revert `InvalidMandate()` (seen as "internal error") | `validatePlan` refuses it before any tx | `scripts/test/evidence-plan.test.ts` |
| F6 | A2 rehearsal | A payment unit's measured gas included the lazy mandate registration inside its window, which would double-count it in the budget | Mandate txs are excluded from unit gas; `--write-gas-table` subtracts them from older rows | gas table |
| F7 | A5 | Under the fallback `CHAINPE_SIGNER=local`, batch mandates and the preflight direct-payer check named the **MPC** payer, so no reserve could ever match | Both use the active signer's payer: the MPC payer, or the local payer | typecheck + ops/cosigner §8 |
| F8 | A5 | **The mainnet MPC payer is a NEW address** (production keygen on the real hosts), not the testnet payer. Bridged USDC sent to the testnet payer would be stranded for the demo | ops/cosigner/README §8 and MANUAL-TASKS: send the ≥ 5 Bridged USDC to the address the chosen topology prints | docs |
| F9 | A4/D3 | The 177 fallback env-name drifted: `HSK_MAINNET_RPC_FALLBACK_URL` in the profile vs `HSK_RPC_FALLBACK_URL` in ADR-017. A testnet fallback must never become a 177 RPC | Only `HSK_MAINNET_RPC_FALLBACK_URL` counts on mainnet (default `hashkey.drpc.org`, same block hash as the official RPC). The co-signer uses the official RPC only | `scripts/test/profile-network.test.ts` |
| F10 | D3 | `/proof` on mainnet listed ONE 177 RPC, so a 429 had no failover in the judge's browser | `network.json` lists the official RPC first, then the drpc failover | build |
| F11 | A4 | `deploy-testnet` and `register-sellers` called `assertSendAllowed` directly, so they could not take the fork-guard path | In fork mode (`CHAINPE_FORK=1`) both use `assertMainnetForkRpc` (flag + loopback + a `hardhat_metadata` fork of 177). The allowlist is untouched | A4 run |
| F12 | A6 | The Caddyfile had no `/try` API route and no routes for the new direct-rail sellers | `try.example.org` → 8890, with the client IP set by Caddy; the `*-direct` seller routes; `chainpe-sandbox.service` | ops/vps |
| F13 | A2 budget | The agent key was budgeted 0.1 HSK on 177. The 9 payment-backed reviews + the dispute alone cost 0.93 HSK at 500 gwei, so the batch would have run dry mid-way | The mainnet preflight floors = the measured `minimum` tier with HSP live: deployer 17.5 · writer 25.3 · principal 2.4 · agent 1.4 | `evidence:batch --budget` |
| F14 | A8 runbook | Under `CHAINPE_NETWORK=mainnet`, `verify-export --latest` and `web:build` (without `--network`) defaulted to the **testnet** data: the wrong network verified or published on Dec 1 | Both defaults follow the profile | typecheck + the mainnet-day commands |
| F15 | A2 rehearsal | A tight mandate budget plus a reservation held by an earlier failed broadcast (until its validBefore) made a later reserve revert (`RESERVE_REVERTED`, correctly refused) | The plan's HSP mandate budgets carry ≥ 20 % headroom (Base 6, Sepolia 4 USDC) | rehearsal journal |

## A4 — service-level fork rehearsal (2026-11-25): results
- **Passed:**
  - deploy (frozen, the real Bridged USDC), sellers, the sandbox mandate;
  - the stack on the 177 fork with the co-signer on a **non-loopback LAN address over mTLS**, plus the D7 check: the same
    177 Guardian config with a loopback co-signer is refused;
  - `evidence:batch` (minimum × 0.25, `--hsp-mock smoke`): **16/16 units**, including both Sepolia and Base gates, 3
    refusals, A1–A5 (A2 a real reverted reserve) and rogue;
  - cron, `verify-export --latest`, the web build (secret scan 0);
  - the guard proof: 12 role addresses have nonce 0 on the real 177.
- **Failed (open):** Playwright `phase6.spec` "judge run". The landing test and the captcha-refusal test passed, but the
  `/try` → Card judge run did not finish within 1.8 min on the fork. It is **not yet diagnosed** (see
  apps/web/test-results). The first suspect is slow fork reads at the 500 gwei fork.
- **F16, 429s under the real read load:**
  - The services' measured HSK-chain read load was avg **7/s**, peak minute **18/s**, without the mainnet pacing.
  - Replayed read-only against `mainnet.hsk.xyz`, 18/s gave **32% HTTP 429**. 3, 6 and 10/s gave **0%**, and
    `hashkey.drpc.org` at 18/s gave **0%**.
  - **Decision: no loopback caching proxy.** A loopback 177 RPC would flip the services' loopback logic (confirmation
    depth 5 → 1, a relaxed spend-ledger requirement), which is a silent payment-safety change.
  - Instead: the mainnet pacing (ADR-023 D3) plus the drpc failover (F9) for the Guardian, scripts and /proof. The
    co-signer stays on the official RPC alone.
  - Remaining risk: the co-signer's fixed 250 ms poll. Re-measure on Dec 1 with `mainnet:smoke --measure-only`.

## Recorded items (ADR-016 / ADR-019 / ADR-020): fix now or keep recorded
| Item | Decision | Reason |
|---|---|---|
| ADR-019 c-L2: the fork guard does not tie "fresh keys" to the sender | **Fixed by evidence** | `fork:mainnet -- --services` ends with a guard proof: every rehearsal role address (incl. the MPC payer) has nonce 0 on the **real** 177. A non-zero nonce fails the run |
| ADR-019 a-M1 residual: DNS rebinding between the lookup and the fetch of an agentURI | Keep recorded | The fetch reads ≤ 16 KiB of a public registration file, never with credentials, and the caller only sees a generic error. Pinning the resolved IP needs a custom dispatcher (new code in the registrar a week before Dec 1) |
| ADR-016: the residual Base Sepolia scan race in the cron | Keep recorded | Unchanged (the browser re-checks before showing red) |
| ADR-016: `verified` / `label` bytes in exports | Keep recorded | Unchanged (an RPC failure shows "differs", honestly) |
| ADR-016: C5–C8 / C10 HSP edge shapes | Keep recorded | They fail closed and need the live server (go-live-merge.md) |
| ADR-020 D3: OKX has no API-key signing (the CLI after a browser login) | Keep recorded | An owner action. Mainnet refuses the okx backend anyway |
| ADR-020 D4: chain-bound open-registry requests (re-sign for 177) | Keep recorded | outside-seller.md has the 177 re-sign steps |

## How to reverse
Every fix is tagged `ADR-021 F<n>` in the code or docs. The fork mode exists only with `CHAINPE_REHEARSAL=1 CHAINPE_FORK=1`.
