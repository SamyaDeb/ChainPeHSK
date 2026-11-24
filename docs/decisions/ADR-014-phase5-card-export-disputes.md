# ADR-014 — Phase 5: Accountability Card, audit export, disputes, reviewer filter (batched D1–D5)

- **Status:** Accepted, 2026-11-24.
- **Process (decision protocol §4):**
  - The lead framed D1–D5 with facts measured from the code (no separate research subagent — same deviation as ADR-011).
  - Two advocates argued in parallel: "minimal, chain-first, static" vs "rich, feed-based, judge-legible". Each had one
    rebuttal round.
  - An independent judge, without the lead's leaning, checked the claims against the repo (`rules.ts:263` returns a count
    of 11/10/8; the public port served only `/health` and `/v1/refusals`; the §12 example said `rulesPassed: 9`, which was
    stale).
  - The verdict is implemented, with one recorded interpretation (D3) and one recorded deviation (the D1 join key).
- **Settled by the docs, not debated:**
  - Disputes are **not** a `/proof` counter. DEMO §4 fixes the counters; disputes are a row badge plus the profile.
  - The 24 h window, one dispute per receipt and agent-key-only are enforced by the contract
    (`ReceiptRegistry.dispute`). **No contract change.**

## Verdict
| # | Decision | Implemented as |
|---|---|---|
| **D1** co-signed facts | Hybrid. The **chain-proven co-sign comes first**; an optional count-only approval feed adds detail | `cosigned.status = "co-signed (chain-proven)"` only when all of these hold: the payer is our MPC payer (config); step 4 verified the EIP-3009 transfer from it bound to the reserved nonce; and the whole verification passed this session. Otherwise `"not proven"`, or `"single key (no co-signer)"` for a local payer. The co-signer serves `GET /v1/approvals` on its existing public port (CORS `*`, GET only). Fields are allowlisted, field by field: `{at, kind, from, nonce, reservationKey, paymentChainId, token, digest, rulesPassed, rulesetVersion}`. No session id, signature, share or certificate. It is written only **after** a completed 2-of-2, and a failed write never fails the session. The cron merges it into snapshot kind `approvals`. `rulesPassed` is filled only from a record that matches the verified payment, labelled "from the co-signer's records"; otherwise it is `null` and shown as "unknown — no matching co-signer record". The fixed claim "all rules passed by construction" is never printed. The co-signer's scope note is on every Card ("separate local process — not 2-of-2 security" on testnet). Rejected: signed attestations (new key management on the share-B host) |
| **D2** export determinism | No wall clock in the bytes; reads pinned to the generation's block; canonical output | "Export time" is the as-of HSK block's timestamp. The header carries `asOf {hskChainId, hskBlock, hskBlockTime, paymentBlocks}` from the snapshot generation's `headBlocks`, plus `generationId`. Amounts are bigint formatted as fixed decimals by hand. Times are UTC `YYYY-MM-DDTHH:MM:SSZ`. Rows are ordered by (issuedAt, receiptHash). Files are UTF-8, LF, with one trailing newline. JSON is canonical (§10). The CSV header is `# key: value` lines, and every cell goes through `csvCell`. `VERIFIER_VERSION` is a constant (`@chainpe/ledger@0.1.0 audit-export/1`) and **no git sha is in the bytes**; a golden-file test forces a bump. Identity is the sha256: in `latest.json` `exports`, in the content-addressed file name `export/<mandateId>.<sha12>.csv`, and in the UI, never inside the file. Budget/spent/reserved/remaining come from `getMandate` **at `asOf.hskBlock`**. The browser and the cron call the same collectors (`collectMandateExport` → `auditExport`) with the same generation, so the bytes are identical (Playwright compares them) |
| **D3** dispute reasons | Store the exact bytes; publish them; hash-gate the display | `buildDisputeReason` → `{code, note ≤ 280, receiptHash}` with a fixed key order. The **buyer** stores the exact bytes next to its records (`.data/<profile>/disputes/<receiptHash>.json`, `saveDisputeReason`, never overwritten). The cron publishes kind `disputes` (only entries whose bytes hash to the on-chain `reasonHash`). `/proof`, the Card and the profile show code + note **only** if `keccak256(reasonJson) == reasonHash` and the embedded receiptHash matches (`checkedReason`). The note is cleaned (control/bidi characters stripped), capped, rendered as text, and labelled "buyer's note — an unverified claim". Otherwise they show "reason not published · reasonHash 0x…" |
| **D4** PDF | A zero-dependency printed **view** | `@media print` in `styles.css` plus "Print / Save as PDF" buttons (`window.print()`) on the Card and the statement. The footer says "Printed view, not the record". No new dependency; first to cut |
| **D5** reviewer-set filter | Recompute in the browser; show raw on-chain alongside | The profile reads `reputationInputs` from chain once (feedback with hash-checked files; trusted, payment-verified receipts). Toggling reviewers re-runs the pure `paymentBackedScore({…, reviewers})` with zero RPC calls: feedback by the selected agent keys only, and disputes of receipts whose mandate agent key is selected. Next to it, one `getSummary(agentId, set, "", "")` labelled "raw on-chain ERC-8004 … not payment-backed", skipped on an empty set (it reverts) |

