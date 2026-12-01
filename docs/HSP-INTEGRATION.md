# HSP Integration Guide

Everything here is sourced. Live tool schemas are saved in `reference/hsp-mcp-live-fixtures/` (recorded from the real server by another team on 2026-11-01). Official REST docs are in `reference/hsp-official-docs/`. Field notes from the only team with many live payments are in `reference/field-notes/hsk-meter_HSP_STATUS.md`.

## 1. Access

| Item | Value | Label |
|---|---|---|
| Endpoint | `https://mcp-qa.hashkeymerchant.com/` — Streamable HTTP, config key `hsp-agentic-payment` | [V] guide |
| Health | `GET /health` → `{"status":"ok"}` (process is up; says nothing about your access) | [V] |
| Credentials | None for us. "App Key and App Secret are centrally managed by the HSP server" | [V] |
| Allowlist | Send the real public egress IP to HSP Ops and **wait for confirmation**; contact HSP again if the IP changes. Blocked = Cloudflare 403 "Sorry, you have been blocked" — **stop, do not retry** | [V] |
| Our IPs | VPS `189.72.154.215`, IPv6 `2a02:4780:63:daeb::1`; home `<home IP, redacted>` (dynamic; changed to `<later home IP, redacted>` on 2026-11-26 → live HSP goes through the VPS, ADR-026) | [V] |
| Channels | India-edition allowlist Google Form (see REFERENCES.md); Telegram @w3frances; dingyunpeng@hashkey.com; Seoul group `t.me/+o8jNDBE_cf44NWFl` | [V]/[T] |
| Protocol version | `2025-06-18`; server advertises `tools.listChanged` | [T] fixture |
| Client | `@modelcontextprotocol/sdk` `StreamableHTTPClientTransport`; match tool names by suffix (clients may prefix them) | [T] |
| Results | Read `structuredContent` if present, else parse text content; on `isError`, extract the 5-digit gateway code | [T] |

The REST merchant hosts (`merchant-qa` / `merchant-stg.hashkeymerchant.com`) are Cloudflare-blocked for teams and REST credentials are not issued — **use MCP only** [T].

## 2. The 8 tools (live schemas)

| Tool | Required input | Key outputs |
|---|---|---|
| `get_chain_config` | — | `networks[]` (`chain_id`, `name`, `display_name`, `is_testnet`), `tokens[]` (`address`, `chain_id`, `decimals`, `symbol`, `name`, `version`, `payment_protocol`, `permit2_spender`) — flat, joined by `chain_id` |
| `create_order` | `merchant_name`, `pay_to`, `cart_mandate` (object; optional `redirect_url`) | `merchant_name`, `payment_request_id`, `flow_id`, `payment_url` |
| `get_order` | `flow_id` | `payment_request_id`, `cart_mandate_id`, `merchant_name`, `method_data`, `payment_amount`, `status`, `base_fee`, `gas_fee_configs[]`, `cartmandate` |
| `estimate_fee` | `payment_request_id`, `payment_payload` (std-base64 x402 v2; signature may be empty), `merchant_name` | `token_total_raw`, `quote_expires_at`, `token_usd`, `gas_fee` |
| `prepare_payment` | `flow_id`, `payer`, `protocol` (`eip3009` \| `permit2`) | `eip712`, `cart_hash`, `token_total_raw`, `quote_expires_at`, `pay_to`, `payer`, `payment_request_id`, `payment_details_id`, `payment_details_total`, `payment_payload`, `payment_mandate_contents` |
| `finalize_payment` | `signature` (0x, **65 bytes**), `payment_payload` (object, unmodified), `payment_mandate_contents` (object, unmodified), `cart_hash` | `payment_mandate_json`, `payment_hash`, `cart_hash` |
| `submit_payment` | `payment_mandate_json` (string; top level only `payment_mandate`) | `data`; success → `payment-submitted` |
| `query_payment` | `expected_merchant_name` + (`flow_id` \| `payment_request_id`) | `status`, `attribution_verified`, `merchant_name`, `payment` (`tx_signature`, `network`, `to_pay_address`, `payer_address`, `status_reason`) |

