# ChainPe — Know-Your-Agent settlement for HSP
**HSP moves the money. ChainPe proves it.** · Track: **Agent Payments & A2A Settlement (HSP)**

> **Scope:** Live on HSK mainnet: contracts, identities, mandates, reservations, receipts and attacks. Payments settle test USDC through HSP's QA network (Base Sepolia, Eth Sepolia). The direct HSK USDC rail is proven on testnet (33 receipts); on mainnet it is pending USDC.e.

## Try it (no wallet)
- **`/try`** — hire an agent yourself: https://chainpe.tech/app/#/try
- **`/proof`** — every mainnet payment, re-verified in your browser: https://chainpe.tech/app/#/proof
- **Direct HSK rail (testnet)**: https://chainpe.tech/testnet/#/proof
- **Demo video (3 min)**: TODO(Phase C): video URL
- **Repo**: https://github.com/SamyaDeb/ChainPeHSK

## The problem
AI agents can now pay. Nobody can yet answer four questions about an agent's payment: **Who allowed it? Did the seller
deserve it? What was delivered? Who is liable?** In September 2026 KakaoPay tested AI agents paying API and data sellers
in stablecoin, and Korea's Electronic Financial Transactions Act still assumes a human starts every payment. In Hong Kong,
HKMA's Project SAGE (Nov 2026) asks how to verify an agent's identity and delegated authority ("Know Your Agent"), and who
is liable. **The rails exist. The accountability doesn't.**

## What ChainPe does
Every payment an agent makes through HSP:
1. is **reserved on HSK mainnet** against a principal-signed **mandate** (budget, allowed ERC-8004 sellers, expiry,
   approval threshold);
2. is **co-signed only if that reservation exists**. The payer key is a 2-of-2 MPC key (DKLs23), so a compromised agent
   or Guardian cannot pay anyone else. This is **Prevention mode**, not just detection;
3. settles test USDC through **HSP's QA network** (all 8 MCP tools, `payment-safe`, `attribution_verified`, merchant
   `ChainPe`);
4. ends in a **receipt anchored on HSK mainnet** with the seller's signed delivery hash, and an **Accountability Card**
   with a liability line;
5. is **re-verified by anyone in the browser** in 5 steps from public RPCs, on `/proof`.

## What's unique
- **Prevention mode:** the co-signer refuses without an on-chain reservation ("no signature exists").
- **Payment-backed reputation:** ERC-8004 reviews count only when they cite a real payment (raw vs backed side by side).
- **Detection everywhere else:** a rogue alarm flags any payer transfer without a reservation within seconds.
- **Two-sided:** `npx chainpe init/register/start` turns any HTTP service into a paid seller; the **open registry** pays
  the gas for outside sellers.
- **Judges can try it:** `/try` — no wallet, a sandbox budget enforced on chain by its own mandate, captcha, the live
  timeline, then the Card.
