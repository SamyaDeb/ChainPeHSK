/**
 * Network + token configuration. Model adapted from saxux2/chainpe packages/chainpe-sdk/src/networks.ts
 * (NetworkConfig/TokenConfig, CAIP-2, eip712Name/Version, transferMethod), re-targeted to:
 *   - identity chain: HSK mainnet 177 / HSK testnet 133 (contracts, ERC-8004, reservations, receipts, direct rail)
 *   - payment chains: Base Sepolia 84532 / Ethereum Sepolia 11155111 (via HSP QA)
 * HSP payment tokens are NOT hard-coded for signing: they come from a live `get_chain_config` response
 * (`tokensFromChainConfig`). Addresses below are for display / cross-checks only.
 */
import { getAddress, type Address, type Chain } from "viem";
import { baseSepolia, hashkey, hashkeyTestnet, sepolia, arbitrumSepolia } from "viem/chains";

export type Caip2 = `eip155:${number}`;
export const caip2 = (chainId: number): Caip2 => `eip155:${chainId}`;

export interface TokenConfig {
  chainId: number;
  symbol: string;
  address: Address;
  decimals: number;
  /** EIP-712 domain name / version the token signs authorizations with. */
  eip712Name: string;
  eip712Version: string;
  transferMethod: "eip3009" | "permit2";
  permit2Spender?: Address;
}

export interface NetworkConfig {
  chainId: number;
  /** HSP `networks[].name` when the network is in HSP's config. */
  hspName?: string;
  name: string;
  chain: Chain;
  caip2: Caip2;
  testnet: boolean;
  rpcUrl: string;
  rpcEnvVar: string;
  explorerUrl: string;
  role: "identity" | "payment";
}

export type HskNetwork = "local" | "testnet" | "mainnet";

export const IDENTITY_CHAINS: Record<"mainnet" | "testnet", NetworkConfig> = {
  mainnet: {
    chainId: hashkey.id, // 177
    name: "HashKey Chain",
    chain: hashkey,
    caip2: caip2(hashkey.id),
    testnet: false,
    rpcUrl: "https://mainnet.hsk.xyz",
    rpcEnvVar: "HSK_RPC_URL",
    explorerUrl: "https://hsk.blockscout.com",
    role: "identity",
  },
  testnet: {
    chainId: hashkeyTestnet.id, // 133
    hspName: "hashkey-testnet",
    name: "HashKey Chain Testnet",
    chain: hashkeyTestnet,
    caip2: caip2(hashkeyTestnet.id),
    testnet: true,
    rpcUrl: "https://testnet.hsk.xyz",
    rpcEnvVar: "HSK_RPC_URL",
    explorerUrl: "https://testnet-explorer.hskchain.net",
    role: "identity",
  },
};

export const PAYMENT_CHAINS: Record<"base-sepolia" | "sepolia" | "arbitrum-sepolia", NetworkConfig> = {
  "base-sepolia": {
    chainId: baseSepolia.id, // 84532
    hspName: "base-sepolia",
    name: "Base Sepolia",
    chain: baseSepolia,
    caip2: caip2(baseSepolia.id),
    testnet: true,
    rpcUrl: "https://sepolia.base.org",
    rpcEnvVar: "BASE_SEPOLIA_RPC_URL",
    explorerUrl: "https://sepolia.basescan.org",
    role: "payment",
  },
  sepolia: {
    chainId: sepolia.id, // 11155111
    hspName: "sepolia",
    name: "Ethereum Sepolia",
    chain: sepolia,
    caip2: caip2(sepolia.id),
    testnet: true,
    rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    rpcEnvVar: "SEPOLIA_RPC_URL",
    explorerUrl: "https://sepolia.etherscan.io",
    role: "payment",
  },
  "arbitrum-sepolia": {
    chainId: arbitrumSepolia.id, // 421614 (P2)
    hspName: "arbitrum-sepolia",
    name: "Arbitrum Sepolia",
    chain: arbitrumSepolia,
    caip2: caip2(arbitrumSepolia.id),
    testnet: true,
    rpcUrl: "https://sepolia-rollup.arbitrum.io/rpc",
    rpcEnvVar: "ARBITRUM_SEPOLIA_RPC_URL",
    explorerUrl: "https://sepolia.arbiscan.io",
    role: "payment",
  },
};