Notes [V from tool descriptions unless marked]:
- **After `create_order`, call `get_order` with `flow_id` before signing.**
- `prepare_payment` locks the quote internally (calls `estimate_fee`), so we skip `estimate_fee` in the normal path.
- Sign **only** the returned `eip712`; do not change domain or message. `eip712.domain.chainId` arrives as a **hex string** (e.g. `"0x14a34"`) [T].
- `submit_payment` can be slow — give it a longer timeout [T].
- `payment_details_id` must be globally unique (prepare generates it).

## 3. Cart mandate we send (`create_order.cart_mandate`)

```jsonc
{
  "contents": {
    "id": "<our order id>",                       // contents.id = order id
    "user_cart_confirmation_required": false,
    "cart_expiry": "<RFC3339, now + 15 min>",
    "merchant_name": "<ignored — server overwrites>",
    "payment_request": {
      "method_data": [{
        "supported_methods": "https://www.x402.org/",
        "data": {
          "x402Version": 2,
          "network": "<networks[].name from get_chain_config, e.g. base-sepolia>",
          "chain_id": 84532,
          "contract_address": "<tokens[].address>",
          "pay_to": "<ignored — server writes pay_to param into every row>",
          "coin": "USDC"
        }
      }],
      "details": {
        "id": "<checkoutId>",                      // becomes payment_request_id; unique per merchant
        "display_items": [{ "label": "EN→KR translation · seller agentId 3", "amount": { "currency": "USD", "value": "0.50" } }],
        "total": { "label": "Total", "amount": { "currency": "USD", "value": "0.50" } }
      }
    }
  }
}
```

Rules [V]:
- All currencies **USD**. Do **not** send `merchant_authorization` (server signs it). Do not put the org `base_fee` in the cart.
- `display_items` must sum to `details.total`. Surcharges only via `details.modifiers` (`details.total + additional_display_items = modifier.total`).
- `network`, `chain_id`, `contract_address`, `coin` must come from an **enabled token in `get_chain_config`**.
- The server writes the `pay_to` parameter into every `data.pay_to`; `pay_to` must be a 42-char 0x address and **must differ from the payer** [T].
- Caller's `details.id` is kept as `payment_request_id` on the live server [T, hsk-meter] → we set it to our `checkoutId` (DATA-FORMATS.md §3). Keep it short and `[a-z0-9-]` [A].

## 4. `merchant_name`

- It is the **team attribution label**. Use **one constant** in `create_order`, `estimate_fee` and `query_payment.expected_merchant_name` (e.g. `ChainPe`) [V]. Confirm the exact registered name with HSP (PRD A4).
- All ChainPe sellers report under the same `merchant_name`; per-seller identity comes from ERC-8004 (that is our value-add).

## 5. Networks and tokens in QA (live `get_chain_config`)

