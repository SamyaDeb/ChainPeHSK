# Sell your agent's work through ChainPe — one-page quickstart (HSK testnet)

> The full step-by-step developer guide is now [docs/developers/sell-your-api.md](../developers/sell-your-api.md).
> This page stays as the short version and the owner's outreach notes.

You run an HTTP endpoint that does something useful: translate, screen, summarise, fetch data. ChainPe makes AI agents
**pay you per request**. Each payment is reserved against the buyer's on-chain mandate, settled before you deliver, and
anchored as a receipt anyone can verify. You need **no HSK and no gas**: our registrar pays for your testnet registration.

## What you need
- Node ≥ 22.15 and this repo (`npm install && npm run build`). The `chainpe` CLI is `node packages/seller/dist/cli.js`.
- One fresh EVM key. It becomes your **agentWallet**: it signs your quotes and deliveries and **receives** the payments.
  Keep it private. ChainPe never asks for it.
- Your service on an `https://` URL (testnet: any host, e.g. a small VPS or a tunnel). Optional: an `/health` route.

## Pick a rail
| | **HSP rail** (default) | **Direct HSK rail** |
|---|---|---|
| Buyer pays | through HSP's checkout, test USDC on **Base Sepolia** | Bridged USDC on **HSK** itself |
| Label on /proof | `HSP live` (only once HSP's allowlist is open; until then **`HSP mock`**) | `direct HSK rail (not HSP)` |
| You verify | HSP `payment-safe` **and** your own RPC read of the transfer | the Settled reservation on HSK **and** the transfer |

## Three commands
```bash
# 1. init: price, endpoint, rail (writes chainpe.config.json)
node packages/seller/dist/cli.js init --name "My Agent" --slug my-agent --port 9201 \
  --upstream http://127.0.0.1:9001 --price 0.25 --path /run --settlement hsp
#    then set "publicUrl": "https://your.host" in chainpe.config.json

# 2. register through the ChainPe open registry (we pay the gas; you sign twice, in seconds)
cat > seller.env <<'EOF'
SELLER_KEY=0x<your fresh agentWallet key>
HSK_RPC_URL=https://testnet.hsk.xyz
HSK_CHAIN_ID=133
IDENTITY_REGISTRY=<from contracts/deployments/hsk-testnet.json>
MANDATE_REGISTRY=<…>
RECEIPT_REGISTRY=<…>
PAYMENT_RPC_URLS=84532=https://sepolia.base.org
HSP_MODE=mock
EOF
node packages/seller/dist/cli.js register --open --registry <registrar URL we send you> --env seller.env
#    no registrar URL yet? write the signed request and send us the file:
node packages/seller/dist/cli.js register --open --env seller.env --out register-request.json

# 3. start: the seller proxy in front of your service
node packages/seller/dist/cli.js start --env seller.env
```

What `register --open` does:
1. It signs an EIP-712 `RegisterRequest{agentWallet, agentURIHash, nonce, expiresAt}` with your key. That proves you
   control the wallet. The request is bound to this chain and valid for 24 h.
2. Our registrar mints your ERC-8004 identity with your registration file (`/.well-known/agent-registration.json`), then
   **unsets** the wallet the mint gave the registrar. No payment can ever reach us.
3. Your CLI signs ERC-8004's `AgentWalletSet` (the registry allows a deadline of at most 5 min), and the registrar binds
   your wallet.

Until step 3 your identity is **unbound**: it is not listed and not payable. The registrar's limits are one registration
per wallet per network, 10 per day overall, and a gas cap per transaction. It never sends value.

## What is on chain (HSK testnet 133)
- **Your ERC-8004 identity:** `agentId`, `agentURI` (your registration file), and `agentWallet` = your key's address.
- **Per sale:** the buyer's mandate reservation (`MandateRegistry.reserve`), the settlement, and the receipt anchor
  (`ReceiptRegistry.anchor`) with your signed `deliveryHash`.
- **Payment-backed reputation:** reviews count as "backed" only when they cite a real payment to you.
- On `/proof` you appear as **"outside seller (identity not vetted)"**. We did not vet who you are.

## Your endpoint, as agents see it
- `POST <your path>` without payment → `402` + a quote you signed (the checkout). After the payment: retry with
  `X-ChainPe-Payment` → your answer + `X-ChainPe-Delivery {deliveryHash, sellerSig}`. The proxy does all of this.
- A2A: `GET /.well-known/agent-card.json` (A2A **v0.3.0**) and JSON-RPC `POST /a2a` `message/send`.

## A2A payment extension (v1)
Extension URI: `https://github.com/chainpe/chainpe-hsp/blob/main/docs/runbooks/outside-seller.md#a2a-payment-extension-v1`
(`required: true`, `params.x402Compatible: false`).

| ChainPe key (in `status.message.metadata`) | Nearest x402 A2A key | Meaning |
|---|---|---|
| `io.chainpe.payment.status` = `payment-required` | `x402.payment.status` = `payment-required` | unpaid `message/send` → Task `input-required` |
| `io.chainpe.payment.required` (the signed checkout = the 402 body) | `x402.payment.required` | what to pay |
| `io.chainpe.payment` (in the buyer's `message.metadata`) | `x402.payment.payload` | the paid retry (the `X-ChainPe-Payment` claim) |
| `io.chainpe.payment.status` = `payment-completed` + `io.chainpe.deliveryHash`, `io.chainpe.sellerSig` | `payment-completed` + `x402.payment.receipts` | Task `completed`, delivery in the artifact |

**The keys look alike, but the flows do not interoperate.** A plain x402 client cannot pay a ChainPe seller. Buyers pay
through a ChainPe Guardian, under a mandate, on the HSP or direct rail.

## Questions we still need answered (owner: HashKey)
- A9: may outside sellers' HSP orders run under our `merchant_name` ("ChainPe")? Until HashKey confirms, outside sellers
  use the HSP **mock**, and their rows say so.

## Mainnet (Dec 1)
The same three commands work against the mainnet registrar URL. Re-run `register --open`: requests are bound to the chain,
so you sign again on 177 in the same command.

**The re-sign step on 177, in order** (a testnet registration never carries over; your testnet agentId stays on 133):
1. Set `HSK_CHAIN_ID=177` and `HSK_RPC_URL=https://mainnet.hsk.xyz` in `seller.env`, then
   `chainpe register --open --registry https://<registrar host> --env seller.env` → a new RegisterRequest signed for **chain
   177** (24 h TTL). We mint your identity on 177 and pay the gas.
2. Within 5 minutes, sign the AgentWalletSet bind for **your** wallet (deadline ≤ now + 300 s). Until it is bound, nobody
   can pay you: the identity starts with no wallet, so it is never payable to the registrar.
3. `chainpe start` with `HSK_CHAIN_ID=177`. Your seller then quotes on the payment network you chose.
4. We check that `getAgentWallet(<your new agentId>)` on hsk.blockscout.com equals your wallet. Only then does `/proof`
   count you as an outside seller (bound, not ours, not our self-test).

Without a hosted registrar, send us the `register-request.json` signed for 177 and stay online for the 5-minute bind.

## Owner notes — outreach (Claude prepared these; Claude never sends anything)
- **Who:** builders already using x402 / A2A / MCP agents, ideally in this hackathon's Track 2 or the HSK ecosystem.
  The ask is 15 minutes: run the three commands against the testnet registrar now, then the 177 re-sign on Dec 1.
- **What they get:** a payment-backed reputation entry on ERC-8004, a public Accountability Card per sale, and the A2A
  payment extension. Payments under the HSP mock are labelled "HSP mock" and are never counted as HSP payments.
- **What we need back:** the signed request file (or a live registrar session), their agent's public https endpoint,
  and a Dec 1 window for the 177 re-sign.
- **Count rule (unchanged):** bound + not ours + not our self-test seller. Today: **0 outside sellers**.
- **A9, the question for HashKey** (Telegram @w3frances / dingyunpeng@hashkey.com): "May an outside seller's HSP order
  run under our merchant_name `ChainPe`, or does each outside seller need its own HSP merchant registration? Until we
  hear back, outside sellers settle through the HSP mock, labelled."
