# Payment Lifecycle

This is the exact sequence for one agent-to-agent purchase, and the Guardian's persisted state machine. It is the most failure-prone part of the system; follow it precisely.

## 1. Actors

Buyer agent (LLM planner + agent key `cnf`) · Seller (`chainpe start --settlement hsp`) · Guardian (Payment Agent, VPS, MPC share A) · **Reservation Co-signer (MPC share B)** · HSP MCP · HSK mainnet contracts · Ledger · Principal.

## 2. Happy path

| # | Step | Who | Detail |
|---|---|---|---|
| 0 | **Mandate** | Principal | Signs `OpenMandate` (DATA-FORMATS.md §2) in the mandate page; anyone submits `MandateRegistry.register(m, sig)` on HSK |
| 1 | **Discover** | Buyer | Read seller registration files from ERC-8004 IdentityRegistry on HSK; read `getAgentWallet(agentId)`; compute payment-backed score via `packages/ledger`; drop sellers not in `allowedPayeeAgentIds` or below `minReputation` |
| 2 | **Request** | Buyer → Seller | Plain HTTP request to the seller endpoint |
| 3 | **Quote** | Seller | `get_chain_config` (cached) → build cart (`details.id = checkoutId`, `display_items` label with seller agentId, `cart_expiry = now+15m`) → `create_order(merchant_name, pay_to = own agentWallet, cart_mandate)` → sign `Checkout` (EIP-712) → respond `402` with checkout + signature + `flow_id` + `payment_request_id` |
| 4 | **Authorize** | Buyer | Verify checkout signature recovers to `getAgentWallet(sellerAgentId)`; check price vs mandate; sign `ClosedMandate {mandateId, checkoutHash, payeeAgentId, maxAmount, expiresAt, nonce}` with agent key → `POST /v1/pay` to Guardian |
| 5 | **Load order** | Guardian | `get_order(flow_id)` (required before signing); verify `method_data` row: network/chain_id/contract_address match an enabled token and the mandate's payment chain + token; `pay_to` == checkout.payTo == `getAgentWallet(payeeAgentId)` |
| 6 | **Prepare** | Guardian | `prepare_payment(flow_id, payer = mandate.payer, protocol = "eip3009")` → `eip712`, `cart_hash`, `token_total_raw`, `quote_expires_at`, `payment_payload`, `payment_mandate_contents` |
| 7 | **Pre-sign checks** | Guardian | (a) `eip712.message.to == pay_to`, `from == payer`, `value == token_total_raw`, domain verifyingContract == token, domain chainId (hex string) == payment chain; (b) `token_total_raw ≤ closed.maxAmount` and within `MAX_FEE_BPS` of checkout price; (c) recompute `cart_hash` (canonical JSON of `get_order.cartmandate.contents`) == returned `cart_hash`; (d) `quote_expires_at` ≥ now + 60 s; (e) off-chain reputation ≥ `minReputation`. Any failure → **REFUSED** (nothing reserved, nothing signed) |
| 8 | **Reserve** | Guardian → HSK | `MandateRegistry.reserve(mandateId, closed, agentSig, amount = token_total_raw, payTo, authNonce = eip712.message.nonce, validBefore = eip712.message.validBefore, cartHash, approvalSig)` — reverts on any policy violation. If `amount > approvalThreshold` and no approval yet → state **AWAITING_APPROVAL** (approval card shows `pay_to`, payer, `token_total_raw`); quote may expire → re-prepare |
| 9 | **Co-sign** | Guardian + Co-signer | Signer backend `mpc` (P0): Guardian opens a DKLs23 session with the co-signer, sending the exact `eip712` + `reservationKey` hint. The co-signer **independently** decodes `from/to/value/validBefore/nonce`, domain `chainId`/`verifyingContract`, reads `MandateRegistry.reservationOf(from, nonce)` from its own HSK RPC, applies DATA-FORMATS.md §11 rules, and joins the signature only if all pass (once per nonce). Refusal → state **COSIGN_REFUSED** → release. Output: standard 65-byte signature. Backends `local` / `okx` sign alone (detection-only) |
| 10 | **Finalize** | Guardian | `finalize_payment(signature, payment_payload, payment_mandate_contents, cart_hash)` → `payment_mandate_json`, `payment_hash`; recompute `payment_hash` and compare |
| 11 | **Submit** | Guardian | `submit_payment(payment_mandate_json)` (long timeout) → `payment-submitted` |
| 12 | **Await safe** | Guardian | Poll `query_payment(flow_id, expected_merchant_name)` every 15 s; **snapshot every response**; require `status ∈ {payment-safe, payment-finalized}` **and** `attribution_verified == true` |
| 13 | **RPC check** | Guardian | On the payment chain: tx `status == 1`; exactly one USDC `Transfer(payer → payTo, token_total_raw)`; `AuthorizationUsed(payer, authNonce)` present |
| 14 | **Settle** | Guardian → HSK | `MandateRegistry.settle(reservationId, paymentTxHash)`; respond to buyer with `{paymentRequestId, flowId, txHash}` |
| 15 | **Deliver** | Buyer → Seller | Retry request with `X-ChainPe-Payment`. Seller independently: own `query_payment` + same RPC check (tx to **its** wallet), one-time-use per `payment_request_id` (409 if reused) → `200` + body + `X-ChainPe-Delivery {deliveryHash, sellerSig}` |
| 16 | **Anchor** | Buyer → Guardian → HSK | Buyer posts delivery evidence; Guardian calls `ReceiptRegistry.anchor(receipt, sellerSig)` (acknowledged). If the buyer never posts within 10 min, Guardian anchors with empty sellerSig (**unacknowledged**) |
| 17 | **Review** | Buyer (agent key `cnf` on HSK) | ERC-8004 `giveFeedback(...)` with `feedbackURI` → file containing `proofOfPayment` + receipt reference; counted only if the reviewer is the `agentKey` of the mandate that paid (DATA-FORMATS.md §9) |
| 17b | **Dispute** (optional, ≤ 24 h after anchor) | Buyer | Agent key signs `Dispute{receiptHash, reasonHash}`; anyone submits `ReceiptRegistry.dispute(...)`; ledger lowers the seller's payment-backed weight for that receipt |
| 18 | **Reconcile** | Ledger | Payment-chain transfers from every registered payer wallet must match a Settled reservation; else **VIOLATION** |

