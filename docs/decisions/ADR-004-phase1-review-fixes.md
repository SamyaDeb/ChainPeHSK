# ADR-004 — Contract and adapter changes from the Phase 1 review (before the Nov 30 freeze)

- **Status:** Accepted, 2026-11-24.
- **Process:** a fresh reviewer subagent (no access to the lead's reasoning) reviewed Phase 1 and reported 10 findings. The lead verified them. They were small and evidence-driven (each has a reproducer or a code reference), so no advocate debate was run.

## Changes

| # | Finding | Decision |
|---|---|---|
| 1 | The SDK's `callTool` Ajv-validates `structuredContent` against the live `additionalProperties:false` outputSchemas. That throws away a real HSP response that has an extra key or only text content, and the snapshot records only the error. | The adapter uses a raw `tools/call` request (`client.request(…, CallToolResultSchema)`). It snapshots the raw result first, then interprets it leniently: `structuredContent` if it is an object, else JSON text. Tests cover text-only and extra-key results. |
| 2 | `decodeTransferWithAuthorization` ignored the declared `EIP712Domain` and any extra domain keys. Its digest could then differ from what a wallet signs, which breaks DATA-FORMATS §11 rule 9. | The domain must have exactly `name, version, chainId, verifyingContract`; a declared `EIP712Domain` must be exactly that standard list; extra types are rejected. A test checks the decoder digest equals viem `hashTypedData` over the raw live object. Values above uint256 are rejected (from the Phase 0 review). |
| 3 | The mock accepted a second payment on an already-paid order, and accepted a superseded preparation. | One live payment per order (10004). Only the latest preparation can be finalized or submitted (30043). Recorded as M20/M21. |
| 4 | A never-signed reservation (quote expired before signing, co-signer refused) could only be released after `validBefore` (≈ 1 h). PAYMENT-LIFECYCLE rule 5(a) had no on-chain route. | Sentinel `MandateRegistry.RELEASE_UNSIGNED = keccak256("chainpe.release.unsigned")`, passed as `cancelTxHash`. The contract already accepted any non-zero hash, so semantics are unchanged; the sentinel makes case (a) explicit. The ledger flags INCONSISTENT if that authNonce is ever used on-chain. This was chosen over a new function because neither option can be verified on-chain, and the sentinel adds no ABI surface. |
| 5 | `.env.example` had `HARDHAT_CHAIN_ID=` (empty). `Number("")` is 0, so the chain id became 0 and the tests failed. | Config uses `\|\|`; the line is commented out in `.env.example`. `--network localhost` uses the same variable. |
| 6 | The mock never returned 30043 at prepare or finalize. | finalize checks the quote lock. A new fault, `force30043AtNext: "prepare" \| "finalize"`, is added. |
| 7 | A principal can release an in-flight reservation; the transfer may still land, and it can then never be settled or anchored. | **Kept as specified** (the principal must be able to free budget). Documented in PAYMENT-LIFECYCLE rule 5. The ledger (Phase 4) flags a payment that lands for a Released reservation. Revisit before the freeze if the Guardian design needs "settle after release". |
| 8 | `reserve` did not check `validBefore`. A past value allowed instant release; a far-future value locked budget. | `reserve` requires `now < validBefore ≤ now + MAX_AUTH_VALIDITY` (1 day), with the new error `BadValidBefore()`. HSP uses ≈ 1 h. |
| 9 | The loopback guard lived only in the CLI and mis-handled `[::1]`. | The guard moved into `chainSettlement()` itself (`isLoopbackUrl`), with an explicit `allowRemoteRpc` override. |
| 10 | A code quoted inside `msg` could override the envelope's JSON `code`. | JSON keys are checked first (a refinement of the ADR-002 order). |

The reviewer also flagged two documentation gaps, both now fixed in DATA-FORMATS: the `requestHash` details, and the fact that Go-style `<>&` escaping is not implemented.

## How to reverse
- Each change is local and covered by tests.
- The contract items (4, 8) can change only until the Nov 30 freeze.
