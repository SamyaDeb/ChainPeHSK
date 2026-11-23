# Reuse Map — what to copy from existing ChainPe code

`chainpeHSK/` is a **new, standalone** project. Nothing in the existing repos is modified. Code is **copied and adapted** (not imported as a dependency), because the existing packages hard-code Avalanche/Arbitrum network types and x402 v1/v2 facilitator flows.

Sources:
- **AVAX** = local repo `/Users/samya/Downloads/chainpe` (`SamyaDeb/chainpe`, Avalanche edition, x402 v1)
- **ARB** = `github.com/saxux2/chainpe` (Arbitrum edition, x402 v2 / `@x402/core`) — fetch with `gh api repos/saxux2/chainpe/contents/<path> -H 'Accept: application/vnd.github.raw'`

## 1. Copy and adapt

| Target in `chainpeHSK/` | Source | What to keep | What to change |
|---|---|---|---|
| `packages/core/src/networks.ts` | ARB `packages/chainpe-sdk/src/networks.ts` | `NetworkConfig`/`TokenConfig` model (CAIP-2, `eip712Name/Version`, `transferMethod`), resolver helpers, explorer URL helpers | Networks: HSK 177/133 (identity chain) + Base Sepolia / Eth Sepolia (payment chains); tokens populated from HSP `get_chain_config`, not hard-coded for signing |
| `packages/buyer/src/discovery.ts` | ARB `packages/chainpe-sdk/src/identity.ts`, `discovery.ts` | ERC-8004 `tokenURI` → registration file loader (ipfs/https/data), endpoint limits, timeouts | Read `io.chainpe` block + `getAgentWallet`; drop x402 402-probing |
| `packages/ledger/src/verify.ts` | ARB `services/chainpe-indexer/src/verify.ts` | Pure, injectable payment-proof verification; one payment ↔ one feedback; reason codes | Proof = HSP ids + payment-chain tx + anchored receipt; chainId of payment chain ≠ identity chain |
| `packages/ledger/src/reputation.ts` | AVAX `services/chainpe-cloud/src/reputation.ts`, `services/chainpe-cloud/src/workers/verifyFeedback.ts` | Amount-weighted scoring (cap per payment), self-review exclusion, earliest-registrant rules | Add reviewer-set filter + wash flag; label "payment-backed, not Sybil-proof" |
| `packages/seller/src/proxy.ts` | AVAX `packages/chainpe/src/proxy/server.ts`, `routeConfig.ts` | Reverse proxy (`http-proxy-middleware`), route pricing config, agentId headers, `/schema` passthrough | Replace `x402-express` middleware with HSP order → 402 → payment-safe + RPC check → deliver + `deliveryHash` |
| `packages/seller/src/cli.ts` | AVAX `packages/chainpe/src/cli.ts` | `init / register / start / status` command structure | `register` = ERC-8004 mint + `setAgentWallet` + registration file; remove ChainPeRegistry, fees, deregister |
| `packages/seller/src/erc8004.ts` | AVAX `packages/chainpe/src/erc8004.ts` | Mint identity | Real `agentURI` (registration file), not the `chainpe://seller-agent` placeholder |
| `packages/buyer/src/agent/*` | AVAX `packages/chainpe-agent/src/agent.ts`, `planner.ts`, `tools/discoverService.ts`, `tools/callPaidApi.ts`, `keychain.ts` | Vercel AI SDK multi-provider agent, planner (cheapest that passes min reputation), tool structure, OS-keychain key storage | `callPaidApi` → `hire` via Guardian; agent key signs ClosedMandate; no payer key on the buyer side |
| `packages/buyer/src/sdk.ts` | AVAX `packages/chainpe-sdk/src/chainpe.ts`, `reputation.ts` | `discover`, reputation gate API shape | Payment loop replaced by Guardian call |
| `packages/guardian/src/limits.ts` | AVAX `packages/chainpe-wallet/src/spending.ts`, `packages/chainpe-agent/src/payment.ts` | Per-call/day cap logic, fail-closed config parsing, pre-sign gate hook | Authoritative limits move to `MandateRegistry`; local caps become defense-in-depth |
| `packages/guardian/src/checks.ts` | AVAX `services/chainpe-facilitator/src/server.ts` (`checkStatic`, nonce LRU, in-flight lock, `authorizationState` check) | Static checks pattern, replay guards | Checks against HSP `get_order`/`prepare_payment` outputs |
| `packages/mcp/` (P1) | AVAX `packages/chainpe-wallet/src/server.ts`, `src/gate.ts` | MCP server scaffold, tool registration, reputation gate | Tools: `find_agents`, `hire_agent`, `mandate_status`, `list_receipts` |
| `contracts/contracts/erc8004/*` | AVAX `contracts/contracts/erc8004/*` (+ `MinimalUUPS`, `HardhatMinimalUUPS`, `ERC1967Proxy`) and `contracts/scripts/lib/deployErc8004.ts` | UUPS bootstrap deploy pattern | **Refresh Solidity to official v2.0.0** (`erc-8004/erc-8004-contracts`) |
| `contracts/contracts/MandateRegistry.sol` | AVAX `contracts/contracts/PolicyVaultUpgradeable.sol` | EIP-712 `Spend` verification pattern, epoch/revoke idea, allowlist, `maxPerCall`/`dailyCap`/`totalBudget`/expiry concepts | New contract per CONTRACTS.md (no custody; reservations; agentWallet check) |
| `contracts/hardhat.config.ts` | AVAX `contracts/hardhat.config.ts` | Solidity 0.8.28, viaIR, optimizer 1000, typechain | Networks `hsk` (177) / `hskTestnet` (133); Blockscout `customChains` |
| `apps/web/` | AVAX `apps/avalanche-dashboard/src/components/*` (`AppShell`, `PublicShell`, `ui/*`, `ThemeToggle`, `LiveStatus`), Vite/Tailwind config | UI primitives, layout, theme | New screens: `/proof`, attack panel, mandate page, agent profile |
| `examples/sellers/*` | AVAX `examples/seller-agents/*`, `examples/weather-api` | Toy backend structure | KR market data, EN→KR translation, sanctions screening |