## Interpretations / deviations (recorded)
- **D3: buyer, not Guardian.**
  - The judge wrote "the Guardian stores the reason bytes when it submits".
  - In this codebase the **buyer's agent key** signs and submits disputes (`BuyerSdk.dispute`); the Guardian never sees
    the reason.
  - The Phase 5 prompt also says "stored next to the buyer's records". So the buyer stores the bytes and the cron
    publishes them. The guarantee is unchanged: the hash gate.
- **D1: join key.**
  - The judge's cross-check was "the browser recomputes the EIP-3009 digest from the on-chain call arguments". That
    needs the token's EIP-712 domain and a decodable `transferWithAuthorization` call. A live HSP relayer may batch or
    wrap the call.
  - The Card instead matches the record by **(payer, authNonce, reservationKey)** against facts step 4 verified: the
    `AuthorizationUsed(payer, reserved nonce)` bound to the reservation.
  - EIP-3009 nonces are single-use per authorizer, so a record can only describe that one transfer.
  - The record still carries the co-signer's `digest` for anyone who wants to recompute it.

## Card shape (DATA-FORMATS §12, extended — the doc is updated)
- **Added:**
  - `label` (the honest label)
  - `paid.hsp.label`, `paid.paymentChainId`, `paid.amount`
  - `cosigned.status`, `cosigned.rulesSource`, `cosigned.scope`
  - `delivered.disputeTx`, `delivered.reasonHash`
  - `verified`
  - `provenance` — one entry per field: `chain-verified` (step + block + RPC host), `chain` (event index / calldata),
    `config`, `records`
- **Changed:**
  - `rulesPassed` is now `number | null`.
  - `requested.closedMandate` is the EIP-712 digest of the ClosedMandate decoded from the reserve() calldata.
- **`authorized.approval`:** it is `threshold-approval` iff reserve() carried a non-empty `approvalSig` **and** the
  amount is above the threshold. Only then does the contract require the signature and check it against the principal.
- **Liability:** fixed fragments keyed by (label, approval, acknowledged, disputed, verified, co-sign status). All 288
  combinations are snapshot-tested. Only validated hex, integers and decimals enter the line. "Accountable for its
  content" is followed by "(it signed that delivery hash — not a legal finding)".

## Guardian
- **RECEIPTED → DISPUTED (PAYMENT-LIFECYCLE 17b):** `Engine.syncDisputes()` reads `getReceipt.disputed` and takes the
  `ReceiptDisputed` event for `disputeTx` + `reasonHash`.
- It runs at boot and in every sweep. It is idempotent: only RECEIPTED moves, and a version conflict is skipped. It
  survives a restart, because the state is persisted.

## How to reverse
- **D1:** drop the `/v1/approvals` route and the `approvals` kind. Cards fall back to `rulesPassed: null`.
- **D2:** `auditExport` is one pure function, with the format version in the header.
- **D3:** stop publishing `disputes`. The UI then shows the reasonHash only.
- **D4:** delete the print CSS block and the buttons.
- **D5:** show the snapshot summary only.
