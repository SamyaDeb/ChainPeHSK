# Data Formats

All ChainPe signatures are **EIP-712**. Mandate types use AP2 v0.2 field semantics (AP2 allows "other VDCs"; we claim **"AP2-aligned (EIP-712 profile)"**, not SD-JWT conformance). Unknown constraints must fail evaluation (AP2 rule).

## 1. EIP-712 domains

| Types | Domain |
|---|---|
| OpenMandate, ClosedMandate, Approval, Checkout | `{ name: "ChainPe MandateRegistry", version: "1", chainId: 177, verifyingContract: <MandateRegistry> }` |
| Receipt, Delivery, Dispute | `{ name: "ChainPe ReceiptRegistry", version: "1", chainId: 177, verifyingContract: <ReceiptRegistry> }` |

(Binding to chainId + verifyingContract prevents cross-deployment replay.)

## 2. OpenMandate (≈ AP2 `mandate.payment.open.1`)

```
OpenMandate(
  address principal, address agentKey, address guardian, address payer,
  uint256 paymentChainId, address token,
  uint256 budget, uint256 maxPerPayment, uint256 approvalThreshold,
  uint256[] allowedPayeeAgentIds, uint16 minReputation,
  uint64 validAfter, uint64 validUntil, uint32 maxPayments, bytes32 salt)
```
Amounts are in the payment token's base units (USDC: 6 decimals). `maxPayments = 0` means unlimited (non-zero = P2 `agent_recurrence`).

| AP2 v0.2 | ChainPe field |
|---|---|
| `vct: mandate.payment.open.1` | implicit (type name); exported JSON includes `vct` |
| `cnf` (agent key) | `agentKey` |
| `payment.budget {max, currency}` | `budget` (+ `token`) |
| `payment.amount_range.max` | `maxPerPayment` |
| `payment.allowed_payees` | `allowedPayeeAgentIds` (ERC-8004 agentIds; payTo resolved on-chain) |
| `payment.execution_date {not_before, not_after}` | `validAfter`, `validUntil` |
| `payment.agent_recurrence.max_occurrences` | `maxPayments` (P2) |
| `payment.allowed_payment_instruments` | `paymentChainId` + `token` + `payer` |
| (ChainPe extension `io.chainpe.min_reputation`) | `minReputation` (evaluated off-chain) |

## 3. Checkout (seller-signed; ≈ AP2 `checkout_jwt` / `mandate.checkout.1`)

