# References and Evidence

## Saved locally (`docs/reference/`)

| Path | What |
|---|---|
| `hsp-official-docs/doc_*.md` | HSP official docs (from `github.com/hashkey-merchant/hashkey-merchant.github.io`, docs/en): overview, onboarding (networks/tokens), authentication, cart-mandate, API reference, webhooks, appendix/changelog |
| `hsp-mcp-live-fixtures/tools-list.json` | Live `tools/list` from `mcp-qa.hashkeymerchant.com` — exact schemas and instructions of the 8 tools (recorded 2026-11-01 by `0xultravioleta/agentsettle-hsk`) |
| `hsp-mcp-live-fixtures/get-chain-config.json` | Live `get_chain_config` (networks + tokens) |
| `hsp-mcp-live-fixtures/initialize.json` | Live MCP `initialize` reply |
| `field-notes/hsk-meter_HSP_STATUS.md` | `swiftbotlabs/hsk-meter` — 14 real HSP QA payments; timings, error codes, `query_payment` expiry, `attribution_verified` behaviour, gas per network |
| `field-notes/charter_HSP-AGENTIC-PAYMENT.md` | `Caerlower/charter` HSP notes (pay_to ≠ payer, allowlist experience) |
| `field-notes/dorahacks-agentic-payment-guide.txt` | Rendered text of the DoraHacks "Agentic Payment Guide" tab |

## Hackathon (official)

