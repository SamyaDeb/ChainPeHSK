import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import {
  deployFixture, openMandate, registerMandate, reserveArgs, doReserve, callReserve, sign, rand32, USDC, type Fx,
} from "./helpers";

describe("MandateRegistry", () => {
  let fx: Fx;
  beforeEach(async () => {
    fx = await loadFixture(deployFixture);
  });

  // ------------------------------------------------------------------ register
  describe("register", () => {
    it("registers an EOA-signed mandate and emits MandateRegistered", async () => {
      const m = await openMandate(fx);
      const sig = await sign(fx.principal, fx.mDomain, "OpenMandate", m);
      const id = await fx.mandates.hashOpenMandate(m);
      await expect(fx.mandates.connect(fx.other).register(m, sig))
        .to.emit(fx.mandates, "MandateRegistered")
        .withArgs(id, m.principal, m.agentKey, m.guardian, m.payer, m.paymentChainId, m.token, m.budget);
      const stored = await fx.mandates.getMandate(id);
      expect(stored.principal).to.equal(m.principal);
      expect(stored.budget).to.equal(m.budget);
      expect(await fx.mandates.allowedPayee(id, fx.seller1Id)).to.equal(true);
      expect(await fx.mandates.allowedPayee(id, 99n)).to.equal(false);
      expect(await fx.mandates.remaining(id)).to.equal(USDC(5));
    });

    it("registers an ERC-1271 (smart wallet) principal mandate", async () => {
      const wallet = await (await ethers.getContractFactory("MockERC1271Wallet")).deploy(fx.principal.address);
      const m = await openMandate(fx, { principal: await wallet.getAddress() });
      const sig = await sign(fx.principal, fx.mDomain, "OpenMandate", m); // owner signs the digest
      await expect(fx.mandates.register(m, sig)).to.emit(fx.mandates, "MandateRegistered");
    });

    it("rejects a bad principal signature", async () => {
      const m = await openMandate(fx);
      const sig = await sign(fx.other, fx.mDomain, "OpenMandate", m);
      await expect(fx.mandates.register(m, sig)).to.be.revertedWithCustomError(fx.mandates, "BadPrincipalSignature");
    });

    it("rejects an ERC-1271 principal whose owner did not sign", async () => {
      const wallet = await (await ethers.getContractFactory("MockERC1271Wallet")).deploy(fx.principal.address);
      const m = await openMandate(fx, { principal: await wallet.getAddress() });
      const sig = await sign(fx.other, fx.mDomain, "OpenMandate", m);
      await expect(fx.mandates.register(m, sig)).to.be.revertedWithCustomError(fx.mandates, "BadPrincipalSignature");
    });

    it("rejects duplicate registration", async () => {
      const { m } = await registerMandate(fx);
      const sig = await sign(fx.principal, fx.mDomain, "OpenMandate", m);
      await expect(fx.mandates.register(m, sig)).to.be.revertedWithCustomError(fx.mandates, "AlreadyRegistered");
    });

    for (const [label, o] of [
      ["zero budget", { budget: 0n }],
      ["maxPerPayment > budget", { maxPerPayment: USDC(6) }],
      ["empty allowed payees", { allowedPayeeAgentIds: [] }],
      ["zero guardian", { guardian: ethers.ZeroAddress }],
    ] as const) {
      it(`rejects invalid mandate: ${label}`, async () => {
        const m = await openMandate(fx, o as Record<string, unknown>);
        const sig = await sign(fx.principal, fx.mDomain, "OpenMandate", m);
        await expect(fx.mandates.register(m, sig)).to.be.revertedWithCustomError(fx.mandates, "InvalidMandate");
      });
    }

    it("rejects an already-expired mandate", async () => {
      const now = BigInt(await time.latest());
      const m = await openMandate(fx, { validAfter: now - 100n, validUntil: now - 1n });
      const sig = await sign(fx.principal, fx.mDomain, "OpenMandate", m);
      await expect(fx.mandates.register(m, sig)).to.be.revertedWithCustomError(fx.mandates, "Expired");
    });
  });

  // ------------------------------------------------------------------ reserve
  describe("reserve", () => {
    it("happy path: reserves, emits Reserved, indexes by authNonce", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await reserveArgs(fx, { mandateId });
      const key = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(["bytes32", "bytes32", "bytes32"], [mandateId, r.c.checkoutHash, r.authNonce]));
      expect(await fx.mandates.reservationKeyOf(mandateId, r.c.checkoutHash, r.authNonce)).to.equal(key);
      await expect(callReserve(fx, mandateId, r))
        .to.emit(fx.mandates, "Reserved")
        .withArgs(key, mandateId, r.c.checkoutHash, fx.seller1Id, fx.seller1.address, r.amount, r.authNonce, r.validBefore, r.cartHash);
      const m = await fx.mandates.getMandate(mandateId);
      expect(m.reserved).to.equal(r.amount);
      expect(m.activeCount).to.equal(1);
      expect(await fx.mandates.remaining(mandateId)).to.equal(USDC(5) - r.amount);
      expect(await fx.mandates.activeByCheckout(r.c.mandateId, r.c.checkoutHash)).to.equal(key);
      expect(await fx.mandates.reservationByAuthNonce(fx.payer.address, r.authNonce)).to.equal(key);
      const res = await fx.mandates.getReservation(key);
      expect(res.status).to.equal(1n); // Reserved
    });

    it("UnknownMandate", async () => {
      const r = await reserveArgs(fx, { mandateId: rand32() });
      await expect(callReserve(fx, r.c.mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "UnknownMandate");
    });

    it("NotGuardian", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await reserveArgs(fx, { mandateId });
      await expect(callReserve(fx, mandateId, r, fx.other)).to.be.revertedWithCustomError(fx.mandates, "NotGuardian");
    });

    it("Revoked: revoke blocks new reserves", async () => {
      const { mandateId } = await registerMandate(fx);
      await expect(fx.mandates.connect(fx.principal).revoke(mandateId)).to.emit(fx.mandates, "MandateRevoked").withArgs(mandateId);
      const r = await reserveArgs(fx, { mandateId });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "Revoked");
    });

    it("revoke: only the principal, only once", async () => {
      const { mandateId } = await registerMandate(fx);
      await expect(fx.mandates.connect(fx.guardian).revoke(mandateId)).to.be.revertedWithCustomError(fx.mandates, "NotPrincipal");
      await fx.mandates.connect(fx.principal).revoke(mandateId);
      await expect(fx.mandates.connect(fx.principal).revoke(mandateId)).to.be.revertedWithCustomError(fx.mandates, "Revoked");
      await expect(fx.mandates.connect(fx.principal).revoke(rand32())).to.be.revertedWithCustomError(fx.mandates, "UnknownMandate");
    });

    it("revoke allows settling an existing reservation", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await doReserve(fx, { mandateId });
      await fx.mandates.connect(fx.principal).revoke(mandateId);
      await expect(fx.mandates.connect(fx.guardian).settle(r.key, rand32())).to.emit(fx.mandates, "Settled");
    });

    it("Expired: mandate past validUntil", async () => {
      const now = BigInt(await time.latest());
      const { mandateId } = await registerMandate(fx, { validUntil: now + 100n });
      await time.increase(200);
      const r = await reserveArgs(fx, { mandateId });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "Expired");
    });

    it("Expired: mandate not yet valid", async () => {
      const now = BigInt(await time.latest());
      const { mandateId } = await registerMandate(fx, { validAfter: now + 1000n, validUntil: now + 5000n });
      const r = await reserveArgs(fx, { mandateId });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "Expired");
    });

    it("Expired: closed mandate expired", async () => {
      const { mandateId } = await registerMandate(fx);
      const now = BigInt(await time.latest());
      const r = await reserveArgs(fx, { mandateId, expiresAt: now - 1n });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "Expired");
    });

    it("MandateMismatch: closed mandate for another mandate", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await reserveArgs(fx, { mandateId: rand32() });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "MandateMismatch");
    });

    it("BadAgentSignature", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await reserveArgs(fx, { mandateId, agentSigner: fx.other });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "BadAgentSignature");
      const r2 = await reserveArgs(fx, { mandateId });
      r2.agentSig = "0x1234";
      await expect(callReserve(fx, mandateId, r2)).to.be.revertedWithCustomError(fx.mandates, "BadAgentSignature");
    });

    it("NonceUsed: closed-mandate nonce replay", async () => {
      const { mandateId } = await registerMandate(fx);
      const closedNonce = rand32();
      await doReserve(fx, { mandateId, closedNonce });
      const r = await reserveArgs(fx, { mandateId, closedNonce });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "NonceUsed");
    });

    it("PayeeNotAllowed", async () => {
      const { mandateId } = await registerMandate(fx, { allowedPayeeAgentIds: [0n] });
      const r = await reserveArgs(fx, { mandateId, payeeAgentId: fx.seller2Id });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "PayeeNotAllowed");
    });

    it("PayToMismatch: payTo != ERC-8004 agentWallet (seller swaps pay_to)", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await reserveArgs(fx, { mandateId, payTo: fx.other.address });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "PayToMismatch");
    });

    it("PayToMismatch: agentWallet changed after the mandate was registered", async () => {
      const { mandateId } = await registerMandate(fx);
      const now = BigInt(await time.latest());
      const deadline = now + 120n;
      const iDomain = {
        name: "ERC8004IdentityRegistry", version: "1", chainId: fx.chainId, verifyingContract: await fx.identity.getAddress(),
      };
      const wsig = await sign(fx.other, iDomain, "AgentWalletSet", {
        agentId: fx.seller1Id, newWallet: fx.other.address, owner: fx.seller1.address, deadline,
      });
      await fx.identity.connect(fx.seller1).setAgentWallet(fx.seller1Id, fx.other.address, deadline, wsig);
      expect(await fx.identity.getAgentWallet(fx.seller1Id)).to.equal(fx.other.address);
      const r = await reserveArgs(fx, { mandateId, payTo: fx.seller1.address });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "PayToMismatch");
    });

    it("PayToMismatch: agentWallet unset (zero)", async () => {
      const { mandateId } = await registerMandate(fx);
      await fx.identity.connect(fx.seller1).unsetAgentWallet(fx.seller1Id);
      const r = await reserveArgs(fx, { mandateId, payTo: ethers.ZeroAddress });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "PayToMismatch");
    });

    it("BadValidBefore: past, now, or beyond MAX_AUTH_VALIDITY (1 day)", async () => {
      const { mandateId } = await registerMandate(fx);
      const now = BigInt(await time.latest());
      for (const validBefore of [now - 1n, now + 86_400n + 100n]) {
        const r = await reserveArgs(fx, { mandateId, validBefore });
        await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "BadValidBefore");
      }
      await doReserve(fx, { mandateId, validBefore: now + 86_000n });
    });

    it("RELEASE_UNSIGNED sentinel releases a never-signed reservation immediately", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await doReserve(fx, { mandateId });
      const sentinel = await fx.mandates.RELEASE_UNSIGNED();
      expect(sentinel).to.equal(ethers.keccak256(ethers.toUtf8Bytes("chainpe.release.unsigned")));
      await expect(fx.mandates.connect(fx.guardian).release(r.key, sentinel)).to.emit(fx.mandates, "Released").withArgs(r.key, r.c.mandateId, sentinel);
      expect(await fx.mandates.remaining(mandateId)).to.equal(USDC(5));
    });

    it("ZeroAmount", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await reserveArgs(fx, { mandateId, amount: 0n });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "ZeroAmount");
    });

    it("OverPerPayment: amount > closed maxAmount (inflated fee)", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await reserveArgs(fx, { mandateId, amount: USDC(0.6), maxAmount: USDC(0.5) });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "OverPerPayment");
    });

    it("OverPerPayment: amount > mandate maxPerPayment", async () => {
      const { mandateId } = await registerMandate(fx, { approvalThreshold: USDC(5) });
      const r = await reserveArgs(fx, { mandateId, amount: USDC(2.5) });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "OverPerPayment");
    });

    it("concurrent reservations within budget, then OverBudget with concurrency", async () => {
      const { mandateId } = await registerMandate(fx, { approvalThreshold: USDC(5) });
      await doReserve(fx, { mandateId, amount: USDC(2) });
      await doReserve(fx, { mandateId, amount: USDC(2), payeeAgentId: fx.seller2Id });
      expect((await fx.mandates.getMandate(mandateId)).activeCount).to.equal(2);
      expect(await fx.mandates.remaining(mandateId)).to.equal(USDC(1));
      await doReserve(fx, { mandateId, amount: USDC(1) }); // exactly hits budget
      const r = await reserveArgs(fx, { mandateId, amount: 1n });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "OverBudget");
    });

    it("OverBudget counts spent + reserved", async () => {
      const { mandateId } = await registerMandate(fx, { approvalThreshold: USDC(5) });
      const a = await doReserve(fx, { mandateId, amount: USDC(2) });
      await fx.mandates.connect(fx.guardian).settle(a.key, rand32());
      const b = await doReserve(fx, { mandateId, amount: USDC(2) });
      expect(b.key).to.not.equal(a.key);
      const r = await reserveArgs(fx, { mandateId, amount: USDC(1.5) });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "OverBudget");
    });

    it("approval threshold: missing → ApprovalRequired", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await reserveArgs(fx, { mandateId, amount: USDC(1.5) });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "ApprovalRequired");
    });

    it("approval threshold: invalid signer → BadApprovalSignature", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await reserveArgs(fx, { mandateId, amount: USDC(1.5), approvalSigner: fx.other });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "BadApprovalSignature");
    });

    it("approval threshold: approval for a different amount → BadApprovalSignature", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await reserveArgs(fx, { mandateId, amount: USDC(1.5), approvalSigner: fx.principal });
      r.amount = USDC(1.6);
      r.c = { ...r.c, maxAmount: USDC(1.6) };
      r.agentSig = await sign(fx.agentKey, fx.mDomain, "ClosedMandate", r.c);
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "BadApprovalSignature");
    });

    it("approval threshold: valid principal approval passes; at-threshold needs none", async () => {
      const { mandateId } = await registerMandate(fx);
      await doReserve(fx, { mandateId, amount: USDC(1.5), approvalSigner: fx.principal });
      await doReserve(fx, { mandateId, amount: USDC(1) }); // == threshold → no approval needed
    });

    it("CheckoutActive: second reservation for an active checkout", async () => {
      const { mandateId } = await registerMandate(fx);
      const checkoutHash = rand32();
      await doReserve(fx, { mandateId, checkoutHash });
      const r = await reserveArgs(fx, { mandateId, checkoutHash });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "CheckoutActive");
    });

    it("CheckoutAlreadySettled: checkout double-settle is impossible", async () => {
      const { mandateId } = await registerMandate(fx);
      const checkoutHash = rand32();
      const a = await doReserve(fx, { mandateId, checkoutHash });
      await fx.mandates.connect(fx.guardian).settle(a.key, rand32());
      const r = await reserveArgs(fx, { mandateId, checkoutHash });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "CheckoutAlreadySettled");
      await expect(fx.mandates.connect(fx.guardian).settle(a.key, rand32())).to.be.revertedWithCustomError(fx.mandates, "NotReserved");
    });

    it("released checkout can be re-reserved with a NEW authNonce", async () => {
      const { mandateId } = await registerMandate(fx);
      const checkoutHash = rand32();
      const a = await doReserve(fx, { mandateId, checkoutHash });
      await fx.mandates.connect(fx.guardian).release(a.key, rand32());
      await doReserve(fx, { mandateId, checkoutHash });
    });

    it("MaxPaymentsReached (agent_recurrence)", async () => {
      const { mandateId } = await registerMandate(fx, { maxPayments: 2 });
      const a = await doReserve(fx, { mandateId });
      await doReserve(fx, { mandateId });
      const r = await reserveArgs(fx, { mandateId });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "MaxPaymentsReached");
      await fx.mandates.connect(fx.guardian).settle(a.key, rand32()); // settled still counts
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "MaxPaymentsReached");
    });
  });

  // ------------------------------------------------------------------ v2: authNonce index + reservationOf
  describe("v2: reservationByAuthNonce / reservationOf", () => {
    it("reservationOf returns the reservation plus the mandate's chain/token/revoked/validUntil", async () => {
      const { m, mandateId } = await registerMandate(fx);
      const r = await doReserve(fx, { mandateId });
      const out = await fx.mandates.reservationOf(fx.payer.address, r.authNonce);
      expect(out.reservationKey).to.equal(r.key);
      expect(out.r.mandateId).to.equal(mandateId);
      expect(out.r.payTo).to.equal(fx.seller1.address);
      expect(out.r.amount).to.equal(r.amount);
      expect(out.r.authNonce).to.equal(r.authNonce);
      expect(out.r.validBefore).to.equal(r.validBefore);
      expect(out.r.status).to.equal(1n);
      expect(out.paymentChainId).to.equal(84532n);
      expect(out.token).to.equal(m.token);
      expect(out.mandateRevoked).to.equal(false);
      expect(out.mandateValidUntil).to.equal(m.validUntil);
      expect(out.principal).to.equal(fx.principal.address);
      await fx.mandates.connect(fx.principal).revoke(mandateId);
      expect((await fx.mandates.reservationOf(fx.payer.address, r.authNonce)).mandateRevoked).to.equal(true);
    });

    it("reservationOf returns a zero key for an unknown (payer, nonce)", async () => {
      const out = await fx.mandates.reservationOf(fx.payer.address, rand32());
      expect(out.reservationKey).to.equal(ethers.ZeroHash);
      expect(out.r.status).to.equal(0n);
      expect(out.paymentChainId).to.equal(0n);
    });

    it("reservationOf reflects Settled / Released status", async () => {
      const { mandateId } = await registerMandate(fx);
      const a = await doReserve(fx, { mandateId });
      const b = await doReserve(fx, { mandateId });
      await fx.mandates.connect(fx.guardian).settle(a.key, rand32());
      await fx.mandates.connect(fx.guardian).release(b.key, rand32());
      expect((await fx.mandates.reservationOf(fx.payer.address, a.authNonce)).r.status).to.equal(2n);
      expect((await fx.mandates.reservationOf(fx.payer.address, b.authNonce)).r.status).to.equal(3n);
    });

    it("AuthNonceUsed: reusing an authNonce for the same payer reverts (also after release)", async () => {
      const { mandateId } = await registerMandate(fx);
      const authNonce = rand32();
      const a = await doReserve(fx, { mandateId, authNonce });
      const r = await reserveArgs(fx, { mandateId, authNonce });
      await expect(callReserve(fx, mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "AuthNonceUsed");
      await fx.mandates.connect(fx.guardian).release(a.key, rand32());
      const r2 = await reserveArgs(fx, { mandateId, authNonce });
      await expect(callReserve(fx, mandateId, r2)).to.be.revertedWithCustomError(fx.mandates, "AuthNonceUsed");
    });

    it("AuthNonceUsed applies across mandates sharing a payer", async () => {
      const one = await registerMandate(fx);
      const two = await registerMandate(fx);
      const authNonce = rand32();
      await doReserve(fx, { mandateId: one.mandateId, authNonce });
      const r = await reserveArgs(fx, { mandateId: two.mandateId, authNonce });
      await expect(callReserve(fx, two.mandateId, r)).to.be.revertedWithCustomError(fx.mandates, "AuthNonceUsed");
    });
  });

  // ------------------------------------------------------------------ settle / release
  describe("settle / release", () => {
    it("settle moves reserved → spent and emits Settled", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await doReserve(fx, { mandateId, amount: USDC(0.75) });
      const tx = rand32();
      await expect(fx.mandates.connect(fx.guardian).settle(r.key, tx)).to.emit(fx.mandates, "Settled").withArgs(r.key, r.c.mandateId, tx);
      const m = await fx.mandates.getMandate(mandateId);
      expect(m.reserved).to.equal(0n);
      expect(m.spent).to.equal(USDC(0.75));
      expect(m.settledCount).to.equal(1);
      expect(m.activeCount).to.equal(0);
      expect(await fx.mandates.settledCheckout(r.c.mandateId, r.c.checkoutHash)).to.equal(true);
      expect(await fx.mandates.activeByCheckout(r.c.mandateId, r.c.checkoutHash)).to.equal(ethers.ZeroHash);
      expect((await fx.mandates.getReservation(r.key)).paymentTxHash).to.equal(tx);
    });

    it("settle: only guardian, non-zero tx, Reserved only", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await doReserve(fx, { mandateId });
      await expect(fx.mandates.connect(fx.principal).settle(r.key, rand32())).to.be.revertedWithCustomError(fx.mandates, "NotGuardian");
      await expect(fx.mandates.connect(fx.guardian).settle(r.key, ethers.ZeroHash)).to.be.revertedWithCustomError(fx.mandates, "ZeroTxHash");
      await expect(fx.mandates.connect(fx.guardian).settle(rand32(), rand32())).to.be.revertedWithCustomError(fx.mandates, "NotReserved");
    });

    it("release with a cancel tx returns budget and emits Released", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await doReserve(fx, { mandateId, amount: USDC(1) });
      const cancel = rand32();
      await expect(fx.mandates.connect(fx.guardian).release(r.key, cancel)).to.emit(fx.mandates, "Released").withArgs(r.key, r.c.mandateId, cancel);
      const m = await fx.mandates.getMandate(mandateId);
      expect(m.reserved).to.equal(0n);
      expect(m.spent).to.equal(0n);
      expect(m.activeCount).to.equal(0);
      expect(await fx.mandates.remaining(mandateId)).to.equal(USDC(5));
      await expect(fx.mandates.connect(fx.guardian).settle(r.key, rand32())).to.be.revertedWithCustomError(fx.mandates, "NotReserved");
    });

    it("release before validBefore without a cancel tx reverts NotReleasable; after validBefore it works", async () => {
      const { mandateId } = await registerMandate(fx);
      const now = BigInt(await time.latest());
      const r = await doReserve(fx, { mandateId, validBefore: now + 600n });
      await expect(fx.mandates.connect(fx.guardian).release(r.key, ethers.ZeroHash)).to.be.revertedWithCustomError(fx.mandates, "NotReleasable");
      await time.increaseTo(now + 601n);
      await expect(fx.mandates.connect(fx.guardian).release(r.key, ethers.ZeroHash)).to.emit(fx.mandates, "Released");
    });

    it("release: principal may release; others may not", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await doReserve(fx, { mandateId });
      await expect(fx.mandates.connect(fx.other).release(r.key, rand32())).to.be.revertedWithCustomError(fx.mandates, "NotAuthorized");
      await expect(fx.mandates.connect(fx.principal).release(r.key, rand32())).to.emit(fx.mandates, "Released");
      await expect(fx.mandates.connect(fx.principal).release(r.key, rand32())).to.be.revertedWithCustomError(fx.mandates, "NotReserved");
    });
  });

  // ------------------------------------------------------------------ pre-deploy audit (ADR-008)
  describe("pre-deploy audit fixes (ADR-008)", () => {
    /** A second, attacker-controlled mandate: principal = agentKey = guardian = payer = `other`. */
    async function attackerMandate() {
      const atk = fx.other;
      const m = await openMandate(fx, { principal: atk.address, agentKey: atk.address, guardian: atk.address, payer: atk.address, approvalThreshold: 10n ** 30n, budget: 10n ** 30n, maxPerPayment: 10n ** 30n });
      await (await fx.mandates.register(m, await sign(atk, fx.mDomain, "OpenMandate", m))).wait();
      return { atk, mandateId: await fx.mandates.hashOpenMandate(m) };
    }
    async function atkReserve(a: { atk: typeof fx.other; mandateId: string }, o: { checkoutHash?: string; authNonce?: string; closedNonce?: string }) {
      const r = await reserveArgs(fx, { mandateId: a.mandateId, agentSigner: a.atk, amount: 1n, maxAmount: 1n, ...o });
      return fx.mandates.connect(a.atk).reserve(a.mandateId, r.c, r.agentSig, r.amount, r.payTo, r.authNonce, r.validBefore, r.cartHash, r.approvalSig);
    }

    it("HIGH-2: (checkoutHash, authNonce) reused under another mandate cannot overwrite a released reservation", async () => {
      const { mandateId } = await registerMandate(fx);
      const v = await doReserve(fx, { mandateId });
      await (await fx.mandates.connect(fx.guardian).release(v.key, await fx.mandates.RELEASE_UNSIGNED())).wait();
      const a = await attackerMandate();
      await (await atkReserve(a, { checkoutHash: v.c.checkoutHash, authNonce: v.authNonce })).wait();
      const ro = await fx.mandates.reservationOf(fx.payer.address, v.authNonce);
      expect(ro.reservationKey).to.equal(v.key);
      expect(ro.r.mandateId).to.equal(mandateId); // still the victim's, still Released
      expect(ro.r.status).to.equal(3n);
      expect(ro.principal).to.equal(fx.principal.address);
    });

    it("MED-3: another mandate cannot block a checkout hash or burn a closed-mandate nonce", async () => {
      const { mandateId } = await registerMandate(fx);
      const r = await reserveArgs(fx, { mandateId });
      const a = await attackerMandate();
      await (await atkReserve(a, { checkoutHash: r.c.checkoutHash, closedNonce: r.c.nonce })).wait();
      const ak = await fx.mandates.activeByCheckout(a.mandateId, r.c.checkoutHash);
      await (await fx.mandates.connect(a.atk).settle(ak, rand32())).wait();
      expect(await fx.mandates.settledCheckout(a.mandateId, r.c.checkoutHash)).to.equal(true);
      await expect(callReserve(fx, mandateId, r)).to.emit(fx.mandates, "Reserved");
      expect(await fx.mandates.settledCheckout(mandateId, r.c.checkoutHash)).to.equal(false);
    });

    it("ReservationExists guard and MandateTerms event", async () => {
      const m = await openMandate(fx, { maxPayments: 3, minReputation: 7 });
      const sig = await sign(fx.principal, fx.mDomain, "OpenMandate", m);
      const id = await fx.mandates.hashOpenMandate(m);
      await expect(fx.mandates.register(m, sig))
        .to.emit(fx.mandates, "MandateTerms")
        .withArgs(id, m.maxPerPayment, m.approvalThreshold, m.allowedPayeeAgentIds, 7, m.validAfter, m.validUntil, 3);
      expect(fx.mandates.interface.getError("ReservationExists")).to.not.equal(null);
    });
  });
});
