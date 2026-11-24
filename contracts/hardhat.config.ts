import type { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";

// contracts/.env first, then the repo root .env (both git-ignored).
// The Phase 3 wrappers (scripts/deploy-testnet.ts) pass exactly the variables Hardhat needs and set CHAINPE_NO_DOTENV=1,
// so the Guardian's other secrets in ../.env never enter this process (ADR-009 A12).
if (process.env.CHAINPE_NO_DOTENV !== "1") {
  dotenv.config();
  dotenv.config({ path: "../.env" });
}

// Secrets come only from the environment. With no key set, compile/test still work
// (public networks simply get no accounts, so nothing can be sent there by accident).
const DEPLOYER_PRIVATE_KEY = process.env.DEPLOYER_PRIVATE_KEY ?? "";
const accounts = DEPLOYER_PRIVATE_KEY ? [DEPLOYER_PRIVATE_KEY] : [];

const HSK_TESTNET_RPC_URL = process.env.HSK_TESTNET_RPC_URL ?? "https://testnet.hsk.xyz";
const HSK_MAINNET_RPC_URL = process.env.HSK_MAINNET_RPC_URL ?? "https://mainnet.hsk.xyz";

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.28",
    settings: {
      optimizer: { enabled: true, runs: 1000 },
      viaIR: true,
      evmVersion: "cancun",
    },
  },
  networks: {
    // HARDHAT_CHAIN_ID lets e2e imitate a payment chain locally (e.g. 84532 = Base Sepolia) so token EIP-712 domains match.
    // HARDHAT_REAL_CHAIN_SEMANTICS=1 (dev/e2e nodes only): a reverting tx is mined and returned like on a real chain instead
    // of throwing at eth_sendTransaction — the Guardian records reverted reserve txs as evidence (attack panel A2).
    hardhat: {
      chainId: Number(process.env.HARDHAT_CHAIN_ID || 31337),
      hardfork: "cancun",
      // Part C2: a local FORK of HSK mainnet 177 (npm run fork:mainnet) needs a hardfork history for that chain
      chains: { 177: { hardforkHistory: { cancun: 0 } } },
      ...(process.env.HARDHAT_REAL_CHAIN_SEMANTICS === "1" ? { throwOnTransactionFailures: false, throwOnCallFailures: true } : {}),
    },
    localhost: { url: process.env.LOCAL_RPC_URL || "http://127.0.0.1:8545", chainId: Number(process.env.HARDHAT_CHAIN_ID || 31337) },
    hskTestnet: { url: HSK_TESTNET_RPC_URL, chainId: 133, accounts },
    hsk: { url: HSK_MAINNET_RPC_URL, chainId: 177, accounts },
  },
  // Blockscout verification (Etherscan-compatible API; Blockscout accepts any non-empty key).
  etherscan: {
    apiKey: { hsk: "blockscout", hskTestnet: "blockscout" },
    customChains: [
      { network: "hsk", chainId: 177, urls: { apiURL: "https://hsk.blockscout.com/api", browserURL: "https://hsk.blockscout.com" } },
      {
        network: "hskTestnet",
        chainId: 133,
        urls: { apiURL: "https://testnet-explorer.hskchain.net/api", browserURL: "https://testnet-explorer.hskchain.net" },
      },
    ],
  },
  // hardhat-verify 2.0.13's Sourcify path uses the removed Sourcify v1 API; scripts/lib/sourcify.ts is the v2 client used
  // when the HSK testnet explorer refuses a body > ~100 KB (413) — ADR-010 R1.
  sourcify: { enabled: false },
  typechain: { outDir: "typechain-types", target: "ethers-v6" },
  mocha: { timeout: 60_000 },
};

export default config;
