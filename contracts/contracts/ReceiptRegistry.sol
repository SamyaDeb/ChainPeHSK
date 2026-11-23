// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Receipt, Mandate, Reservation, ResStatus, IMandateRegistry} from "./ChainPeTypes.sol";

/**
 * @title ReceiptRegistry
 * @notice One anchored receipt per payment, consistent with a Settled reservation in MandateRegistry; optional
 *         seller delivery co-signature (acknowledged); one buyer dispute within 24 h (reputation consequence only,
 *         no funds move). See docs/CONTRACTS.md §2 and docs/DATA-FORMATS.md §5.
 */
contract ReceiptRegistry is EIP712 {
    bytes32 public constant RECEIPT_TYPEHASH = keccak256(
        "Receipt(uint8 rail,bytes32 reservationKey,bytes32 mandateId,bytes32 checkoutHash,bytes32 paymentRequestIdHash,"
        "bytes32 flowIdHash,bytes32 cartHash,bytes32 paymentHash,uint256 paymentChainId,bytes32 paymentTxHash,"
        "address payer,address payTo,uint256 amount,bytes32 deliveryHash,uint8 hspStatus,uint64 issuedAt)"
    );
    bytes32 public constant DELIVERY_TYPEHASH = keccak256("Delivery(bytes32 checkoutHash,bytes32 deliveryHash)");
    bytes32 public constant DISPUTE_TYPEHASH = keccak256("Dispute(bytes32 receiptHash,bytes32 reasonHash)");

    uint8 public constant RAIL_HSP = 0;
    uint8 public constant RAIL_DIRECT_HSK = 1;
    uint64 public constant DISPUTE_WINDOW = 24 hours;

    IMandateRegistry public immutable mandates;

    struct Stored {
        Receipt receipt;
        bool acknowledged;
        bool disputed;
        uint64 anchoredAt;
    }

    mapping(bytes32 => Stored) private _receipts;
    // Per-mandate namespaces (pre-deploy audit MED-3, ADR-008): a guardian of another mandate cannot pre-claim a
    // payment request id or a payment tx hash and block (or shadow) the real receipt.
    mapping(bytes32 => mapping(bytes32 => bytes32)) private _byPaymentRequest; // mandateId => paymentRequestIdHash => receiptHash
    /// @notice mandateId => paymentTxHash => receiptHash
    mapping(bytes32 => mapping(bytes32 => bytes32)) public receiptOfTx;

    event ReceiptAnchored(
        bytes32 indexed receiptHash,
        bytes32 indexed reservationKey,
        bytes32 indexed paymentRequestIdHash,
        bytes32 mandateId,
        bytes32 checkoutHash,
        bytes32 paymentTxHash,
        uint8 rail,
        bool acknowledged
    );
    event ReceiptDisputed(bytes32 indexed receiptHash, bytes32 reasonHash);

    // errors (docs/CONTRACTS.md §2)
    error NotSettled();
    error FieldMismatch();
    error AlreadyAnchored();
    error BadSellerSignature();
    error NoReceipt();
    error AlreadyDisputed();
    error DisputeWindowClosed();
    error BadDisputeSignature();
    // additional errors (recorded in docs/CONTRACTS.md §2)
    error NotGuardian();
    error BadRail();

    constructor(address mandateRegistry) EIP712("ChainPe ReceiptRegistry", "1") {
        mandates = IMandateRegistry(mandateRegistry);
    }

    // ================================================================== anchor
    function anchor(Receipt calldata r, bytes calldata sellerSig) external returns (bytes32 receiptHash) {
        Reservation memory res = mandates.getReservation(r.reservationKey);
        if (res.status != ResStatus.Settled) revert NotSettled();
        Mandate memory m = mandates.getMandate(res.mandateId);
        if (msg.sender != m.guardian) revert NotGuardian();

        _checkRail(r);
        if (
            r.mandateId != res.mandateId || r.checkoutHash != res.checkoutHash || r.payTo != res.payTo
                || r.amount != res.amount || r.cartHash != res.cartHash || r.paymentTxHash != res.paymentTxHash
                || r.payer != m.payer || r.paymentChainId != m.paymentChainId
        ) revert FieldMismatch();

        if (_byPaymentRequest[r.mandateId][r.paymentRequestIdHash] != bytes32(0) || receiptOfTx[r.mandateId][r.paymentTxHash] != bytes32(0)) {
            revert AlreadyAnchored();
        }

        receiptHash = hashReceipt(r);
        if (_receipts[receiptHash].anchoredAt != 0) revert AlreadyAnchored();

        bool acknowledged;
        if (sellerSig.length > 0) {
            (address rec, ECDSA.RecoverError err,) =
                ECDSA.tryRecover(hashDelivery(r.checkoutHash, r.deliveryHash), sellerSig);
            if (err != ECDSA.RecoverError.NoError || rec != r.payTo) revert BadSellerSignature();
            acknowledged = true;
        }

        Stored storage s = _receipts[receiptHash];
        s.receipt = r;
        s.acknowledged = acknowledged;
        s.anchoredAt = uint64(block.timestamp);
        _byPaymentRequest[r.mandateId][r.paymentRequestIdHash] = receiptHash;
        receiptOfTx[r.mandateId][r.paymentTxHash] = receiptHash;

        emit ReceiptAnchored(
            receiptHash, r.reservationKey, r.paymentRequestIdHash, r.mandateId, r.checkoutHash, r.paymentTxHash, r.rail, acknowledged
        );
    }

    // ================================================================== dispute
    /// @notice Anyone may submit; the signature must come from the agent key of the receipt's mandate.
    function dispute(bytes32 receiptHash, bytes32 reasonHash, bytes calldata agentSig) external {
        Stored storage s = _receipts[receiptHash];
        if (s.anchoredAt == 0) revert NoReceipt();
        if (s.disputed) revert AlreadyDisputed();
        if (block.timestamp > uint256(s.anchoredAt) + DISPUTE_WINDOW) revert DisputeWindowClosed();
        address agentKey = mandates.getMandate(s.receipt.mandateId).agentKey;
        (address rec, ECDSA.RecoverError err,) = ECDSA.tryRecover(hashDispute(receiptHash, reasonHash), agentSig);
        if (err != ECDSA.RecoverError.NoError || rec != agentKey) revert BadDisputeSignature();
        s.disputed = true;
        emit ReceiptDisputed(receiptHash, reasonHash);
    }

    // ================================================================== views
    function getReceipt(bytes32 receiptHash)
        external
        view
        returns (Receipt memory receipt, bool acknowledged, bool disputed, uint64 anchoredAt)
    {
        Stored storage s = _receipts[receiptHash];
        if (s.anchoredAt == 0) revert NoReceipt();
        return (s.receipt, s.acknowledged, s.disputed, s.anchoredAt);
    }

    function receiptOfPaymentRequest(bytes32 mandateId, bytes32 paymentRequestIdHash) external view returns (bytes32) {
        return _byPaymentRequest[mandateId][paymentRequestIdHash];
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ================================================================== EIP-712 digest helpers
    function hashReceipt(Receipt calldata r) public view returns (bytes32) {
        // Two-step encode keeps the 17-word abi.encode readable; equivalent to a single abi.encode.
        bytes memory head = abi.encode(
            RECEIPT_TYPEHASH,
            r.rail,
            r.reservationKey,
            r.mandateId,
            r.checkoutHash,
            r.paymentRequestIdHash,
            r.flowIdHash,
            r.cartHash,
            r.paymentHash
        );
        bytes memory tail = abi.encode(
            r.paymentChainId, r.paymentTxHash, r.payer, r.payTo, r.amount, r.deliveryHash, r.hspStatus, r.issuedAt
        );
        return _hashTypedDataV4(keccak256(bytes.concat(head, tail)));
    }

    function hashDelivery(bytes32 checkoutHash, bytes32 deliveryHash) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(DELIVERY_TYPEHASH, checkoutHash, deliveryHash)));
    }

    function hashDispute(bytes32 receiptHash, bytes32 reasonHash) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(DISPUTE_TYPEHASH, receiptHash, reasonHash)));
    }

    // ================================================================== internals
    /// @dev docs/decisions/ADR-002: rail must be 0 (HSP) or 1 (direct HSK).
    ///      rail 0: hspStatus is ChainPe's snapshot code, 6 (payment-safe) or 7 (payment-finalized).
    ///      rail 1: flowIdHash, paymentHash and hspStatus must be zero. cartHash is NOT checked here: it is bound to
    ///      the reservation (FieldMismatch above), so a stricter rule could leave a Settled payment un-anchorable
    ///      forever. The Guardian refuses to reserve a rail-1 payment with a non-zero cartHash; the verifier flags it.
    function _checkRail(Receipt calldata r) internal pure {
        if (r.rail == RAIL_HSP) {
            if (r.hspStatus != 6 && r.hspStatus != 7) revert BadRail();
        } else if (r.rail == RAIL_DIRECT_HSK) {
            if (r.flowIdHash != bytes32(0) || r.paymentHash != bytes32(0) || r.hspStatus != 0) revert BadRail();
        } else {
            revert BadRail();
        }
    }
}