/** HSK mainnet Bridged USDC — direct rail token (EIP-3009, "Bridged USDC"/"2"; re-read DOMAIN_SEPARATOR at boot). */
export const HSK_MAINNET_BRIDGED_USDC: TokenConfig = {
  chainId: 177,
  symbol: "USDC",
  address: "0x054ed45810DbBAb8B27668922D110669c9D88D0a",
  decimals: 6,
  eip712Name: "Bridged USDC",
  eip712Version: "2",
  transferMethod: "eip3009",
};

export const USDC_DECIMALS = 6;

export function explorerTxUrl(chainId: number, txHash: string): string | undefined {
  const all: NetworkConfig[] = [...Object.values(IDENTITY_CHAINS), ...Object.values(PAYMENT_CHAINS)];
  const n = all.find((x) => x.chainId === chainId);
  return n ? `${n.explorerUrl}/tx/${txHash}` : undefined;
}

export function explorerAddressUrl(chainId: number, address: string): string | undefined {
  const all: NetworkConfig[] = [...Object.values(IDENTITY_CHAINS), ...Object.values(PAYMENT_CHAINS)];
  const n = all.find((x) => x.chainId === chainId);
  return n ? `${n.explorerUrl}/address/${address}` : undefined;
}

// ------------------------------------------------------------------ HSP get_chain_config
/** Shape of HSP `get_chain_config` (live fixture: flat networks + tokens joined by chain_id). */
export interface HspChainConfig {
  networks: HspNetwork[] | null;
  tokens: HspToken[] | null;
}
export interface HspNetwork {
  chain_id: number;
  name: string;
  display_name: string;
  is_testnet: boolean;
  icon_url?: string;
}
export interface HspToken {
  chain_id: number;
  symbol: string;
  name: string;
  address: string;
  decimals: number;
  version: string;
  payment_protocol: string;
  is_stablecoin: boolean;
  permit2_spender: string;
  icon_url?: string;
}

/** Networks de-duplicated by chain_id (base-sepolia appears twice in the live config). First row wins. */
export function networksFromChainConfig(cfg: HspChainConfig): HspNetwork[] {
  const seen = new Set<number>();
  const out: HspNetwork[] = [];
  for (const n of cfg.networks ?? []) {
    if (seen.has(n.chain_id)) continue;
    seen.add(n.chain_id);
    out.push(n);
  }
  return out;
}

export interface HspPaymentToken extends TokenConfig {
  /** HSP `networks[].name` — goes into `method_data.data.network`. */
  network: string;
}

/**
 * Builds the usable payment-token list from a `get_chain_config` response:
 * only `payment_protocol: "eip3009"` tokens on a listed network, de-duplicated by (chain_id, address)
 * (the live config repeats the Base Sepolia USDC row too). Optionally restricted to `chainIds`.
 */
export function tokensFromChainConfig(cfg: HspChainConfig, opts: { chainIds?: number[] } = {}): HspPaymentToken[] {
  const nets = new Map(networksFromChainConfig(cfg).map((n) => [n.chain_id, n]));
  const seen = new Set<string>();
  const out: HspPaymentToken[] = [];
  for (const t of cfg.tokens ?? []) {
    if (t.payment_protocol !== "eip3009") continue;
    const net = nets.get(t.chain_id);
    if (!net) continue;
    if (opts.chainIds && !opts.chainIds.includes(t.chain_id)) continue;
    const key = `${t.chain_id}:${t.address.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      chainId: t.chain_id,
      network: net.name,
      symbol: t.symbol,
      address: getAddress(t.address),
      decimals: t.decimals,
      eip712Name: t.name,
      eip712Version: t.version,
      transferMethod: "eip3009",
      permit2Spender: getAddress(t.permit2_spender),
    });
  }
  return out;
}

/** Finds the enabled eip3009 token for (chainId, address) in a chain config, or undefined. */
export function findPaymentToken(cfg: HspChainConfig, chainId: number, address: string): HspPaymentToken | undefined {
  return tokensFromChainConfig(cfg).find((t) => t.chainId === chainId && t.address.toLowerCase() === address.toLowerCase());
}
