# ADR-015 — Phase 5 end-of-phase review fixes

- **Status:** Accepted, 2026-11-25.
- **Process:**
  - Three fresh reviewer subagents ran in parallel, read-only, with no access to the lead's reasoning:
    - (a) compliance correctness of the Card and export
    - (b) disputes and reputation
    - (c) web security
  - The lead checked every finding against the code before fixing it.
  - Totals: **0 HIGH, 7 MED, 17 LOW**. All MEDs are fixed with tests. LOWs are fixed or recorded below.
- **Note:** `VERIFIER_VERSION` was bumped to `audit-export/2`, because the export bytes changed (quoted header cells, the
  unanchored fields). The golden files were regenerated deliberately.

## (a) Compliance correctness
| # | Sev | Finding | Fix | Test |
|---|---|---|---|---|
| a-M1 | MED | The export's "same bytes" claim could break silently: `reserveCallFacts` and `tokenURI` failures fell back to `"mandate"` / no seller name | In the export path both go through `read()` and fail loudly ("cannot reproduce the export at HSK block N"). `verified` / `label` still come from each generator's own 5-step run (by design: "verified when this file was generated"); a disagreement is shown honestly as "differs from the ledger's published statement" | collect paths; e2e:phase5 byte equality |
| a-M2 | MED | The Card and export dropped the cron's mock-relayer evidence (`paymentTxFrom`) when the verification stopped before step 4 → "HSP (unverified)" instead of "HSP mock" | `CollectCtx.paymentTxFrom`: the cron passes its reads, the browser passes the snapshot's. `applyVerification` keeps a **known mock relayer** sender (downgrade-only: a snapshot can never supply a "live" sender) | card / Playwright labels |
| a-M3 | MED | The rows did not add up to `spent` (settled but not-yet-anchored payments) | The header now has `settledNotAnchored` / `settledNotAnchoredRaw` (each checked via `getReservation` at the as-of block) plus an explaining label | card.test "a-M3" |
| a-L1 | LOW | `approvalType` silently read "mandate" when the calldata was unread | Above the threshold, `reserve()` requires and checks the principal's signature, so amount > threshold proves the approval. An empty signature read from calldata never claims it | card.test |
| a-L2 | LOW | `closedMandate` fell back to the checkoutHash | It now reads `"unknown"` | card.test |
| a-L3 | LOW | `disputed` / `acknowledged` ignored the chain read already made | Uses `getReceipt` flags | — |
| a-L4 | LOW | The seller agent id was marked chain-verified though step 3 never compared it | chain-verified only if `facts.payeeAgentId` equals it | card.test |
| a-L5 | LOW | A co-signer address was shown for single-key payers | Shown only for `mpc`; otherwise "none (no co-signer for this payer)" | card.test |
| a-L6 | LOW | `rulesPassed` accepted any positive integer | Only 11 / 10 (transfer counts, §11) | card.test |
| a-L7 | LOW | `isoUtc` threw on `validUntil = 2^64−1` | Above year 9999 it prints raw seconds | card.test |

## (b) Disputes and reputation
| # | Sev | Finding | Fix | Test |
|---|---|---|---|---|
| b-M1 | MED | Guardian `syncDisputes` read the 500 OLDEST RECEIPTED rows every sweep, forever. A dispute on the 501st was never seen | Newest first. The sweep stops at the first row anchored > 25 h ago, whose window is closed for good. Boot does one FULL pass | engine.test "Phase 5" (`nowMs` + 26 h → skipped) |
| b-M2 | MED | The reviewer filter could not select an agent key that disputed without reviewing → any filter dropped that dispute | The selectable set is reviewers ∪ agent keys of disputed receipts | Playwright reviewer filter |
| b-L1 | LOW | Revoked ERC-8004 feedback still counted (`getSummary` skips it) | `FeedbackRevoked` is indexed; revoked entries are dropped | — (chain path) |
| b-L2 | LOW | A paid review on a disputed receipt was counted as "unbacked" | New `disputedReviews` field | phase5.test |
| b-L3 | LOW | Disputes were not deduped by receipt; the test passed the receipt only once | Iterates the receipt map; the test passes `[r, r]` | phase5.test |
| b-L4 | LOW | The SDK window check used `latest`: a dispute in the last seconds would revert | Refuses inside the last 60 s (`atWindowEdge` for the local edge test) | e2e:dispute |
| b-L5 | LOW | A failed event lookup left a DISPUTED row without `disputeTx` / `reasonHash` for good | The sweep backfills DISPUTED rows that lack them | — |
| b-L6 | LOW | A crash between the dispute tx and the reason file lost the bytes | `buyer:dispute --resave` rebuilds them from code + note and stores them only if they hash to the on-chain `reasonHash` | — |

## (c) Web security
| # | Sev | Finding | Fix | Test |
|---|---|---|---|---|
| c-M1 | MED | CSV formula injection through the `# key: value` header lines (`generationId` / `paymentBlocks` from an unauthenticated `latest.json`) | `loadSnapshot` rejects a pointer with a malformed `generationId` / `headBlocks`. `auditExport` validates both (throws). **Every header line is one quoted `csvCell`** | card.test "c-M1" |
| c-M2 | MED | A snapshot `mode: "live"` could switch the header badge to "HSP live" | "HSP live" only when a row was verified live in this session; `mode` can only downgrade | Playwright (mode badges) |
| c-L1 | LOW | The "matches the ledger" / "byte-identical" badges compare against inputs from the same snapshot | Wording added: "chain facts re-read here; HSP and co-signer fields come from the same published records" | — |
| c-L2 | LOW | Export / Card reads: no chain-id check; reserve calldata not tied to the tx | `assertChain` (`getChainId` = the network's); `reserveCallFacts` requires `tx.hash` = reserveTx and `to` = MandateRegistry | — |
| c-L3 | LOW | Malformed snapshot records could crash pages | `shapeOk` per kind in `loadSnapshot`; type guards in the Card matcher | — |
| c-L4 | LOW | Zero-width / format characters not stripped; `settlement` badge was seller-chosen text; approvals fetched with the default limit of 100; dispute files published whole; `#/agents/007` | `cleanText` strips them; `settlement` is an allowlist (`hsp` / `direct-hsk`); `?limit=500`; only the listed fields are published; ids normalised via `BigInt` | card.test (registration), web routes |

## Recorded (not changed)
- **Base Sepolia L1 data fee:** missing from TxSender actuals (ADR-013 review #3).
- **The residual Base Sepolia scan race in the cron:** the candidate is re-checked by the browser (ADR-013 review #1).
- **`verified` / `label` in the export bytes:** a generator whose RPC fails produces a different file. That is honest and
  shown as "differs", so the bytes are not split into a sidecar file.

## How to reverse
Every fix is tagged `ADR-015 …` in the code. The export format version is in the header (`audit-export/2`).
