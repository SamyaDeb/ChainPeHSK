import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { deployFixture, sign, rand32, USDC, type Fx } from "./helpers";
import type { MockUSDC } from "../typechain-types";

const TWA = "transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)";
const TWA_BYTES = "transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,bytes)";
const CANCEL = "cancelAuthorization(address,bytes32,uint8,bytes32,bytes32)";

describe("MockUSDC (EIP-3009)", () => {
  let fx: Fx;
  beforeEach(async () => {
    fx = await loadFixture(deployFixture);
    await fx.usdc.mint(fx.payer.address, USDC(10));
    await fx.bridged.mint(fx.payer.address, USDC(10));
  });

  async function domainOf(t: MockUSDC) {
    return { name: await t.name(), version: await t.version(), chainId: fx.chainId, verifyingContract: await t.getAddress() };
  }

  async function auth(t: MockUSDC, o: Partial<{ value: bigint; validAfter: bigint; validBefore: bigint; nonce: string; to: string }> = {}) {
    const now = BigInt(await time.latest());
    const msg = {
      from: fx.payer.address,
      to: o.to ?? fx.seller1.address,
      value: o.value ?? USDC(1),
      validAfter: o.validAfter ?? 0n,
      validBefore: o.validBefore ?? now + 3600n,
      nonce: o.nonce ?? rand32(),
    };
    const sig = ethers.Signature.from(await sign(fx.payer, await domainOf(t), "TransferWithAuthorization", msg));
    return { msg, sig };
  }

  const submit = (t: MockUSDC, a: Awaited<ReturnType<typeof auth>>) =>
    t.connect(fx.relayer)[TWA](a.msg.from, a.msg.to, a.msg.value, a.msg.validAfter, a.msg.validBefore, a.msg.nonce, a.sig.v, a.sig.r, a.sig.s);

  it("has 6 decimals and configurable EIP-712 name/version (USDC/2, Bridged USDC/2)", async () => {
    expect(await fx.usdc.decimals()).to.equal(6n);
    expect(await fx.usdc.name()).to.equal("USDC");
    expect(await fx.usdc.version()).to.equal("2");
    expect(await fx.bridged.name()).to.equal("Bridged USDC");
    const d = await domainOf(fx.bridged);
    expect(await fx.bridged.DOMAIN_SEPARATOR()).to.equal(ethers.TypedDataEncoder.hashDomain(d));
  });

  it("transferWithAuthorization moves funds, emits AuthorizationUsed + Transfer (relayer pays gas)", async () => {
    const a = await auth(fx.usdc, { value: USDC(0.5) });
    await expect(submit(fx.usdc, a))
      .to.emit(fx.usdc, "AuthorizationUsed").withArgs(fx.payer.address, a.msg.nonce)
      .and.to.emit(fx.usdc, "Transfer").withArgs(fx.payer.address, fx.seller1.address, USDC(0.5));
    expect(await fx.usdc.balanceOf(fx.seller1.address)).to.equal(USDC(0.5));
    expect(await fx.usdc.authorizationState(fx.payer.address, a.msg.nonce)).to.equal(true);
  });

  it("bytes-signature overload works (Bridged USDC)", async () => {
    const a = await auth(fx.bridged);
    await expect(
      fx.bridged.connect(fx.relayer)[TWA_BYTES](a.msg.from, a.msg.to, a.msg.value, a.msg.validAfter, a.msg.validBefore, a.msg.nonce, a.sig.serialized),
    ).to.emit(fx.bridged, "AuthorizationUsed");
  });

  it("a signature for one token domain is rejected by the other", async () => {
    const a = await auth(fx.usdc);
    await expect(
      fx.bridged.connect(fx.relayer)[TWA](a.msg.from, a.msg.to, a.msg.value, a.msg.validAfter, a.msg.validBefore, a.msg.nonce, a.sig.v, a.sig.r, a.sig.s),
    ).to.be.revertedWith("FiatTokenV2: invalid signature");
  });

  it("replay of the same authorization reverts", async () => {
    const a = await auth(fx.usdc);
    await submit(fx.usdc, a);
    await expect(submit(fx.usdc, a)).to.be.revertedWith("FiatTokenV2: authorization is used or canceled");
  });

  it("tampered value reverts invalid signature", async () => {
    const a = await auth(fx.usdc);
    a.msg.value = USDC(2);
    await expect(submit(fx.usdc, a)).to.be.revertedWith("FiatTokenV2: invalid signature");
  });

  it("expired authorization reverts; not-yet-valid reverts", async () => {
    const now = BigInt(await time.latest());
    const exp = await auth(fx.usdc, { validBefore: now + 10n });
    await time.increase(20);
    await expect(submit(fx.usdc, exp)).to.be.revertedWith("FiatTokenV2: authorization is expired");
    const later = BigInt(await time.latest());
    const early = await auth(fx.usdc, { validAfter: later + 1000n, validBefore: later + 5000n });
    await expect(submit(fx.usdc, early)).to.be.revertedWith("FiatTokenV2: authorization is not yet valid");
  });

  it("cancelAuthorization emits AuthorizationCanceled; cancel-then-use fails", async () => {
    const a = await auth(fx.usdc);
    const c = ethers.Signature.from(
      await sign(fx.payer, await domainOf(fx.usdc), "CancelAuthorization", { authorizer: fx.payer.address, nonce: a.msg.nonce }),
    );
    await expect(fx.usdc.connect(fx.relayer)[CANCEL](fx.payer.address, a.msg.nonce, c.v, c.r, c.s))
      .to.emit(fx.usdc, "AuthorizationCanceled").withArgs(fx.payer.address, a.msg.nonce);
    expect(await fx.usdc.authorizationState(fx.payer.address, a.msg.nonce)).to.equal(true);
    await expect(submit(fx.usdc, a)).to.be.revertedWith("FiatTokenV2: authorization is used or canceled");
    await expect(fx.usdc.connect(fx.relayer)[CANCEL](fx.payer.address, a.msg.nonce, c.v, c.r, c.s)).to.be.revertedWith(
      "FiatTokenV2: authorization is used or canceled",
    );
  });

  it("cancel signed by someone else reverts; cancel after use reverts", async () => {
    const a = await auth(fx.usdc);
    const bad = ethers.Signature.from(
      await sign(fx.other, await domainOf(fx.usdc), "CancelAuthorization", { authorizer: fx.payer.address, nonce: a.msg.nonce }),
    );
    await expect(fx.usdc[CANCEL](fx.payer.address, a.msg.nonce, bad.v, bad.r, bad.s)).to.be.revertedWith("FiatTokenV2: invalid signature");
    await submit(fx.usdc, a);
    const c = ethers.Signature.from(
      await sign(fx.payer, await domainOf(fx.usdc), "CancelAuthorization", { authorizer: fx.payer.address, nonce: a.msg.nonce }),
    );
    await expect(fx.usdc[CANCEL](fx.payer.address, a.msg.nonce, c.v, c.r, c.s)).to.be.revertedWith(
      "FiatTokenV2: authorization is used or canceled",
    );
  });

  it("receiveWithAuthorization requires the payee as caller", async () => {
    const now = BigInt(await time.latest());
    const msg = { from: fx.payer.address, to: fx.seller1.address, value: USDC(1), validAfter: 0n, validBefore: now + 3600n, nonce: rand32() };
    const types = {
      ReceiveWithAuthorization: [
        { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
      ],
    };
    const s = ethers.Signature.from(await fx.payer.signTypedData(await domainOf(fx.usdc), types, msg));
    const args = [msg.from, msg.to, msg.value, msg.validAfter, msg.validBefore, msg.nonce, s.v, s.r, s.s] as const;
    await expect(fx.usdc.connect(fx.relayer).receiveWithAuthorization(...args)).to.be.revertedWith("MockUSDC: caller must be the payee");
    await expect(fx.usdc.connect(fx.seller1).receiveWithAuthorization(...args)).to.emit(fx.usdc, "AuthorizationUsed");
  });

  it("rejects high-s signatures (low-s enforced like FiatToken)", async () => {
    const a = await auth(fx.usdc);
    const n = BigInt("0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141");
    const highS = ethers.toBeHex(n - BigInt(a.sig.s), 32);
    const flippedV = a.sig.v === 27 ? 28 : 27;
    await expect(
      fx.usdc.connect(fx.relayer)[TWA](a.msg.from, a.msg.to, a.msg.value, a.msg.validAfter, a.msg.validBefore, a.msg.nonce, flippedV, a.sig.r, highS),
    ).to.be.reverted;
  });
});