### New in v2 (no source to copy — write fresh)

| Target | Notes |
|---|---|
| `packages/cosigner/` | DKLs23 2-of-2 (Silence Labs WASM) or Lit fallback; rules per DATA-FORMATS.md §11 |
| `packages/guardian/src/signers/mpc.ts` | Share-A side of the MPC session |
| `packages/guardian/src/rails/direct-hsk.ts` | EIP-3009 builder + HSK submit |
| `packages/guardian/src/sandbox.ts`, `apps/web/src/pages/try.tsx` | `/try` judge sandbox (SSE) |
| `packages/ledger/src/card.ts`, `export.ts` | Accountability Card + audit export |

## 2. Do not reuse

`services/chainpe-facilitator` (HSP replaces it) · `ChainPeRegistry*.sol` (replaced by ERC-8004 registration files) · `PolicyVault*` as deployed contracts · `contracts/contracts/icm/*`, `icm-relayer/`, `ChainPeReputationOracle.sol` (Avalanche-only / not needed) · `services/chainpe-indexer` (AVAX, redundant) · `services/chainpe-cloud` as a service (only port its verifier/reputation logic) · `apps/avalanche-dashboard` screens · `apps/landing` (build a small new page instead) · Fuji e2e scripts · `x402` v1 packages.

## 3. Known issues in the old code not to carry over

- SDK / wallet `x402_fetch` sign whatever asset a 402 lists (only the dashboard checked the asset) → the Guardian must check token + network + payTo.
- Hard-coded `"USD Coin"`/`"2"` domain in the facilitator — HSK's USDC is `"Bridged USDC"`; Base Sepolia's is `"USDC"`. Always sign HSP's returned `eip712` as-is.
- Feedback posted with `feedbackHash = 0x0` in the old A2A e2e — reviews must carry real proof.
- Payment caps kept only in memory → persisted state + on-chain reservations.
