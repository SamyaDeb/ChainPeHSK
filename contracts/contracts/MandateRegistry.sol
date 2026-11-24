// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {
    OpenMandate,
    ClosedMandate,
    Checkout,
    Mandate,
    Reservation,
    ResStatus,
    IIdentityRegistry,
    IMandateRegistry
} from "./ChainPeTypes.sol";

/**
 * @title MandateRegistry
 * @notice Registers principal-signed mandates and pre-commits ("reserves") every Guardian payment before the payer
 *         signs it. Holds no funds. See docs/CONTRACTS.md §1 and docs/PAYMENT-LIFECYCLE.md.
 *         The Reservation Co-signer reads `reservationOf(payer, authNonce)` and only joins a signature for a
 *         matching `Reserved` reservation (Prevention mode, docs/DATA-FORMATS.md §11).
 * @dev    `minReputation` is stored but evaluated off-chain (Guardian, buyer, browser): the contract cannot read
 *         payment-chain-backed reputation.
 */
contract MandateRegistry is EIP712, IMandateRegistry {
    // ------------------------------------------------------------------ EIP-712 type strings
    bytes32 public constant OPEN_MANDATE_TYPEHASH = keccak256(
        "OpenMandate(address principal,address agentKey,address guardian,address payer,uint256 paymentChainId,"
        "address token,uint256 budget,uint256 maxPerPayment,uint256 approvalThreshold,uint256[] allowedPayeeAgentIds,"
        "uint16 minReputation,uint64 validAfter,uint64 validUntil,uint32 maxPayments,bytes32 salt)"
    );
    bytes32 public constant CLOSED_MANDATE_TYPEHASH = keccak256(
        "ClosedMandate(bytes32 mandateId,bytes32 checkoutHash,uint256 payeeAgentId,uint256 maxAmount,uint64 expiresAt,bytes32 nonce)"
    );
    bytes32 public constant APPROVAL_TYPEHASH = keccak256(
        "Approval(bytes32 mandateId,bytes32 checkoutHash,address payTo,address payer,uint256 amount,bytes32 authNonce)"
    );
    bytes32 public constant CHECKOUT_TYPEHASH = keccak256(
        "Checkout(uint256 sellerAgentId,address payTo,string flowId,string paymentRequestId,string merchantName,"
        "uint256 priceUsdMicros,uint256 paymentChainId,address token,bytes32 requestHash,uint64 expiresAt)"
    );

    /// @notice `cancelTxHash` sentinel for releasing a reservation that was NEVER signed (PAYMENT-LIFECYCLE §3 rule 5a:
    ///         quote expired before signing, co-signer refused, prepare failed). The ledger flags INCONSISTENT if an
    ///         authorization with this reservation's authNonce is ever used on the payment chain (ADR-004).
    bytes32 public constant RELEASE_UNSIGNED = keccak256("chainpe.release.unsigned");
    /// @notice Upper bound on an authorization's validBefore at reserve time (HSP uses ≈ 1 h).
    uint64 public constant MAX_AUTH_VALIDITY = 1 days;

    IIdentityRegistry public immutable identity;

    mapping(bytes32 => Mandate) private _mandates;
    mapping(bytes32 => mapping(uint256 => bool)) public allowedPayee;
    mapping(bytes32 => Reservation) private _reservations;
    // Per-mandate namespaces (pre-deploy audit MED-3, ADR-008): a checkout hash or closed-mandate nonce used under one
    // mandate can never block or shadow another mandate's.
    /// @notice mandateId => checkoutHash => active reservationKey
    mapping(bytes32 => mapping(bytes32 => bytes32)) public activeByCheckout;
    /// @notice mandateId => checkoutHash => settled once
    mapping(bytes32 => mapping(bytes32 => bool)) public settledCheckout;
    /// @notice mandateId => closed-mandate nonce => used
    mapping(bytes32 => mapping(bytes32 => bool)) public usedClosedNonce;
    /// @notice payer => EIP-3009 nonce => reservationKey. Write-once: an authNonce maps to one reservation, ever.
    mapping(address => mapping(bytes32 => bytes32)) public reservationByAuthNonce;

    // ------------------------------------------------------------------ events
    event MandateRegistered(
        bytes32 indexed mandateId,
        address indexed principal,
        address indexed agentKey,
        address guardian,
        address payer,
        uint256 paymentChainId,
        address token,
        uint256 budget
    );
    event Reserved(
        bytes32 indexed reservationKey,
        bytes32 indexed mandateId,
        bytes32 indexed checkoutHash,
        uint256 payeeAgentId,
        address payTo,
        uint256 amount,
        bytes32 authNonce,
        uint64 validBefore,
        bytes32 cartHash
    );
    /// @notice The terms of a mandate that MandateRegistered leaves out (audit LOW-5): the audit export and /proof
    ///         rebuild a mandate from logs alone.
    event MandateTerms(
        bytes32 indexed mandateId,
        uint256 maxPerPayment,
        uint256 approvalThreshold,
        uint256[] allowedPayeeAgentIds,
        uint16 minReputation,
        uint64 validAfter,
        uint64 validUntil,
        uint32 maxPayments
    );
    event Settled(bytes32 indexed reservationKey, bytes32 indexed mandateId, bytes32 paymentTxHash);
    event Released(bytes32 indexed reservationKey, bytes32 indexed mandateId, bytes32 cancelTxHash);
    /// @dev Named MandateRevoked (docs: `Revoked`) because the custom error `Revoked()` uses that identifier.
    event MandateRevoked(bytes32 indexed mandateId);

    // ------------------------------------------------------------------ errors (docs/CONTRACTS.md §1)
    error Revoked();
    error Expired();
    error NotGuardian();
    error BadAgentSignature();
    error NonceUsed();
    error AuthNonceUsed();
    error PayeeNotAllowed();
    error PayToMismatch();
    error OverPerPayment();
    error OverBudget();
    error ApprovalRequired();
    error CheckoutAlreadySettled();
    error CheckoutActive();
    error NotReleasable();
    // additional errors (recorded in docs/CONTRACTS.md §1)
    error BadPrincipalSignature();
    error BadApprovalSignature();
    error InvalidMandate();
    error AlreadyRegistered();
    error UnknownMandate();
    error MandateMismatch();
    error NotPrincipal();
    error NotAuthorized();
    error NotReserved();
    error ZeroAmount();
    error ZeroTxHash();
    error MaxPaymentsReached();
    error BadValidBefore();
    error ReservationExists();

    constructor(address identityRegistry) EIP712("ChainPe MandateRegistry", "1") {
        identity = IIdentityRegistry(identityRegistry);
    }

    // ================================================================== register / revoke
    function register(OpenMandate calldata m, bytes calldata principalSig) external returns (bytes32 mandateId) {
        mandateId = hashOpenMandate(m);
        if (_mandates[mandateId].principal != address(0)) revert AlreadyRegistered();
        if (
            m.principal == address(0) || m.agentKey == address(0) || m.guardian == address(0) || m.payer == address(0)
                || m.token == address(0) || m.budget == 0 || m.maxPerPayment == 0 || m.maxPerPayment > m.budget
                || m.allowedPayeeAgentIds.length == 0 || m.validUntil <= m.validAfter
        ) revert InvalidMandate();
        if (m.validUntil <= block.timestamp) revert Expired();
        if (!SignatureChecker.isValidSignatureNow(m.principal, mandateId, principalSig)) revert BadPrincipalSignature();

        Mandate storage s = _mandates[mandateId];
        s.principal = m.principal;
        s.agentKey = m.agentKey;
        s.guardian = m.guardian;
        s.payer = m.payer;
        s.paymentChainId = m.paymentChainId;
        s.token = m.token;
        s.budget = m.budget;
        s.maxPerPayment = m.maxPerPayment;
        s.approvalThreshold = m.approvalThreshold;
        s.validAfter = m.validAfter;
        s.validUntil = m.validUntil;
        s.maxPayments = m.maxPayments;
        s.minReputation = m.minReputation;
        for (uint256 i; i < m.allowedPayeeAgentIds.length; ++i) {
            allowedPayee[mandateId][m.allowedPayeeAgentIds[i]] = true;
        }
        emit MandateRegistered(
            mandateId, m.principal, m.agentKey, m.guardian, m.payer, m.paymentChainId, m.token, m.budget
        );
        emit MandateTerms(
            mandateId,
            m.maxPerPayment,
            m.approvalThreshold,
            m.allowedPayeeAgentIds,
            m.minReputation,
            m.validAfter,
            m.validUntil,
            m.maxPayments
        );
    }

    /// @notice Principal revokes. Existing Reserved entries may still settle (authorizations may already be
    ///         signed); no new reserves.
    function revoke(bytes32 mandateId) external {
        Mandate storage m = _mandates[mandateId];
        if (m.principal == address(0)) revert UnknownMandate();
        if (msg.sender != m.principal) revert NotPrincipal();
        if (m.revoked) revert Revoked();
        m.revoked = true;
        emit MandateRevoked(mandateId);
    }

    // ================================================================== reserve / settle / release
    function reserve(
        bytes32 mandateId,
        ClosedMandate calldata c,
        bytes calldata agentSig,
        uint256 amount,
        address payTo,
        bytes32 authNonce,
        uint64 validBefore,
        bytes32 cartHash,
        bytes calldata approvalSig
    ) external returns (bytes32 reservationKey) {
        Mandate storage m = _mandates[mandateId];
        if (m.principal == address(0)) revert UnknownMandate();
        if (msg.sender != m.guardian) revert NotGuardian();
        if (m.revoked) revert Revoked();
        if (block.timestamp < m.validAfter || block.timestamp > m.validUntil) revert Expired();
        if (c.mandateId != mandateId) revert MandateMismatch();
        if (c.expiresAt < block.timestamp) revert Expired();
        _checkAgentSig(m.agentKey, c, agentSig);
        if (usedClosedNonce[mandateId][c.nonce]) revert NonceUsed();
        if (!allowedPayee[mandateId][c.payeeAgentId]) revert PayeeNotAllowed();
        if (payTo == address(0) || payTo != identity.getAgentWallet(c.payeeAgentId)) revert PayToMismatch();
        if (amount == 0) revert ZeroAmount();
        // validBefore must be in the future and bounded, so a reservation can neither be released instantly
        // (validBefore in the past) nor lock budget indefinitely (far-future validBefore).
        if (validBefore <= block.timestamp || validBefore > block.timestamp + MAX_AUTH_VALIDITY) revert BadValidBefore();
        if (amount > c.maxAmount || amount > m.maxPerPayment) revert OverPerPayment();
        if (m.spent + m.reserved + amount > m.budget) revert OverBudget();
        if (m.maxPayments != 0 && uint256(m.settledCount) + m.activeCount >= m.maxPayments) revert MaxPaymentsReached();
        if (settledCheckout[mandateId][c.checkoutHash]) revert CheckoutAlreadySettled();
        if (activeByCheckout[mandateId][c.checkoutHash] != bytes32(0)) revert CheckoutActive();
        if (amount > m.approvalThreshold) {
            _checkApproval(m, mandateId, c.checkoutHash, payTo, amount, authNonce, approvalSig);
        }
        if (reservationByAuthNonce[m.payer][authNonce] != bytes32(0)) revert AuthNonceUsed();

        // The key binds the mandate (pre-deploy audit HIGH-2, ADR-008): (checkoutHash, authNonce) alone could be
        // re-reserved under ANOTHER mandate with another payer after a release and overwrite this reservation.
        reservationKey = reservationKeyOf(mandateId, c.checkoutHash, authNonce);
        if (_reservations[reservationKey].status != ResStatus.None) revert ReservationExists();

        usedClosedNonce[mandateId][c.nonce] = true;
        m.reserved += amount;
        m.activeCount += 1;
        _reservations[reservationKey] = Reservation({
            mandateId: mandateId,
            checkoutHash: c.checkoutHash,
            payeeAgentId: c.payeeAgentId,
            payTo: payTo,
            amount: amount,
            authNonce: authNonce,
            validBefore: validBefore,
            cartHash: cartHash,
            paymentTxHash: bytes32(0),
            cancelTxHash: bytes32(0),
            status: ResStatus.Reserved
        });
        activeByCheckout[mandateId][c.checkoutHash] = reservationKey;
        reservationByAuthNonce[m.payer][authNonce] = reservationKey;

        emit Reserved(
            reservationKey, mandateId, c.checkoutHash, c.payeeAgentId, payTo, amount, authNonce, validBefore, cartHash
        );
    }

    function settle(bytes32 reservationKey, bytes32 paymentTxHash) external {
        Reservation storage r = _reservations[reservationKey];
        if (r.status != ResStatus.Reserved) revert NotReserved();
        Mandate storage m = _mandates[r.mandateId];
        if (msg.sender != m.guardian) revert NotGuardian();
        if (paymentTxHash == bytes32(0)) revert ZeroTxHash();

        r.status = ResStatus.Settled;
        r.paymentTxHash = paymentTxHash;
        m.reserved -= r.amount;
        m.spent += r.amount;
        m.activeCount -= 1;
        m.settledCount += 1;
        settledCheckout[r.mandateId][r.checkoutHash] = true;
        delete activeByCheckout[r.mandateId][r.checkoutHash];
        emit Settled(reservationKey, r.mandateId, paymentTxHash);
    }

    /// @notice Release a reservation that will not settle. Allowed when a cancelAuthorization tx was recorded
    ///         (non-zero `cancelTxHash`; its validity is verified by the ledger, not here) or after `validBefore`.
    function release(bytes32 reservationKey, bytes32 cancelTxHash) external {
        Reservation storage r = _reservations[reservationKey];
        if (r.status != ResStatus.Reserved) revert NotReserved();
        Mandate storage m = _mandates[r.mandateId];
        if (msg.sender != m.guardian && msg.sender != m.principal) revert NotAuthorized();
        if (cancelTxHash == bytes32(0) && block.timestamp <= r.validBefore) revert NotReleasable();

        r.status = ResStatus.Released;
        r.cancelTxHash = cancelTxHash;
        m.reserved -= r.amount;
        m.activeCount -= 1;
        delete activeByCheckout[r.mandateId][r.checkoutHash];
        // reservationByAuthNonce is intentionally NOT cleared: an authNonce can never be reserved again.
        emit Released(reservationKey, r.mandateId, cancelTxHash);
    }

    // ================================================================== views
    function remaining(bytes32 mandateId) external view returns (uint256) {
        Mandate storage m = _mandates[mandateId];
        return m.budget - m.spent - m.reserved;
    }

    function getMandate(bytes32 mandateId) external view returns (Mandate memory) {
        return _mandates[mandateId];
    }

    function getReservation(bytes32 reservationKey) external view returns (Reservation memory) {
        return _reservations[reservationKey];
    }

    /**
     * @notice Co-signer lookup (docs/DATA-FORMATS.md §11 rules 3–7). Returns a zero key if none.
     * @return reservationKey  zero if no reservation was ever made for (payer, authNonce)
     * @return r               the reservation
     * @return paymentChainId  the mandate's payment chain
     * @return token           the mandate's token
     * @return mandateRevoked  the mandate's revoked flag (rule 7)
     * @return mandateValidUntil the mandate's validUntil (rule 7)
     * @return principal       the mandate's principal — the co-signer pins it (rule 11, pre-deploy audit HIGH-1):
     *                         anyone can register a mandate that NAMES a payer, so a reservation alone proves nothing
     *                         about who authorised spending from that payer.
     */
    function reservationOf(address payer, bytes32 authNonce)
        external
        view
        returns (
            bytes32 reservationKey,
            Reservation memory r,
            uint256 paymentChainId,
            address token,
            bool mandateRevoked,
            uint64 mandateValidUntil,
            address principal
        )
    {
        reservationKey = reservationByAuthNonce[payer][authNonce];
        if (reservationKey == bytes32(0)) return (reservationKey, r, 0, address(0), false, 0, address(0));
        r = _reservations[reservationKey];
        Mandate storage m = _mandates[r.mandateId];
        return (reservationKey, r, m.paymentChainId, m.token, m.revoked, m.validUntil, m.principal);
    }

    /// @notice reservationKey = keccak256(abi.encode(mandateId, checkoutHash, authNonce)).
    function reservationKeyOf(bytes32 mandateId, bytes32 checkoutHash, bytes32 authNonce) public pure returns (bytes32) {
        return keccak256(abi.encode(mandateId, checkoutHash, authNonce));
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ================================================================== EIP-712 digest helpers
    function hashOpenMandate(OpenMandate calldata m) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                OPEN_MANDATE_TYPEHASH,
                m.principal,
                m.agentKey,
                m.guardian,
                m.payer,
                m.paymentChainId,
                m.token,
                m.budget,
                m.maxPerPayment,
                m.approvalThreshold,
                keccak256(abi.encodePacked(m.allowedPayeeAgentIds)),
                m.minReputation,
                m.validAfter,
                m.validUntil,
                m.maxPayments,
                m.salt
            )
        );
        return _hashTypedDataV4(structHash);
    }

    function hashClosedMandate(ClosedMandate calldata c) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    CLOSED_MANDATE_TYPEHASH, c.mandateId, c.checkoutHash, c.payeeAgentId, c.maxAmount, c.expiresAt, c.nonce
                )
            )
        );
    }

    function hashApproval(
        bytes32 mandateId,
        bytes32 checkoutHash,
        address payTo,
        address payer,
        uint256 amount,
        bytes32 authNonce
    ) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(abi.encode(APPROVAL_TYPEHASH, mandateId, checkoutHash, payTo, payer, amount, authNonce))
        );
    }

    function hashCheckout(Checkout calldata k) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    CHECKOUT_TYPEHASH,
                    k.sellerAgentId,
                    k.payTo,
                    keccak256(bytes(k.flowId)),
                    keccak256(bytes(k.paymentRequestId)),
                    keccak256(bytes(k.merchantName)),
                    k.priceUsdMicros,
                    k.paymentChainId,
                    k.token,
                    k.requestHash,
                    k.expiresAt
                )
            )
        );
    }

    // ================================================================== internals
    function _checkAgentSig(address agentKey, ClosedMandate calldata c, bytes calldata agentSig) internal view {
        (address rec, ECDSA.RecoverError err,) = ECDSA.tryRecover(hashClosedMandate(c), agentSig);
        if (err != ECDSA.RecoverError.NoError || rec != agentKey) revert BadAgentSignature();
    }

    function _checkApproval(
        Mandate storage m,
        bytes32 mandateId,
        bytes32 checkoutHash,
        address payTo,
        uint256 amount,
        bytes32 authNonce,
        bytes calldata approvalSig
    ) internal view {
        if (approvalSig.length == 0) revert ApprovalRequired();
        bytes32 digest = hashApproval(mandateId, checkoutHash, payTo, m.payer, amount, authNonce);
        if (!SignatureChecker.isValidSignatureNow(m.principal, digest, approvalSig)) revert BadApprovalSignature();
    }
}
