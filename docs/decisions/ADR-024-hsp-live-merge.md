# ADR-024 — Going live on HSP (2026-11-25): what the first live run corrected

- **Status:** accepted (2026-11-25)
- **Scope:** HSP integration only. **No contract change, no payment-policy change** (fee cap, mandate rules, co-signer
  rules untouched). One Guardian check was *tightened* (L1), one transient-error path was made explicit (L2).
- **Context:** HSP confirmed the QA allowlist. `/health` from each host once: Mac `<home IP, redacted>` IPv4 200;
  VPS `189.72.154.215` IPv4 200, VPS IPv6 `2a02:4780:63:daeb::1` **403**. Gate line written with the IPv4 addresses only
  and `HSP_IP_FAMILY=4` pinned in `.env` (ADR-010 B18); `HSP_MODE=mock` removed from `.env` (go-live-merge.md §1).
  `go-live-merge.md` promised "zero code changes"; the first live run disproved that once (L1).

## Live findings → fixes
| # | Found by | Live behaviour | Fix | Proof |
|---|---|---|---|---|
| L1 | first `go-live` (REFUSED `ORDER_MISMATCH`, nothing reserved) | `get_order.method_data` rows are **flat** (`{chain_id, network, contract_address, pay_to, coin, x402Version}`); only `cartmandate.contents.payment_request.method_data` keeps the nested `{supported_methods, data:{…}}` rows. The mock had copied the nested rows, the type said `MethodData[]`, and `checkOrder` read `row.data.chain_id` | `GetOrderOutput.method_data` is `(OrderMethodRow \| MethodData)[]`. `checkOrder` normalises both shapes and now requires the payment chain + token row in **both** the order list **and** the merchant-signed cart mandate (covered by `cart_hash`), each with `pay_to == checkout.payTo` and the `get_chain_config` network — stricter than before. The mock returns the flat live shape | `packages/guardian/test/checks.test.ts` (flat pass; flat swapped pay_to / network / malformed; cart-mandate disagreement); second `go-live` 13/13 |
| L2 | `e2e:phase4 --hsp live` (A1–A3 got 500) | HSP's QA gateway had outages: `upstream connect error … connection timeout` (09:57 UTC), `no healthy upstream` (09:59), `fault filter abort` (10:03, again 10:18). `/health` was 200 before and after | New `HspUnavailableError` (HTTP 502/503/504 or those proxy messages) — **not** a block, no latch. Seller → **503 `hsp_unavailable` + `Retry-After: 30`** (no auto-retry of `create_order`: not idempotent). Guardian, at `prepare_payment` only (nothing reserved or signed; a newer quote supersedes): **≤ 3 re-prepares with 3/6/9 s back-off**, then `REFUSED` code `HSP` — now also logged (the old path refused silently) | `packages/hsp/test/client.test.ts` (3 bodies → unavailable, not latched); `packages/guardian/test/engine.test.ts` (2 outages → SETTLED; 4 → REFUSED before RESERVING); mock fault `unavailableNext` |
| L3 | `go-live` M-table | **M11 corrected:** `payment_details_total` (also inside the hashed `payment_mandate_contents`) is the cart total with trailing zeros stripped (`0.01` → `"0.01"`, `0.20` → `"0.2"`). **M15 corrected:** `submit_payment.data` = `{flow_id, metadata:{message, status:"payment-submitted"}}` | Mock + golden checks + HSP-INTEGRATION §15 updated. No consumer reads either field (the Guardian hashes HSP's own contents; it sets `payment-submitted` itself) | `packages/hsp-mock/test/mock.test.ts` |

## Confirmed live (unchanged code)
Golden `cart_hash` and `payment_hash` match with the **plain** canonical variant (`HSP_CANONICAL` stays `plain`).
M6, M7, M8, M13, M16, M22, M23, M25, M26, `merchant_name` echo and `attribution_verified` confirmed.
Fixtures: `docs/reference/hsp-mcp-live-fixtures/live-2026-11-25/`.

## Consequences
- `go-live-merge.md`'s "zero code changes" held for configuration but not for the order shape; the runbook now points here.
- A transient HSP outage costs at most ~18 s of back-off per payment and never reserves or signs; a longer one ends in a
  logged `REFUSED HSP` the buyer can retry. A 403/HTML block still latches and stops everything (unchanged).
- Outages at `get_order` / `finalize` / `submit` are **not** retried (unchanged); they surface as before.
