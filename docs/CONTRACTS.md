# Contracts (local → HSK testnet 133 → HSK mainnet 177 on Dec 1)

**Deployment plan:**
- **Local Hardhat** for Phases 1–2 (Nov 25–26).
- **HSK testnet (133)** from Nov 27, verified on the testnet explorer. Redeploy freely while the code changes.
- **Contract code freeze: end of Nov 30.**
- **HSK mainnet (177) on Dec 1**, deployed **once** from the frozen code with the same scripts. `deploy.ts` + `register-sellers.ts` + `register-external.ts` regenerate all configs and mandates. The **final evidence batch runs right after**, so every `/proof` receipt points at the final addresses.
- **Mainnet smoke test on Nov 28:** deploy and verify one throwaway contract on 177 to prove the toolchain, RPC, gas and Blockscout verification.
- Contracts are not upgradeable (ERC-8004 proxies excepted).

Toolchain: Hardhat + TypeScript, Solidity 0.8.28, OpenZeppelin 5.x (same as the existing ChainPe `contracts/`). All contracts are verified on Blockscout.

| Network | RPC | Explorer / verify API |
|---|---|---|
| HSK mainnet 177 | `https://mainnet.hsk.xyz` | `https://hsk.blockscout.com` · API `https://hsk.blockscout.com/api` [V] |
| HSK testnet 133 | `https://testnet.hsk.xyz` | API `https://testnet-explorer.hskchain.net/api` [V] |

Gas: base fee ≈ 500 gwei on mainnet [V, re-measured 2026-11-24] → 100k gas ≈ 0.05 HSK; **full deploy ≈ 19.3 M gas ≈ 9.7 HSK** (measured in the Phase 3 rehearsal; testnet ≈ 0.02 HSK at 1 gwei) — budget ≥ 20 HSK for Dec 1 (runbook §0). viem ships `hashkey` (177) and `hashkeyTestnet` (133). Multicall3 `0xcA11bde05977b3631167028862bE2a173976CA11` is deployed [V].

