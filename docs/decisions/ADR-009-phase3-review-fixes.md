# ADR-009 — Phase 3 end-of-phase review fixes

- **Status:** Accepted, 2026-11-24.
- **Process:** two fresh reviewer subagents ran in parallel with no access to the lead's reasoning: (a) **chain security**
  (contract changes, deploy/verify scripts, tx sender, chain-id and spend guards, key handling, the co-signer on a real
  chain, the live-HSP guard) and (b) **live-integration correctness** (the HSP live path vs HSP-INTEGRATION, golden hashes,
  the M1–M24 re-check, e2e evidence and labelling honesty, seller data, the chunked indexer). The lead verified each finding
  against the code before fixing it (where cheap, with the reviewer's reproduction: e.g. the SDK's `Unexpected content type`
  error, the OFAC tag counts). No advocate debate: every fix is local and covered by a test or a rehearsal run.

## (a) Chain security

| # | Sev | Finding (verified) | Disposition |
|---|---|---|---|
| A1 | HIGH | `contracts/scripts/register-sellers.ts` sent raw ethers txs, gated only by `CONFIRM_PUBLIC_DEPLOY` — `--network hsk` would hit mainnet unguarded | **Fixed:** local-only (refuses unless `hsk === "local"` and a loopback/in-process RPC); public chains use `npm run register:testnet` (TxSender) |
| A2 | MED | TxSender: a nonce error on a **replacement** re-signed the call at a fresh nonce → the call executes twice (register/mint/feedback really duplicate) | **Fixed:** once a hash of this nonce was accepted, a nonce error means "it was mined" → back to the receipt wait, never a new nonce |
| A3 | MED | TxSender: an ambiguous broadcast error (timeout/reset) dropped the hash + gas hold although the tx may land | **Fixed:** `isAmbiguous()` errors keep the hash and the hold and enter the receipt wait |
| A4 | MED | Co-signer read status/revocation at the confirmed height (up to depth−1 blocks stale) and ran transfer sessions in parallel → a release/revoke in the last blocks, or parallel requests, could escape rule 10 | **Fixed:** rules additionally read `latest` (same key, `Reserved`, not revoked, within validity); **transfer co-signs are serialised** from the rule gate through S4. Test "ADR-009 A4" |
| A5 | MED | "Loopback ⇒ local chain" heuristic (no spend ledger, depth 1, fresh journal) also applied to a tunnel/proxy to 133 | **Fixed:** TxSender and the co-signer's fresh-journal path ask `web3_clientVersion`; only Hardhat/Anvil/Ganache count as local, otherwise the public table + ledger requirement apply |
| A6 | MED | Guardian required the spend ledger only for a public HSK RPC; the USDC cap was skipped with a loopback HSK + public payment chain or live HSP | **Fixed:** required when any payment RPC is public or `HSP_MODE=live` |
| A7 | LOW | `CosignedLedger` dropped `at` on reload → rule-10 scans from now−2 days after a restart (DoS + heavy scans) | **Fixed** |
| A8 | LOW | Co-signer never checked its RPCs' chain ids | **Fixed:** `reader.assertChains()` at boot (HSK + every payment RPC) |
| A9 | LOW | `CONFIRMATIONS_<id>` / `COSIGNER_MIN_CONFIRMATIONS` could lower the depth on public chains | **Fixed:** both may only raise it above the table (non-local) |
| A10 | LOW | Co-signer RPC / rule-11 principal come from the Guardian's `.env` in the testnet stack | Accepted for testnet (same machine; ADR-007 D7 deviation). Phase 7: from `.env.cosigner` on the co-signer host (runbook) |
| A11 | LOW | `ensureJournal` only checked the marker | **Fixed:** `signed.jsonl` + `cosigned.jsonl` are created with the marker and required afterwards |
| A12 | LOW | Hardhat's dotenv loaded all of `../.env` (Guardian secrets) into the deploy process | **Fixed:** the wrapper sets `CHAINPE_NO_DOTENV=1` and passes only what Hardhat needs |
| A13 | LOW | LiveGuard: a non-numeric cap became NaN (guard off); latch not re-checked after pacing; 200 + `text/html` did not latch | **Fixed:** cap/interval validated (fail at start), latch re-checked after `pace()`, `Unexpected content type: text/html` latches |
| A14 | LOW | `pace` / `reservePayment` / `SpendLedger` check-then-append are not atomic across processes | Recorded. Worst case: two processes take one slot (≈ 2 req/s for a moment) or a cap is exceeded by one payment; at most one Guardian + a few sellers run per machine. A lock file is a Phase 4 hardening |
| A15 | LOW | `reservationByAuthNonce` is keyed by payer: anyone can register a mandate naming our payer and front-run a visible reserve with the same authNonce (`AuthNonceUsed`) | Recorded (griefing only — rule 11 prevents a signature). The Guardian re-prepares with a fresh nonce on a reverted reserve (existing `retries` path) |
| A16 | LOW | Redaction does not cover names like `GUARDIAN_HSK_WRITER_KEY` | Recorded (no such log exists; keys never enter log fields). Defence-in-depth item for Phase 4 |
| A17 | LOW | Spend accounting: `value` not counted; replacement holds over-count | Recorded (no caller sends value; over-counting is the safe side) |