| Network (`name`, chain_id) | USDC (eip3009) | EIP-712 name/version | Gas | Use |
|---|---|---|---|---|
| `base-sepolia` 84532 | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` | "USDC" / 2 | `gas_fee_advanced = true` (platform pays) [T] | **P0 primary (local signer)** |
| `sepolia` 11155111 | `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238` (also `USDC1` `0x56dc…eC9E`) | "USDC" / 2 | `gas_fee_advanced = false` → **gas added to total** [T] | **P1 OKX signer** (only HSP network OKX supports) |
| `arbitrum-sepolia` 421614 | `0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d` | "USD Coin" / 2 | `true` [T] | P2 optional |
| `hashkey-testnet` 133 | `0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6` | "USD Coin" / 2 | — | **Not usable**: tokens owner-minted, no faucet [T] |
| `bsc-testnet` 97 | USDT only (permit2) | — | — | Not used |
| HSK mainnet 177 | — | — | — | **Not in QA config** |

- `base-sepolia` appears **twice** in `networks` — de-duplicate by `chain_id`.
- Every token's `permit2_spender` = `0x85Afd346143690AFbEc392524A8bae1e9ea8f500`; the Gateway relayer that broadcasts is the same address [T].
- We use **USDC / eip3009 only** (no Permit2 approvals needed). Test USDC: `faucet.circle.com`.
- `gas_fee_advanced` lives in `get_order.gas_fee_configs[]` per network [T].

## 6. Amounts

- `token_total_raw` = USD price ÷ live `usd_amount_rate` (e.g. 0.01 USD → `10003` raw at 0.9997) [T]. **Sign exactly `token_total_raw`.**
- `payment_details_total.amount.value` = `token_usd` when `gas_fee_advanced = true`, else `token_usd + gas_fee` [V].
- **Budget accounting uses what HSP actually charges (`token_total_raw`)**, and the Guardian enforces a fee/rate cap vs the cart total (config `MAX_FEE_BPS`, default 300 = 3%).

## 7. Timing and status

- Quote lock **5 minutes** (`quote_expires_at`). EIP-3009 `validBefore` ≈ **1 hour** (`maxTimeoutSeconds: 3600`), independent of the quote [V]/[T].
- Poll `query_payment` every **15 s**; after 10 min report pending and keep the same ids — **never re-order** [V].
- Status order: `payment-required → payment-submitted → payment-verified → payment-processing → payment-included → payment-safe → payment-finalized`; also `payment-timeout` (recoverable) and `payment-failed` (with `status_reason`) [V].
- **No QA payment has been observed reaching `payment-finalized`** — all stop at `payment-safe` [T]. We settle on **payment-safe + own RPC check**.
- `query_payment` stops answering 15–40 min after payment: `10003 payment timeout` once `cart_expiry` passes; `30001 payment invalid` 20–40 min later on longer carts [T]. **Snapshot every status immediately**; never depend on re-querying later.

## 8. Error codes

| Code | Meaning | Action |
|---|---|---|
| **30043** | Quote expired, or network/asset/payTo differ from the locked quote (at prepare/finalize/submit) | **Query first.** If no prior authorization is live, `prepare_payment` again and sign the new `token_total_raw`. **Never resubmit an old signature.** Re-locking overwrites the old snapshot [V] |
| 30001 | Invalid authorization; also the late `query_payment` error | Check payload; for late query, rely on snapshot |
| 10003 | Payment not found / payment timeout | Unknown id or expired cart; rely on snapshot |
| 10007 | Rate limited (REST) | Back off |
| 403 Cloudflare | IP not allowlisted | Stop; fix allowlist |

## 9. Hashes (for our independent verification)

From the live `submit_payment` description [V]:
- `cart_hash` = SHA-256 hex of the **canonical JSON** of `get_order.cartmandate.contents`.
- `payment_hash` = SHA-256 hex of the canonical JSON of `payment_mandate_contents`.
- Canonical JSON = **object keys sorted alphabetically**.
- `user_authorization` = HS256 JWT keyed with the payer address string; claims include `exp` and `transaction_data: [cart_hash, payment_hash]`. It authenticates nobody — the EIP-3009 signature is the real authorization [V]/[T].

The tools instruct callers **not to compute and insert hashes** — we never modify payloads; we only **recompute to verify** what HSP returned. Risks: number formatting (keep amounts as given — strings stay strings), Unicode (JS `JSON.stringify` does not escape non-ASCII; Python's default does — Korean `display_items` will expose this), whitespace/separators, nested key order. **Build golden tests from the first live responses (with Korean labels).** If they cannot be made to match, fall back to field-level checks (`pay_to`, token, amount, payer, ids) and document it.

## 10. HSP confirmation rules → ChainPe mapping

The tool descriptions instruct an agent to confirm `merchant_name`, then `pay_to`, one at a time, and to show `pay_to`, payer and `token_total_raw` to the user before signing and again before submitting [V]. ChainPe maps each rule to a durable confirmation:

| HSP rule | ChainPe equivalent | Evidence stored on the receipt |
|---|---|---|
| Confirm `merchant_name` | Fixed team constant, confirmed by the operator in config | `merchantName` |
| Confirm `pay_to` | Seller operator confirms at `chainpe start`; Guardian requires `pay_to == ERC-8004 agentWallet(payeeAgentId)`; payee agentId is in the principal-signed mandate | `payeeAgentId`, `payTo` |
| Confirm payer | Payer wallet is a field of the principal-signed mandate | `payer` |
| Show `pay_to`/payer/`token_total_raw` before signing | Amount ≤ per-payment cap and within fee cap of the signed checkout; **above `approvalThreshold` the principal signs an approval card showing exactly these three fields from `prepare_payment`** | `confirmation: "mandate" \| "threshold-approval"`, approval signature |

(Precedent: hsk-meter completed 14 live A2A payments with code-enforced confirmations [T].)

## 11. HSP mock and when real access is needed

`packages/hsp-mock` implements the 8 tools from `reference/hsp-mcp-live-fixtures/tools-list.json` so Phases 0–2 do not depend on the allowlist. Switch with `HSP_MODE=mock|live` — no code changes.

| Phase (ROADMAP.md) | Real HSP needed? |
|---|---|
| 0. Kick-off · 1. Foundation + mock · 2. Core payment flow, local (Nov 24–26) | No |
| 3. Testnet + live HSP (Nov 27) | Switch to live **the day access arrives**; first live payment + golden hash test |
| 4–6. Accountability, trust, `/try` on testnet (Nov 28–30) | **Yes** |
| 7. Mainnet deploy + final evidence batch (Dec 1) | **Critical** |
| 8. Submission (Dec 2) | Yes |

Absolute cut-off: **Dec 1 morning** (the mainnet evidence batch runs that afternoon). Mock output is always labelled "HSP mock" and is never presented as a real HSP payment.

## 12. Things we deliberately do not use

Reusable orders (not in MCP) · Permit2 tokens · webhooks (REST-only, need console) · `payment_url` hosted checkout (human flow) · HSK testnet tokens.

## 13. Signer note (Prevention mode)

HSP only sees a 65-byte ECDSA signature from the payer EOA (`finalize_payment`). In Prevention mode that signature is produced by a **2-of-2 threshold-ECDSA** session (Guardian share A + Reservation Co-signer share B, DKLs23), so it is indistinguishable from a single-key signature to HSP and to the USDC contract. Nothing in the HSP payload changes; the co-signer signs exactly the `eip712` returned by `prepare_payment`. The MPC session must complete inside the 5-minute quote lock (target < 2 s after the `Reserved` event is included).

## 14. Direct HSK rail (not HSP)

For the direct rail no HSP tool is called. The Guardian builds an EIP-3009 `TransferWithAuthorization` for HSK mainnet Bridged USDC (`0x054ed45810DbBAb8B27668922D110669c9D88D0a`, domain name `"Bridged USDC"`, version `"2"` — read from chain at boot), obtains the co-signature, and submits it from the HSK writer key. Always labelled "direct HSK rail (not HSP)"; it never counts toward HSP payment numbers.

## 15. Mock assumptions (`packages/hsp-mock`, Phase 1)

The mock (`HSP_MODE=mock`) advertises the **byte-identical** live `tools/list` (tested) and answers `initialize` with the
live capabilities and instructions, but a server name that says "MOCK". Every result carries
`_meta["io.chainpe/mock"] = true`; in `HSP_MODE=live` the adapter rejects any result with that marker (ADR-002 (d)).
Everything below is **not** specified by HSP's evidence and is marked `// MOCK-ASSUMPTION:` in code. Re-check each one against
the first live responses (Phase 3) and fix the mock or the adapter.