- **Agents everywhere:** a **Claude Desktop MCP server** (4 tools, confirm + quote id); an **A2A v0.3.0** Agent Card +
  `message/send`; an **OKX Agentic Wallet** signer backend: OKX Agentic Wallet: real payment on mainnet (detection only), [Card](https://proof.chainpe.tech/#/proof/card/0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76),
  receipt `0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76`.

## Live on HSK mainnet (chain 177)
| Contract | Address |
|---|---|
| MandateRegistry | [`0x84120F91F829A8328ace664D0dB0a4093e21849f`](https://hsk.blockscout.com/address/0x84120F91F829A8328ace664D0dB0a4093e21849f) |
| ReceiptRegistry | [`0xeF5736be129C46d92E4d217B9e81Dc8F3E3515D0`](https://hsk.blockscout.com/address/0xeF5736be129C46d92E4d217B9e81Dc8F3E3515D0) |
| ERC-8004 IdentityRegistry | [`0xC4893c235699E8Eb071972fC21DEba81131c2783`](https://hsk.blockscout.com/address/0xC4893c235699E8Eb071972fC21DEba81131c2783) |
| ERC-8004 ReputationRegistry | [`0xC025cf92b31Dd7a313F269a4f711d6baE54663b6`](https://hsk.blockscout.com/address/0xC025cf92b31Dd7a313F269a4f711d6baE54663b6) |

All four source-verified on hsk.blockscout.com; runtime bytecode equals the frozen build (`contracts/FROZEN.json`). Both
ERC-8004 proxies are owned by a cold wallet; the Mandate and Receipt registries have no owner and no upgrade path. Seller
agents 0, 1 and 3 are registered and served at https://sellers.chainpe.tech.

## Live numbers (from the mainnet `/proof`, 2026-12-02)
- HSP payments, Base Sepolia: 7
- HSP payments, Eth Sepolia: 2 (one signed by the OKX Agentic Wallet, detection only)
- Receipts anchored on HSK mainnet: 9, each verified 5/5
- Attacks refused on mainnet: A1–A5, plus the rogue signer caught by the alarm
- Co-signer refusals: TODO(after Phase B)
- `/try` judge run, captcha → Card: TODO(after Phase B) s

Copied from the mainnet `/proof` counters only (`npm run landing:refresh -- --network mainnet` prints them). Never paste a
testnet or mock number here. Testnet, for reference (HSK 133): 33 anchored receipts — 10 direct HSK rail (1 disputed),
3 live HSP (Base Sepolia), 20 HSP mock (never counted).

## Honest scope
- **Live on HSK mainnet: contracts, identities, mandates, reservations, receipts and attacks. Payments settle test USDC through HSP's QA network (Base Sepolia, Eth Sepolia). The direct HSK USDC rail is proven on testnet (33 receipts); on mainnet it is pending USDC.e.**
- Of the 33 testnet receipts, 10 are the direct HSK rail; there is no USDC.e on HSK mainnet for this hackathon, so no
  mainnet direct-rail payment is claimed. Anything made through our local HSP mock is labelled "HSP mock" and never counted.
- **Signer (topology (b)):** the Guardian and the co-signer are separate services with separate key shares, both run by
  us: share A with the Guardian on a VPS, share B in a VM on the team's Mac, mTLS over Tailscale. Roadmap: a TEE or an
  independent operator.
- The MPC co-signer uses DKLs23 under Silence Laboratories' Non-Commercial licence: licensed for the hackathon; the
  production path is a commercial licence or an Apache-licensed threshold-ECDSA library.
- The operational role keys are hot keys with small balances; contract ownership sits with a cold wallet.
- AP2-aligned (EIP-712 profile), not SD-JWT-conformant. Reputation is payment-backed, not Sybil-proof. Disputes affect
  reputation; there is no escrow.
- **OKX:** a signer backend, detection only (OKX signs whatever the logged-in agent asks). **OKX Agentic Wallet: real payment on mainnet (detection only)**:
  [Card](https://proof.chainpe.tech/#/proof/card/0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76), receipt `0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76`.

## Built during the hackathon vs reused
Everything in this repo was written Nov 24 – Dec 2, 2026 as a new standalone project. Earlier ChainPe work (Avalanche and
Arbitrum x402 editions) was used only as a reference, copied and adapted (docs/REUSE-MAP.md):
- **Patterns adapted:** network/token config model, ERC-8004 registration-file loader, the seller reverse-proxy and CLI
  command shape, the buyer agent/planner structure, amount-weighted reputation scoring, receipt-verification reason codes,
  the UUPS deploy pattern, web UI primitives.
- **New for this hackathon:** the HSP MCP adapter + mock, the Guardian state machine and both rails, MandateRegistry +
  ReceiptRegistry (with disputes), ERC-8004 v2.0.0 refresh, the 2-of-2 MPC co-signer (Prevention mode), the ledger
  (reconciliation, rogue alarm, 5-step browser verification), `/proof`, `/try`, the attacks, the Accountability Card,
  the audit export, the open registry, the Claude Desktop MCP server, A2A, the OKX signer backend.

## Links
Repo https://github.com/SamyaDeb/ChainPeHSK (make it public before submitting) · `/proof` https://chainpe.tech/app/#/proof
· `/try` https://chainpe.tech/app/#/try · testnet direct rail https://chainpe.tech/testnet/#/proof · landing
https://chainpe.tech · demo video TODO(Phase C) · teaser TODO(Phase C, optional) · X TODO(owner)
