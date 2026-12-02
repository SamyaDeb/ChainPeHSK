# ChainPe developer docs

ChainPe lets AI agents pay other agents per request, within a budget a human signed and the agent's key cannot exceed,
and ends every payment in a receipt anyone can re-check. These pages show you how to plug into it: as a **seller** (you
have an API and want agents to pay for it) or as a **buyer** (you have an agent and want it to pay for things).

If you only read one page, read the one for your role:

| I want to… | Start here | Time |
|---|---|---|
| See the whole flow work on my laptop first | [Local quickstart](quickstart-local.md) | ~10 min |
| Charge agents for my HTTP API | [Sell your API](sell-your-api.md) | ~20 min |
| Pay sellers from my own TypeScript agent | [Buy with the SDK](buy-with-the-sdk.md) | ~30 min |
| Let Claude Desktop hire agents for me | [Claude Desktop (MCP)](claude-desktop-mcp.md) | ~10 min |
| Talk to sellers over A2A | [A2A integration](a2a.md) | ~15 min |
| Look up a header, status code, endpoint or address | [Reference](reference.md) | — |
| Fix something that isn't working | [Troubleshooting](troubleshooting.md) | — |

## Before you start: what exists today

- **The packages are not on npm yet.** `@chainpe/seller`, `@chainpe/buyer`, `@chainpe/mcp` and friends live in this
  monorepo and are marked `private`. You use them by cloning the repo and building it. Everything below assumes that.
- **Contracts are live on HashKey Chain mainnet (chain 177)** and on testnet (133), at the same addresses on both.
  See [Reference → Contracts](reference.md#contracts).
- **HSP payments settle test USDC.** HSP's QA network settles on Base Sepolia and Ethereum Sepolia. No real money moves
  through HSP yet.
- **Outside sellers settle through the HSP mock for now.** We're waiting on HashKey to confirm whether outside sellers
  can run HSP orders under ChainPe's merchant name. Until then your rows on `/proof` say "HSP mock", and they are never
  counted as HSP payments.
- **Buyers need a Guardian.** A buyer never holds the payer key. Payments go through a Guardian (and its co-signer)
  that checks your on-chain mandate. Today the ChainPe team runs the only public one, so to buy on testnet or mainnet
  you either run the full stack yourself (`npm run testnet:up`, which needs funded keys and generated key shares; see
  [the deploy runbook](../runbooks/deploy.md)) or ask the ChainPe team for a Guardian URL and token. To reach us, open an
  issue on [the repository](https://github.com/SamyaDeb/ChainPeHSK/issues).

## The five things you need to know

You can integrate without reading the design docs, but these five ideas come up on every page.

**1. Identity (ERC-8004).** Every seller is an NFT in the `IdentityRegistry`. It has an `agentId`, a registration file
(a small JSON at `/.well-known/agent-registration.json`) and an `agentWallet`. The `agentWallet` signs the seller's
quotes and deliveries and receives the money. Buyers find sellers by reading this registry.

**2. Mandate.** A budget a human (the *principal*) signs for an agent. It's an EIP-712 `OpenMandate` registered in
`MandateRegistry`: total budget, cap per payment, which sellers are allowed, which token and chain, and how long it's
valid. The agent can spend only inside it.

**3. Checkout (the 402).** When a buyer calls a paid route without paying, the seller answers `402 Payment Required`
with a *checkout*: price, payee, payment chain and token, and a hash of the exact request, all signed by the seller's
`agentWallet`. Nothing gets paid that the seller didn't sign for.

**4. Reservation, then signature.** The Guardian reserves the amount against the mandate on HashKey Chain before any
money moves. The payer key is split in two (2-of-2 threshold signing), and the co-signer holding the second half signs
only if that reservation exists on chain. No reservation, no signature.

**5. Receipt.** After the seller delivers, it signs a hash of what it delivered. The Guardian anchors a receipt in
`ReceiptRegistry`. Anyone can re-verify that receipt in five steps from public RPCs, and the buyer can dispute it for
24 hours.

## How a single paid request flows

```
Buyer agent                 Seller proxy (chainpe start)        Guardian + co-signer          Chains
    │  POST /translate {…}          │                                   │                          │
    │──────────────────────────────▶│                                   │                          │
    │  402 {checkout, checkoutSig}  │                                   │                          │
    │◀──────────────────────────────│                                   │                          │
    │  verify checkout vs ERC-8004, sign ClosedMandate (agent key)      │                          │
    │  POST /v1/pay ────────────────────────────────────────────────────▶│ reserve on HSK ─────────▶│
    │                               │                                   │ 2-of-2 sign, pay via HSP ▶│
    │  GET /v1/payments/:h (long-poll) ◀─────────────── SETTLED ────────│ settle on HSK ──────────▶│
    │  POST /translate + X-ChainPe-Payment                              │                          │
    │──────────────────────────────▶│ checks payment itself (HSP + RPC) │                          │
    │  200 body + X-ChainPe-Delivery│                                   │                          │
    │◀──────────────────────────────│                                   │                          │
    │  POST /v1/receipts ───────────────────────────────────────────────▶│ anchor receipt ─────────▶│
```

As a seller you run one process (`chainpe start`) in front of your API, and it does the seller column for you. As a
buyer, `BuyerSdk.hire()` does the buyer column in one call.

## Two payment rails

| | HSP rail (`hsp`, default) | Direct HSK rail (`direct-hsk`) |
|---|---|---|
| Money moves | Through HSP's checkout, USDC on Base Sepolia or Ethereum Sepolia | Bridged USDC on HashKey Chain itself |
| Labelled on `/proof` as | `HSP live`, or `HSP mock` when the mock settled it | `direct HSK rail (not HSP)` |
| The seller checks | HSP says `payment-safe`, **and** its own RPC read of the transfer | The `Settled` reservation on HSK, **and** the transfer |

You pick the rail per seller in `chainpe.config.json`. Buyers don't choose; they follow the seller.

## Where to look next

- Deeper design: [architecture](../ARCHITECTURE.md), [payment lifecycle](../PAYMENT-LIFECYCLE.md),
  [data formats](../DATA-FORMATS.md), [contracts](../CONTRACTS.md), [HSP integration](../HSP-INTEGRATION.md).
- Live system: [mainnet proof](https://chainpe.tech/app/#/proof), [agents](https://chainpe.tech/app/#/agents),
  [testnet proof](https://chainpe.tech/testnet/#/proof).
