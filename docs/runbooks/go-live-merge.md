# Runbook — merging live HSP into the Phase 4 stack (zero code changes)

Phase 4 was built entirely on the HSP **mock**. Going live is **configuration plus two commands**: no source file changes.
This page is the proof of that, and the procedure.

> **2026-11-25 — done, with one code fix (ADR-024).** The first live run showed that live `get_order.method_data` rows
> are flat, while the mock returned the cart mandate's nested rows. The Guardian refused (`ORDER_MISMATCH`, nothing
> reserved). `checkOrder` now accepts both shapes and also requires the merchant-signed cart-mandate row. After that, live
> `go-live` passed 13/13 with golden hashes `plain`. HSP's QA gateway also has short outages (`no healthy upstream`,
> `fault filter abort`): those are `HspUnavailableError`, not a block (no latch). See ADR-024 L2.

## 0. Why no code has to change
| Seam | Mock | Live | Where |
|---|---|---|---|
| HSP server | `HSP_MOCK_URL` (local hsp-mock) | `HSP_MCP_URL` (QA server) | `packages/hsp/src/config.ts` — chosen by `HSP_MODE` |
| Mode decision | gate closed → `testnet:up` starts mock | gate open (`ALLOWLIST: CONFIRMED` line + every egress IP listed + no Cloudflare latch) → `testnet:up` starts live | `scripts/testnet-up.ts`, `scripts/preflight.ts` (ADR-010 B18) |
| Labels | the Guardian labels a payment "HSP mock" from **creation**, by the configured `HSP_MODE` (the mock's marker only downgrades) | "HSP" | `packages/guardian/src/engine.ts` (§3.1 audit) |
| HSP status snapshot store | same JSONL record shape, `mode: "mock"` | `mode: "live"` | `packages/ledger/src/hsp-store.ts`; written by the Guardian's adapter hook |
| Ledger / `/proof` | reads only that store + chain | same | `packages/ledger`, `apps/web` — never mock internals |
| `/proof` "HSP payments" counter | never counts a row with any mock evidence (snapshot mode, or payment tx sent by the hsp-mock **relayer**) | counts a row only when: snapshot `mode: live`, payment-safe/finalized, anchored hspStatus ∈ {6,7}, cart/payment hash = snapshot, 5 verification steps passed in the viewer's browser | `packages/ledger/src/labels.ts` (ADR-011 D7) |
| Response shapes | mock output | live output | the store's field paths are checked against the **recorded live `tools/list` output schemas** (`packages/ledger/test/phase4.test.ts` "CONTRACT") |
| e2e scripts | `--hsp mock` (default from the stack) | `--hsp live` — refuses if the running stack is not live | `e2e/lib/testnet.ts` |

Every remaining assumption about live behaviour is a `MOCK-ASSUMPTION: Mx` in code and a row in HSP-INTEGRATION §15
(M1–M26). `npm run go-live` observes each one from the first live payment and prints confirmed / corrected / unobservable.
Where live could differ, the code fails **closed** or self-heals; none needs a code change to stay safe:
- **canonical JSON variant** — if the golden hash says `ascii`, set `HSP_CANONICAL=ascii` in `.env` and re-run `testnet:up`
  (the value is written into the Guardian's and sellers' env files — ADR-012 C2). Config, not code.
- **M23** (`tx_signature` = the payment tx hash) — if it is not, the Guardian finds the payment tx itself from the
  `AuthorizationUsed(payer, reserved nonce)` event on the payment chain (ADR-012 C3, tested), then settles as usual.
- **M26** (ADR-010 B19, finalize layout) — if corrected, payments end FAILED → cancel → released (nothing paid). A code fix
  of `checkFinalized` to the observed layout would then be needed to pay live; go-live's M-table says so before any real use.
- **M22** (`details.id` kept as `payment_request_id`) — if corrected, the seller cannot quote (fails before any money moves);
  a seller code fix would be needed.
- **M1 / M24** (error shapes, "no payment" query status) — an unrecognised shape means "no automatic re-sign": the payment is
  cancelled and released instead of retried (safe, loses only the 30043 retry).

## 1. Environment (`.env`, git-ignored; back it up first)
```
HSP_MCP_URL=https://mcp-qa.hashkeymerchant.com/   # default; only change if HashKey gives another URL
HSP_MERCHANT_NAME=ChainPe                          # MUST equal merchant_name on the ALLOWLIST line
HSP_IP_FAMILY=4                                    # only if just one family's egress is allowlisted (ADR-010 B18)
HSP_CANONICAL=plain                                # set to what go-live's golden check reports (plain | ascii)
```
`HSP_MODE` is **not** set by hand for the stack: `testnet:up` derives it from the gate. Leave `HSP_MODE` unset in `.env`.

## 2. Commands (in order)
```bash
# 1. add the exact line to docs/MANUAL-TASKS.md (HashKey-confirmed IPs + registered name):
#    ALLOWLIST: CONFIRMED 189.72.154.215, 2a02:4780:63:daeb::1; merchant_name=ChainPe
npm run preflight                      # "Live HSP gate: OPEN — egress v4 … v6 … on the line"
# 0. drain: no mock payment may be in flight when the mode switches (testnet:up refuses otherwise — ADR-012 C4);
#    if something is stuck, `npm run testnet:up -- --fresh` starts a clean run state (on-chain history is kept)
npm run go-live                        # ONE live purchase, fixtures + golden hash + M1–M26 table (rate-limited); go-live
                                       # itself starts the stack live — the next line is only a (harmless) restart
npm run testnet:up                     # HSP_MODE=live (no hsp-mock process); refuses if HSP_MERCHANT_NAME ≠ the allowlist line
npm run e2e:phase4 -- --network testnet --hsp live   # happy purchase per rail, attacks, ledger:cron, web build
npm run web:build -- --network testnet # the static /proof (secret-scanned)
```

## 3. What to compare
1. `go-live` output: golden hash **passed** (which canonical variant), M-table — every **corrected** row is a task.
2. `/proof` (web build or `npm run web:preview`): the new live row shows **"HSP"** (not "HSP mock") **after** "verified here";
   the "HSP payments" counter counts it under Base Sepolia; older mock rows still say "HSP mock" and are not counted.
3. `apps/web/public/data/testnet/latest.json`: `mode` becomes `mixed` (mock history + live) — expected.
4. `packages/guardian/.data/testnet/hsp-snapshots.jsonl` (`HSP_SNAPSHOT_FILE`, read by ledger:cron — ADR-012 C1): new records
   with `"mode":"live"` and no `mockMarker`.
5. `docs/evidence/phase3.md`: the live payment rows are labelled **HSP live**.

**Live payment cap:** `.data/hsp-live-payments.json` counts every live `submit_payment` ever made on this machine (≤ 10,
the LiveGuard cap). It is never reset automatically: after 10 live payments every submit is refused until you move that
file aside on purpose (a new "session").

## 4. Rollback (also configuration only)
- Let in-flight live payments finish (or `--fresh`), then delete (or comment out) the `ALLOWLIST: CONFIRMED` line →
  `npm run testnet:up` restarts the stack in mock mode. (A live payment resumed against the mock would never reach
  payment-safe through HSP and would be relabelled mock — testnet:up refuses that switch while payments are in flight.)
- A Cloudflare 403 / challenge trips `.data/hsp-cloudflare-latch.json` automatically: every process stops live calls;
  delete the file only after HashKey fixed the allowlist.
- Live fixtures, snapshots and anchored receipts stay as history; labels never get upgraded retroactively.
