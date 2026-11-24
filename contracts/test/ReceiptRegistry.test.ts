import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { deployFixture, registerMandate, doReserve, sign, rand32, USDC, type Fx } from "./helpers";

const keccakStr = (s: string) => ethers.keccak256(ethers.toUtf8Bytes(s));

describe("ReceiptRegistry", () => {
  let fx: Fx;
  beforeEach(async () => {
    fx = await loadFixture(deployFixture);
  });

  /** Registers a mandate, reserves and settles one payment; returns a matching rail-0 receipt. */
  async function settled(opts: { rail?: number; mandate?: { m: { paymentChainId: unknown }; mandateId: string } } = {}) {
    const rail = opts.rail ?? 0;
    const direct = rail === 1;
    const { m, mandateId } = opts.mandate ?? (await registerMandate(fx, direct ? { paymentChainId: fx.chainId, token: await fx.bridged.getAddress() } : {}));
    const cartHash = direct ? ethers.ZeroHash : rand32();
    const res = await doReserve(fx, { mandateId, amount: USDC(0.5), cartHash });
    const paymentTxHash = rand32();
    await fx.mandates.connect(fx.guardian).settle(res.key, paymentTxHash);
    const checkoutId = "cp-" + "ab".repeat(12);
    const receipt = {
      rail,
      reservationKey: res.key,
      mandateId,
      checkoutHash: res.c.checkoutHash,
      paymentRequestIdHash: keccakStr(checkoutId + rand32()),
      flowIdHash: direct ? ethers.ZeroHash : keccakStr("flow-" + rand32()),
      cartHash,
      paymentHash: direct ? ethers.ZeroHash : rand32(),
      paymentChainId: m.paymentChainId as bigint,
      paymentTxHash,
      payer: fx.payer.address,
      payTo: fx.seller1.address,
      amount: USDC(0.5),
      deliveryHash: keccakStr("delivered body"),
      hspStatus: direct ? 0 : 6,
      issuedAt: BigInt(await time.latest()),
    };
    return { receipt, res, mandateId };
  }

  const deliverySig = (fx: Fx, r: { checkoutHash: string; deliveryHash: string }, signer = fx.seller1) =>
    sign(signer, fx.rDomain, "Delivery", { checkoutHash: r.checkoutHash, deliveryHash: r.deliveryHash });

  describe("anchor", () => {
    it("anchors an acknowledged receipt (valid seller Delivery signature)", async () => {
      const { receipt } = await settled();
      const sig = await deliverySig(fx, receipt);
      const hash = await fx.receipts.hashReceipt(receipt);
      await expect(fx.receipts.connect(fx.guardian).anchor(receipt, sig))
        .to.emit(fx.receipts, "ReceiptAnchored")
        .withArgs(hash, receipt.reservationKey, receipt.paymentRequestIdHash, receipt.mandateId, receipt.checkoutHash, receipt.paymentTxHash, 0, true);
      const [stored, ack, disputed, at] = await fx.receipts.getReceipt(hash);
      expect(stored.amount).to.equal(receipt.amount);
      expect(ack).to.equal(true);
      expect(disputed).to.equal(false);
      expect(at).to.be.greaterThan(0n);
      expect(await fx.receipts.receiptOfPaymentRequest(receipt.mandateId, receipt.paymentRequestIdHash)).to.equal(hash);
      expect(await fx.receipts.receiptOfTx(receipt.mandateId, receipt.paymentTxHash)).to.equal(hash);
    });

    it("anchors an unacknowledged receipt (empty seller signature)", async () => {
      const { receipt } = await settled();
      const hash = await fx.receipts.hashReceipt(receipt);
      await expect(fx.receipts.connect(fx.guardian).anchor(receipt, "0x"))
        .to.emit(fx.receipts, "ReceiptAnchored")
        .withArgs(hash, receipt.reservationKey, receipt.paymentRequestIdHash, receipt.mandateId, receipt.checkoutHash, receipt.paymentTxHash, 0, false);
      expect((await fx.receipts.getReceipt(hash))[1]).to.equal(false);
    });

    it("rejects a non-empty but invalid seller signature", async () => {
      const { receipt } = await settled();
      const bad = await deliverySig(fx, receipt, fx.other);
      await expect(fx.receipts.connect(fx.guardian).anchor(receipt, bad)).to.be.revertedWithCustomError(fx.receipts, "BadSellerSignature");
      await expect(fx.receipts.connect(fx.guardian).anchor(receipt, "0xdeadbeef")).to.be.revertedWithCustomError(fx.receipts, "BadSellerSignature");
    });

    it("requires a Settled reservation", async () => {
      const { mandateId } = await registerMandate(fx);
      const res = await doReserve(fx, { mandateId });
      const { receipt } = await settled();
      const r = { ...receipt, reservationKey: res.key };
      await expect(fx.receipts.connect(fx.guardian).anchor(r, "0x")).to.be.revertedWithCustomError(fx.receipts, "NotSettled");
      await fx.mandates.connect(fx.guardian).release(res.key, rand32());
      await expect(fx.receipts.connect(fx.guardian).anchor(r, "0x")).to.be.revertedWithCustomError(fx.receipts, "NotSettled");
      const unknown = { ...receipt, reservationKey: rand32() };
      await expect(fx.receipts.connect(fx.guardian).anchor(unknown, "0x")).to.be.revertedWithCustomError(fx.receipts, "NotSettled");
    });

    it("only the reservation's guardian may anchor", async () => {
      const { receipt } = await settled();
      await expect(fx.receipts.connect(fx.other).anchor(receipt, "0x")).to.be.revertedWithCustomError(fx.receipts, "NotGuardian");
    });

    for (const field of ["mandateId", "checkoutHash", "payTo", "amount", "cartHash", "paymentTxHash", "payer", "paymentChainId"] as const) {
      it(`field mismatch reverts: ${field}`, async () => {
        const { receipt } = await settled();
        const tampered: Record<string, unknown> = { ...receipt };
        if (field === "payTo" || field === "payer") tampered[field] = fx.other.address;
        else if (field === "amount") tampered[field] = receipt.amount + 1n;
        else if (field === "paymentChainId") tampered[field] = 1n;
        else tampered[field] = rand32();
        await expect(fx.receipts.connect(fx.guardian).anchor(tampered as typeof receipt, "0x")).to.be.revertedWithCustomError(
          fx.receipts,
          "FieldMismatch",
        );
      });
    }

    it("duplicate paymentRequestIdHash within a mandate reverts", async () => {
      const mandate = await registerMandate(fx);
      const a = await settled({ mandate });
      await fx.receipts.connect(fx.guardian).anchor(a.receipt, "0x");
      const b = await settled({ mandate });
      const dup = { ...b.receipt, paymentRequestIdHash: a.receipt.paymentRequestIdHash };
      await expect(fx.receipts.connect(fx.guardian).anchor(dup, "0x")).to.be.revertedWithCustomError(fx.receipts, "AlreadyAnchored");
    });

    it("audit MED-3: another mandate cannot pre-claim a payment request id or tx hash (per-mandate namespaces)", async () => {
      const victim = await settled();
      const attacker = await settled();
      // the attacker's guardian anchors its own receipt citing the victim's paymentRequestIdHash
      const squat = { ...attacker.receipt, paymentRequestIdHash: victim.receipt.paymentRequestIdHash };
      await fx.receipts.connect(fx.guardian).anchor(squat, "0x");
      // the victim's real receipt still anchors, and the lookups stay per mandate
      await expect(fx.receipts.connect(fx.guardian).anchor(victim.receipt, "0x")).to.emit(fx.receipts, "ReceiptAnchored");
      const vHash = await fx.receipts.hashReceipt(victim.receipt);
      expect(await fx.receipts.receiptOfPaymentRequest(victim.mandateId, victim.receipt.paymentRequestIdHash)).to.equal(vHash);
      expect(await fx.receipts.receiptOfTx(victim.mandateId, victim.receipt.paymentTxHash)).to.equal(vHash);
    });

    it("duplicate paymentTxHash / same receipt reverts", async () => {
      const a = await settled();
      await fx.receipts.connect(fx.guardian).anchor(a.receipt, "0x");
      const again = { ...a.receipt, paymentRequestIdHash: rand32() };
      await expect(fx.receipts.connect(fx.guardian).anchor(again, "0x")).to.be.revertedWithCustomError(fx.receipts, "AlreadyAnchored");
      await expect(fx.receipts.connect(fx.guardian).anchor(a.receipt, "0x")).to.be.revertedWithCustomError(fx.receipts, "AlreadyAnchored");
    });

    it("rail 1 (direct HSK) receipt with zero HSP fields anchors", async () => {
      const { receipt } = await settled({ rail: 1 });
      const sig = await deliverySig(fx, receipt);
      await expect(fx.receipts.connect(fx.guardian).anchor(receipt, sig)).to.emit(fx.receipts, "ReceiptAnchored");
      const [stored] = await fx.receipts.getReceipt(await fx.receipts.hashReceipt(receipt));
      expect(stored.rail).to.equal(1n);
      expect(stored.flowIdHash).to.equal(ethers.ZeroHash);
    });

    it("rail 1 with non-zero HSP fields reverts BadRail", async () => {
      for (const o of [{ flowIdHash: rand32() }, { paymentHash: rand32() }, { hspStatus: 6 }]) {
        const { receipt } = await settled({ rail: 1 });
        await expect(fx.receipts.connect(fx.guardian).anchor({ ...receipt, ...o }, "0x")).to.be.revertedWithCustomError(
          fx.receipts,
          "BadRail",
        );
      }
    });

    it("rail 1 receipt still anchors when the reservation carried a non-zero cartHash (no stuck state, ADR-002)", async () => {
      const { mandateId } = await registerMandate(fx, { paymentChainId: fx.chainId, token: await fx.bridged.getAddress() });
      const cartHash = rand32();
      const res = await doReserve(fx, { mandateId, cartHash });
      const tx = rand32();
      await fx.mandates.connect(fx.guardian).settle(res.key, tx);
      const { receipt } = await settled({ rail: 1 });
      const r = { ...receipt, reservationKey: res.key, mandateId, checkoutHash: res.c.checkoutHash, cartHash, paymentTxHash: tx,
        paymentRequestIdHash: rand32(), amount: res.amount };
      await expect(fx.receipts.connect(fx.guardian).anchor(r, "0x")).to.emit(fx.receipts, "ReceiptAnchored");
    });

    it("rail 0 requires hspStatus 6 (safe) or 7 (finalized)", async () => {
      for (const hspStatus of [0, 1, 5, 8]) {
        const { receipt } = await settled();
        await expect(fx.receipts.connect(fx.guardian).anchor({ ...receipt, hspStatus }, "0x")).to.be.revertedWithCustomError(fx.receipts, "BadRail");
      }
      const { receipt } = await settled();
      await expect(fx.receipts.connect(fx.guardian).anchor({ ...receipt, hspStatus: 7 }, "0x")).to.emit(fx.receipts, "ReceiptAnchored");
    });

    it("rail > 1 reverts BadRail", async () => {
      const { receipt } = await settled();
      await expect(fx.receipts.connect(fx.guardian).anchor({ ...receipt, rail: 2 }, "0x")).to.be.revertedWithCustomError(fx.receipts, "BadRail");
    });

    it("getReceipt of an unknown hash reverts NoReceipt", async () => {
      await expect(fx.receipts.getReceipt(rand32())).to.be.revertedWithCustomError(fx.receipts, "NoReceipt");
    });
  });

  describe("dispute", () => {
    async function anchored() {
      const s = await settled();
      await fx.receipts.connect(fx.guardian).anchor(s.receipt, await deliverySig(fx, s.receipt));
      return { ...s, hash: await fx.receipts.hashReceipt(s.receipt) };
    }

    it("happy path: the mandate's agent key disputes within 24 h (anyone submits)", async () => {
      const { hash } = await anchored();
      const reasonHash = keccakStr(JSON.stringify({ code: "wrong_content", note: "x", receiptHash: hash }));
      const sig = await sign(fx.agentKey, fx.rDomain, "Dispute", { receiptHash: hash, reasonHash });
      await expect(fx.receipts.connect(fx.other).dispute(hash, reasonHash, sig))
        .to.emit(fx.receipts, "ReceiptDisputed")
        .withArgs(hash, reasonHash);
      expect((await fx.receipts.getReceipt(hash))[2]).to.equal(true);
    });

    it("dispute signed by a non-agent key reverts", async () => {
      const { hash } = await anchored();
      const reasonHash = rand32();
      for (const s of [fx.principal, fx.payer, fx.seller1]) {
        const sig = await sign(s, fx.rDomain, "Dispute", { receiptHash: hash, reasonHash });
        await expect(fx.receipts.dispute(hash, reasonHash, sig)).to.be.revertedWithCustomError(fx.receipts, "BadDisputeSignature");
      }
    });

    it("signature over a different reasonHash reverts", async () => {
      const { hash } = await anchored();
      const sig = await sign(fx.agentKey, fx.rDomain, "Dispute", { receiptHash: hash, reasonHash: rand32() });
      await expect(fx.receipts.dispute(hash, rand32(), sig)).to.be.revertedWithCustomError(fx.receipts, "BadDisputeSignature");
    });

    it("second dispute reverts", async () => {
      const { hash } = await anchored();
      const reasonHash = rand32();
      const sig = await sign(fx.agentKey, fx.rDomain, "Dispute", { receiptHash: hash, reasonHash });
      await fx.receipts.dispute(hash, reasonHash, sig);
      await expect(fx.receipts.dispute(hash, reasonHash, sig)).to.be.revertedWithCustomError(fx.receipts, "AlreadyDisputed");
    });

    it("dispute after 24 h reverts; exactly at 24 h is allowed", async () => {
      const a = await anchored();
      const reasonHash = rand32();
      const sigA = await sign(fx.agentKey, fx.rDomain, "Dispute", { receiptHash: a.hash, reasonHash });
      const [, , , at] = await fx.receipts.getReceipt(a.hash);
      await time.increaseTo(at + 86_400n + 1n);
      await expect(fx.receipts.dispute(a.hash, reasonHash, sigA)).to.be.revertedWithCustomError(fx.receipts, "DisputeWindowClosed");

      const b = await anchored();
      const sigB = await sign(fx.agentKey, fx.rDomain, "Dispute", { receiptHash: b.hash, reasonHash });
      const [, , , atB] = await fx.receipts.getReceipt(b.hash);
      await time.setNextBlockTimestamp(atB + 86_400n);
      await expect(fx.receipts.dispute(b.hash, reasonHash, sigB)).to.emit(fx.receipts, "ReceiptDisputed");
    });

    it("dispute of an unknown receipt reverts NoReceipt", async () => {
      await expect(fx.receipts.dispute(rand32(), rand32(), "0x")).to.be.revertedWithCustomError(fx.receipts, "NoReceipt");
    });
  });
});