Deploy order: ERC-8004 Identity → ERC-8004 Reputation (initialized with Identity) → MandateRegistry(identity) → ReceiptRegistry(mandateRegistry) → register sellers (`register` + `setAgentWallet`). Write addresses to `contracts/deployments/hsk-testnet.json` (Nov 27; Phase 3 manifest format + procedure: **docs/runbooks/deploy.md**) and `contracts/deployments/hsk-mainnet.json` (Dec 1). Testnet HSK: faucet.hsk.xyz; mainnet gas: **~15 HSK ready by Nov 27** (smoke test + deploy + operations + outside builders' registrations).

---

## 1. MandateRegistry

Purpose: register principal-signed mandates, **pre-commit (reserve)** every Guardian payment, record settlement/release, revocation.

### Storage (sketch)

```solidity
struct Mandate {
  address principal; address agentKey; address guardian; address payer;
  uint256 paymentChainId; address token;
  uint256 budget; uint256 maxPerPayment; uint256 approvalThreshold;
  uint64 validAfter; uint64 validUntil; uint32 maxPayments; uint16 minReputation;
  uint256 spent; uint256 reserved; uint32 settledCount; bool revoked;
}
enum ResStatus { None, Reserved, Settled, Released }
struct Reservation {
  bytes32 mandateId; bytes32 checkoutHash; uint256 payeeAgentId; address payTo;
  uint256 amount; bytes32 authNonce; uint64 validBefore; bytes32 cartHash;
  bytes32 paymentTxHash; bytes32 cancelTxHash; ResStatus status;
}
mapping(bytes32 => Mandate) mandates;                     // mandateId => Mandate
mapping(bytes32 => mapping(uint256 => bool)) allowedPayee; // mandateId => agentId => allowed
mapping(bytes32 => Reservation) reservations;             // reservationKey = keccak256(checkoutHash, authNonce)
mapping(bytes32 => bytes32) activeByCheckout;             // checkoutHash => active reservationKey
mapping(bytes32 => bool) settledCheckout;                 // checkoutHash => settled once
mapping(bytes32 => bool) usedClosedNonce;                 // agent closed-mandate nonce
mapping(address => mapping(bytes32 => bytes32)) reservationByAuthNonce; // payer => EIP-3009 nonce => reservationKey (co-signer lookup)
```

### Functions

```solidity
function register(OpenMandate calldata m, bytes calldata principalSig) external returns (bytes32 mandateId);
  // mandateId = EIP-712 digest of m. SignatureChecker.isValidSignatureNow(m.principal, digest, sig) (EOA or ERC-1271, e.g. a Safe).
  // require validUntil > now, budget > 0, maxPerPayment ≤ budget, allowedPayeeAgentIds non-empty.

function reserve(
  bytes32 mandateId, ClosedMandate calldata c, bytes calldata agentSig,
  uint256 amount, address payTo, bytes32 authNonce, uint64 validBefore, bytes32 cartHash,
  bytes calldata approvalSig               // empty unless amount > approvalThreshold
) external returns (bytes32 reservationKey);
  // msg.sender == m.guardian
  // !m.revoked, validAfter ≤ now ≤ validUntil, c.mandateId == mandateId, c.expiresAt ≥ now
  // recover(agentSig over ClosedMandate) == m.agentKey; !usedClosedNonce[c.nonce]
  // allowedPayee[mandateId][c.payeeAgentId]
  // payTo == IIdentityRegistry(identity).getAgentWallet(c.payeeAgentId)
  // amount ≤ c.maxAmount, amount ≤ m.maxPerPayment, m.spent + m.reserved + amount ≤ m.budget
  // maxPayments == 0 || settledCount + activeCount < maxPayments   (P2 recurrence; activeCount tracked)
  // !settledCheckout[c.checkoutHash], activeByCheckout[c.checkoutHash] == 0
  // amount > approvalThreshold ⇒ recover(approvalSig over Approval{reservation fields}) == m.principal
  // reservationByAuthNonce[m.payer][authNonce] == 0  (an EIP-3009 nonce maps to exactly one reservation, ever)
  // effects: reserved += amount; store Reservation(Reserved); reservationByAuthNonce[m.payer][authNonce] = key; emit Reserved(...)

function settle(bytes32 reservationKey, bytes32 paymentTxHash) external;
  // msg.sender == guardian; status Reserved → Settled; reserved -= amount; spent += amount;
  // settledCount++; settledCheckout[checkoutHash] = true; clear active; emit Settled

function release(bytes32 reservationKey, bytes32 cancelTxHash) external;
  // msg.sender == guardian or principal; status Reserved;
  // require cancelTxHash != 0 || block.timestamp > validBefore
  // reserved -= amount; status Released; clear active; emit Released

function revoke(bytes32 mandateId) external;   // msg.sender == principal; revoked = true; emit Revoked
  // Existing Reserved entries may still settle (authorizations may already be signed); no new reserves.

function remaining(bytes32 mandateId) external view returns (uint256);  // budget - spent - reserved
function reservationOf(address payer, bytes32 authNonce) external view
  returns (bytes32 reservationKey, Reservation memory r, uint256 paymentChainId, address token,
           bool mandateRevoked, uint64 mandateValidUntil);
  // used by the Reservation Co-signer; returns zero key if none. paymentChainId/token/revoked/validUntil come from the
  // mandate (the last two added in Phase 1 so DATA-FORMATS §11 rule 7 is answered by the same call)
function getMandate(bytes32) / getReservation(bytes32) views
```

`minReputation` is **stored but evaluated off-chain** (Guardian + buyer + browser) — the contract cannot read payment-chain-backed reputation. Say so.

### Events (the ledger and `/proof` index these)

`MandateRegistered(mandateId, principal, agentKey, guardian, payer, paymentChainId, token, budget)` · `Reserved(reservationKey, mandateId, checkoutHash, payeeAgentId, payTo, amount, authNonce, validBefore, cartHash)` · `Settled(reservationKey, paymentTxHash)` · `Released(reservationKey, cancelTxHash)` · `MandateRevoked(mandateId)` (named `MandateRevoked` because the custom error `Revoked()` uses the identifier `Revoked`)

### Custom errors (so reverts are readable on Blockscout and in the attack panel)

`Revoked()`, `Expired()`, `NotGuardian()`, `BadAgentSignature()`, `NonceUsed()`, `AuthNonceUsed()`, `PayeeNotAllowed()`, `PayToMismatch()`, `OverPerPayment()`, `OverBudget()`, `ApprovalRequired()`, `CheckoutAlreadySettled()`, `CheckoutActive()`, `NotReleasable()`.
Added in Phase 1 (cases the list above did not name): `BadPrincipalSignature()`, `BadApprovalSignature()` (approval present but wrong signer/fields; `ApprovalRequired()` = missing), `InvalidMandate()` (register sanity: zero addresses, zero budget, `maxPerPayment > budget`, empty payees, `validUntil ≤ validAfter`), `AlreadyRegistered()`, `UnknownMandate()`, `MandateMismatch()` (`c.mandateId ≠ mandateId`), `NotPrincipal()` (revoke), `NotAuthorized()` (release by neither guardian nor principal), `NotReserved()` (settle/release on a non-Reserved key), `ZeroAmount()`, `ZeroTxHash()` (settle), `MaxPaymentsReached()`, `BadValidBefore()` (reserve: `validBefore ≤ now` or `> now + MAX_AUTH_VALIDITY` = 1 day; ADR-004).
Constants: `RELEASE_UNSIGNED = keccak256("chainpe.release.unsigned")` — the `cancelTxHash` used to release a never-signed reservation (PAYMENT-LIFECYCLE §3 rule 5a); `MAX_AUTH_VALIDITY = 1 days`.
Also: `payTo == address(0)` (agentWallet unset) reverts `PayToMismatch()`; `register` reverts `Expired()` if `validUntil ≤ now`. Digest helpers `hashOpenMandate`, `hashClosedMandate`, `hashApproval`, `hashCheckout` and `domainSeparator()` are public; `contracts/test-vectors/eip712.json` pins them against `@chainpe/core`.

---

### Phase 3 changes (ADR-008 pre-deploy audit; ADR-007)
- `reservationKey = keccak256(abi.encode(mandateId, checkoutHash, authNonce))` (`reservationKeyOf` view) + `ReservationExists()`.
- Per-mandate namespaces: `activeByCheckout(mandateId, checkoutHash)`, `settledCheckout(mandateId, checkoutHash)`,
  `usedClosedNonce(mandateId, nonce)`.
- `reservationOf` returns a 7th value, the mandate `principal` (co-signer rule 11).
- Events: `MandateTerms(mandateId, maxPerPayment, approvalThreshold, allowedPayeeAgentIds, minReputation, validAfter, validUntil,
  maxPayments)`; `Settled(reservationKey, mandateId indexed, paymentTxHash)`; `Released(reservationKey, mandateId indexed, cancelTxHash)`.
- `release` unchanged (ADR-007 D1: the S1 control is co-signer rule 10 + the Guardian's sentinel rule; contract unchanged).

## 2. ReceiptRegistry

Purpose: one anchored, co-signed (when acknowledged) receipt per HSP payment, consistent with the settled reservation.

```solidity
function anchor(Receipt calldata r, bytes calldata sellerSig) external returns (bytes32 receiptHash);
  // msg.sender == the reservation's guardian
  // MandateRegistry reservation(r.reservationKey).status == Settled
  //   and its checkoutHash, payTo, amount, cartHash, paymentTxHash equal r's fields
  // !anchoredByPaymentRequest[r.paymentRequestIdHash], !anchoredByTx[r.paymentTxHash]
  // receiptHash = EIP-712 digest of r
  // acknowledged = sellerSig.length > 0 && recover(sellerSig over Delivery{checkoutHash, deliveryHash}) == r.payTo
  //   (sellerSig non-empty but invalid ⇒ revert BadSellerSignature)
  // store; emit ReceiptAnchored(receiptHash, reservationKey, paymentRequestIdHash, paymentTxHash, acknowledged)

function dispute(bytes32 receiptHash, bytes32 reasonHash, bytes calldata agentSig) external;
  // anyone may submit; receipt exists; !disputed[receiptHash]; block.timestamp ≤ anchoredAt + 24h
  // recover(agentSig over Dispute{receiptHash, reasonHash}) == MandateRegistry.getMandate(r.mandateId).agentKey
  // effects: disputed = true; emit ReceiptDisputed(receiptHash, reasonHash)
  // (reasonHash = keccak of a reason JSON published off-chain; no funds move — reputation consequence only)

function getReceipt(bytes32 receiptHash) external view returns (Receipt memory, bool acknowledged, bool disputed, uint64 anchoredAt);
function receiptOfPaymentRequest(bytes32 paymentRequestIdHash) external view returns (bytes32);
```

Receipt struct: see DATA-FORMATS.md §5 (includes `rail`: 0 = HSP, 1 = direct HSK). For `rail = 1` the Settled-reservation consistency checks are identical; HSP hash fields are zero.

Custom errors: `NotSettled()`, `FieldMismatch()`, `AlreadyAnchored()`, `BadSellerSignature()`, `NoReceipt()`, `AlreadyDisputed()`, `DisputeWindowClosed()`, `BadDisputeSignature()`. Added in Phase 1: `NotGuardian()` (anchor caller ≠ the reservation's guardian), `BadRail()`.

Phase 1 implementation details:
- `anchor` additionally checks `mandateId`, `payer` (= mandate payer) and `paymentChainId` (= mandate chain) against the reservation/mandate (`FieldMismatch`).
- **Rail rules (ADR-002):** `rail ∈ {0,1}`; rail 0 ⇒ `hspStatus ∈ {6,7}`; rail 1 ⇒ `flowIdHash = paymentHash = 0` and `hspStatus = 0` (`BadRail`). **No on-chain rule on rail-1 `cartHash`**: it is bound to the reservation (must equal `reservation.cartHash`), so a stricter rule could leave a Settled payment un-anchorable forever. The Guardian refuses to reserve a direct-rail payment with a non-zero `cartHash` (Phase 2) and the verifier flags any violation.
- `receiptOfTx(paymentTxHash)` is a public view as well; `getReceipt` reverts `NoReceipt()` for unknown hashes. The dispute window is inclusive (`block.timestamp ≤ anchoredAt + 24 h`).

---

Phase 3 (ADR-008 MED-3/LOW-5): `receiptOfPaymentRequest(mandateId, paymentRequestIdHash)`, `receiptOfTx(mandateId, txHash)`
(per mandate); `ReceiptAnchored(receiptHash, reservationKey, paymentRequestIdHash, mandateId, checkoutHash, paymentTxHash, rail, acknowledged)`.

## 3. ERC-8004 Identity + Reputation (v2.0.0)

- Source: `erc-8004/erc-8004-contracts`, contracts reporting `getVersion() = "2.0.0"` [V]. Vendored in Phase 1 from commit `b9e466c` (2026-08-15); **the file headers say `SPDX-License-Identifier: MIT`** (earlier notes said CC0 — the headers win). The existing ChainPe repo vendors an earlier copy under `contracts/contracts/erc8004/` with the UUPS bootstrap (`MinimalUUPS`, `HardhatMinimalUUPS`) and `scripts/lib/deployErc8004.ts`; **refresh the Solidity to v2.0.0** and keep the deploy pattern.
- **Not deployed on HSK** — canonical vanity addresses (`0x8004A169…`, `0x8004BAa1…`, …) have no code on 177/133 [V]. Vanity deployment needs the 8004 team's owner signatures (P2: email team@8004.org). We deploy at **our own addresses** — spec-compliant, not canonical; say so.
- Identity (ERC-721): `register(agentURI)` → agentId; `setAgentURI`; `setMetadata/getMetadata`; **`setAgentWallet(agentId, newWallet, deadline, sig)`** (EIP-712 / ERC-1271 proof from the new wallet); **`getAgentWallet(agentId)`**; `agentWallet` cleared on transfer [V].
- Reputation: `giveFeedback(uint256 agentId, int128 value, uint8 valueDecimals, string tag1, string tag2, string endpoint, string feedbackURI, bytes32 feedbackHash)`; self-feedback by owner/operator blocked; `revokeFeedback`, `appendResponse`, `getSummary(agentId, clientAddresses[] /* non-empty */, tag1, tag2)`, `readAllFeedback`, `getClients` [V]. `feedbackAuth` no longer exists [V].
- Validation Registry: **skip** (still changing upstream).
- Verify the exact v2.0.0 function names when copying; `MandateRegistry` depends only on `getAgentWallet(uint256) returns (address)`.
- Verified against the vendored source (Phase 1): `register()`, `register(string agentURI)`, `register(string, MetadataEntry[])` — **agentIds start at 0**, and `register` sets `agentWallet = msg.sender` by default; `setAgentWallet(agentId, newWallet, deadline, signature)` with EIP-712 `AgentWalletSet(uint256 agentId,address newWallet,address owner,uint256 deadline)` in domain `("ERC8004IdentityRegistry","1")`, **deadline ≤ now + 5 min**; `unsetAgentWallet`; `getAgentWallet`; `giveFeedback(...)` as above; `getSummary(agentId, clientAddresses, tag1, tag2) returns (count, summaryValue, summaryValueDecimals)` reverts on an empty client list.
- `scripts/register-sellers.ts`: the deployer registers each seller (`register(agentURI)`), then `setAgentWallet` to the seller key with the seller's proof. Idempotent; ids recorded in `deployments/<network>.json`.
- `scripts/deploy.ts`: idempotent (skips any recorded address that still has code; persists after each step); writes `deployments/<hardhat|localhost|hsk-testnet|hsk-mainnet>.json`; also deploys `MockUSDC("USDC","2")` + `MockUSDC("Bridged USDC","2")` on local, `"Bridged USDC"` only on testnet, and records the real Bridged USDC on mainnet. Public networks require `CONFIRM_PUBLIC_DEPLOY=yes` (and `HSK_NETWORK`, if set, must match).

---

## 4. Tests (Hardhat) — minimum set

MandateRegistry: register (EOA + ERC-1271 mock) · bad principal sig · reserve happy path · every custom error · concurrent reservations within budget · over-budget with concurrency · approval threshold (missing/invalid/valid) · payTo ≠ agentWallet · agentWallet changed after register → reserve fails · settle/release accounting · release before validBefore without cancel → revert · revoke blocks new reserve, allows settle of existing · closed-nonce replay · checkout double-settle.
MandateRegistry (v2 additions): `reservationOf` returns the right reservation + mandate chain/token · reusing an `authNonce` for the same payer reverts `AuthNonceUsed` (even after release).
ReceiptRegistry: anchor requires Settled · field mismatch reverts · duplicate paymentRequest/tx reverts · acknowledged vs unacknowledged · bad seller sig reverts · rail 0 and rail 1 receipts · dispute happy path · dispute by non-agent-key reverts · second dispute reverts · dispute after 24 h reverts.
ERC-8004: register, setAgentWallet proof, giveFeedback, self-feedback blocked, getSummary filter.