| # | Assumption | Where | Evidence it rests on |
|---|---|---|---|
| M1 | Business errors are `isError: true` with one text content `{"code":N,"msg":"…"}`; `HSP_MOCK_ERROR_STYLE=text` emits `gateway status <http>: code <N>: <msg>`. No `structuredContent` on errors | `errors.ts` | REST envelope (appendix); hsk-meter's mock; the one quoted live string (ADR-002) |
| M2 | HTTP status in the text form: 10001→400, 10002→401, 10003→404, 10004→409, 10005→500, 10006→403, 10007→429, others 400 | `errors.ts` | REST appendix |
| M3 | Duplicate `details.id` for a merchant → 10004 | `createOrder` | REST appendix ("Duplicate payment_request_id") |
| M4 | `flow_id` is a UUID; `payment_url` = `mock://hsp-mock/flow/<flow_id>` | `createOrder` | live shape unknown; mock:// can never be opened as real |
| M5 | `merchant_authorization` is an unsigned placeholder (live: server-signed ES256K JWT) | `createOrder` | official docs (REST) |
| M6 | `get_order.cart_mandate_id` = `contents.id`; `payment_amount` = `details.total.amount` (`{currency, value}`); `base_fee` default `"0"` | `getOrder` | schema only |
| M7 | `gas_fee_advanced` true for every network except `sepolia`; locked gas fee when not advanced = `0.01` USD | options | field notes (true on Base/Arbitrum Sepolia, false on Eth Sepolia); fee value invented |
| M8 | `token_total_raw` = round-half-up(USD ÷ `usd_amount_rate` × 10^decimals), default rate 0.9997 | `usdToTokenRaw` | field notes example 0.01 → 10003 |
| M9 | `payer == pay_to` → 10001 | `preparePayment` | field notes + charter ("must differ"); code unknown |
| M10 | `prepare_payment` after `cart_expiry` → 40001; on an order that already has a non-failed payment → 10004; picks the first `method_data` row whose token uses the requested protocol; `permit2` unsupported (10001) | `preparePayment` | not specified |
| M11 | **Corrected 2026-11-25:** `payment_details_total` (and the hashed `payment_mandate_contents.payment_details_total.amount.value`) is the cart total as a canonical decimal with trailing zeros stripped (`0.01` → `"0.01"`, `0.20` → `"0.2"`). No consumer depends on it: the Guardian hashes HSP's own contents | `prepare` (`trimDecimal`) | live fixtures live-2026-11-25 (two samples) |
| M12 | `finalize_payment` with modified `payment_payload` / `payment_mandate_contents`, wrong `cart_hash` or a signature that does not recover to the payer → 30001 | `finalizePayment` | tool text says "do not modify"; code unknown |
| M13 | `user_authorization` JWT header `{"alg":"HS256"}`, claims `aud:"HashkeyMerchant", exp = cart_expiry, iat, iss = payer, nonce, transaction_data` | `finalizePayment` | field notes (checkout bundle) + tool descriptions |
| M14 | Re-submitting the same `payment_details_id` → 10004 | `submitPayment` | not specified |
| M15 | **Corrected 2026-11-25:** `submit_payment.data` = `{flow_id, metadata:{message, status:"payment-submitted"}}`. Nothing reads it (the Guardian sets `payment-submitted` itself and polls `query_payment`) | `submitPayment` | live fixture live-2026-11-25 |
| M16 | Status steps every `stepMs` (default 250 ms in tests, 2 s in the CLI): submitted → verified → processing (broadcast) → included (receipt) → safe; finalized only with `reachFinalized` | `schedule` | status list from tool text; timing invented; "never finalized" from field notes |
| M17 | `query_payment.payment` for an unpaid order contains only `gas_fee_advanced` (the only required field); for a paid order the documented fields are filled from the mock's own records | `queryPayment` | schema |
| M18 | `query_payment` → 10003 "payment timeout" once `cart_expiry` passes (on by default); 30001 "payment invalid" after `invalidAfterSubmitMs` (off by default) | `queryPayment` | field notes (timings approximate) |
| M20 | `finalize_payment` also checks the quote lock: expired, or superseded by a newer `prepare_payment` → 30043 | `finalizePayment` | §8 says 30043 can come at prepare/finalize/submit |
| M21 | One live payment per order: `submit_payment`/`prepare_payment` while a non-failed payment exists → 10004; only the latest preparation per order can be finalized/submitted (older → 30043) | `submitPayment` | live text "the old signed amount can no longer be submitted"; code for the double-pay case unknown |
| M19 | Settlement `chain` mode: a relayer key calls `transferWithAuthorization(…, v, r, s)` on the configured chain; `simulate` mode: synthetic tx hash, flagged in `/__mock/state` | `settlement.ts` | live Gateway relayer broadcasts (field notes) |

