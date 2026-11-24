# ADR-002 — HSP mock error model, adapter error parsing, ReceiptRegistry rail rules, mock marker

- **Status:** Accepted (decision protocol, 2026-11-24). Research agent → advocates A and B (one rebuttal each) → independent judge. The judge's verdict was accepted without override.
- **Changes:** `contracts/contracts/ReceiptRegistry.sol` (`_checkRail`), CONTRACTS.md §2, DATA-FORMATS.md §5, HSP-INTEGRATION.md §8 + "Mock assumptions".

## Context
The live HSP MCP server is IP-allowlisted, so we cannot observe it before access arrives. The docs leave four things open:
- (a) the wire shape of business errors (30043, 10003, …);
- (b) how strictly the adapter parses them;
- (c) whether `ReceiptRegistry` enforces the rail rules from DATA-FORMATS §5 on-chain;
- (d) where the `mock: true` marker lives.

The contracts are frozen on Nov 30 and deployed once (not upgradeable).

## Evidence (research agent; sources in brackets)
- **No public live MCP error payload exists.**
  - The only quoted live text is `"gateway status 404: code 10003: payment not found"` (hsk-meter `hsp_qa/mock_server.py:343`, uncorroborated).
  - hsk-meter's mock emits `isError` + text `{"code","msg"}` and also tests an envelope variant.
  - The official REST envelope is `{"code":0,"msg":"success","data":{}}` (`doc_appendix.md`).
  - The tool descriptions say "returns gateway code 30043 quote validation failed".
- **Live outputSchemas are `additionalProperties:false`.** MCP SDK 1.32.2 `Client` validates `structuredContent` with Ajv, even on `isError`, and throws -32602 on any extra key. `_meta` passes through intact (`client/index.js:479-557`, `types.js:100-105`).
- **The cartHash trap (code check).** `MandateRegistry.reserve` stores any `cartHash` and has no rail field, while `anchor` requires `r.cartHash == reservation.cartHash`. The draft rule "rail 1 ⇒ cartHash == 0" could therefore leave a Settled payment (funds moved) un-anchorable forever.

## Options
- **A:**
  - JSON `{code,msg}` errors;
  - parser: JSON code → regex → JSON-RPC;
  - strict on-chain rail rules (rail ≤ 1; rail-1 zeros incl. cartHash; rail-0 hspStatus ∈ {6,7});
  - `_meta` marker.
- **B:**
  - plain-text errors copying the one live sample;
  - permissive multi-key parser with "quote"+"expire" heuristics;
  - minimal on-chain checks (rail ≤ 1), semantics off-chain;
  - `_meta` marker.
- **After rebuttals:**
  - A′ conceded the cartHash trap and proposed rail-0 `hspStatus != 0`.
  - B′ adopted A's JSON default and parser order, kept {6,7}, and moved cartHash out of `anchor`.

## Verdict (judge)
**Principle:** a field can only cause a permanent stuck state if it is bound to the reservation. Strict checks on unbound fields are safe: if one is wrong, `anchor` reverts and the guardian resubmits.

- **(a) Mock error wire shape.**
  - `isError:true` with one text content: compact JSON `{"code":N,"msg":"…"}` (`// MOCK-ASSUMPTION`).
  - `HSP_MOCK_ERROR_STYLE=text` emits `gateway status <http>: code <N>: <msg>`.
  - Errors never carry `structuredContent`.
  - Both styles are tested, including a code outside the known table.
- **(b) Adapter parsing.**
  - Order: `code[:= ]\s*(\d{5})` → JSON keys `code` / `error.code` / JSON-RPC `error.data.code` → a bare 5-digit number only if exactly one appears.
  - Every candidate must be in the HSP-INTEGRATION §8 / appendix table, otherwise `code = null` (the raw parse is kept as `rawCode`).
  - No retry loops. No keyword heuristics.
  - Cloudflare 403 (a non-JSON-RPC HTTP body) → `HspBlockedError`, and the client refuses further calls.
  - Guardian rule (Phase 3): `code = null`, transport errors or -32602 after finalize/submit ⇒ `query_payment` only. Re-sign only on a table-confirmed 30043, and only after the query shows no live authorization.
- **(c) `ReceiptRegistry._checkRail`.**
  - rail ≤ 1.
  - Rail 0 ⇒ `hspStatus ∈ {6,7}`. These are ChainPe's own snapshot codes (DATA-FORMATS §5), not HSP numbering.
  - Rail 1 ⇒ `flowIdHash == 0`, `paymentHash == 0`, `hspStatus == 0`.
  - **No cartHash rule**; `anchor` keeps `r.cartHash == reservation.cartHash`.
  - The Guardian refuses to reserve a rail-1 payment with a non-zero cartHash (Phase 2), and the verifier flags any violation.
  - MandateRegistry is unchanged.
- **(d) Mock marker.**
  - `result._meta["io.chainpe/mock"] = true` on every mock response, success and error.
  - In `HSP_MODE=live` the adapter rejects any response carrying the marker.
  - The UI and receipts label "mock" from this flag only.

## Consequences
- Tests added: a rail-1 receipt anchors even when its reservation had a non-zero cartHash; rail-0 hspStatus ∉ {6,7} reverts `BadRail`.
- The 6/7 mapping is frozen with the contract on Nov 30. DATA-FORMATS §5 is frozen with it.
- Phase 2 must implement and test the Guardian's rail-1 cartHash = 0 check. It is the only guard on that field.
- Before switching to live, the plain-text error fixture must pass.

## How to reverse
- The parser and mock style are code and config only.
- The contract rules can change only before the Nov 30 freeze (redeploy on testnet). After Dec 1 they would need a v2 ReceiptRegistry.