- Detail / tracks / Q&A / guide / faucet: https://dorahacks.io/hackathon/hskchainseoul/detail (tabs `/tracks`, `/q&a`, `/agentic-payment-guide`, `/testnet-faucet-&-tokens`)
- BUIDL API used for research: `https://dorahacks.io/api/v1/hub/hackathons/2485`
- India-edition HSP QA allowlist form (HashKey's own Google Form, from the India announcements): https://docs.google.com/forms/d/e/1FAIpQLScPgTst1_F8mBFrIo1M3tuXkkVODpVyrfc3i-KsXovHFt7Vcg/viewform
- Support: Telegram group https://t.me/+o8jNDBE_cf44NWFl · @w3frances / dingyunpeng@hashkey.com (tech, Q10) · @ohalex (docs, Q9) · hashfans.io
- Dev one-pager: https://hashfans.io/dev-onepager
- India winners: https://dorahacks.io/hackathon/hskchainindia/winner

## HSP

- Docs: https://hashkey-merchant.github.io/#/ · source: https://github.com/hashkey-merchant/hashkey-merchant.github.io
- SDKs (merchant-side, not on npm/PyPI): https://github.com/hashkey-merchant/sdks (`golang/types/ap2.go` = AP2 v0.1 types)

## HSK Chain

- Docs: https://docs.hashkeychain.net (Token Contracts, KYC, Faucet, Contract Addresses)
- RPC mainnet `https://mainnet.hsk.xyz` (177) · testnet `https://testnet.hsk.xyz` (133) · explorer https://hsk.blockscout.com · faucet https://faucet.hsk.xyz · bridge https://bridge.hashkeychain.net · Safe UI https://multisig.hashkeychain.net
- Mainnet USDC (`"Bridged USDC"`, v2, EIP-3009) `0x054ed45810DbBAb8B27668922D110669c9D88D0a`; USDT (Permit2) `0xf1b50ed67a9e2cc94ad3c477779e2d4cbfff9029`
- KYC SBT (provider-published, **not** HashKey-official; unverified source; 1 holder): mainnet `0x0f362c05fb3Fadca687648F412abE2A6d6450D70`, testnet `0xA45f42F09A7Ae50e556467cf65cF3Cf45711114E`
- OP-Stack predeploys: EAS `0x4200000000000000000000000000000000000021`, SchemaRegistry `…0020`; Permit2 `0x000000000022D473030F116dDEE9F6B43aC78BA3`; EntryPoint v0.7 `0x0000000071727De22E5E9d8BAf0edAc6f37da032`; Multicall3 `0xcA11bde05977b3631167028862bE2a173976CA11`

## Standards

- AP2 v0.2: https://ap2-protocol.org/specification/ · https://github.com/google-agentic-commerce/AP2 (docs/ap2, code/sdk/python)
- ERC-8004: https://eips.ethereum.org/EIPS/eip-8004 · https://github.com/erc-8004/erc-8004-contracts
- EIP-3009 / FiatToken v2: https://github.com/circlefin/stablecoin-evm
- HKMA Project SAGE press release (2026-11-02): https://www.hkma.gov.hk/eng/news-and-media/press-releases/2026/11/20261102-4/

## OKX Agentic Wallet (P1)

- Install: `npx -y @okxweb3/onchainos-installer install` · docs https://web3.okx.com/onchainos/dev-docs/wallet/install-your-agentic-wallet · supported networks https://web3.okx.com/onchainos/dev-docs/wallet/supported-networks (Sepolia ✓; Base Sepolia / HSK ✗) · skills https://github.com/okx/onchainos-skills
- EIP-712: `onchainos wallet sign-message --chain <chain> --from <addr> --message <typed-data JSON> --type eip712`; headless login via `OKX_API_KEY`, `OKX_SECRET_KEY`, `OKX_PASSPHRASE` [T]

## Competitors (for positioning)

- All Agent ID (India 1st): https://github.com/slucifersz/allagentid
- InvoiceGuard (India 3rd): https://github.com/kinnuworks/catch-fake-invoices
- PawProof (India 2nd): https://github.com/903778821/PawProof
- Seoul: Leash https://github.com/Tharun2075/leash · Nundina https://github.com/rohan911438/Nundina · MandateRail https://github.com/cocvn157/mandaterail-hsp
- HSK Meter (live payments reference): https://github.com/swiftbotlabs/hsk-meter

## Research added Nov 24 (v2 plan; see WINNING-PLAN.md)

Hackathon / judging
- Seoul rules, Q&A (Q12, Q13, Q14, Q17, Q18, Q23, Q25, Q26, Q27), prizes (6k/track: 3k/2k/1k), "in-person priority", mainnet for demo selection + prize claim: https://dorahacks.io/hackathon/hskchainseoul/detail · raw API snapshot saved at `docs/reference/dorahacks/dh_api_clean.json`
- India winners: https://dorahacks.io/hackathon/hskchainindia/winner — All Agent ID https://dorahacks.io/buidl/50690 · PawProof https://dorahacks.io/buidl/50693 · InvoiceGuard https://dorahacks.io/buidl/50874 · Nalvis-HSK https://dorahacks.io/buidl/50858 · Avow https://dorahacks.io/buidl/50650
- HK Horizon (judges named): https://dorahacks.io/hackathon/2045 · https://luma.com/kihbbyra · Japan: https://dorahacks.io/hackathon/hskchainjapan

Seoul competitors (Nov 24)
- Leash https://github.com/Tharun2075/leash · CareMandate https://github.com/swiftbotlabs/caremandate · Nundina https://github.com/rohan911438/Nundina · MandateRail https://github.com/cocvn157/mandaterail-hsp · MandateSettle https://github.com/phee24/mandatesettle · Proof-Gated Payee https://github.com/rezimx-btc/hsk-proof-gated-payee · Concord https://github.com/Eshan276/concord-a2a · Proviso https://github.com/RaYYeR220/proviso

Market / standards
- ERC-8004 Sybil study (59–91% Sybil reviewers): https://arxiv.org/abs/2606.26028
- ERC-8183 Agentic Commerce (job escrow): https://eips.ethereum.org/EIPS/eip-8183
- AP2 → FIDO Alliance: https://blog.google/products-and-platforms/platforms/google-pay/agent-payments-protocol-fido-alliance/
- Mastercard Verifiable Intent: https://www.mastercard.com/global/en/news-and-trends/stories/2026/verifiable-intent.html
- Mastercard Korea first live agentic transactions: https://www.mastercard.com/news/ap/en/newsroom/press-releases/en/2026/mastercard-completes-korea-s-first-live-agentic-transactions-unlocking-trusted-ai-powered-commerce/
- x402 real volume skepticism: https://forkast.news/the-x402-foundation-activated-a-27-year-old-internet-code-200-million-transactions-later-the-real-volume-is-still-tiny/
- Forrester on consumer delegation: https://www.forrester.com/blogs/consumers-arent-ready-to-delegate-payments-to-ai-agents/

Korea
- KakaoPay stablecoin agent purchase/sale PoC: https://www.digitaltoday.co.kr/en/view/103446/kakaopay-tests-ai-agent-purchase-sale-settlement-using-stablecoins
- KFTC agent payment rail: https://dev.to/tomwangcn/kftc-builds-koreas-ai-agent-payment-rail-2o9g [T]
- Digital Asset Basic Act status (not passed): https://theblock.co/news/regulation/2026-10-22-south-koreas-crypto-bill-nears-completion-421880

Prevention mode
- DKLs23 WASM (Silence Laboratories): https://npmjs.com/package/@silencelaboratories/dkls-wasm-ll-node · https://github.com/silence-laboratories/dkls23
- Lit Protocol (fallback): https://developer.litprotocol.com/ · https://spark.litprotocol.com/v1-live/
