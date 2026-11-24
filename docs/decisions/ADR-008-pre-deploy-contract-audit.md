# ADR-008 — Pre-deploy contract audit (Phase 3, before the testnet deploy and the Nov 30 freeze)

- **Status:** Accepted, 2026-11-24.
- **Process:** one fresh reviewer subagent (no access to the lead's reasoning) reviewed `contracts/contracts/*` and the
  deploy scripts against CONTRACTS / DATA-FORMATS / PAYMENT-LIFECYCLE, ran the suite and wrote throwaway PoC tests
  outside the repo. Slither was attempted and crashed on the aliased OZ `ERC1967Proxy` import (no output used). The lead
  verified every finding against the code (and the PoCs) before fixing; each fix has a regression test.

| # | Sev | Finding (verified) | Fix |
|---|---|---|---|
| HIGH-1 | HIGH | Anyone can register a mandate that **names any payer** (only the principal signs; the payer never consents). A compromised Guardian (share A + its HSK key) registers its own mandate for the victim MPC payer, reserves under it and the co-signer joins (rules 1–10 all pass). | **Co-signer rule 11 `PRINCIPAL`** (ADR-007 D6): the reservation's mandate principal must be in `COSIGNER_ALLOWED_PRINCIPALS` (required; empty refuses everything). `reservationOf` now also returns the mandate `principal` (same `eth_call`). e2e `testnet-cosigner-refusal` shows the refusal; unit tests in `rules.test.ts`. Known limit: outside verifiers rely on the published principal list (on-chain payer consent = a future contract version). |
| HIGH-2 | HIGH | `reservationKey = keccak(checkoutHash, authNonce)` — after a release, ANOTHER mandate with another payer could reserve the same pair and **overwrite** the reservation; `reservationOf(victim, nonce)` then pointed at the attacker's mandate/payTo/token. | Key = `keccak256(abi.encode(mandateId, checkoutHash, authNonce))` (`reservationKeyOf()` view) **and** `ReservationExists()` if the slot is not empty. Test "HIGH-2 …". `@chainpe/core reservationKey(mandateId, checkoutHash, authNonce)`. |
| MED-3 | MED | Global namespaces: `settledCheckout` / `activeByCheckout` / `usedClosedNonce` (MandateRegistry) and `_byPaymentRequest` / `receiptOfTx` (ReceiptRegistry) let any other mandate's guardian block a checkout forever, burn a closed nonce, or pre-claim a payment request / tx hash so the real receipt reverts `AlreadyAnchored` and lookups point at a fake receipt. | All five are **per mandate**: `settledCheckout[mandateId][checkoutHash]`, `activeByCheckout[mandateId][checkoutHash]`, `usedClosedNonce[mandateId][nonce]`, `receiptOfPaymentRequest(mandateId, prIdHash)`, `receiptOfTx(mandateId, txHash)`. Tests "MED-3 …" in both suites. Lifecycle rule 7 ("one active / one settled per checkoutHash") now holds per mandate — the checkout is bound to its mandate by the agent-signed ClosedMandate anyway. |
| MED-4 | MED | The deployer EOA keeps ERC-8004 upgrade power and owns the seller NFTs. | `deploy.ts` records the owner and transfers both proxies to `OWNER_ADDRESS` when set (**mandatory on mainnet**, runbook §6). Seller NFT ownership stays with the deployer on testnet (documented; mainnet: transfer to the owner's cold wallet, then re-run `setAgentWallet`). |
| LOW-5 | LOW | Thin events for indexers. | New `MandateTerms(mandateId, maxPerPayment, approvalThreshold, allowedPayeeAgentIds, minReputation, validAfter, validUntil, maxPayments)`; `Settled` / `Released` gain `bytes32 indexed mandateId`; `ReceiptAnchored` gains `mandateId`, `checkoutHash`, `rail`. |
| LOW-6 | LOW | `Approval` does not bind `validBefore` / `cartHash`. | Not changed (spec stable; the authNonce is write-once, so no replay). Recorded. |
| LOW-7 | LOW | Deploy-script hazards: default seller URI on public chains, mainnet token unchecked, implementation addresses not recorded. | `register-sellers` builds data: URIs from the manifest (no default domain); mainnet Bridged USDC is checked (code + "Bridged USDC"/"2") before it is recorded; the manifest records implementation + bootstrap addresses and bytecode hashes. |
| INFO | — | `Expired()` reused for three cases; `NotGuardian()` in both registries; `require` strings in vendored ERC-8004 / MockUSDC (upstream parity); MockUSDC `mint` is public (testnet only — never shown as real USDC); `MinimalUUPS.sol` hard-codes an owner and is unused by the scripts. | Documented; no change. |

**Checked and OK (reviewer):** access control; no reentrancy surface (all external calls are STATICCALL); budget /
`activeCount` / `settledCount` / `maxPayments` accounting; signature malleability (OZ `tryRecover`); typehashes vs
DATA-FORMATS; cross-chain replay (domain has chainId + address); UUPS: implementations `_disableInitializers()`, init atomic in
the proxy constructor, real initializer `reinitializer(2) onlyOwner` inside `upgradeToAndCall`, storage layouts compatible;
`reservationOf` ≈ 36 k execution gas (16 SLOADs) — cheap for the co-signer's `eth_call`.

## Consequences
- ABI changes (regenerated into `packages/core/src/abi.ts`): `reservationOf` gains a 7th return value; `activeByCheckout`,
  `settledCheckout`, `usedClosedNonce`, `receiptOfTx`, `receiptOfPaymentRequest` take a `mandateId` first; event changes as above.
- Contract tests: 97 → 105 (4 audit regressions + the guard-twin tests).
- DATA-FORMATS §11: rule 11 + refusal code `PRINCIPAL`; CONTRACTS §1–2 updated.

## How to reverse
Each change is local to `MandateRegistry.sol` / `ReceiptRegistry.sol` and covered by named tests; reverting re-opens the
corresponding finding.
