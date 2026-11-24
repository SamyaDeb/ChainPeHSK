# ADR-018 — Contract freeze (`contracts-frozen-2026-11-30`)

- **Status:** accepted (2026-11-25; frozen before the Nov 30 deadline, no contract changed since Phase 3)
- **Decision:** the deployable contracts are frozen. `contracts/FROZEN.json` (ADR-020 D8) pins each one:
  - **8 contracts:** MandateRegistry, ReceiptRegistry, IdentityRegistryUpgradeable, ReputationRegistryUpgradeable,
    ERC1967Proxy, HardhatMinimalUUPS, MockUSDC, SmokeTest;
  - **sources:** sha256 of every source in its solc metadata (project + vendored ERC-8004 + OpenZeppelin 5.4.0);
  - **compiler:** solc 0.8.28, optimizer on (1000 runs), viaIR, cancun;
  - **bytecode:** keccak256 of the creation bytecode, and of the runtime bytecode with solc `immutableReferences` zeroed
    (the zeroed ranges are listed);
  - **testnet:** at freeze time the 7 testnet deployments matched (the 2 ERC-8004 proxies + their implementations via
    the EIP-1967 slot, MandateRegistry, ReceiptRegistry, the Bridged USDC stand-in). `eth_getCode` on 133 equals the
    frozen runtime, immutable-aware.
- **Enforcement:**
  - `npm test` → `scripts/test/freeze.test.ts` fails on any changed source, new dependency, compiler setting, creation or
    runtime bytecode. Tampered copies are tested too.
  - `npm run freeze:check [-- --onchain]` re-proves the testnet code.
  - The deploy guard (`contracts/scripts/lib/frozen.ts`, used by `deployGuarded`) refuses creation bytecode that is not
    in `FROZEN.json` before every deploy tx, and re-checks the deployed runtime after it. On HSK mainnet a missing
    `FROZEN.json` refuses outright. Test: `contracts/test/Frozen.test.ts` (3).
  - The mainnet-fork rehearsal deployed through this guard.
- **Owner action:** commit, then `git tag contracts-frozen-2026-11-30` (Claude does not tag).
- **To change a contract after the freeze:** an ADR, a failing test, the ADR-008 audit checklist on the diff, a testnet
  redeploy, regenerated evidence, then `npm run freeze` (rewrites `FROZEN.json`, re-proves testnet) and a new tag. There
  is no other path: the deploy guard refuses.
