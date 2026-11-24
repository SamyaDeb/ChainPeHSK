# ADR-007 — Phase 3 decisions: S1 release hardening, confirmation depths, tx sender, seller data, registration hosting, principal binding, co-signer placement

- **Status:** Accepted, 2026-11-24 (Phase 3). **Owner review requested before the Nov 30 freeze** (MANUAL-TASKS).
- **Protocol (Phase 3 §4):** one research agent (read-only facts, measured with read-only RPC calls) → two advocates in
  parallel (A: minimal set, B: stronger set) → one rebuttal round each → an independent judge given the frame, the
  evidence and both final arguments (not the lead's leaning). The verdict is implemented **without override**; one
  interpretation is recorded under D1. Seven related questions were batched into one debate (allowed by §4).
- Frame + evidence: below; the advocates' and judge's texts are summarised here (the session's scratch files are not kept).

## Evidence (research agent; sources in brackets)
- HSK testnet 133: `eth_chainId` 0x85; **2.0 s** blocks (latest vs latest−200; Blockscout `/api/v2/stats` `average_block_time 2000`);
  EIP-1559, base fee **1 gwei** flat; OP-Stack L2 on Ethereum Sepolia (`L1Block` predeploy `0x4200…0015` `version()` 1.5.1-beta.1,
  `number()` tracks the Sepolia head); `safe` = `finalized`, **45–55 min** behind latest (two samples); `eth_getLogs` ≤ **5 000**
  blocks (`-32602 block range too large`); one public RPC only (docs, viem `hashkeyTestnet`). HSK mainnet base fee **500 gwei** (lead, read-only).
- Base Sepolia 84532: **0.2 s** blocks; base fee 0.005 gwei; `safe` −38 s, `finalized` −18 min; `eth_getLogs` ≤ **200** blocks
  (`-32614 eth_getLogs is limited to a 200 range`). Ethereum Sepolia: 12.3 s; ≤ 50 000 (10 k fine).
- Blockscout testnet `/api?module=block&action=eth_block_number` answers; v7.0.2. `@nomicfoundation/hardhat-verify` 2.0.13:
  `etherscan.customChains`, non-empty apiKey required (`src/internal/etherscan.ts:314-326`), a `blockscout` option exists.
- viem 2.58.4: `createNonceManager` (in-memory, `pending` count), `fallback` transport (per-request rotation, ranking),
  `waitForTransactionReceipt({confirmations, timeout, onReplaced})`; no persisted pending set, no fee-bump replacement.
- Co-signer holds only MPC share B + a P-256 TLS key (no secp256k1 key). `release` accepts any non-zero cancel hash; the
  contract cannot know whether a reservation was co-signed. Rule 10 (ADR-006) bounds the S1 exposure off-chain.
- Data: Upbit/Bithumb public KRW tickers and Frankfurter (ECB USD/KRW) answer without a key; KRX JSON endpoint returns an
  error page without a session; ECOS needs a key (excluded). OFAC SDN CSV via treasury.gov redirect: 5.86 MB, 91 ETH
  addresses, Last-Modified 2026-11-23 (public domain, US federal work). Translation example was a stub.
- Registration file ≈ 574 B (≈ 800 B as base64 data: URI) ⇒ ≈ 0.6–0.7 M gas to store; the loader accepts `data:`.

## Verdicts (judge)

| # | Question | Verdict | Risk to watch |
|---|---|---|---|
| D1 | S1 release hardening | **(a) keep `MandateRegistry.release` as is + Guardian-side rule (off-chain (c)): RELEASE_UNSIGNED only when no signature can exist; otherwise a real `cancelAuthorization` tx hash or 0 after `validBefore` (+30 s). No `arm()`.** Plus: the co-signer **refuses to start if its journal is missing while share B exists**; back the journal up. T17 wording: "bounded and detected". | Rule 10 rests on the journal + live RPC reads — fail closed on RPC errors (it does), never lose the journal |
| D2 | Confirmation depth | **One shared table, depth only (no `safe`/`finalized` on the hot path): 133/177 → 5 (≈ 10 s), 84532 → 50 (≈ 10 s; overruling both advocates' 10 = 2 s), 11155111 → 3 (≈ 37 s).** Used by the tx sender, the Guardian's payment check, the seller's check and the co-signer (its `MIN_CONFIRMATIONS=1` default removed; refuses a chain with no row). Replacement by wall clock (stuck after 30 s). `safe` only in an async ledger audit. | 177's block time unmeasured → measure on Dec 1 |
| D3 | Tx sender | **Keep the in-house TxSender** (both advocates converged): persisted pending set, replacement, single-RPC consistent checks are not in viem. Fix the 84532 timing (D2). | Replacement never ran under real congestion → watch the first testnet runs |
| D4 | Seller data | **Hybrid by context:** e2e/CI and the recorded demo use **committed, dated, SHA-256-hashed snapshots** by default; the deployed `chainpe start` seller uses **live** Upbit/Bithumb/Frankfurter with automatic snapshot fallback on error/429; OFAC: the committed SDN snapshot is always loaded at start, refreshed live daily; translation: Claude when `ANTHROPIC_API_KEY` is set, otherwise a glossary labelled "glossary (no LLM)". Every answer carries `source`, `asOf`, hash. | Stale snapshot labels → `asOf` visible in the Korean output |
| D5 | Registration hosting (testnet) | **`register` → `setAgentURI(data: URI that names its own agentId)`** now; switch to https by one `setAgentURI` once a host exists. Mainnet: https if the host + DNS are live by Nov 30, else data: too. Amend ADR-005 D7 to "https **or data:** off-local". Cap data: size (8 KiB) + validate. | Loader accepts data: everywhere → size cap + schema check |
| D6 | HIGH-1 principal binding | **Co-signer principal allowlist only (rule 11 `PRINCIPAL`, required, empty = refuse all).** No consent kind, no `register` ABI change before the freeze. Publish the allowed principals on /proof (known limit: outside verifiers rely on that list). | Misconfigured allowlist on mainnet → assert at start |
| D7 | Co-signer placement | **Local separate process on testnet only**, own env/data dir/port, labelled "testnet: both shares on one machine, not 2-of-2 security" (deviation from ARCHITECTURE §4 "separate host preferred"). **Mainnet hard gate:** MPC on 177 requires a non-loopback co-signer URL with the pinned fingerprint; otherwise `SIGNER_BACKEND=local`. | The testnet label dropped from the submission → keep it on /proof and README |

### Arguments in brief
- **A** (minimal): rule 10 already bounds S1 to the budget; new immutable code 6 days before the freeze is the least reversible
  risk; `arm()` locks budget ≈ 1 h after every post-arm refusal/crash (T12 harm) and still leaves the principal path open; tags are
  unusable on 133 (safe lags ~50 min); viem's in-memory nonce manager cannot survive restarts or replace stuck txs; data: URI is
  self-contained and cheap on testnet; payer consent would be signed by the same co-signer whose policy is the allowlist.
- **B** (stronger): an on-chain `arm()` makes "co-signed ⇒ armed" contract-enforced and visible to /proof; 133 → 5 and 84532 → 10
  are cheap against a 5-min quote; the 84532 table rested on a wrong (10×) block time; snapshots make the demo reproducible; https
  now avoids a mainnet migration; on-chain payer consent is public evidence; a same-user local co-signer is effectively one key.
- **Rebuttals:** B conceded D3 and the D6 cost; A conceded D2 depths (84532 10, Sepolia 3, time-based replacement), the D4 merge and
  the D7 labelling. The judge took A on D1/D5/D6/D7, B's depth argument further on D2, and a context split on D4.

## Implementation (this phase)
- D1: `packages/guardian/src/engine.ts` `stepRelease` throws before sending `RELEASE_UNSIGNED` for a reservation with
  `maybeSigned`/`signature` (interpretation: a **definitive co-signer refusal** also proves no signature exists, so
  `COSIGN_REFUSED → RELEASE_UNSIGNED` stays immediate — the judge's text names "no sign.req reached the co-signer"; a refusal
  is the stronger fact, and blocking it would recreate the T12 harm the judge rejected). Co-signer `ensureJournal()`
  (`packages/cosigner/src/server.ts`), journal marker created by keygen, `COSIGNER_ALLOW_FRESH_JOURNAL` for loopback dev/e2e only.
- D2: `packages/node-kit/src/chain/confirmations.ts` (+ CJS twin `contracts/scripts/lib/guard.ts`, pinned by `contracts/test/Guard.test.ts`);
  Guardian `verifyPaymentTx({minConfirmations})`, seller `verifyPaid`, co-signer default depth; `stuckMs` replaces `stuckBlocks`.
- D3: `packages/node-kit/src/chain/sender.ts` used by the Guardian writers, the hsp-mock relayer, the buyer agent key, seller
  registration and every testnet script; `indexer.ts` (`scanLogs`, `getEventsChunked`, `blockAtOrBefore`) replaces every
  `getContractEvents({fromBlock: 0n})` (which public RPCs reject).
- D4: `examples/sellers/{kr-market-data,sanctions-screen,translate-en-kr}`, `examples/sellers/lib/{sources,capture-snapshots}.mjs`.
- D5: `scripts/register-sellers.ts`, `packages/seller/src/registration.ts` (`agentURI` may be a function of the agentId), buyer
  loader 8 KiB data: cap.
- D6: co-signer rule 11 + refusal code `PRINCIPAL`, `COSIGNER_ALLOWED_PRINCIPALS`; `reservationOf` returns the principal (ADR-008).
- D7: `scripts/lib/stack.ts` / `scripts/testnet-up.ts`; Guardian config refuses a loopback `COSIGNER_URL` with `HSK_CHAIN_ID=177`.

## How to reverse
- D1: add `arm()` + co-signer rule 3' in a new contract version (redeploy; ADR-006 S1 notes the trade-off).
- D2: per-process `CONFIRMATIONS_<chainId>=N`, or edit the table (both copies; the Guard test fails if they drift).
- D3: the `TxSender` interface is the only seam — swap its internals.
- D4: `MARKET_SOURCE` / `SDN_SOURCE` / `TRANSLATE_ENGINE` env.
- D5: `SELLER_BASE_URL=https://… npm run register:testnet` (one `setAgentURI` per seller).
- D6: payer consent can be added in a new contract version; rule 11 stays.
- D7: point `COSIGNER_URL` at the real host (ops/cosigner/README.md); the local process is not started then.
