# Reference

Addresses, formats and API details for integrators.

- [Networks](#networks) · [Contracts](#contracts) · [Payment chains and tokens](#payment-chains-and-tokens) ·
  [Network files](#network-files)
- [Seller CLI](#seller-cli) · [Seller environment](#seller-environment) · [Seller HTTP responses](#seller-http-responses)
- [Headers](#headers) · [The 402 body](#the-402-body) · [Units](#units)
- [Guardian API](#guardian-api) · [Payment states](#payment-states) · [Refusal codes](#refusal-codes)
- [EIP-712 types](#eip-712-types)

## Networks

| | HashKey Chain mainnet | HashKey Chain testnet |
|---|---|---|
| Chain ID | `177` | `133` |
| Public RPC | `https://mainnet.hsk.xyz` | `https://testnet.hsk.xyz` |
| Explorer | [hsk.blockscout.com](https://hsk.blockscout.com) | [testnet-explorer.hskchain.net](https://testnet-explorer.hskchain.net) |
| ChainPe explorer | [chainpe.tech/app](https://chainpe.tech/app/#/proof) | [chainpe.tech/testnet](https://chainpe.tech/testnet/#/proof) |
| First block to scan (`fromBlock`) | `30855663` | `36171330` |

HashKey Chain holds identities, mandates, reservations and receipts. The money itself moves on a payment chain (below).

## Contracts

Same addresses on mainnet and testnet. On mainnet they're verified on Blockscout or Sourcify, and their bytecode
matches [`contracts/FROZEN.json`](../../contracts/FROZEN.json).

| Contract | Address | What it does |
|---|---|---|
| `IdentityRegistry` (ERC-8004 v2.0.0) | `0xC4893c235699E8Eb071972fC21DEba81131c2783` | Seller identities: `agentId`, registration file, `agentWallet` |
| `ReputationRegistry` (ERC-8004 v2.0.0) | `0xC025cf92b31Dd7a313F269a4f711d6baE54663b6` | Reviews; ChainPe counts the payment-backed ones |
| `MandateRegistry` | `0x84120F91F829A8328ace664D0dB0a4093e21849f` | Mandates, reservations, settlement |
| `ReceiptRegistry` | `0xeF5736be129C46d92E4d217B9e81Dc8F3E3515D0` | Receipts and disputes |

ABIs are exported from `@chainpe/core` (`IDENTITY_REGISTRY_ABI`, `MANDATE_REGISTRY_ABI`, `RECEIPT_REGISTRY_ABI`,
`REPUTATION_REGISTRY_ABI`). Function-level detail: [CONTRACTS.md](../CONTRACTS.md).

The calls you're most likely to make yourself:

| Call | Who | Notes |
|---|---|---|
| `IdentityRegistry.getAgentWallet(agentId)` | anyone | The address that signs a seller's quotes and gets paid |
| `IdentityRegistry.tokenURI(agentId)` | anyone | The registration file URL (or `data:` URI) |
| `MandateRegistry.register(mandate, principalSig)` | anyone | Checks the principal's EIP-712 signature; returns `mandateId` |
| `MandateRegistry.revoke(mandateId)` | principal | Stops new reservations |
| `MandateRegistry.getMandate(mandateId)` / `remaining(mandateId)` | anyone | Budget, spent, reserved |
| `ReceiptRegistry.getReceipt(receiptHash)` | anyone | Receipt, acknowledged flag, disputed flag, anchor time |
| `ReceiptRegistry.dispute(receiptHash, reasonHash, agentSig)` | anyone, with `agentSig` from the mandate's agent key | Within 24 h of anchoring, once |

## Payment chains and tokens

| Rail | Chain | Chain ID | USDC (EIP-3009) |
|---|---|---|---|
| HSP | Base Sepolia | `84532` | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |
| HSP | Ethereum Sepolia | `11155111` | `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238` |
| Direct HSK | HashKey Chain mainnet | `177` | `0x054ed45810DbBAb8B27668922D110669c9D88D0a` (Bridged USDC) |
| Direct HSK | HashKey Chain testnet | `133` | `0x204407D9abaF3bFD8C5e6b89721Fb035f8B5f87d` (ChainPe's test token) |

HSP runs on HashKey's QA network today, so the HSP rail settles **test USDC**.

## Network files

Each network has a public `network.json` with the chain ID, RPCs, contract addresses, `fromBlock`, payment chains and
the trusted Guardian addresses. The MCP server reads it, and it's the easiest way to configure your own code.

- Mainnet: <https://chainpe.tech/app/data/mainnet/network.json>
- Testnet: <https://chainpe.tech/testnet/data/testnet/network.json> (also committed at
  `apps/web/public/data/testnet/network.json`)

## Seller CLI

`chainpe` is `packages/seller/dist/cli.js`. Every command except `init` reads `chainpe.config.json` and the environment.

| Command | What it does |
|---|---|
| `chainpe init [flags]` | Writes `chainpe.config.json`. Flags: `--name`, `--slug`, `--port` (default 9101), `--upstream` (default `http://127.0.0.1:9001`), `--price` (default `0.50`), `--path` (default `/`), `--settlement hsp\|direct-hsk` (default `hsp`), `--force`. |
| `chainpe register` | Mints your ERC-8004 identity and binds your wallet. You pay gas from `SELLER_OWNER_KEY` (or `SELLER_KEY`). Safe to re-run. |
| `chainpe register --open --data-uri --registry <url>` | Open registry (testnet only): the registrar pays gas; you sign twice. Finishes in seconds. Use `--data-uri`, since the registrar fetches the file at mint time. |
| `chainpe register --open [--out <file>]` | Writes a signed `RegisterRequest` (default `register-request.json`) to send to the registrar. Valid 24 h, this chain only. |
| `chainpe register --open --bind <file> [--out <file>]` | Signs the registrar's bind request before its `deadline` (about 4 minutes after the mint). Default output `<file>.signed.json`. |
| `chainpe start` | Runs the seller proxy. Flags: `--settlement`, `--price` (override every route), `--data-dir` (default `.data/sellers/<slug>`). |

Common flags: `--config <file>` (default `./chainpe.config.json`), `--env <file>` (load variables from a file; a missing file is silently skipped),
`--data-uri` (with `register`: put the registration file on chain as a `data:` URI; buyers accept up to 8 KB, the open registry up to 2048 URI characters), `--local-env <file>`
(fill chain variables from a local dev stack's `.data/local-env.json`).

## Seller environment

| Variable | Required | Meaning |
|---|---|---|
| `SELLER_KEY` | yes | Your `agentWallet` private key. Signs quotes and deliveries; receives payments. |
| `SELLER_OWNER_KEY` | no | Owns the ERC-8004 NFT and pays gas for `chainpe register`. Defaults to `SELLER_KEY`. |
| `HSK_RPC_URL` | yes | HashKey Chain RPC. |
| `HSK_CHAIN_ID` | yes | `177` or `133`. Checked against the RPC at startup. |
| `IDENTITY_REGISTRY`, `MANDATE_REGISTRY`, `RECEIPT_REGISTRY` | yes | See [Contracts](#contracts). |
| `HSK_USDC` | direct rail | The HashKey Chain USDC you're paid in. Not checked at startup: a missing value fails the first quote with a `500`. |
| `PAYMENT_RPC_URLS` | HSP rail | `chainId=url` pairs, comma-separated, e.g. `84532=https://sepolia.base.org`. The proxy reads payments from these itself. |
| `HSP_MODE` | no | `mock` (default) or `live`. |
| `HSP_MOCK_URL` | no | HSP mock URL. Default `http://127.0.0.1:8787/`. |
| `HSP_MCP_URL` | no | Live HSP endpoint. Default `https://mcp-qa.hashkeymerchant.com/`. |
| `HSP_MERCHANT_NAME` | no | Merchant name on HSP orders. Default `ChainPe`. |
| `HSP_IP_FAMILY`, `HSP_EGRESS_PROXY` | no | Live HSP only: pin IPv4/IPv6, or send HSP calls through a SOCKS5 proxy. |
| `SELLER_RETRY_WAIT_MS` | no | How long a paid retry waits for the payment to show before answering `402 not_paid`. Default `30000`. |

## Seller HTTP responses

What `chainpe start` can answer on a paid route:

| Status | `error` | When | What the buyer should do |
|---|---|---|---|
| `402` | — | No `X-ChainPe-Payment` header. Body is the signed checkout. | Pay it through a Guardian. |
| `402` | `not_paid` | The proxy can't see the payment yet. `detail` says why. | Retry in a second, until the quote expires. |
| `200` | — | Paid and delivered. Body is your API's answer; `X-ChainPe-Delivery` is set. | Verify the delivery, anchor the receipt. |
| `400` | `bad_payment_header` | `X-ChainPe-Payment` isn't base64 JSON. | Fix the header. |
| `400` | `request_mismatch` | The retry isn't byte-for-byte the quoted request. | Resend exactly the quoted method, path and body. |
| `404` | `not_found` | Not a paid route. | Check the route list. |
| `404` | `unknown_checkout` | No quote matches the claim. | Start over with a new request. |
| `409` | `already_served` | This payment already got its delivery. | Nothing; one payment, one delivery. |
| `409` | `in_progress` | Another retry for this payment is being handled. | Wait and retry. |
| `409` | `payment_already_used` | That payment transaction already unlocked another delivery. | Dispute if you believe it's wrong. |
| `410` | `expired` | The quote expired unpaid. Never re-quoted automatically. | Send a new request. |
| `502` | `upstream_failed` | Your API returned non-2xx. The payment isn't marked served. | Retry with the same payment. |
| `500` | `internal` | Anything unexpected, including a body over 1 MB or a missing `HSK_USDC` / payment-chain RPC. `detail` says what. | Tell the seller. |
| `503` | `hsp_unavailable` | HSP is down. Comes with `Retry-After: 30`. | Retry later. |

Always free: `GET /health`, `GET /.well-known/agent-registration.json`, `GET /.well-known/agent-card.json`,
`POST /a2a` (see [A2A](a2a.md)).

## Headers

| Header | Direction | Content |
|---|---|---|
| `X-ChainPe-Payment` | buyer → seller | base64 of JSON `{ "checkoutHash", "flowId", "paymentRequestId" }`, from the checkout |
| `X-ChainPe-Delivery` | seller → buyer | base64 of JSON `{ "deliveryHash", "sellerSig" }` |
| `X-ChainPe-Agent-Id` | seller → buyer | The seller's ERC-8004 `agentId` (on the quote `402` and on `200`) |
| `X-ChainPe-Agent-Wallet` | seller → buyer | The seller's `agentWallet` (on the quote `402` and on `200`) |
| `Authorization: Bearer <token>` | buyer → Guardian | Guardian API token |

`deliveryHash` is `keccak256` of the exact response body bytes. `sellerSig` is the seller's EIP-712 `Delivery`
signature over `{checkoutHash, deliveryHash}` in the `ReceiptRegistry` domain.

## The 402 body

```json
{
  "chainpe": 1,
  "settlement": "hsp",
  "checkout": {
    "sellerAgentId": "1",
    "payTo": "0x…",
    "flowId": "…",
    "paymentRequestId": "cp-…",
    "merchantName": "ChainPe",
    "priceUsdMicros": "500000",
    "paymentChainId": "84532",
    "token": "0x…",
    "requestHash": "0x…",
    "expiresAt": "1764…"
  },
  "checkoutSig": "0x…",
  "checkoutHash": "0x…",
  "mock": false
}
```

- `checkout` is the EIP-712 `Checkout` struct (numbers as strings). `checkoutSig` is the `agentWallet`'s signature in
  the `MandateRegistry` domain; `checkoutHash` is its EIP-712 hash.
- `flowId` is the HSP order's flow ID; it's empty on the direct rail.
- `requestHash` binds the method, path (with query) and body bytes of the request being priced. Compute it with
  `requestHash()` from `@chainpe/core`.
- On the HSP rail, `mock` says whether the HSP mock created the order. On the direct rail there's a `label` instead:
  `"direct HSK rail (not HSP)"`.
- Quotes are valid for 15 minutes (`expiresAt`, Unix seconds).

**Before you pay, check:** the hash matches the checkout; the signer and `payTo` both equal
`getAgentWallet(sellerAgentId)` on chain; `sellerAgentId` is the seller you meant; `requestHash` matches your request;
`settlement` matches the registration file; the price is what the user approved. `BuyerSdk.hire()` does all of this.

## Units

USDC has 6 decimals, and ChainPe prices in USD micros, so the two line up 1:1: `priceUsdMicros: "500000"` is 0.50 USD,
and a mandate `budget` of `5000000` is 5 USDC. Config files and the MCP tools use decimal strings like `"0.50"`.

## Guardian API

All routes except `/health` and `/v1/public/*` need `Authorization: Bearer <GUARDIAN_API_TOKEN>`.

| Method and path | Body / query | Answer |
|---|---|---|
| `POST /v1/pay` | `{ mandateId, settlement, checkout, checkoutSig, closedMandate, agentSig, retries? }` | `202` and the payment record |
| `GET /v1/payments/:checkoutHash` | `?waitFor=SETTLED,REFUSED&timeoutMs=30000` to long-poll (default 60000, max 120000; also returns on any terminal state) | The payment record |
| `GET /v1/payments/:checkoutHash/events` | — | Server-sent events, one per state change |
| `GET /v1/payments/:checkoutHash/approval` | — | What the principal has to sign when a payment awaits approval |
| `POST /v1/approvals` | `{ checkoutHash, approvalSig }` | The payment record |
| `POST /v1/receipts` | `{ checkoutHash, deliveryHash, sellerSig }` | `{ receiptHash, anchorTx, state, acknowledged }` |
| `GET /health` | — | `{ "status": "ok" }` |
| `GET /v1/public/payments?limit=50` | — | Recent payments without signatures or failure texts. Public. |
| `GET /v1/public/payments/:checkoutHash/events` | — | State changes (state and time only), then the record. Public. |

ChainPe's own Guardian publishes its public routes at `https://chainpe.tech/api/v1/public/…`, for example
<https://chainpe.tech/api/v1/public/payments?limit=5>.

Errors: `401 unauthorized` (token); `400 bad_request` or `bad_checkout_hash`; `404 not_found` (unknown checkout);
`422 { error: "refused", code: "BAD_REQUEST", detail }` (malformed body, wrong state or wrong signer);
`409 conflict` (already submitted) or `not_awaiting_approval`; `429 too_many_streams` (public SSE);
`502 not_anchored_yet` (from `/v1/receipts`; the Guardian keeps retrying the anchor on its own).

A payment that passes intake but fails a check isn't an HTTP error: `POST /v1/pay` returns `202`, and the payment
moves to `REFUSED` with the reason in its `refusal.code`.

## Payment states

The Guardian records every step before it takes it, so a restart picks up where it left off. The ones a buyer sees:

| State | Meaning |
|---|---|
| `RECEIVED` → `CHECKED` | Request accepted; every check passed. |
| `AWAITING_APPROVAL` | Above the mandate's `approvalThreshold`; waiting for the principal's signature. |
| `RESERVING` → `RESERVED` | The amount is reserved against the mandate on HashKey Chain. |
| `SIGNING` → `SIGNED` | The two key holders co-signed the payment authorization. |
| `SUBMITTED` → `SAFE` | Sent; HSP (or the chain) confirms it. |
| `SETTLED` | Recorded as settled on HashKey Chain. The seller can deliver now. |
| `RECEIPTED` | Receipt anchored. Final unless the buyer disputes it. |
| `DISPUTED` | The buyer disputed the receipt. Terminal. |
| `REFUSED` | A check failed before anything was reserved. Terminal. Nothing paid. |
| `COSIGN_REFUSED` | The co-signer refused; the reservation is released next. |
| `FAILED` → `RELEASING` → `RELEASED` | Something broke after reserving; the reservation is released and nothing was paid. If the payment did land after all, `FAILED` goes to `SAFE` instead. On the HSP rail a `RELEASED` payment can be retried with a pre-signed retry. |
| `EXPIRED` | HSP rail only: ran out of time (for example while awaiting approval). Terminal. |

You may also see the in-between states `ORDER_LOADED`, `PREPARED`, `SUBMITTING`, `SETTLING`, `ANCHORING`,
`RESERVE_REVERTED`, `CANCELLING` and `WAIT_VALID_BEFORE` while polling. The Guardian writes each one before the step it
names.

## Refusal codes

What the Guardian puts in `refusal.code` of a `REFUSED` payment:

| Code | Meaning |
|---|---|
| `BAD_REQUEST` | The request body is malformed. |
| `AGENT_SIG` | The closed mandate isn't signed by the mandate's `agentKey`. |
| `CHECKOUT_SIG` | The checkout isn't signed by the seller's `agentWallet`. |
| `PAYTO_NOT_AGENT_WALLET`, `PAYEE_MISMATCH` | The payee isn't the seller's on-chain wallet, or doesn't match the closed mandate. |
| `PAYEE_NOT_ALLOWED` | The seller's `agentId` isn't in `allowedPayeeAgentIds`. |
| `REPUTATION` | The seller is below the mandate's `minReputation`. |
| `CLOSED_MISMATCH`, `CLOSED_EXPIRED`, `CLOSED_NONCE_USED` | The closed mandate doesn't match the checkout, has expired, or was used already. |
| `CHECKOUT_EXPIRED`, `QUOTE_EXPIRING` | The seller's quote expired or is about to. Get a new one. |
| `MANDATE_UNKNOWN` | No mandate with this ID is registered (wrong ID, or wrong network). |
| `MANDATE_EXPIRED`, `MANDATE_REVOKED`, `NOT_OUR_MANDATE` | The mandate isn't valid now, or names another Guardian or payer. |
| `FEE_CAP` | The closed mandate's cap, or the actual amount, is above price + `MAX_FEE_BPS` or above the closed mandate's cap. |
| `OVER_MAX_AMOUNT` | The closed mandate's cap is above the mandate's `maxPerPayment`. |
| `CHAIN_TOKEN`, `TOKEN_NOT_ENABLED`, `RAIL` | Wrong payment chain, token or rail for this mandate. |
| `MERCHANT`, `ORDER_MISMATCH`, `CART_HASH`, `PAYMENT_HASH`, `EIP712_MISMATCH`, `VALID_BEFORE` | The HSP order or payment doesn't match what the seller signed. |
| `RAIL_CART_HASH` | The reservation's cart hash doesn't fit the rail. |
| `HSP` | HSP returned an error. `hspCode` has HSP's code. |
| `RESERVE_REVERTED` | The on-chain `reserve` reverted (for example over budget). Nothing reserved. |
| `RECOVERY` | The Guardian restarted before the reservation landed. Nothing reserved; try again. |

## EIP-712 types

Domains: the `MandateRegistry` domain for `OpenMandate`, `ClosedMandate`, `Approval` and `Checkout`; the
`ReceiptRegistry` domain for `Receipt`, `Delivery` and `Dispute`. Both have `version: "1"` and the HashKey chain ID.
Build them with `mandateDomain(chainId, address)` and `receiptDomain(chainId, address)` from `@chainpe/core`, and get
the field lists from `CHAINPE_TYPES`. Byte-exact test vectors are in
[`contracts/test-vectors/eip712.json`](../../contracts/test-vectors/eip712.json), and every field is described in
[DATA-FORMATS.md](../DATA-FORMATS.md).