Timing budget: steps 6→11 must finish inside the 5-min quote lock; HSK blocks ≈ 2 s and MPC signing targets < 2 s, so reserve + co-sign add seconds, not minutes. The co-signer must wait for the `Reserved` event to be included (1 block) — the Guardian passes the reserve tx hash so it can wait on it.

## 3. Guardian state machine (persisted)

Persist one record per `reservationKey = keccak(checkoutHash, authNonce)` to disk (SQLite or JSON-lines) **before** every external side effect.

```
RECEIVED ─► ORDER_LOADED ─► PREPARED ─► CHECKED ─► RESERVED ─► SIGNED ─► SUBMITTED ─► SAFE ─► SETTLED ─► RECEIPTED ─► (DISPUTED)
   │            │              │           │           │           │           │          │
   └────────────┴──────────────┴───────────┴► REFUSED (no reservation, nothing signed)
                                           RESERVE_REVERTED ─► REFUSED (evidence: reverted HSK tx)
                                           AWAITING_APPROVAL ─► RESERVED | EXPIRED
                               RESERVED ─► (quote expired / prepare failed, NOT signed) ─► RELEASED
                               RESERVED ─► COSIGN_REFUSED (co-signer rule failed; evidence: refusal record) ─► RELEASED
                               SIGNED/SUBMITTED ─► FAILED ─► CANCELLING ─► RELEASED   (cancelAuthorization tx)
                               SIGNED/SUBMITTED ─► FAILED ─► WAIT_VALID_BEFORE ─► RELEASED (if cancel unavailable)
```

### Rules

