/**
 * Deployment bookkeeping shared by deploy.ts / register-sellers.ts.
 * Network-agnostic: the hardhat --network flag picks the chain; HSK_NETWORK (local | testnet | mainnet), if set,
 * must agree with it. Public networks additionally require CONFIRM_PUBLIC_DEPLOY=yes.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { ethers, network } from "hardhat";

export type HskNetwork = "local" | "testnet" | "mainnet";

const HARDHAT_TO_HSK: Record<string, HskNetwork> = { hardhat: "local", localhost: "local", hskTestnet: "testnet", hsk: "mainnet" };
const FILE_NAME: Record<string, string> = { hardhat: "hardhat", localhost: "localhost", hskTestnet: "hsk-testnet", hsk: "hsk-mainnet" };

/** HSK mainnet Bridged USDC (EIP-3009, "Bridged USDC"/"2") — docs/HSP-INTEGRATION.md §14. */
export const HSK_MAINNET_BRIDGED_USDC = "0x054ed45810DbBAb8B27668922D110669c9D88D0a";

export interface SellerRecord {
  agentId: string;
  owner: string;
  agentWallet: string;
  agentURI: string;
  registerTx?: string;
  setAgentURITx?: string;
  setAgentWalletTx?: string;
}

export type ContractName = "IdentityRegistry" | "ReputationRegistry" | "MandateRegistry" | "ReceiptRegistry" | "MockUSDC" | "BridgedUSDC";

/** One manifest entry (contracts/deployments/<network>.json; testnet/mainnet files are tracked). */
export interface ContractRecord {
  address: string;
  /** deploy tx (the proxy deploy for ERC-8004 registries) */
  tx?: string;
  block?: number;
  /** constructor args (proxies: the real initializer args) */
  args?: unknown[];
  /** artifact name used for verification */
  contract?: string;
  /** ERC-8004 proxies: the implementation behind the proxy + its deploy tx, and the bootstrap impl */
  implementation?: string;
  implementationTx?: string;
  bootstrapImplementation?: string;
  upgradeTx?: string;
  /** keccak256 of the runtime bytecode at `address` (the implementation's for proxies) */
  runtimeBytecodeKeccak?: string;
  owner?: string;
  /** Verification state (verify:testnet): true = Blockscout; "sourcify" = Sourcify full/exact match (ADR-010 R1: the
   *  HSK testnet explorer refuses bodies > ~100 KB) */
  verified?: boolean | "sourcify" | "sourcify-partial";
  implementationVerified?: boolean | "sourcify" | "sourcify-partial";
  explorer?: string;
  note?: string;
}

export interface Deployment {
  network: string;
  hskNetwork: HskNetwork;
  chainId: number;
  deployer: string;
  updatedAt: string;
  contracts: Partial<Record<ContractName, ContractRecord>>;
  sellers: Record<string, SellerRecord>;
  compiler?: { version: string; settings: unknown };
  git?: { commit: string | null; dirty: boolean };
  explorer?: { browser: string; api: string };
}

export function resolveNetwork(): { hsk: HskNetwork; file: string } {
  const hsk = HARDHAT_TO_HSK[network.name];
  if (!hsk) throw new Error(`Unsupported hardhat network "${network.name}" (use hardhat | localhost | hskTestnet | hsk)`);
  const env = process.env.HSK_NETWORK as HskNetwork | undefined;
  if (env && env !== hsk) throw new Error(`HSK_NETWORK=${env} but --network ${network.name} is ${hsk}; refusing`);
  if (hsk !== "local" && process.env.CONFIRM_PUBLIC_DEPLOY !== "yes") {
    throw new Error(`Refusing to touch public network ${network.name} without CONFIRM_PUBLIC_DEPLOY=yes`);
  }
  // Local only: the dev orchestrator keeps its ephemeral deployment file under .data/ (git-ignored). The Phase 3 testnet
  // REHEARSAL (CHAINPE_REHEARSAL=1) runs --network hskTestnet against a LOOPBACK node that imitates chain 133.
  const override = process.env.CHAINPE_DEPLOYMENTS_FILE;
  const url = (network.config as { url?: string }).url ?? "";
  const loopback = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url);
  const fork = process.env.CHAINPE_MAINNET_FORK === "1" && loopback && hsk === "mainnet"; // ADR-020 D7 (loopback fork only)
  if (override && hsk !== "local" && !(process.env.CHAINPE_REHEARSAL === "1" && loopback && hsk === "testnet") && !fork) {
    throw new Error("CHAINPE_DEPLOYMENTS_FILE is only allowed on local networks (or a loopback testnet rehearsal)");
  }
  if (process.env.CHAINPE_REHEARSAL === "1" && hsk !== "local" && (!loopback || !override)) throw new Error("rehearsal requires a loopback RPC and CHAINPE_DEPLOYMENTS_FILE");
  if (process.env.CHAINPE_MAINNET_FORK === "1" && (!fork || !override)) throw new Error("the mainnet-fork rehearsal requires --network hsk, a loopback HSK_MAINNET_RPC_URL and CHAINPE_DEPLOYMENTS_FILE");
  return { hsk, file: override ? path.resolve(override) : path.join(__dirname, "..", "..", "deployments", `${FILE_NAME[network.name]}.json`) };
}

export async function load(file: string, hsk: HskNetwork): Promise<Deployment> {
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("No deployer account (set DEPLOYER_PRIVATE_KEY for public networks)");
  if (fs.existsSync(file)) {
    const d = JSON.parse(fs.readFileSync(file, "utf8")) as Deployment;
    if (d.chainId !== chainId) throw new Error(`${file} is for chain ${d.chainId}, connected to ${chainId}`);
    d.sellers ??= {};
    return d;
  }
  return { network: network.name, hskNetwork: hsk, chainId, deployer: deployer.address, updatedAt: "", contracts: {}, sellers: {} };
}

export function save(file: string, d: Deployment): void {
  d.updatedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(d, null, 2) + "\n");
}

export async function hasCode(address: string | undefined): Promise<boolean> {
  if (!address) return false;
  return (await ethers.provider.getCode(address)) !== "0x";
}
