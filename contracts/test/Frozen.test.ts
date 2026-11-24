/**
 * ADR-018 contract freeze — deploy-time enforcement: the deploy guard refuses creation bytecode that is not in
 * contracts/FROZEN.json (and, on HSK mainnet, refuses when FROZEN.json is missing); a deployed contract's runtime code
 * (immutables zeroed) equals the frozen hash even though its immutables (identity address, EIP-712 cache) differ.
 */
import { expect } from "chai";
import { ethers } from "hardhat";
import { assertFrozenCreation, assertFrozenRuntime, readFrozen } from "../scripts/lib/frozen";

describe("Contract freeze (ADR-018)", () => {
  const frozen = readFrozen();

  it("FROZEN.json exists and lists every deployable contract", () => {
    expect(frozen, "contracts/FROZEN.json").to.not.equal(undefined);
    const names = Object.values(frozen!.contracts).map((c) => c.contractName).sort();
    expect(names).to.deep.equal(["ERC1967Proxy", "HardhatMinimalUUPS", "IdentityRegistryUpgradeable", "MandateRegistry", "MockUSDC", "ReceiptRegistry", "ReputationRegistryUpgradeable", "SmokeTest"]);
  });

  it("accepts the frozen creation bytecode of every contract, refuses a one-byte change, and mainnet refuses without FROZEN.json", async () => {
    for (const c of Object.values(frozen!.contracts)) {
      const f = await ethers.getContractFactory(`${c.sourceName}:${c.contractName}`);
      expect(assertFrozenCreation(f.bytecode, c.contractName, 31337)?.contractName).to.equal(c.contractName);
    }
    const f = await ethers.getContractFactory("MandateRegistry");
    const mutated = f.bytecode.slice(0, -2) + (f.bytecode.endsWith("00") ? "01" : "00");
    expect(() => assertFrozenCreation(mutated, "MandateRegistry", 177)).to.throw(/NOT in contracts\/FROZEN.json/);
    expect(() => assertFrozenCreation(f.bytecode, "MandateRegistry", 177, undefined as never)).to.not.throw(); // default arg reads the file
    expect(() => assertFrozenCreation(f.bytecode, "x", 177, null as never)).to.throw(/FROZEN.json is missing/);
    expect(assertFrozenCreation(f.bytecode, "x", 31337, null as never)).to.equal(undefined); // dev chains before a freeze
  });

  it("the deployed runtime (immutables zeroed) equals the frozen hash; another contract's code does not", async () => {
    const [d] = await ethers.getSigners();
    const id = await (await ethers.getContractFactory("MockUSDC")).deploy("USDC", "2", "USDC");
    const mr = await (await ethers.getContractFactory("MandateRegistry")).deploy(d!.address); // a different immutable (identity)
    await assertFrozenRuntime(await mr.getAddress(), "MandateRegistry");
    await assertFrozenRuntime(await id.getAddress(), "MockUSDC");
    let threw = false;
    try {
      await assertFrozenRuntime(await id.getAddress(), "MandateRegistry");
    } catch {
      threw = true;
    }
    expect(threw).to.equal(true);
  });
});
