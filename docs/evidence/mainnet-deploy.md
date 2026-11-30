# HSK mainnet deploy (chain 177) — 2026-11-30

Session: Phase 7 mainnet deploy (owner-approved in chat: `MAINNET_SMOKE: APPROVED`, `MAINNET_DEPLOY: APPROVED`,
`MAINNET_OWNER: 0x34557D84775E5bb74ce92450eBe8ac6E104506c6` in docs/MANUAL-TASKS.md). Branch `phase7-mainnet`, unlock
commit `fe87b65`. RPC `https://mainnet.hsk.xyz` (no keyed 177 RPC yet). Base fee 500 gwei, block time 2.00 s.
Manifest: [`contracts/deployments/hsk-mainnet.json`](../../contracts/deployments/hsk-mainnet.json).

## Contracts

| Contract | Address | Owner |
|---|---|---|
| IdentityRegistry (ERC-8004, UUPS proxy) | [`0xC4893c235699E8Eb071972fC21DEba81131c2783`](https://hsk.blockscout.com/address/0xC4893c235699E8Eb071972fC21DEba81131c2783) | `0x34557D84775E5bb74ce92450eBe8ac6E104506c6` (cold wallet) |
| ↳ implementation | [`0xB37f60A1925Aa5640ae353F6Bb5411ad8aB5c009`](https://hsk.blockscout.com/address/0xB37f60A1925Aa5640ae353F6Bb5411ad8aB5c009) | — |
| ↳ bootstrap implementation | [`0x80ec9360b6a904350dE9DA64E88d1efEDEBaBb02`](https://hsk.blockscout.com/address/0x80ec9360b6a904350dE9DA64E88d1efEDEBaBb02) | — |
| ReputationRegistry (ERC-8004, UUPS proxy) | [`0xC025cf92b31Dd7a313F269a4f711d6baE54663b6`](https://hsk.blockscout.com/address/0xC025cf92b31Dd7a313F269a4f711d6baE54663b6) | `0x34557D84775E5bb74ce92450eBe8ac6E104506c6` (cold wallet) |
| ↳ implementation | [`0x7B9DF0495dba4f3DCF2Bd4131366cbc97D3090E9`](https://hsk.blockscout.com/address/0x7B9DF0495dba4f3DCF2Bd4131366cbc97D3090E9) | — |
| ↳ bootstrap implementation | [`0xAAc5ed20F9AaD9553ea45213a0821ff0d211C8D4`](https://hsk.blockscout.com/address/0xAAc5ed20F9AaD9553ea45213a0821ff0d211C8D4) | — |
| MandateRegistry | [`0x84120F91F829A8328ace664D0dB0a4093e21849f`](https://hsk.blockscout.com/address/0x84120F91F829A8328ace664D0dB0a4093e21849f) | none (no admin) |
| ReceiptRegistry | [`0xeF5736be129C46d92E4d217B9e81Dc8F3E3515D0`](https://hsk.blockscout.com/address/0xeF5736be129C46d92E4d217B9e81Dc8F3E3515D0) | none (no admin) |
| Bridged USDC (USDC.e, existing) | [`0x054ed45810DbBAb8B27668922D110669c9D88D0a`](https://hsk.blockscout.com/address/0x054ed45810DbBAb8B27668922D110669c9D88D0a) | not ours; name/version checked |

**Owner check (on-chain, read after the deploy):** `owner()` of both ERC-8004 proxies returns
`0x34557D84775E5bb74ce92450eBe8ac6E104506c6`; the EIP-1967 admin slot is empty on every address (UUPS: upgrades are
`onlyOwner` on the proxy, so the cold wallet is the only upgrade authority). MandateRegistry and ReceiptRegistry have no
owner. The cold wallet is not derived from any `.env` key (checked against all 13 keys) and has no code.

**Read-back:** `verify-deployment` 23/23 checks passed (code, proxy → implementation, implementation bytecode keccak,
owner == manifest, `getVersion()` 2.0.0, wiring MandateRegistry.identity / ReceiptRegistry.mandates /
ReputationRegistry.getIdentityRegistry, EIP-712 domains on 177, USDC.e domain). `freeze.ts check --onchain mainnet`:
**OK, 6/6 deployments match FROZEN.json** (`contracts-frozen-2026-11-30`).

## Source verification
Blockscout answered HTTP 429 ("Too many requests") from this IP after the first submission. Two `verify:testnet` runs
(the second stopped by hand after ~20 min of refused requests). Status read from the Blockscout API at the end of the session:

| Address | Blockscout |
|---|---|
| IdentityRegistry proxy `0xC4893c…2783` | ✅ verified (ERC1967Proxy) |
| IdentityRegistry implementation `0xB37f60…c009` | ✅ verified (IdentityRegistryUpgradeable) |
| ReputationRegistry proxy `0xC025cf…63b6` | ✅ verified (ERC1967Proxy) |
| ReputationRegistry implementation `0x7B9DF0…90E9` | ✅ verified (explorer refused the size, 413 → [Sourcify exact_match](https://repo.sourcify.dev/177/0x7B9DF0495dba4f3DCF2Bd4131366cbc97D3090E9), shown on Blockscout) |
| MandateRegistry `0x84120F…849f` | ❌ not yet (429) |
| ReceiptRegistry `0xeF5736…15D0` | ❌ not yet (429) |
| bootstrap implementations `0x80ec93…Bb02`, `0xAAc5ed…C8D4` | ❌ not yet (429) |

The runtime bytecode of every contract is proven equal to the frozen build by `freeze check --onchain mainnet` (6/6) and
`verify-deployment` (bytecode keccak == manifest), independent of the explorer. Finish with
`CHAINPE_NETWORK=mainnet npm run verify:testnet` once the rate limit lifts (no gas; idempotent). The manifest's
`verified` flags are still `false` because no run completed.

## Sellers (ERC-8004 agents, endpoints `https://sellers.chainpe.tech/<slug>`)

| Seller | agentId | agentWallet | Status |
|---|---|---|---|
| kr-market-data | 0 | `0xaC6f2b7bFaa9b117Ca315A9f95Bf75710441F4BA` | complete (register, setAgentURI, setAgentWallet) |
| translate-en-kr | 1 | `0x743e959Ce9489A1765E939dF48Bd6Cdba1A68cf6` | complete |
| sanctions-screen | 2 | (unset: still the deployer) | **partial**: registered; setAgentURI + setAgentWallet not sent |

sanctions-screen: the `setAgentURI` at nonce 19 was refused by the RPC five times (never mined, no HSK spent). Cause: the
sender reserves gas limit × 1000 gwei max fee ≈ 1.15 HSK up front (1.85 HSK after its fee bumps), the deployer had 0.663.
The real cost is ≈ 0.45 HSK (the other two: 0.464, 0.441). agentId 2 is recorded in the manifest so the next
`register:testnet` resumes on it (no duplicate). Skipped by the owner for now; resume = top up the deployer (~1.3 HSK),
then `CHAINPE_NETWORK=mainnet SELLER_BASE_URL=https://sellers.chainpe.tech npm run register:testnet`.
The endpoints are not served yet (VPS + DNS `sellers.chainpe.tech` are a later session); the agent cards only name them.

## Transactions and HSK per step (deployer `0xc0110E892fe14c9f71E5F5E3F3416c054f40eDB9`)

| Step | Tx | HSK |
|---|---|---|
| deploy IdentityRegistryUpgradeable bootstrap impl | [`0x4008c26ab6…`](https://hsk.blockscout.com/tx/0x4008c26ab60cf48c4f0cc079169dffd233a7849b0d3591f4c3cd62423d9d25b3) | 0.328514 |
| deploy IdentityRegistryUpgradeable proxy | [`0x92d92fb5d5…`](https://hsk.blockscout.com/tx/0x92d92fb5d5070f8518ced18a9f9c35ff13cf164955e613c68a123f151b41ba22) | 0.085179 |
| deploy IdentityRegistryUpgradeable impl | [`0x01689bcadc…`](https://hsk.blockscout.com/tx/0x01689bcadc20b9c500374e11520ba18a52db5ffba61027b8db6dce213ed25363) | 1.914351 |
| IdentityRegistryUpgradeable upgradeToAndCall | [`0xd49af646f7…`](https://hsk.blockscout.com/tx/0xd49af646f7ca84d20f35409c50c490db21dfca21f5e90cc0d9957238891c8310) | 0.070079 |
| deploy ReputationRegistryUpgradeable bootstrap impl | [`0x7e3b8428b1…`](https://hsk.blockscout.com/tx/0x7e3b8428b15aaffcdeb101246c9720321f700e4a5eabf9249c66aaf2ccdaba1e) | 0.328514 |
| deploy ReputationRegistryUpgradeable proxy | [`0xeba2d2415e…`](https://hsk.blockscout.com/tx/0xeba2d2415e565355b848eba20a55cef1067e22c84c2e874b040b8bcf30ed48be) | 0.095249 |
| deploy ReputationRegistryUpgradeable impl | [`0x64a7258c21…`](https://hsk.blockscout.com/tx/0x64a7258c218e4dffa4600151d93f63002b329d68ae438fd1060f60a7225cbe30) | 1.282873 |
| ReputationRegistryUpgradeable upgradeToAndCall | [`0x5ed5902190…`](https://hsk.blockscout.com/tx/0x5ed590219004fd718bf80a6af72b97fe1ae0bd17093ad1d91673efa47750a89e) | 0.023614 |
| deploy MandateRegistry | [`0x79a61d03f1…`](https://hsk.blockscout.com/tx/0x79a61d03f1b95f62e807b87d1324fcf517cc086a5b55f0f8110e93d7196a3fa5) | 1.266416 |
| deploy ReceiptRegistry | [`0xa51631865e…`](https://hsk.blockscout.com/tx/0xa51631865eeff8c84117d442c6f15ceeca7378a9deeca272cc9b48d1ffccd9af) | 0.729073 |
| IdentityRegistry transferOwnership | [`0x885681a638…`](https://hsk.blockscout.com/tx/0x885681a63811cb173431d6d3a847ccb97b9f35af9d75abc987639a12b1cc3dc4) | 0.016933 |
| ReputationRegistry transferOwnership | [`0xf5c931ef6b…`](https://hsk.blockscout.com/tx/0xf5c931ef6b0d88fe90e084634efa5699ddd91840b0b6edd4c3c3ea6a1578b128) | 0.016775 |
| kr-market-data register | [`0x54b51472f7…`](https://hsk.blockscout.com/tx/0x54b51472f7ded7218c30d8c514383b44006beb179559da21ee55577522fdc67f) | 0.064396 |
| kr-market-data setAgentURI | [`0x3ac776b907…`](https://hsk.blockscout.com/tx/0x3ac776b9070e7b42f7da0b9bf020858b9c2a62f4168be97838d5b8b14009db2e) | 0.463943 |
| kr-market-data setAgentWallet | [`0xbb0983da65…`](https://hsk.blockscout.com/tx/0xbb0983da6517690728439eead652467500ba85b1dab2ab86708dc2b311a8b731) | 0.025012 |
| translate-en-kr register | [`0x2128b6facb…`](https://hsk.blockscout.com/tx/0x2128b6facb46e38c3b222db973cd2d751b58bbfe15117b9de797315a465f32be) | 0.047296 |
| translate-en-kr setAgentURI | [`0x197b1138e2…`](https://hsk.blockscout.com/tx/0x197b1138e2fab3058c6a7f9df22e28e21da0deafe47aa842b4555dd0ff955dc6) | 0.441003 |
| translate-en-kr setAgentWallet | [`0x056bb60dff…`](https://hsk.blockscout.com/tx/0x056bb60dffd3ce1248299306fbcb3c6254df5919c450d695168fcaa57cb7e5ce) | 0.025018 |
| sanctions-screen register | [`0x6b579a9b77…`](https://hsk.blockscout.com/tx/0x6b579a9b771069c11f4dc853eecd3258d2e238ca6b04c1570a79c97f1a6239f8) | 0.047296 |

| Phase | HSK |
|---|---|
| Deploy (12 txs, incl. 2 ownership transfers) | 6.157568 |
| Sellers (7 txs) | 1.113963 |
| Ledger total | 7.271532 |
| Deployer balance change (7.94 → 0.663270) | 7.276730 |

The 0.0052 HSK between the ledger and the balance change is not attributed in the ledger (no other tx from the
deployer: nonce 19 = 19 mined txs).

Earlier the same day: mainnet smoke test (smoke key) 0.060057 HSK — [mainnet-smoke.md](./mainnet-smoke.md).

## Balances left on 177 (after this session)

| Role | Address | Funded | Left |
|---|---|---|---|
| smoke | `0x272f1E7d8D0e65062C72a1D61CaA2bd0B6eAf5C4` | 0.20 | 0.139883 |
| deployer | `0xc0110E892fe14c9f71E5F5E3F3416c054f40eDB9` | 7.94 | 0.663270 |
| Guardian HSK writer | `0xE488E269fb61eb7F465a9A3c508AE5063DDd2bDF` | 12.88 | 12.88 |
| principal | `0x476410BeD24520F0649530204E9B6f6B9c34bee0` | 2.18 | 2.18 |
| agent | `0x30CCd3EE7aAcd2723b0C9bd62Af05c5C12699dA1` | 0.77 | 0.77 |
| owner (cold) | `0x34557D84775E5bb74ce92450eBe8ac6E104506c6` | — | 0 |

**Budget note:** the lean sheet allowed 1.42 HSK for 3 sellers; the measured cost is ≈ 0.54 HSK each (≈ 1.6). The
outside seller (0.23) also comes from the deployer, so the deployer needs a top-up before both.