```
Checkout(
  uint256 sellerAgentId, address payTo, string flowId, string paymentRequestId, string merchantName,
  uint256 priceUsdMicros, uint256 paymentChainId, address token,
  bytes32 requestHash, uint64 expiresAt)
```
- Signed by the seller's `agentWallet` (must equal `payTo`).
- `checkoutHash` = EIP-712 digest of the Checkout (= AP2 `checkout_hash` / closed mandate `transaction_id`).
- `requestHash` = `keccak256(method ‖ ":" ‖ path ‖ ":" ‖ sha256(body))` — binds the quote to the request. Precisely (`@chainpe/core` `requestHash`): `method` upper-cased; `path` = the request path **including** the query string exactly as received (no normalisation); `sha256(body)` = lowercase hex without `0x` of the raw body bytes (empty body → sha256 of zero bytes); the UTF-8 string is keccak-hashed.
- `checkoutId` = `"cp-" + 24 random hex chars`. The seller sets HSP `details.id = checkoutId` in `create_order` (so HSP's `payment_request_id == checkoutId`), then signs the Checkout with `paymentRequestId = checkoutId` and the returned `flowId`. The binding is two-way: the signed Checkout names the HSP order, and the HSP order carries the Checkout's id. The Guardian verifies `get_order(flowId).payment_request_id == checkout.paymentRequestId`.

## 4. ClosedMandate (agent-signed; ≈ AP2 `mandate.payment.1`)

```
ClosedMandate(bytes32 mandateId, bytes32 checkoutHash, uint256 payeeAgentId, uint256 maxAmount, uint64 expiresAt, bytes32 nonce)
```
- `maxAmount` = checkout price in token units × (1 + `MAX_FEE_BPS`).
- `expiresAt` short (≤ 15 min) — AP2 "smallest practical exp".

### Approval (principal-signed, only above `approvalThreshold`)

```
Approval(bytes32 mandateId, bytes32 checkoutHash, address payTo, address payer, uint256 amount, bytes32 authNonce)
```
The approval card shows exactly `payTo`, `payer`, `amount` (= HSP `token_total_raw`) taken from `prepare_payment` — satisfying HSP's "show before signing" rule.

## 5. Receipt (≈ AP2 Payment Receipt)

```
Receipt(
  uint8 rail, bytes32 reservationKey, bytes32 mandateId, bytes32 checkoutHash,
  bytes32 paymentRequestIdHash, bytes32 flowIdHash, bytes32 cartHash, bytes32 paymentHash,
  uint256 paymentChainId, bytes32 paymentTxHash, address payer, address payTo, uint256 amount,
  bytes32 deliveryHash, uint8 hspStatus, uint64 issuedAt)
```
- `cartHash`, `paymentHash`: HSP's SHA-256 hex values as bytes32.
- `rail`: 0 = HSP (QA), 1 = direct HSK mainnet. For rail 1: `flowIdHash`, `cartHash`, `paymentHash` = 0 and `hspStatus` = 0; `paymentRequestIdHash = keccak256(checkoutId)`. On-chain (ADR-002): rail ∈ {0,1}; rail 0 requires `hspStatus ∈ {6,7}`; rail 1 requires `flowIdHash = paymentHash = 0` and `hspStatus = 0`. The rail-1 `cartHash = 0` rule is enforced by the Guardian at reserve time (the reservation's `cartHash` must be 0 for rail 1) and by the verifier — not by `anchor`, because `cartHash` is bound to the reservation. **These codes are frozen with the contracts on Nov 30.**
- `hspStatus`: 6 = payment-safe, 7 = payment-finalized (snapshot at anchoring).
- `deliveryHash` = `keccak256(response body bytes)`.

### Delivery (seller-signed)

```
Delivery(bytes32 checkoutHash, bytes32 deliveryHash)
```

### Dispute (agent-key-signed, ≤ 24 h after anchoring)

```
Dispute(bytes32 receiptHash, bytes32 reasonHash)
```
`reasonHash = keccak256(reason JSON)`; reason JSON `{ "code": "not_delivered" | "wrong_content" | "late" | "other", "note": "…", "receiptHash": "0x…" }` is published by the ledger next to the receipt.
- **Phase 5 (ADR-014 D3):**
  - Key order: `code, note` (≤ 280 characters), `receiptHash` (lowercase), produced by `buildDisputeReason`.
  - The buyer stores the exact bytes in `.data/<profile>/disputes/<receiptHash>.json`.
  - `ledger:cron` publishes them as snapshot kind `disputes`.
  - UIs show code + note only if the bytes hash to the on-chain `reasonHash`. The note is untrusted text, labelled
    "buyer's note — an unverified claim".
- **Window:** `block.timestamp ≤ anchoredAt + 24 h` (inclusive).

### AP2 export (JSON on `/proof`, for readers)

```json
{
  "status": "Success",
  "iss": "eip155:177:<ReceiptRegistry>",
  "iat": 1764000000,
  "reference": "<ClosedMandate EIP-712 digest>",
  "payment_id": "<HSP payment_request_id>",
  "psp_confirmation_id": "<HSP flow_id>",
  "network_confirmation_id": "eip155:84532:<paymentTxHash>",
  "io.chainpe": { "receiptHash": "...", "cartHash": "...", "paymentHash": "...", "deliveryHash": "...", "acknowledged": true, "hspSnapshot": { "...": "verbatim query_payment response" } }
}
```

## 6. Seller HTTP protocol

**402 response** (`application/json`):
```json
{
  "chainpe": 1,
  "settlement": "hsp",                       // or "direct-hsk" (then flowId empty, paymentChainId 177, token = HSK Bridged USDC)
  "checkout": { "sellerAgentId": "3", "payTo": "0x…", "flowId": "…", "paymentRequestId": "cp-…", "merchantName": "ChainPe",
                "priceUsdMicros": "500000", "paymentChainId": 84532, "token": "0x036C…", "requestHash": "0x…", "expiresAt": 1764000900 },
  "checkoutSig": "0x…",
  "checkoutHash": "0x…"
}
```
**Retry header:** `X-ChainPe-Payment: base64(JSON {checkoutHash, flowId, paymentRequestId})`.
**Success header:** `X-ChainPe-Delivery: base64(JSON {deliveryHash, sellerSig})`.
**Errors:** `402` (not yet paid / not safe), `409 already_served`, `410 expired`.

## 7. Guardian API (internal, authenticated)

- `POST /v1/pay` `{ mandateId, settlement: "hsp"|"direct-hsk", checkout, checkoutSig, closedMandate, agentSig, retries? }` → `202 {checkoutHash, state, …}`.
  Unknown top-level fields are rejected (no raw payee address can be smuggled in). `retries` (Phase 2, ≤ 2) are extra
  ClosedMandates for the **same** checkout, identical except `nonce`/`expiresAt`, each signed by the agent key: `reserve`
  consumes a closed-mandate nonce, so after the 30043 rule's cancel → release the next attempt needs a fresh one. They grant no
  extra authority (one active and one settled reservation per checkout on-chain). Without a retry the payment ends RELEASED.
- `GET /v1/payments/:checkoutHash` → public view `{state, rail, label, mock, paymentRequestId, flowId, reserveTx, paymentTx,
  settleTx, cancelTx, releaseTx, anchorTx, receiptHash, receipt, refusal, cosignRefusal, …}` (never the signature);
  long-poll with `?waitFor=SETTLED,REFUSED&timeoutMs=60000`.
- `GET /v1/payments/:checkoutHash/events` → SSE stream of every persisted transition (`event: state`, then `event: end`);
  `/try` reuses it in Phase 6.
- `GET /v1/payments/:checkoutHash/approval` → the approval card `{payTo, payer, amount, authNonce}` + the EIP-712 Approval to sign.
- `POST /v1/receipts` `{ checkoutHash, deliveryHash, sellerSig }` → `{receiptHash, anchorTx, acknowledged}`.
- `POST /v1/approvals` `{ checkoutHash, approvalSig }` (from the mandate page; Phase 2: a CLI/e2e helper signs it).
- `GET /health` (public). Everything else: `Authorization: Bearer <GUARDIAN_API_TOKEN>`; the buyer is bound by its agent-key
  signatures anyway. Refusals → `422 {error: "refused", code, detail}`; a duplicate checkout → `409`.

## 8. ERC-8004 registration file (seller)

Served at `https://<seller>/.well-known/agent-registration.json` and set as `agentURI`:
```json
{
  "type": "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
  "name": "EN→KR Translation Agent",
  "description": "Translates English to Korean. Paid per job through HSP.",
  "image": "https://…/logo.png",
  "services": [
    { "name": "web", "endpoint": "https://sellers.chainpe…/translate" },
    { "name": "A2A", "endpoint": "https://sellers.chainpe…/translate/.well-known/agent-card.json", "version": "0.3.0" }
  ],
  "x402Support": false,
  "active": true,
  "registrations": [{ "agentId": 3, "agentRegistry": "eip155:177:<IdentityRegistry>" }],
  "supportedTrust": ["reputation"],
  "io.chainpe": { "settlement": "hsp", "merchantName": "ChainPe", "priceUsd": "0.50", "paymentNetworks": ["eip155:84532"] }
}
```
`x402Support` is `false` because buyers must use the HSP flow, not a plain x402 client (honest).

## 9. ERC-8004 feedback file (P1)

```json
{
  "agentRegistry": "eip155:177:<IdentityRegistry>",
  "agentId": 3,
  "clientAddress": "eip155:177:<payer>",
  "createdAt": "2026-11-30T10:00:00Z",
  "value": 90, "valueDecimals": 0,
  "tag1": "chainpe", "tag2": "translate",
  "endpoint": "https://sellers.chainpe…/translate",
  "proofOfPayment": { "fromAddress": "<payer>", "toAddress": "<payTo>", "chainId": "84532", "txHash": "<paymentTxHash>" },
  "io.chainpe": { "receiptHash": "0x…", "paymentRequestId": "cp-…", "mandateId": "0x…" }
}
```
`clientAddress` is the buyer's **agent key** (`cnf`) — the MPC payer address never sends HSK transactions. `feedbackHash = keccak256(file bytes)`. Counted only if: receipt anchored, transfer verified on the payment chain, `clientAddress` == `agentKey` of the receipt's mandate, one review per payment, payer and agent key ∉ seller's own wallets, payer not funded by the seller (wash flag). A **disputed** receipt's review weight is set to 0 and the dispute counts as a negative signal.

### Payment-backed score (displayed next to the raw ERC-8004 count)

`score = Σ_i w_i · v_i / Σ_i w_i` over counted reviews, `w_i = min(amountUsd_i, 5)`; disputes add `v = 0` with `w = min(amountUsd, 5)`. Profile shows: raw reviews · payment-backed reviews · disputes · total settled volume · distinct paying mandates.

## 10. Canonical JSON (HSP hash verification)

Sort object keys alphabetically at every level; arrays keep order; no insignificant whitespace; strings as-is (do **not** escape non-ASCII — confirm against golden fixtures); numbers as given. Then SHA-256 → lowercase hex. See HSP-INTEGRATION.md §9. `@chainpe/core` offers `asciiEscape` (Python-style `\uXXXX`) as a switch; Go-style escaping of `<`, `>`, `&` (field notes) is **not** implemented — keep those characters out of cart labels until the golden tests show which form HSP uses.

## 11. Co-signer protocol (Prevention mode)

**Channel (ADR-005 D3/D4):** one WSS connection with **mutual TLS**; the co-signer accepts only the Guardian client certificate
whose SHA-256 fingerprint it pins, and the Guardian may pin the co-signer's server certificate. Keygen is **not** on this channel
(a separate one-shot `chainpe-cosigner keygen` ceremony on its own port). Public, read-only HTTP on a second port:
`GET /health`, `GET /v1/refusals`, and (Phase 5, ADR-014 D1) `GET /v1/approvals`. The approvals feed has one record per
completed 2-of-2: `{at, kind, from, nonce, reservationKey, paymentChainId, token, digest, rulesPassed, rulesetVersion}`.
The fields are allowlisted; there is no session id, signature, share or certificate.

**Session request** (Guardian → Co-signer): `{ tag: "sign.req", reqId, kind: "transfer" | "cancel", typedData /* exact eip712 from
prepare_payment, the Guardian-built one for rail 1, or a CancelAuthorization */, claimedDigest, reservationKeyHint, reserveTxHash }`.
The co-signer **issues the `sessionId`** (`cs-<uuid>`) and answers `{ tag: "<reqId>/res", ok: true, sessionId, digest, rulesPassed }`
or `{ ok: false, refusal }`; then the DKLs23 rounds run tagged `<sessionId>/S1…S4`. `claimedDigest` lets the co-signer detect a
mismatch (rule 9); it always computes the digest itself and signs only that. A dropped socket aborts the session.

**Rules — the co-signer derives everything itself; all must pass** (`packages/cosigner/src/rules.ts`):
1. `typedData.primaryType == "TransferWithAuthorization"` (kind `transfer`) or `"CancelAuthorization"` (kind `cancel`); domain has
   exactly `name, version, chainId, verifyingContract`; `chainId` (hex or number, normalized) and `verifyingContract` parse.
2. `from` (`authorizer` for a cancel) == the MPC address this co-signer holds a share for.
3. `(key, r, paymentChainId, token, mandateRevoked, mandateValidUntil) = MandateRegistry.reservationOf(from, message.nonce)` read on HSK from the co-signer's **own RPC** at the confirmed height, after `reserveTxHash` — which must be a MandateRegistry tx carrying the `Reserved` event of **this** `(reservationKey, authNonce)` — has ≥ 1 confirmation on every configured RPC; `key != 0`. With a second RPC configured, both must agree. Any RPC error → refusal (fail closed; published as `rpc_error`, never the raw error).
4. `r.status == Reserved` (not Settled/Released).
5. `message.to == r.payTo`; `message.value ≤ r.amount`; `message.validBefore == r.validBefore`. *(transfer only)*
6. Domain `chainId == paymentChainId` and `verifyingContract == token` (from the mandate).
7. Mandate not revoked and within validity by HSK chain time (read in the same call). *(transfer only)*
8. Not previously co-signed for `(kind, from, nonce)` (persisted, fsync before releasing the final round; in-flight guard).
9. The digest being signed equals `hashTypedData(typedData)`; a differing `claimedDigest` → `DIGEST`.
10. *(transfer only, ADR-006)* No transfer this co-signer co-signed earlier may be live outside the budget: for each such
    transfer whose reservation is now **Released**, its authorization must be cancelled (`AuthorizationCanceled`) or past
    `validBefore` on its payment chain (co-signer's own payment-chain RPC). Still live → `UNSETTLED_RELEASE`; used after its
    release → `UNSETTLED_RELEASE` permanently. (Each co-signed transfer is recorded, fsync'd, before the final round.)
11. *(ADR-008 HIGH-1)* The reservation's mandate **principal** (7th return value of `reservationOf`) is in
    `COSIGNER_ALLOWED_PRINCIPALS` (required; an empty list refuses everything) → else `PRINCIPAL`. Anyone can register a
    mandate that *names* our payer; only mandates signed by a principal we serve may spend from it.

**Latest-height re-check + serialisation (ADR-009 A4):** existence and the reserve-tx binding are read at the confirmed
height; status, revocation and validity must also hold at `latest`. Transfer co-signs are serialised from the rule gate
through the final round, so rule 10 always sees every earlier co-signed transfer.

**Journal (ADR-007 D1):** `signed.jsonl` (rule 8), `cosigned.jsonl` (rule 10) and `journal.json` (bound to the share's
address) are part of the co-signer's security state: it refuses to start if the journal is missing while share B exists.
Back them up with the share and restore them together.

**Cancel kind (ADR-005 D8):** a `CancelAuthorization` can never move funds; the co-signer co-signs it only for its own key, for a
nonce with a `Reserved` reservation on the mandate's chain/token, once per nonce (separate replay key). It powers PAYMENT-LIFECYCLE
§3 rule 2 / 5(b) in MPC mode (cancel the live authorization, then `release(key, cancelTxHash)`). If refused, the Guardian waits for
`validBefore` instead.

**Refusal record** (published at `GET /v1/refusals`, newest first, mirrored into the ledger): `{ at, sessionId, kind, rule: "MALFORMED" | "NOT_MY_KEY" | "NO_RESERVATION" | "STATUS" | "PAYTO" | "AMOUNT" | "VALIDITY" | "CHAIN_TOKEN" | "REVOKED" | "REPLAY" | "DIGEST" | "UNSETTLED_RELEASE" | "PRINCIPAL", from, to, value, nonce, chainId, detail? }`. `detail` is text, partly derived from the request — UIs must render it as text, never HTML. Only public typed-data fields — never shares, keys or certificates. `MALFORMED` (rule 1) and `NOT_MY_KEY` (rule 2) were added after the Phase 0 spike (ADR-001); a mandate past `validUntil` is reported as `REVOKED` with `detail: "mandate expired"`; an RPC failure or disagreement as `NO_RESERVATION` with a `fail closed:` detail. The pure decoders are `@chainpe/core` `decodeTransferWithAuthorization` / `decodeCancelAuthorization` (normalise hex/number chainId, check the EIP-3009 struct, compute the digest).

## 12. Accountability Card (per payment, on `/proof`)

Pure function `buildCard` (`packages/ledger/src/card.ts`), computed in the browser from chain data (`collectCard`) and by
`ledger:cron` (snapshot kind `cards`). Shape (ADR-014 — extends the original example; `rulesPassed` is nullable):
```json
{
  "receiptHash": "0x…", "rail": "hsp", "label": "HSP mock",
  "authorized": { "principal": "0x…", "mandateId": "0x…", "mandateTx": "<hsk tx>", "budget": "5.00", "approval": "threshold-approval | mandate" },
  "requested":  { "agentKey": "0x…", "closedMandate": "<EIP-712 digest of the ClosedMandate in the reserve() calldata>" },
  "reserved":   { "guardian": "0x…", "reserveTx": "<hsk tx>" },
  "cosigned":   { "mode": "mpc | local | okx | unknown", "status": "co-signed (chain-proven) | single key (no co-signer) | not proven",
                  "cosigner": "<MPC payer address the co-signer holds share B of>", "rulesPassed": 11, "rulesSource": "co-signer records | none", "scope": "…" },
  "paid":       { "hsp": { "paymentRequestId": "cp-…", "flowId": "…", "status": "payment-safe", "attributionVerified": true, "label": "HSP mock" }, "tx": "<payment chain tx>", "paymentChainId": 84532, "amount": "0.20" },
  "delivered":  { "sellerAgentId": "3", "deliveryHash": "0x…", "acknowledged": true, "disputed": false, "disputeTx": "<hsk tx, when disputed>", "reasonHash": "0x…" },
  "anchored":   { "anchorTx": "<hsk tx>" },
  "verified": true,
  "liability":  "Authorized by principal 0x… up to 5.00 USDC; payment pre-committed against a reservation on HSK and co-signed by the 2-of-2 MPC payer against that reservation; 0.20 USDC settled through the HSP mock (not an HSP payment); seller agent #3 signed delivery 0x… and is accountable for its content (it signed that delivery hash — not a legal finding). All 5 verification steps passed.",
  "provenance": { "paid.tx": { "source": "chain-verified", "step": 4, "block": "…", "rpcHost": "…" }, "paid.hsp": { "source": "records", "note": "from our records (not verified in this browser) …" } }
}
```
- **Provenance per field:**
  - `chain-verified`: checked by verification step n in this session.
  - `chain`: chain events or calldata, not re-checked by a step.
  - `config`: network.json, pinned by hash.
  - `records`: our HSP status snapshot store, the co-signer's approval feed, or a published reason.
  - A missing or failed verification downgrades `chain-verified` → `chain`.
- **`approval`:** `threshold-approval` iff reserve() carried a non-empty `approvalSig` AND `amount > approvalThreshold`.
  Only then does the contract require the signature and check it against the principal.
- **`cosigned.status`:** `"co-signed (chain-proven)"` only for our MPC payer with step 4 verified (an EIP-3009 signature
  bound to the reserved nonce cannot exist without share B).
- **`rulesPassed`:** taken only from a co-signer approval record (`GET /v1/approvals`) whose (payer, nonce,
  reservationKey) equal the verified payment. The count is 11 (transfer, rule-10 ledger on), 10 (transfer, no ledger) or
  8 (cancel). Otherwise `null` ("unknown").
- **The liability line:** generated from FIXED fragments keyed by (label, approval, acknowledged, disputed, verified,
  co-sign status). There is no LLM. Only validated hex, integers and decimals enter it. All 288 combinations are
  snapshot-tested.

## 13. Audit export (per mandate)

Pure function `auditExport` (`packages/ledger/src/export.ts`). `ledger:cron` publishes it as
`export/<mandateId>.<sha12>.json|.csv` in each snapshot generation (`latest.json` → `exports`). `/proof` and the mandate
page generate the **same bytes** in the browser from chain data ("Download statement"). CSV columns (§13, plus `label`):
`issuedAt, rail, sellerAgentId, sellerName, amountUsd, tokenRaw, paymentChainId, paymentTx, hspPaymentRequestId, hspFlowId, hspStatus, reserveTx, settleTx, anchorTx, receiptHash, deliveryHash, acknowledged, disputed, approvalType, verified, label`

**Header block** (in the JSON `header`; `# key: value` lines in the CSV):
- mandate fields, principal
- budget / spent / reserved / remaining, from `MandateRegistry.getMandate` at the as-of block; remaining = budget − spent − reserved = `remaining()`
- `exportTime` = the as-of HSK block's timestamp (no wall clock)
- `asOf {hskChainId, hskBlock, hskBlockTime, paymentBlocks}` and `generationId`
- `verifierVersion` (a constant; no git sha in the bytes)
- the honest-scope `labels`. HSP mock rows are labelled, and `hspStatus` says "(HSP mock)". HSP fields are "from our
  records".

**Determinism (ADR-014 D2):**
- bigint fixed decimals
- UTC `YYYY-MM-DDTHH:MM:SSZ`
- rows ordered by (issuedAt, receiptHash)
- UTF-8, LF, one trailing newline
- canonical JSON (§10)
- every CSV cell through `csvCell`, which neutralises formula characters

**Identity:** the file's sha256, which is never written inside the file.

**Re-verification:** `npm run verify-export -- <file> | --latest` re-runs the 5 steps per row and checks that the file's
fields equal the chain's.