## (b) Live-integration correctness

| # | Sev | Finding (verified) | Disposition |
|---|---|---|---|
| B1 | HIGH | Pre-sign check refused `validAfter >= now`; live bundles use `validAfter: now` (field notes) → the first live purchase would be REFUSED | **Fixed:** allowed up to now + 120 s skew (`VALID_AFTER_SKEW_S`); recorded as MOCK-ASSUMPTION M25 (live validAfter ∈ {0, ≈ now}) |
| B2 | HIGH | cart/payment hash recomputed only in the plain (non-escaped) variant; every cart label has non-ASCII (`·`, `→`, Korean) | **Fixed:** `HSP_CANONICAL=plain\|ascii` (Guardian checks + engine); go-live's golden output says which variant matched |
| B3 | MED | `go-live --dry-run-mock` would start a LIVE stack when the gate is open and label it mock | **Fixed:** `testnetUp({ forceMock })`; asserted |
| B4 | MED | A failed purchase left no fixtures for itself; go-live could capture an older payment under today's folder | **Fixed:** `testnet-hsp` records the checkout at the quote; go-live refuses a record older than the run |
| B5 | MED | Seller: one payment tx could unlock several deliveries (checked *some* AuthorizationUsed; served set keyed by checkout) | **Fixed:** on the HSK path the AuthorizationUsed nonce must equal the reservation's authNonce; a persisted set of served payment txs (409 `payment_already_used`) |
| B6 | MED | Cloudflare 200 + HTML did not trip the latch | **Fixed** (= A13) |
| B7 | MED | Evidence counted tx rows as payments (1 HSP payment = 4) | **Fixed:** payments counted once (the payment-chain transfer row) |
| B8 | MED | Restart drill's RELEASED check could not fail (`authorizationState` is true for used and cancelled) | **Fixed:** decided by `AuthorizationUsed` / `AuthorizationCanceled` logs; label cross-checked against `p.mock` |
| B9 | MED | OFAC parser kept only ETH-tagged addresses (missed USDT/USDC/ETC 0x entries) and one entity per address | **Fixed:** every 0x tag, all entities per address; snapshot re-captured: 100 entries, **94** addresses (was 90) |
| B10 | MED | M1–M24 observer: M1 logic inverted for the real `isError` shape; M7/M8/M16/M19/M6 "confirmed" without testing | **Fixed:** M1 parses the text content; M7 checks the documented per-network values; M8 recomputes when the rate is reported (else unobservable); M16 checks the documented order; M19 → unobservable; M6 checks the amount shape and base_fee |
| B11 | LOW | Direct-rail label check could not fail; its verification uses the Guardian's HSK RPC | **Fixed** check; output says the HSK read is **not independent** (133 has one public RPC) |
| B12 | LOW | The "independent" Base Sepolia RPC was also the Guardian's default fallback | **Fixed:** no default Guardian fallback; `setup()` asserts they differ |
| B13 | LOW | goldenCheck did not compare prepare vs finalize cart_hash nor the JWT `transaction_data` | **Fixed** (fails closed on a mismatch) |
| B14 | LOW | Seller texts: KR report did not say "snapshot" in Korean; `NaN%`; translate LLM-failure returned `null`; sanctions list age NaN with no date | **Fixed** |
| B15 | LOW | Preflight `hspE2e` required the mock relayer in live mode | **Fixed** |
| B16 | LOW | Indexer halved the range on 429 | **Fixed:** rate limits back off and retry the same range |
| B17 | LOW | 30043 at **prepare** ends REFUSED instead of a re-prepare (§8) | Recorded: safe (nothing reserved/signed); the buyer retries with a new request. Phase 4 can add the re-prepare |
| B18 | LOW | Gate checks only the IPv4 egress | Recorded: HSP calls go out over the same interface the allowlist names; if the VPS uses IPv6, put the IPv6 address on the line and check with `curl -6` manually |
| B19 | LOW | finalize contents not cross-checked against prepare contents + our signature | Recorded (the payment_hash check covers HSP's own consistency; field-level checks of the signed authorization already ran before signing) |

## Consequences
- New config: `HSP_CANONICAL`, `CHAINPE_NO_DOTENV` (wrapper-internal). The co-signer refuses to start with an incomplete
  journal or a mismatched RPC chain.
- HSP-INTEGRATION §15 gains **M25** (validAfter skew). DATA-FORMATS §11: rules read at the confirmed height **and** at latest;
  transfer co-signs are serialised.

## How to reverse
Each fix is local and named in code comments (`ADR-009 …`); tests: `packages/cosigner/test/rules.test.ts` (A4),
`packages/node-kit/test/chain.test.ts`, `packages/hsp/test/*.test.ts`, `packages/seller/test/examples.test.ts`, and the
rehearsal e2e scripts.
