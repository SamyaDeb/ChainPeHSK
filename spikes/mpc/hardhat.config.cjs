// Standalone local chain for the MPC spike. chainId 84532 (= 0x14a34, Base Sepolia id as HSP sends it)
// so the EIP-712 domain chainId matches block.chainid in MockUSDC. Contracts are compiled with solc-js
// (src/lib/chain.ts), not by Hardhat, so no compiler download is needed.
module.exports = {
  solidity: "0.8.28",
  networks: { hardhat: { chainId: 84532 } },
  paths: { sources: "./contracts", cache: "./.data/hh-cache", artifacts: "./.data/hh-artifacts" },
};