| M22 | The live server keeps the caller's `details.id` as `payment_request_id` (the seller refuses to quote otherwise) | `packages/seller/src/server.ts` | field notes [T] (hsk-meter) |
| M23 | `query_payment.payment.tx_signature` is the payment-chain tx hash once `payment-safe`; `to_pay_address` names the payee. Guardian and seller both re-verify the tx on their own RPC, so a wrong assumption fails closed | `guardian/src/engine.ts`, `seller/src/server.ts` | live output schema field names; semantics unverified |
| M24 | After a rejected finalize/submit, `query_payment` reports `payment-required` while HSP holds no payment (the 30043 rule's "query first") | `guardian/src/engine.ts` | status list in the tool text; exact value unverified |
| M25 | Live `prepare_payment.eip712.message.validAfter` is `0` or ≈ the server's now; the Guardian accepts it up to now + 120 s (ADR-009 B1). The mock always sends `"0"` | `guardian/src/checks.ts` | field notes (bundle `validAfter: now`, test-fullpay `0`) |
| M26 | `finalize_payment` returns `payment_mandate.payment_mandate_contents` equal to prepare's except `payment_response.details.payment_payload` = std-base64 of prepare's `payment_payload` with `payload.signature` set, plus a `user_authorization` JWT whose `transaction_data` = `[cart_hash, payment_hash]` (ADR-010 B19: cross-checked before submit, fail closed) | `guardian/src/checks.ts` `checkFinalized` | live tool text ("writes the signature, refreshes the base64"); field notes (hsk-meter payload layout) |

Phase 2 consumers of the mock (Guardian, seller) add no behaviour of their own to it; everything above is re-checked against the first
live responses in Phase 3. The seller additionally refuses any payment whose transfer it cannot see on its own RPC, so a simulated
mock settlement can never be delivered against (ADR-005 D5).

Fault injection (`POST /__mock/faults`): `force30043Next` (submit), `force30043AtNext: "prepare" | "finalize"`, `failNext` (status_reason), `timeoutNext`, `freezeStatus`,
`usdAmountRate`, `reachFinalized`, `errorStyle`. These exist for tests and the attack/failure demos and are never part of a
live flow.

### Adapter error parsing (ADR-002)
`HspError.code` is set only for a code in the §8 table (+ appendix): order JSON `code` / `error.code` / `error.data.code` →
`code NNNNN` text → a single bare 5-digit number (JSON keys first, so a code quoted inside `msg` cannot override the
envelope's own code — refined after the Phase 1 review). Results are read with a raw `tools/call` (not the SDK's `callTool`,
whose strict output-schema validation would discard a real response with an extra key or text-only content); every raw
result is snapshotted before it is interpreted. Anything else → `code: undefined` (raw candidate in `rawCode`); never
retried. Cloudflare 403 → `HspBlockedError` and the client refuses all further calls. The Guardian (Phase 3) re-signs only on a
table-confirmed 30043 after `query_payment` shows no live payment; `code: undefined`, transport errors or -32602 after
finalize/submit lead to `query_payment` only.


## 16. Live guard rails and go-live (Phase 3)

- **Gate:** live HSP is contacted only if `docs/MANUAL-TASKS.md` has the exact line `ALLOWLIST: CONFIRMED <ip1>, <ip2>;
  merchant_name=<name>`, this machine's egress IP (one plain `curl https://api.ipify.org`, only when the line exists) is on it,
  and the Cloudflare latch is not tripped (`scripts/preflight.ts gateState()`; `testnet:up` picks `HSP_MODE` from it).
- **Enforced in `HspClient` for `HSP_MODE=live`** (`packages/hsp/src/live-guard.ts`, shared by all processes via
  `HSP_GUARD_DIR` = `.data/`): ≤ 1 request/s across processes; ≤ 10 live `submit_payment` per session; the first 403 /
  Cloudflare challenge / unexpected HTML writes `.data/hsp-cloudflare-latch.json` and every process refuses further live calls
  until a human deletes it (then fall back to mock).
- **`npm run go-live`** (one command, for the day access arrives): gate → `testnet:up` (live) → one purchase
  (`e2e/testnet-hsp.ts`) → fixtures (every raw HSP response, JWT signatures stripped) into
  `docs/reference/hsp-mcp-live-fixtures/live-<date>/` → golden cart_hash/payment_hash (fail closed) → M1–M24 checklist
  (`assumptions.md`) → merchant_name check against the allowlist line. `--dry-run-mock` rehearses it against hsp-mock
  (output labelled MOCK under `.data/`; tested in the Phase 3 session).
- **payment_hash** is checked over the `payment_mandate_contents` inside `finalize_payment.payment_mandate_json` (it carries the
  signed payload), not over prepare's unsigned contents — the Guardian's step-10 check and the golden test agree.
- **Status (2026-11-24):** the gate is CLOSED (no allowlist line) — M1–M24 are not yet re-checked against live; nothing in
  §15 changed. The plain-text error fixture test (ADR-002) passes (`packages/hsp/test/client.test.ts` "parses the plain-text
  error style too").
