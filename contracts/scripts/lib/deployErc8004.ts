/**
 * Deploys the vendored ERC-8004 v2.0.0 registries behind ERC-1967 proxies using the upstream bootstrap pattern
 * (copied and adapted from the ChainPe Avalanche repo's scripts/lib/deployErc8004.ts; Validation Registry skipped):
 *
 *   1. Deploy HardhatMinimalUUPS impl (its initialize sets msg.sender as owner).
 *   2. Deploy ERC1967Proxy(minimalImpl, minimalInit)  -> owner = deployer (init is atomic in the proxy constructor).
 *   3. Deploy the real registry implementation (constructor calls _disableInitializers).
 *   4. proxy.upgradeToAndCall(realImpl, realInitialize) -> reinitializer(2), onlyOwner.
 *
 * Every tx goes through scripts/lib/guard.ts (chain-id allowlist, spend cap, explicit gas/fees, confirmations, timeout).
 * Returns every address and tx hash for the deployment manifest. Shared by scripts/deploy.ts and the tests.
 */
import { ethers } from "hardhat";
import { deployGuarded, sendGuarded } from "./guard";

export interface ProxyDeployment {
  proxy: string;
  implementation: string;
  bootstrapImplementation: string;
  txs: { bootstrap: string; proxy: string; implementation: string; upgrade: string };
  block: number;
}

export interface Erc8004Deployment {
  identityRegistry: string;
  reputationRegistry: string;
}

async function bootstrapRegistry(realContractName: string, minimalInitArg: string, realInitData: string): Promise<ProxyDeployment> {
  const Minimal = await ethers.getContractFactory("HardhatMinimalUUPS");
  // Fully-qualified name: "ERC1967Proxy" is ambiguous (OZ ships one too).
  const Proxy = await ethers.getContractFactory("contracts/erc8004/ERC1967Proxy.sol:ERC1967Proxy");
  const Real = await ethers.getContractFactory(realContractName);

  const minimal = await deployGuarded(Minimal, [], `${realContractName} bootstrap impl`);
  const minimalInit = Minimal.interface.encodeFunctionData("initialize", [minimalInitArg]);
  const proxy = await deployGuarded(Proxy, [minimal.address, minimalInit], `${realContractName} proxy`);
  const real = await deployGuarded(Real, [], `${realContractName} impl`);

  const minimalProxy = await ethers.getContractAt("HardhatMinimalUUPS", proxy.address);
  const data = minimalProxy.interface.encodeFunctionData("upgradeToAndCall", [real.address, realInitData]);
  const [signer] = await ethers.getSigners();
  const up = await sendGuarded(signer!, { to: proxy.address, data }, `${realContractName} upgradeToAndCall`);
  return {
    proxy: proxy.address, implementation: real.address, bootstrapImplementation: minimal.address,
    txs: { bootstrap: minimal.tx, proxy: proxy.tx, implementation: real.tx, upgrade: up.tx.hash }, block: up.receipt.blockNumber,
  };
}

export async function deployIdentityFull(): Promise<ProxyDeployment> {
  const Identity = await ethers.getContractFactory("IdentityRegistryUpgradeable");
  return bootstrapRegistry("IdentityRegistryUpgradeable", ethers.ZeroAddress, Identity.interface.encodeFunctionData("initialize", []));
}

export async function deployReputationFull(identityRegistry: string): Promise<ProxyDeployment> {
  const Reputation = await ethers.getContractFactory("ReputationRegistryUpgradeable");
  return bootstrapRegistry("ReputationRegistryUpgradeable", identityRegistry, Reputation.interface.encodeFunctionData("initialize", [identityRegistry]));
}

export const deployIdentity = async (): Promise<string> => (await deployIdentityFull()).proxy;
export const deployReputation = async (identity: string): Promise<string> => (await deployReputationFull(identity)).proxy;

export async function deployErc8004(): Promise<Erc8004Deployment> {
  const identityRegistry = await deployIdentity();
  const reputationRegistry = await deployReputation(identityRegistry);
  return { identityRegistry, reputationRegistry };
}

/** ERC-1967 implementation slot (bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1)). */
export const IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

export async function implementationOf(proxy: string): Promise<string> {
  const raw = await ethers.provider.getStorage(proxy, IMPLEMENTATION_SLOT);
  return ethers.getAddress(`0x${raw.slice(-40)}`);
}