1. **Never request a signature without RESERVED** (the co-signer enforces this independently in Prevention mode). Never re-sign while a previous authorization for the same checkout is still valid (before its `validBefore`) and not cancelled.
2. **30043 at finalize/submit:** first `query_payment(flow_id)`. If HSP already has the payment (submitted/processing/included/safe) → continue at step 12. If not → the signed authorization is live: **cancel** it (`cancelAuthorization` on the payment chain, PRD A3) → `release(reservationKey, cancelTxHash)` → re-prepare → new reserve (new `authNonce`) → sign.
3. **`payment-failed`:** record `status_reason` snapshot → cancel if not used → release.
4. **`payment-timeout`:** recoverable — keep polling; do **not** release while the authorization can still land.
5. **Release** is allowed when (a) nothing was signed, or (b) a `cancelAuthorization` tx was recorded, or (c) `block.timestamp > validBefore`. The contract enforces (c) or requires a non-zero `cancelTxHash` for (a)/(b): for (a) the Guardian passes the sentinel `RELEASE_UNSIGNED = keccak256("chainpe.release.unsigned")`; for (b) the real cancel tx hash. Both are verified by the ledger, not the contract (sentinel ⇒ the authNonce must never appear as `AuthorizationUsed` on the payment chain, else INCONSISTENT). `reserve` requires `now < validBefore ≤ now + 1 day` (ADR-004). **Guardian rule (ADR-007 D1):** the sentinel is sent only when no signature can exist — never requested, or a definitive co-signer refusal; a maybe-signed reservation is released only with a real `cancelAuthorization` tx hash or with 0 after `validBefore` + 30 s (`stepRelease` fails closed otherwise).
   - Principal releases (`release` by the principal) are only safe when the authorization is not in flight; the ledger flags a payment that lands for a Released reservation (it can no longer be settled or anchored). See ADR-004.
6. **Restart recovery:** on boot, for every record not in a terminal state, call `query_payment` (if within the ~15–40 min window) and do the RPC check, then resume or release. Use the snapshot if HSP no longer answers.
7. **Concurrency:** multiple reservations per mandate are allowed (`spent + reserved + amount ≤ budget`); at most one **active** reservation and at most one **settled** reservation per `checkoutHash` **within a mandate** (per-mandate namespaces since ADR-008; `reservationKey = keccak256(abi.encode(mandateId, checkoutHash, authNonce))`).
8. **Fail closed** on any mismatch, RPC error during checks, or snapshot write failure.

### Implementation (Phase 2, `packages/guardian/src/engine.ts`, ADR-005)

- **Store:** better-sqlite3 (`packages/guardian/src/store.ts`): one `payments` row per `checkoutHash` (optimistic version, every
  write in `BEGIN IMMEDIATE`), one `attempts` row per `reservationKey` with partial UNIQUE indexes for "one active" and "one settled"
  per checkout and one row per `authNonce` (rule 7), an `events` log (SSE) and every HSP response in `snapshots`.
- **Write-ahead intent states** are persisted **before** the side effect they name and resolved on restart (rule 6):

  | Intent | Side effect | Recovery |
  |---|---|---|
  | `RESERVING` | `reserve` tx (hash persisted as soon as it is sent) | `reservationByAuthNonce` set → `RESERVED`; tx reverted → `RESERVE_REVERTED`; nothing landed → `REFUSED` |
  | `SIGNING` | signer backend / MPC session | **maybe signed** → `FAILED` → cancel (or wait for `validBefore`) → `RELEASED` |
  | `SUBMITTING` | `submit_payment` (hsp) / `transferWithAuthorization` (direct) | hsp: `query_payment` shows a payment → `SUBMITTED`, else `FAILED` → cancel → release |
  | `SETTLING` | `settle` tx | reservation `Settled` on-chain → `SETTLED`, else re-send |
  | `CANCELLING` | co-signed `cancelAuthorization` tx on the payment chain | re-run; a cancel that fails because the authorization was **used** → `SAFE` (verify + settle, never release) |
  | `RELEASING` | `release(key, cancelTxHash \| RELEASE_UNSIGNED \| 0)` | reservation `Released` → `RELEASED`, else re-send |
  | `ANCHORING` | `ReceiptRegistry.anchor` | `receiptOfPaymentRequest` set → `RECEIPTED`, else re-send |

  Non-intent states re-run their (idempotent or read-only) step. `FAILED` always checks `authorizationState(payer, nonce)` first:
  a used authorization means money moved → find its tx (`AuthorizationUsed` log) → `SAFE` → own RPC check → settle. A failed RPC
  check after money moved leaves the payment `FAILED` with `stuck: true` for an operator (fail closed, never released).
