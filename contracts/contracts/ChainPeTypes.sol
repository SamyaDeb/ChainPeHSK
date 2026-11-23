// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Shared types for MandateRegistry and ReceiptRegistry. EIP-712 type strings are in docs/DATA-FORMATS.md §1–5
///         and mirrored byte-for-byte in packages/core/src/eip712.ts (tested).

/// @dev Principal-signed open mandate (≈ AP2 mandate.payment.open.1).
struct OpenMandate {
    address principal;
    address agentKey;
    address guardian;
    address payer;
    uint256 paymentChainId;
    address token;
    uint256 budget;
    uint256 maxPerPayment;
    uint256 approvalThreshold;
    uint256[] allowedPayeeAgentIds;
    uint16 minReputation;
    uint64 validAfter;
    uint64 validUntil;
    uint32 maxPayments;
    bytes32 salt;
}

/// @dev Agent-key-signed closed mandate (≈ AP2 mandate.payment.1).
struct ClosedMandate {
    bytes32 mandateId;
    bytes32 checkoutHash;
    uint256 payeeAgentId;
    uint256 maxAmount;
    uint64 expiresAt;
    bytes32 nonce;
}

/// @dev Seller-signed checkout (≈ AP2 checkout). Only hashed on-chain (digest helper); verified off-chain.
struct Checkout {
    uint256 sellerAgentId;
    address payTo;
    string flowId;
    string paymentRequestId;
    string merchantName;
    uint256 priceUsdMicros;
    uint256 paymentChainId;
    address token;
    bytes32 requestHash;
    uint64 expiresAt;
}

/// @dev Stored mandate state.
struct Mandate {
    address principal;
    address agentKey;
    address guardian;
    address payer;
    uint256 paymentChainId;
    address token;
    uint256 budget;
    uint256 maxPerPayment;
    uint256 approvalThreshold;
    uint64 validAfter;
    uint64 validUntil;
    uint32 maxPayments;
    uint16 minReputation; // stored only; evaluated off-chain
    uint256 spent;
    uint256 reserved;
    uint32 settledCount;
    uint32 activeCount;
    bool revoked;
}

enum ResStatus {
    None,
    Reserved,
    Settled,
    Released
}

struct Reservation {
    bytes32 mandateId;
    bytes32 checkoutHash;
    uint256 payeeAgentId;
    address payTo;
    uint256 amount;
    bytes32 authNonce;
    uint64 validBefore;
    bytes32 cartHash;
    bytes32 paymentTxHash;
    bytes32 cancelTxHash;
    ResStatus status;
}

/// @dev ≈ AP2 Payment Receipt. rail: 0 = HSP (QA), 1 = direct HSK.
struct Receipt {
    uint8 rail;
    bytes32 reservationKey;
    bytes32 mandateId;
    bytes32 checkoutHash;
    bytes32 paymentRequestIdHash;
    bytes32 flowIdHash;
    bytes32 cartHash;
    bytes32 paymentHash;
    uint256 paymentChainId;
    bytes32 paymentTxHash;
    address payer;
    address payTo;
    uint256 amount;
    bytes32 deliveryHash;
    uint8 hspStatus;
    uint64 issuedAt;
}

interface IIdentityRegistry {
    function getAgentWallet(uint256 agentId) external view returns (address);
}

interface IMandateRegistry {
    function getMandate(bytes32 mandateId) external view returns (Mandate memory);
    function getReservation(bytes32 reservationKey) external view returns (Reservation memory);
}
