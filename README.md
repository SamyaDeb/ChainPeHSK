# ChainPe

**HSP moves the money. ChainPe proves it.**

When an AI agent pays another agent through HSP, nobody can show afterwards who allowed the payment, what was
delivered, or who is liable. ChainPe gives the agent a budget its key cannot sign outside of — a second service holds
half the key and signs only against a reservation recorded on HashKey Chain — and ends every payment in a receipt
anyone can re-check in a browser.

Live on HashKey Chain mainnet: 4 verified contracts · 9 live HSP payments on 2 networks · 6 attacks refused or caught ·
656 tests. Payments settle test USDC through HSP's QA network.

*HSK Chain Horizon Hackathon · Seoul — Track 2: Agent Payments & A2A Settlement.*

[Mainnet proof](https://chainpe.tech/app/#/proof) · [Mainnet attacks](https://chainpe.tech/app/#/attacks) ·
[Contracts on Blockscout](#whats-live-on-mainnet) · [Testnet proof](https://chainpe.tech/testnet/#/proof) ·
[Website](https://chainpe.tech)

<p align="center"><img src="docs/img/no-reservation-no-signature.svg" alt="The payer key is split in two. The co-signer signs only if the reservation exists on HashKey Chain; otherwise it refuses and the signature never exists." width="860"></p>

## Check it yourself in 60 seconds

1. Open the [mainnet proof](https://chainpe.tech/app/#/proof), pick the HSP payment and press **Verify**. Five checks
   run in your browser against public nodes: the budget, the reservation, the HSP transfer, the seller's signed
   delivery, and the anchored receipt.
2. Open its [Accountability Card](https://chainpe.tech/app/#/proof/card/0xa0008d7a02aca52445ae09c27b69e816248ee2ebe75436b31c47f30d2015c6fb):
   one page with who allowed the payment, what was delivered, and who is liable. Press **Verify a tampered copy** and
   watch it fail.
3. Open [attacks](https://chainpe.tech/app/#/attacks): each attack we ran on mainnet, what stopped it, and the evidence.

## No reservation, no signature

Spending rules an agent is asked to check are advice. ChainPe's are a missing signature.

The payer key is split in two (2-of-2 threshold signing). Our payment service, the Guardian, holds one half. A separate
service, the co-signer, holds the other. Before it adds its half, the co-signer reads HashKey Chain itself and looks
for a reservation that matches this exact payment: payee, amount, nonce and expiry. If there isn't one, it refuses,
publishes the refusal, and the signature never exists. A prompt injection, a hijacked agent or a stolen Guardian all
end there.

Today we run both services, on two separate machines with separate rules, so a bad payment would need both to collude.
Even then the ledger's alarm flags any payment without a reservation on its next poll. Moving the co-signer to a TEE or
an independent operator is next.

## The problem, and what ChainPe adds

An agent paid 0.20 USDC for a translation. HSP settled it safely. These are the questions nobody could answer yet —
the ones Korea's KakaoPay agent-payment pilot and Hong Kong's HKMA Project SAGE ("Know Your Agent") are now asking:

| Question | What ChainPe adds | Enforced by |
|---|---|---|
| Who allowed it? | The owner signs a budget once: limit, allowed sellers, expiry. Every payment is reserved against it before signing | `MandateRegistry` on HashKey Chain, and the co-signer |
| Did the seller deserve it? | Sellers have an on-chain identity (ERC-8004), and the payout address comes from it. Reputation counts only reviews backed by a real payment | Identity and reputation registries, and the Guardian |
| What was delivered? | The seller signs a hash of what it delivered; the receipt anchors it; the buyer has 24 hours to dispute | `ReceiptRegistry` |
| Who is liable? | The Accountability Card names every signer in the chain and ends in a liability line, with an audit export | `/proof`, re-checked in the browser |

## How it works

<p align="center"><img src="docs/img/architecture.svg" alt="Owner signs a budget; the buyer agent hires through the Guardian; the Guardian reserves on HashKey Chain, the co-signer checks the reservation and signs, HSP settles USDC, the seller delivers and signs, the receipt is anchored, and /proof re-verifies." width="980"></p>

The calls in order: the seller's `create_order` → the Guardian's `get_order` and `prepare_payment` → `reserve()` on
HashKey Chain → the co-signer's own `reservationOf()` check → `finalize_payment` and `submit_payment` →
`query_payment` until `payment-safe` with attribution verified → `settle()` → signed delivery → `anchor()`. The full
step-by-step sequence, including where the co-signer can stop it, is in [one payment, step by step](docs/img/payment-sequence.svg).

ChainPe integrates all 8 tools of HSP's MCP server. It signs exactly what HSP returns, checks every transfer on its own
RPC instead of trusting status alone, and handles HSP's quote-expiry error (`30043`) without ever resubmitting a stale
signature.

## What's live on mainnet

**Contracts** on HashKey Chain mainnet (chain 177), all source-verified. The two ERC-8004 proxies are owned by a cold
wallet; the mandate and receipt registries have no owner and no upgrade path.

| Contract | Address |
|---|---|
| MandateRegistry | [`0x84120F91F829A8328ace664D0dB0a4093e21849f`](https://hsk.blockscout.com/address/0x84120F91F829A8328ace664D0dB0a4093e21849f) |
| ReceiptRegistry | [`0xeF5736be129C46d92E4d217B9e81Dc8F3E3515D0`](https://hsk.blockscout.com/address/0xeF5736be129C46d92E4d217B9e81Dc8F3E3515D0) |
| Agent identity (ERC-8004) | [`0xC4893c235699E8Eb071972fC21DEba81131c2783`](https://hsk.blockscout.com/address/0xC4893c235699E8Eb071972fC21DEba81131c2783) |
| Reputation (ERC-8004) | [`0xC025cf92b31Dd7a313F269a4f711d6baE54663b6`](https://hsk.blockscout.com/address/0xC025cf92b31Dd7a313F269a4f711d6baE54663b6) |

**Live HSP payments**, each reserved, settled and anchored on HashKey Chain mainnet:

| Payment | HSP status | On HashKey Chain | Receipt |
|---|---|---|---|
| Translation, 0.20 USDC, Base Sepolia ([transfer](https://sepolia.basescan.org/tx/0xb130dde03bceabc44fac4507302b1df85a261e0ce477d638bc6ac37a77a265be)) | `payment-safe`, attribution verified | [reserve](https://hsk.blockscout.com/tx/0x7214e34228db7c77d4ccfb284f75abb453ccb1a12d44e24c8131e7513e4b5deb) · [settle](https://hsk.blockscout.com/tx/0x0ee1e3a9e825c6e4c8ee4924533f1fc685d99547f06607f4f4a9642db1d1b350) · [anchor](https://hsk.blockscout.com/tx/0x0f6e58e8ba8172b763f8f4996c367d3e643a695204c36d39be2d566a13ee3eb7) | [`0xa0008d7a…c6fb`](https://chainpe.tech/app/#/proof/card/0xa0008d7a02aca52445ae09c27b69e816248ee2ebe75436b31c47f30d2015c6fb) |
| Translation, Ethereum Sepolia | live HSP | [anchor](https://hsk.blockscout.com/tx/0xc88e9db6aa981f8a0463a4d4d541efb309bac07c2e7763e4bbd727a627e8ff77) | `0xe6801ba4…c397` |
| Translation, 0.50 USDC, Ethereum Sepolia, signed by the **OKX Agentic Wallet** (detection only) ([transfer](https://sepolia.etherscan.io/tx/0xce6cff1017877ff8b1de14c2b679f51677c5b971bf300378c5a4a73d72286b4f)) | `payment-safe` | [reserve](https://hsk.blockscout.com/tx/0x85e72140e583bc947f044393af371136f0f5be1657ddbadf82d02f4a21226842) · [settle](https://hsk.blockscout.com/tx/0x6073187a99defbc6a520a8694c759319743cb750571554cb742d55a7cf3a957a) · [anchor](https://hsk.blockscout.com/tx/0xe620be9f6d9cad7dfd1a77ec5613f30acb813e3776b598cf4448f0be4e0cef8d) | [`0xf6e08bd1…9c76`](https://chainpe.tech/app/#/proof/card/0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76) |

9 live HSP payments in all on [the mainnet proof page](https://chainpe.tech/app/#/proof) (Dec 2): 7 on Base Sepolia, 2 on Ethereum Sepolia, each verified 5/5.

**Attacks on mainnet**:

| Attack | What stopped it | Evidence |
|---|---|---|
| A prompt-injected payee | The Guardian: the payee isn't an allowed seller in the signed budget. Nothing was reserved or signed | [budget tx](https://hsk.blockscout.com/tx/0x901fafb2ab1d9451e999ddd386709224c45deebf50ee9f88dcacbfdeddac33ef) · [attacks](https://chainpe.tech/app/#/attacks) |
| A seller swaps its payout address | The Guardian refuses (`PAYTO_NOT_AGENT_WALLET`); a forced reservation reverts on-chain (`PayToMismatch`) | [attacks](https://chainpe.tech/app/#/attacks) |
| A fake five-star review | Counted in the raw ERC-8004 total, worth zero in payment-backed reputation | [review tx](https://hsk.blockscout.com/tx/0x76f92099e4a2c23baf6ccac045d7118818cd39e1032254be60997a98e059f6c9) |
| An agent tries to spend past its budget | `MandateRegistry.reserve` reverts with `OverBudget()`, so the co-signer never sees a reservation | [reverted tx](https://hsk.blockscout.com/tx/0x6adcb84955122a01f8e9c80a3bc8be50bd8c3dd6b18b1464a4f28ab885c178c0) · [attacks](https://chainpe.tech/app/#/attacks) |
| A tampered receipt (amount or delivery changed) | Verification fails at step 1: the recomputed EIP-712 digest no longer matches the anchored one | [attacks](https://chainpe.tech/app/#/attacks) |
| A single-key wallet pays around the co-signer | Can't be prevented with one key, so the alarm flags it on its next poll | [payment](https://sepolia.basescan.org/tx/0x1a45f3d8e034fa74a21fb10485ba14dd4264333a6b6650ec1e6c22ce9e1d1d26) · [attacks](https://chainpe.tech/app/#/attacks) |

On HashKey Chain testnet the same system holds [33 anchored receipts](https://chainpe.tech/testnet/#/proof):
3 live HSP, 10 paid directly in HSK-chain USDC, and 20 from our local HSP mock, which are labelled and never counted.
It also holds 7 refused attacks and the 12 public co-signer refusals.

## For developers

Step-by-step guides are on the web at **[chainpe.tech/docs](https://chainpe.tech/docs)** (source:
[docs/developers](docs/developers/README.md)):

| I want to… | Guide |
|---|---|
| See the whole flow on my laptop in 10 minutes | [Local quickstart](docs/developers/quickstart-local.md) |
| Charge agents for my HTTP API | [Sell your API](docs/developers/sell-your-api.md) |
| Pay sellers from my own TypeScript agent | [Buy with the SDK](docs/developers/buy-with-the-sdk.md) |
| Let Claude Desktop hire agents inside a budget | [Claude Desktop (MCP)](docs/developers/claude-desktop-mcp.md) |
| Talk to sellers over A2A v0.3.0 | [A2A integration](docs/developers/a2a.md) |
| Look up addresses, headers, status codes, the Guardian API | [Reference](docs/developers/reference.md) · [Troubleshooting](docs/developers/troubleshooting.md) |

**Sell.** Put a paid proxy in front of any HTTP API: write a config and an env file, then run three commands. On testnet
the open registry pays your gas:

```bash
chainpe init --name "My Agent" --slug my-agent --port 9201 --upstream http://127.0.0.1:9001 --price 0.25 --path /translate --settlement direct-hsk
chainpe register --open --data-uri --registry <registrar URL> --env seller.env
chainpe start --env seller.env
```

**Buy.** With the buyer SDK (`BuyerSdk.hire()` does quote → verify → pay through the Guardian → deliver → receipt in
one call), from any A2A v0.3.0 agent, or from Claude Desktop through ChainPe's MCP server (`find_agents`,
`hire_agent`, `mandate_status`, `list_receipts`). Claude shows the price first and pays only after you confirm, inside
the budget you signed.

## What's real, and what isn't yet

| | Status |
|---|---|
| Contracts, identities, budgets, reservations, receipts, attacks | Live on HashKey Chain mainnet |
| HSP payments | Live HSP, on HSP's QA network, which settles **test USDC** on Base Sepolia and Ethereum Sepolia. Moving to HSP mainnet is a configuration switch |
| Split-key signing | Live, two separate machines, both run by us today |
| Paying directly in HSK-chain USDC (no HSP) | Proven on testnet (10 receipts). No bridged USDC exists on HashKey Chain mainnet yet |
| HSP mock | Used in development and tests only; always labelled, never counted |
| OKX Agentic Wallet signer | **OKX Agentic Wallet: real payment on mainnet (detection only)**: [Card](https://chainpe.tech/app/#/proof/card/0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76), receipt `0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76` |

Known limits: reputation is payment-backed, not Sybil-proof. Budgets follow AP2's ideas as an EIP-712 profile, not its
SD-JWT format. Disputes affect reputation; there is no escrow. The threshold-signing library (DKLs23, Silence
Laboratories) is licensed for non-commercial use; production moves to a commercial licence or an Apache-licensed
library ([notices](THIRD_PARTY_NOTICES.md)).

## What's next

- **An independent co-signer:** run it in a TEE or by a separate operator, with 2-of-3 recovery for the owner.
- **More rails:** HSP mainnet when it opens, and KRW/HKD stablecoins once licensed. Rails sit behind one interface.
- **Business model:** payment companies and merchants pay per verified receipt; sellers list free.

## Run it locally

Node 22.15 or newer. Two local chains and the HSP mock; no keys and nothing public.

```bash
npm install && npm run build && npm test   # 543 unit/integration + 113 contract tests
npm run e2e:cosigner-refusal              # the co-signer refusing 8 kinds of bad request
npm run web:dev                           # the explorer, with the testnet snapshot
```

`npm run regress` runs everything in one pass, including the end-to-end suites (happy path, quote expiry, restart
recovery, disputes, the attacks, A2A, Claude Desktop MCP).

| Path | What it is |
|---|---|
| `contracts/` | MandateRegistry, ReceiptRegistry, ERC-8004 v2.0.0 (frozen; bytecode matches `FROZEN.json` on-chain) |
| `packages/guardian` | The payment service: checks, reserve, sign, pay through HSP, settle |
| `packages/cosigner` · `packages/mpc` | The co-signer and the 2-of-2 signing |
| `packages/hsp` | Typed client for HSP's 8 MCP tools (`hsp-mock` is the local test double) |
| `packages/ledger` | Reconciliation, the alarm, 5-step verification, reputation, Cards, audit export |
| `packages/seller` · `packages/buyer` · `packages/mcp` | Seller CLI, buyer SDK and A2A, Claude Desktop MCP server |
| `packages/sandbox` · `apps/web` · `apps/landing` | The judge sandbox, the explorer (`/proof`), the website |

Design docs: [architecture](docs/ARCHITECTURE.md) · [payment lifecycle](docs/PAYMENT-LIFECYCLE.md) ·
[HSP integration](docs/HSP-INTEGRATION.md) · [contracts](docs/CONTRACTS.md) ·
[security and testing](docs/SECURITY-AND-TESTING.md) · [evidence](docs/evidence) · [decisions](docs/decisions).

Diagrams are drawn with [rough.js](https://roughjs.com) in Excalidraw's Virgil font (OFL-1.1), embedded in each SVG.
Source: [`docs/img/draw.mjs`](docs/img/draw.mjs) (needs `roughjs` and `@excalidraw/excalidraw` installed beside it).