- **Rule 2 in MPC mode:** the cancel signature is co-signed (DATA-FORMATS §11 "cancel kind"). After cancel → release, the new
  attempt uses a **pre-signed retry ClosedMandate** (DATA-FORMATS §7 `retries`), because `reserve` consumed the first closed-mandate
  nonce; the re-prepare yields a new `authNonce`. Without a retry the payment ends `RELEASED`. A `code: undefined` / transport error
  at submit leads to `query_payment` only (polling until payment-safe or the timeout), never to a re-sign (ADR-002).
- **Rule 8:** every unexpected error, store conflict (stale version, illegal transition) or RPC error stops the drive with the
  record in its last persisted state; boot recovery resumes it.
- **Tested:** every transition + a crash and restart at every persisted state (`packages/guardian/test/engine.test.ts`), and
  `e2e/restart-recovery.ts` (kill after SIGNED → resumes; kill after SIGNING → cancel + release).

## 4. Seller lifecycle

```
REQUEST ─► ORDER_CREATED (create_order) ─► QUOTED (402 sent) ─► PAID? (on retry: query_payment safe + RPC check) ─► DELIVERED (sign deliveryHash)
                                                    └─► EXPIRED (cart_expiry passed, no payment) — never re-order the same request automatically
```
- One delivery per `payment_request_id` (persisted `served` set; `409 already_served`).
- The seller never trusts the buyer's claim of payment; it uses its own HSP query + RPC check.

## 5. Rogue signer: prevention + detection (demo + safety)

**Prevention (MPC payer wallet).** `e2e/cosigner-refusal.ts` acts as a compromised Guardian: it opens an MPC session for a valid-looking HSP payment **without** calling `reserve`. Expected: the co-signer refuses (`NO_RESERVATION`), no signature exists, nothing reaches HSP; the refusal appears in the co-signer's public refusal feed and on `/proof` ("Blocked: unreserved signing attempt"). Variants tested: amount above reservation, wrong `to`, wrong token/chain, replayed nonce, reservation released/settled.

**Detection (any wallet, incl. single-key `local`/`okx`).** `e2e/rogue-signer.ts` uses a single-key payer wallet to run a full HSP payment **without** calling `reserve`.
- Ledger (browser + cron) scans USDC `Transfer` logs where `from` ∈ registered payer wallets on each payment chain (Base Sepolia, Eth Sepolia, HSK 177); any tx hash not equal to a Settled reservation's `paymentTxHash` → **VIOLATION** row on `/proof` within one polling interval (target ≤ 10 s; public RPC `eth_getLogs`).
- Also flag: reservations Reserved past `validBefore` without settle/release (**STALE**), and Released-with-cancel where the cancel tx is missing or the authorization was in fact used (**INCONSISTENT**).

Demo order: prevention first (MPC wallet — "the signature cannot be produced"), then detection on a single-key wallet ("what every other design relies on").

## 6. Direct HSK-mainnet rail (`rail = direct-hsk`)

Same steps 0–4, 7(a,b,e), 8, 9, 13–18 with these differences:
- No HSP calls. The seller's 402 carries `settlement: "direct-hsk"`, `paymentChainId: 177`, token = HSK Bridged USDC (`0x054ed45810DbBAb8B27668922D110669c9D88D0a`, EIP-712 name `"Bridged USDC"`, version `"2"`, read from the token's `DOMAIN_SEPARATOR` at boot).
- Guardian builds `TransferWithAuthorization{from: payer, to: payTo, value: price, validAfter: 0, validBefore: now+3600, nonce: random32}` itself; checks (a)/(b) apply to its own message.
- After co-sign, the Guardian's HSK writer submits `transferWithAuthorization(...)` on HSK and waits 1 confirmation → RPC check (step 13) → settle.
- Receipt `rail = 1`, `paymentRequestIdHash = keccak(checkoutId)`, `flowIdHash = 0`, `cartHash = paymentHash = 0`, `hspStatus = 0`.
- Labelled everywhere as **"direct HSK rail (not HSP)"**.
