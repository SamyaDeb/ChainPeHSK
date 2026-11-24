# ADR-017 — Mainnet-fork rehearsal (Phase 7 dress rehearsal): results, surprises, fixes

- **Status:** accepted (2026-11-25)
- **What ran:** `npm run fork:mainnet` (`scripts/fork-mainnet.ts`).
  - A **local Hardhat fork of HSK mainnet 177** at pinned block **30 605 293** (that block's base fee: **500 gwei**), with
    fresh fork-only keys.
  - The exact Phase 7 order: deploy (`contracts/scripts/deploy.ts`, `HSK_NETWORK=mainnet`, the REAL Bridged USDC
    `0x054e…8D0a`, frozen bytecode only) → verify:deployment → 3 sellers → open-registry replay (re-signed for 177) →
    sandbox mandate → one HSP-rail purchase (payment tx on a local 84532 node) → one direct-rail purchase (forked Bridged
    USDC) → both receipts verified 5/5 → an audit export (the cron's path).
  - **Nothing was broadcast to 177.** Every sender passed the fork guard (`assertMainnetForkRpc`: `CHAINPE_MAINNET_FORK=1`
    + loopback + `hardhat_metadata` = a fork of 177), and the guard tests prove the real RPC is refused.

## Gas at the real 177 base fee (500 gwei)
| Step | Txs | Gas | HSK |
|---|---|---|---|
| deploy (4 contracts + 2 proxies + bootstraps) | 10 | 12 247 686 | **6.124** |
| register 3 sellers (data: URIs) | 9 | 2 838 387 | 1.419 |
| one open-registry outside seller (mint + unset + bind) | 3 | 466 237 | 0.233 |
| one mandate (register) | 1 | 334 055 | 0.167 |
| one HSP-rail payment (reserve + settle + anchor) | 3 | 958 061 | **0.479** |
| one direct-rail payment (reserve + transfer + settle + anchor) | 4 | 999 767 | **0.500** |

**Mainnet budget.** Plan: deploy once, 3 sellers, ≤ 5 outside sellers, 4 mandates, 6 + 20 HSP-rail payments (evidence +
`/try`), 4 direct-rail payments. With ≥ 2× headroom: **deployer 17.5 HSK · Guardian writer 29 HSK · principal 1.4 HSK**
(+ agent 0.1, smoke 0.2). The Phase 7 unlock caps 177 at 50 HSK per session ledger.

## Surprises → fixes (each with a regression test)
1. **The public 177 RPC rate-limits.** HTTP 429 on about 40 % of a fork's state reads during the deploy burst. The
   Guardian, cron and sellers will hit the same RPC on Dec 1.
   - Fix: `TxSender` RPC clients now retry 429 / 5xx with backoff (`retryCount: 3`, 500 ms). Test: `fork-guard.test.ts`
     "rides out HTTP 429s".
   - The rehearsal reads through a local queueing / retrying / caching proxy.
   - MANUAL-TASKS asks for a second (keyed) 177 RPC as `HSK_RPC_FALLBACK_URL` if one can be had.
2. **Deploy gas is lower than estimated:** 12.2 M gas / 6.1 HSK, not 19.3 M / 9.7 HSK (Phase 3's estimate included
   verification retries). The budget numbers are updated in `deploy.md` and MANUAL-TASKS.
3. **Bridged USDC on 177 is thinly traded.** No holder appeared in 60 000 blocks of `Transfer` logs, so the rehearsal
   funded its payer by writing the FiatToken v2.2 balance slot (9) **on the fork only**.
   - Phase 7 impact: the "≥ 5 Bridged USDC by Nov 30" manual task is on the critical path for the direct rail, so buy or
     bridge early. Without it, mainnet runs the HSP rail only (labelled).
4. **Hardhat needs a hardfork history for chain 177** to fork it. Added `chains: {177: {hardforkHistory: {cancun: 0}}}`
   to the Hardhat network config (no compiler setting changed: `freeze:check` OK).
5. **Sending to 177 needed a fenced exception for the fork only.** It is used by both the node-kit `TxSender` and the
   Hardhat guard twin, plus `CHAINPE_DEPLOYMENTS_FILE` support for a loopback fork. The allowlist itself is untouched
   (177 still refused; `fork-guard.test.ts` proves it).
6. Slow first fork reads made the default 10–15 s RPC timeouts too short. Fork mode only: 300 s in `TxSender` and
   `registerAgent`.

## Fidelity limits (deviations, honest)
- **Contract level for the payment flows.** The rehearsal makes the Guardian's own chain calls (`reserveTx` /
  `settleTx` / `anchorTx` / `transferWithAuthorizationTx`). It does not run the Guardian, co-signer, HSP mock and seller
  **processes** against the fork: their `HSK_CHAIN_ID=177` bring-up is the `mainnet-day.md` runbook, and the mainnet
  Guardian refuses a loopback co-signer (ADR-007 D7).
- The HSP-rail payment tx lives on a local 84532 node. The receipt verifies 5/5 against it.
- The direct-rail payer was funded by a fork-only storage write, not by an impersonated transfer (surprise 3).

## How to reverse
Fork mode exists only behind `CHAINPE_MAINNET_FORK=1` with a loopback RPC; remove the env var and nothing changes.
