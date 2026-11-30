# G10: contract ownership goes to the cold wallet (2026-11-30)

- **What can be owned.** IdentityRegistry and ReputationRegistry are UUPS ERC-1967 proxies. Their only upgrade power is `owner()` (OZ 5.4 `OwnableUpgradeable`, single-step: no `acceptOwnership`). There is no ProxyAdmin, and their implementations have `owner() = 0` (initializers disabled). MandateRegistry and ReceiptRegistry have no owner and no admin. On 177 the USDC is the real Bridged USDC, which is not ours.
- **Deploy.** `contracts/scripts/deploy.ts` calls `transferOwnership(OWNER_ADDRESS)` on both proxies. Under `CHAINPE_NETWORK=mainnet`, `scripts/deploy-testnet.ts` now **refuses before any RPC call** unless all of these hold:
  - `OWNER_ADDRESS` (or `MAINNET_OWNER`) is set;
  - it equals the `MAINNET_OWNER: 0x…` line in docs/MANUAL-TASKS.md;
  - it is not the deployer or another hot role key.
- **Verify.** `npm run verify:deployment` (scripts/lib/ownership.ts) checks four things. Any mismatch is a failure.
  - Each proxy's `owner()` equals the expected owner and the manifest.
  - The ERC-1967 admin slot is empty, and the implementations' `owner()` is 0.
  - The two registries have no `owner()`.
  - On mainnet, the cold owner is required (env, `.env` or the gate line, all agreeing) and is never the deployer.
- **Proof.** `scripts/test/ownership.test.ts` has 15 unit tests. `CHAINPE_G10_LOCAL=1 npx vitest run scripts/test/ownership.test.ts` deploys the real deploy.ts to a throwaway Hardhat node (:18545, chain 133) with a fresh `OWNER_ADDRESS`. Verify, with the cold owner required, then reports 0 failures and both proxies owned by that address; a wrong expected owner fails.
- **Owner action.** None after the deploy: the transfer is single-step. Just keep the cold key safe; it alone can upgrade the ERC-8004 registries.
- **README honest scope (to move):** "the operational role keys (deployer, Guardian writer, principal, agent) are hot keys with small balances (≤ 24 HSK in all); contract ownership sits with a cold wallet."
