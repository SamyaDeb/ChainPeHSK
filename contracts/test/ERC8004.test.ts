import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { deployFixture, sign, type Fx } from "./helpers";

describe("ERC-8004 v2.0.0 (vendored)", () => {
  let fx: Fx;
  beforeEach(async () => {
    fx = await loadFixture(deployFixture);
  });

  const iDomain = async (fx: Fx) => ({
    name: "ERC8004IdentityRegistry", version: "1", chainId: fx.chainId, verifyingContract: await fx.identity.getAddress(),
  });

  it("both registries report version 2.0.0 and Reputation points at Identity", async () => {
    expect(await fx.identity.getVersion()).to.equal("2.0.0");
    expect(await fx.reputation.getVersion()).to.equal("2.0.0");
    expect(await fx.reputation.getIdentityRegistry()).to.equal(await fx.identity.getAddress());
  });

  it("register(agentURI) mints, sets tokenURI and defaults agentWallet to the owner", async () => {
    await expect(fx.identity.connect(fx.other)["register(string)"]("https://x/.well-known/agent-registration.json"))
      .to.emit(fx.identity, "Registered").withArgs(2n, "https://x/.well-known/agent-registration.json", fx.other.address);
    expect(await fx.identity.ownerOf(2n)).to.equal(fx.other.address);
    expect(await fx.identity.tokenURI(2n)).to.equal("https://x/.well-known/agent-registration.json");
    expect(await fx.identity.getAgentWallet(2n)).to.equal(fx.other.address);
  });

  it("setAgentWallet requires an EIP-712 proof from the new wallet", async () => {
    const deadline = BigInt(await time.latest()) + 120n;
    const value = { agentId: fx.seller1Id, newWallet: fx.other.address, owner: fx.seller1.address, deadline };
    const badSig = await sign(fx.seller2, await iDomain(fx), "AgentWalletSet", value);
    await expect(fx.identity.connect(fx.seller1).setAgentWallet(fx.seller1Id, fx.other.address, deadline, badSig)).to.be.revertedWith(
      "invalid wallet sig",
    );
    const sig = await sign(fx.other, await iDomain(fx), "AgentWalletSet", value);
    await expect(fx.identity.connect(fx.seller2).setAgentWallet(fx.seller1Id, fx.other.address, deadline, sig)).to.be.revertedWith(
      "Not authorized",
    );
    await fx.identity.connect(fx.seller1).setAgentWallet(fx.seller1Id, fx.other.address, deadline, sig);
    expect(await fx.identity.getAgentWallet(fx.seller1Id)).to.equal(fx.other.address);
  });

  it("setAgentWallet deadline must be ≤ now + 5 min", async () => {
    const deadline = BigInt(await time.latest()) + 3600n;
    const sig = await sign(fx.other, await iDomain(fx), "AgentWalletSet", {
      agentId: fx.seller1Id, newWallet: fx.other.address, owner: fx.seller1.address, deadline,
    });
    await expect(fx.identity.connect(fx.seller1).setAgentWallet(fx.seller1Id, fx.other.address, deadline, sig)).to.be.revertedWith(
      "deadline too far",
    );
  });

  it("agentWallet is cleared on transfer", async () => {
    await fx.identity.connect(fx.seller1).transferFrom(fx.seller1.address, fx.other.address, fx.seller1Id);
    expect(await fx.identity.getAgentWallet(fx.seller1Id)).to.equal(ethers.ZeroAddress);
  });

  it("giveFeedback stores feedback; self-feedback by the owner is blocked", async () => {
    await expect(
      fx.reputation.connect(fx.agentKey).giveFeedback(fx.seller1Id, 90, 0, "chainpe", "translate", "https://e", "https://f", ethers.ZeroHash),
    ).to.emit(fx.reputation, "NewFeedback");
    await expect(
      fx.reputation.connect(fx.seller1).giveFeedback(fx.seller1Id, 100, 0, "chainpe", "translate", "", "", ethers.ZeroHash),
    ).to.be.revertedWith("Self-feedback not allowed");
  });

  it("getSummary filters by reviewer set and requires a non-empty clientAddresses", async () => {
    await fx.reputation.connect(fx.agentKey).giveFeedback(fx.seller1Id, 80, 0, "chainpe", "", "", "", ethers.ZeroHash);
    await fx.reputation.connect(fx.other).giveFeedback(fx.seller1Id, 10, 0, "chainpe", "", "", "", ethers.ZeroHash);
    const [count, value] = await fx.reputation.getSummary(fx.seller1Id, [fx.agentKey.address], "", "");
    expect(count).to.equal(1n);
    expect(value).to.equal(80n);
    const [countAll] = await fx.reputation.getSummary(fx.seller1Id, [fx.agentKey.address, fx.other.address], "", "");
    expect(countAll).to.equal(2n);
    await expect(fx.reputation.getSummary(fx.seller1Id, [], "", "")).to.be.revertedWith("clientAddresses required");
    expect(await fx.reputation.getClients(fx.seller1Id)).to.deep.equal([fx.agentKey.address, fx.other.address]);
  });
});
