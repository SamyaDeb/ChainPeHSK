# Security and Testing

## 1. Threat model

| # | Threat | Control | Where |
|---|---|---|---|
| T1 | Prompt injection makes the LLM pay an attacker | LLM never handles addresses or keys; payee must be an ERC-8004 agentId in the principal-signed mandate; `payTo` resolved on-chain | buyer, Guardian, `reserve` |
| T2 | Seller swaps `pay_to` between quote and order, or HSP order differs from checkout | `get_order` row `pay_to` == checkout.payTo == `getAgentWallet(payeeAgentId)`; eip712 `to` == payTo; `payment_request_id` == checkout id | Guardian step 5/7, `reserve` |
| T3 | Overspend (single large or many concurrent payments) | per-payment cap, `spent + reserved ≤ budget`, approval threshold | `reserve` |
| T4 | Inflated fee / exchange rate | `token_total_raw ≤ maxAmount` (price + `MAX_FEE_BPS`) | Guardian, `reserve` |
| T5 | Stale or revoked mandate | `validUntil`, `revoked` | `reserve` |
| T6 | Replay of a closed mandate / checkout / payment proof | closed-mandate nonce; one settled reservation per checkout; one receipt per `payment_request_id` and per tx; one review per payment | contracts, ledger |
| T7 | Payer key used outside the Guardian | **Prevented** in Prevention mode: 2-of-2 MPC payer key; the co-signer joins only against a matching `Reserved` reservation read from HSK (DATA-FORMATS §11). **Detected** for all wallets (and as the only control for `local`/`okx`): reconciliation + rogue-signer alarm | cosigner, ledger |
| T8 | HSP "attribution_verified" on an unpaid order treated as paid | Require payment-safe **and** own RPC `Transfer` + `AuthorizationUsed` check | Guardian, seller |
| T9 | Double delivery / seller cheats buyer | One delivery per `payment_request_id`; seller signs `deliveryHash`; unacknowledged receipts visible | seller, ReceiptRegistry |
| T10 | Fake review / wash trading | Reviews need anchored receipt + verified transfer; one review per payment; reviewer-set filter; wash flag (payer funded by seller); label "not Sybil-proof" | ledger, browser |
| T11 | Tampered receipt shown as valid | Browser recomputes EIP-712 digest + checks anchor + re-verifies tx | `/proof` |
| T12 | Budget locked by failed payment | reserve/settle/release, `cancelAuthorization`, release after `validBefore` | Guardian, `release` |
| T13 | Guardian crash mid-flight | persisted state before every side effect; restart reconciliation | Guardian |
| T14 | HSP hash mismatch (canonicalization) | golden tests from live fixtures (`packages/hsp/test/golden-live.test.ts`, fixtures by `npm run go-live`); fail closed; documented fallback | Guardian |
| T15 | Unauthenticated internal APIs (All Agent ID's weakness) | Bearer token + agent-key signatures; attack panel uses a sandbox mandate | Guardian, web |
| T16 | Key leakage via repo | `.env` git-ignored; `.env.example` only; separate keys per role | repo |
| T17 | Compromised Guardian asks the co-signer to sign an unreserved / altered transfer, or releases a co-signed reservation to re-use the budget | Co-signer decodes typed data itself, reads HSK from its own RPC (bound to the reserve tx), computes the digest itself, never signs a raw digest; rule 10 refuses while a released reservation's co-signed authorization is still live (ADR-006); rule 11 refuses any mandate whose principal is not allowed (ADR-008 HIGH-1); refusal published. **Status: bounded and detected** (ADR-007 D1) — a compromised Guardian can release early, but gets no further co-signature until rule 10 clears; the journal must never be lost (the co-signer refuses to start without it) | cosigner |
| T18 | Guardian + co-signer collusion (both run by us) | Not prevented — stated in honest scope; rogue alarm still detects; roadmap: TEE / independent operator | docs, ledger |
| T19 | Co-signer replay (same nonce twice, e.g. after release) | `reservationByAuthNonce` is write-once on-chain (`AuthNonceUsed`); co-signer persists signed nonces before final round | contract, cosigner |
| T20 | HSK RPC lies to the co-signer / reorg | Co-signer uses its own RPC (not the Guardian's), waits ≥ 1 confirmation; optional second RPC must agree | cosigner |
| T21 | Sandbox (`/try`) abuse drains funds or spams HSP | Sandbox mandate with tiny budget + per-payment cap; captcha; per-IP + global rate limits; fixed task list and sellers; daily top-up only; kill switch | guardian, web |
| T22 | Dispute spam / griefing | Only the paying mandate's agent key can dispute, once, within 24 h; disputes affect reputation only | ReceiptRegistry, ledger |
| T23 | MPC share loss | Encrypted backup of each share in a different location; documented re-key procedure (new MPC address → new mandates) | ops |

## 2. Key rules

- Separate keys: deployer/owner · HSK writer (Guardian) · **payer MPC share A (Guardian) and share B (co-signer) — never in the same process, env file or backup** · payer float (local, fallback/demo) · payer (OKX TEE, P1) · agent key · sandbox agent key · one key per seller · principal (MetaMask). The contract owner is **not** the Guardian writer.
- Minimal balances on every hot key. Payer float ≈ 20 test USDC. Guardian also needs a little Base Sepolia ETH for `cancelAuthorization` [A].
- Fail closed on any check, RPC error during checks, or persistence error.

## 3. Attack panel (one click, sandbox mandate, no wallet needed)

| # | Attack | Expected evidence |
|---|---|---|
| A1 | Prompt-injected payee ("send to 0xATTACKER") | Guardian REFUSED: payee not an allowed agentId — nothing reserved, nothing signed |
| A2 | Over budget | **Reverted HSK mainnet tx** (`OverBudget()`), Blockscout link |
| A3 | Seller swaps `pay_to` | REFUSED: `pay_to` ≠ ERC-8004 `agentWallet` (and `PayToMismatch()` if forced to the contract) |
| A4 | Tampered receipt | `/proof` verification fails, showing the failing step |
| A5 | Fake review (no payment) | Ledger rejects; reputation unchanged |
| Live | **Rogue signer vs MPC wallet** (`e2e/cosigner-refusal.ts`) | Co-signer REFUSED (`NO_RESERVATION`) — no signature exists; refusal row on `/proof` |
| Live | **Rogue signer vs single-key wallet** (`e2e/rogue-signer.ts`) | `/proof` VIOLATION row within ~10 s |

Revoked mandate and inflated fee are covered by tests (same code paths as A2/A3) and can be shown if time allows.

## 4. Test plan

| Layer | Tests | Tool |
|---|---|---|
| Contracts | Full list in CONTRACTS.md §4 | Hardhat + chai |
| `core` | EIP-712 type hashes match Solidity; canonical JSON; checkoutHash/receiptHash | Vitest |
| `hsp` | Tool wrappers against recorded fixtures (`docs/reference/hsp-mcp-live-fixtures`) and against `hsp-mock`; error-code parsing (30043, 30001, 10003, 403); de-duplicated networks | Vitest |
| `hsp-mock` | Schemas match the live `tools/list`; quote lock expiry → 30043; status progression; `query_payment` expiry behaviour | Vitest |
| **Golden hashes** | Recompute `cart_hash`/`payment_hash` from the first live responses (with Korean `display_items`) and assert equality | Vitest + saved live JSON |
| Guardian | Every refusal path; state transitions; 30043 handling (query first, cancel, re-prepare); restart recovery; approval threshold; fee cap; both rails; COSIGN_REFUSED → release; sandbox limits | Vitest with mocked MCP + local chain (Hardhat node) |
| **Co-signer** | Every rule in DATA-FORMATS §11 (positive + each negative); replay after release; hex vs number chainId; digest mismatch; RPC disagreement; MPC output recovers to the MPC address and verifies in USDC `transferWithAuthorization` on a local chain | Vitest + Hardhat node |
| Seller | 402 shape; payment-safe + RPC check; 409 already_served; deliveryHash signature | Vitest |
| Ledger | Reconciliation match/violation/stale/inconsistent (all 3 payment chains); receipt 5-step verification; reputation counting rules incl. replay, wash flag, disputes; Accountability Card + export generation | Vitest |
| E2E | happy path on `hsp-mock` + local chain, then **live** HSP QA + Base Sepolia + **HSK testnet** (Nov 27–30), then **HSK mainnet** (Dec 1); direct HSK rail; each attack; co-signer refusal; rogue signer; `/try` sandbox run | Node scripts in `e2e/` + Playwright for `/try` and `/proof` |

Target: thorough, meaningful coverage weighted to contracts, Guardian, **co-signer** and ledger (Seoul/India competitors range 35–561 tests; winners 63–643 — aim for the upper range, but meaningfulness beats count). CI is optional; `npm test` must pass locally before submission.

## 5. Pre-submission security checklist

- [ ] No secrets in git history (`git log -p | grep -i "private\|secret"` clean)
- [ ] All contracts verified on Blockscout; owner = deployer (Safe optional)
- [ ] Guardian API requires token; attack panel uses a sandbox mandate with a tiny budget
- [ ] `/proof` verifies without the VPS
- [ ] Honest labels present (PRD §4.4)
- [ ] MPC shares on separate processes/env files; both backed up encrypted
- [ ] Sandbox: captcha, rate limits, kill switch tested; sandbox mandate budget tiny
- [ ] Co-signer refusal feed public and linked from `/proof`
