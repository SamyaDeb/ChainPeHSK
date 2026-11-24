// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title SmokeTest — a throwaway contract that proves the HSK mainnet toolchain (deploy, gas, Blockscout verification).
/// @notice Holds nothing of value: a constant and one event. Deployed once by a dedicated smoke key (ROADMAP Phase 4).
contract SmokeTest {
    string public constant PURPOSE = "ChainPe toolchain smoke test - holds nothing of value";

    event Smoke(address indexed deployer, uint256 chainId, uint256 blockNumber);

    constructor() {
        emit Smoke(msg.sender, block.chainid, block.number);
    }
}
