/**
 * Verifies every contract of the manifest on Blockscout (hardhat-verify 2.0.13, Etherscan-compatible API via
 * `etherscan.customChains` in hardhat.config.ts — URLs checked against the live explorer: /api answers
 * module=block&action=eth_block_number, Blockscout v7.0.2). Proxies: the ERC1967Proxy, the real implementation and the
 * bootstrap implementation are each verified. Read-only on the chain (sends no tx); records `verified` per contract.
 *
 *   npx hardhat run scripts/verify-blockscout.ts --network hskTestnet
 */
import { artifacts, ethers, network, run } from "hardhat";
import { resolveNetwork, load, save, type ContractRecord } from "./lib/deployments";
import { isBodyTooLarge, sourcifyVerify, type BuildInfo } from "./lib/sourcify";

/** true = Blockscout verified; "sourcify" = Blockscout refused the size (413), full/exact match on Sourcify instead. */
type Verified = boolean | "sourcify" | "sourcify-partial";

async function viaSourcify(label: string, address: string, contract: string, creationTx?: string): Promise<Verified> {
  const [sourceName, contractName] = [contract.slice(0, contract.lastIndexOf(":")), contract.slice(contract.lastIndexOf(":") + 1)];
  const bi = (await artifacts.getBuildInfo(contract)) as unknown as BuildInfo | undefined;
  if (!bi) throw new Error(`no build-info for ${contract}`);
  const r = await sourcifyVerify({ chainId: network.config.chainId!, address, bi, sourceName, contractName, ...(creationTx ? { creationTx } : {}) });
  if (r.match) {
    if (r.match !== "exact_match") console.warn(`  ! ${label} ${address}: Sourcify PARTIAL match (${r.match}) — sources verified, metadata hash differs; recorded as such`);
    console.log(`  ✓ ${label} ${address} verified on Sourcify (${r.match}) — https://repo.sourcify.dev/${network.config.chainId}/${address}`);
    return r.match === "exact_match" ? "sourcify" : "sourcify-partial";
  }
  console.warn(`  ! ${label} ${address} Sourcify: ${r.error}`);
  return false;
}

async function verifyOne(label: string, address: string, contract: string, constructorArguments: unknown[], creationTx?: string): Promise<Verified> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await run("verify:verify", { address, contract, constructorArguments });
      console.log(`  ✓ ${label} ${address} verified`);
      return true;
    } catch (e) {
      const m = (e as Error).message ?? String(e);
      if (/already verified/i.test(m)) {
        console.log(`  ✓ ${label} ${address} (already verified)`);
        return true;
      }
      if (isBodyTooLarge(m)) {
        // ADR-010 R1: a deterministic gateway limit, not indexing delay — retrying cannot help
        console.warn(`  ! ${label} ${address}: explorer refused the request size (413, ~100 KB cap) → Sourcify v2`);
        return viaSourcify(label, address, contract, creationTx);
      }
      console.warn(`  ! ${label} ${address} attempt ${attempt}: ${m.split("\n")[0]?.slice(0, 200)}`);
      // Blockscout indexes new contracts with a delay ("does not have bytecode" / "not found") → wait and retry
      await new Promise((r) => setTimeout(r, 15_000 * attempt));
    }
  }
  return false;
}

const FQN: Record<string, string> = {
  IdentityRegistryUpgradeable: "contracts/erc8004/IdentityRegistryUpgradeable.sol:IdentityRegistryUpgradeable",
  ReputationRegistryUpgradeable: "contracts/erc8004/ReputationRegistryUpgradeable.sol:ReputationRegistryUpgradeable",
  MandateRegistry: "contracts/MandateRegistry.sol:MandateRegistry",
  ReceiptRegistry: "contracts/ReceiptRegistry.sol:ReceiptRegistry",
  MockUSDC: "contracts/mocks/MockUSDC.sol:MockUSDC",
};

async function main(): Promise<void> {
  const { hsk, file } = resolveNetwork();
  if (hsk === "local") throw new Error("verification is for hskTestnet / hsk only");
  const d = await load(file, hsk);
  const Minimal = await ethers.getContractFactory("HardhatMinimalUUPS");
  let failures = 0;
  for (const [name, rec] of Object.entries(d.contracts) as [string, ContractRecord][]) {
    if (!rec?.contract) continue; // e.g. the real mainnet Bridged USDC (not ours)
    if (rec.implementation && rec.bootstrapImplementation) {
      const initArg = name === "ReputationRegistry" ? (rec.args?.[0] as string) : ethers.ZeroAddress;
      const minimalInit = Minimal.interface.encodeFunctionData("initialize", [initArg]);
      const okProxy = await verifyOne(`${name} proxy`, rec.address, "contracts/erc8004/ERC1967Proxy.sol:ERC1967Proxy", [rec.bootstrapImplementation, minimalInit]);
      const okImpl = await verifyOne(`${name} implementation`, rec.implementation, FQN[rec.contract]!, [], rec.implementationTx);
      await verifyOne(`${name} bootstrap impl`, rec.bootstrapImplementation, "contracts/erc8004/HardhatMinimalUUPS.sol:HardhatMinimalUUPS", []);
      rec.verified = okProxy;
      rec.implementationVerified = okImpl;
      if (!okProxy || !okImpl) failures++;
    } else {
      rec.verified = await verifyOne(name, rec.address, FQN[rec.contract]!, rec.args ?? [], rec.tx);
      if (!rec.verified) failures++;
    }
    save(file, d);
  }
  if (failures) {
    console.error(`${failures} contract(s) not verified — see docs/runbooks/deploy.md "verification failure"; re-run is safe.`);
    process.exitCode = 1;
  } else console.log("All contracts verified.");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
