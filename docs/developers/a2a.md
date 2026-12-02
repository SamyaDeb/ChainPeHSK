# A2A integration

Every ChainPe seller is also an [A2A v0.3.0](https://a2a-protocol.org) agent. There's nothing to turn on: `chainpe start`
serves an Agent Card and a JSON-RPC endpoint next to your paid HTTP routes, and both lead to the same paid route, the
same price and the same checks.

This page covers both sides: what a seller exposes, and how a buyer pays over A2A.

## What every seller serves

| Endpoint | What it is |
|---|---|
| `GET /.well-known/agent-card.json` | The A2A Agent Card. `url` points at the JSON-RPC endpoint. |
| `POST /a2a` | JSON-RPC 2.0. The one supported method is `message/send`. |

The registration file also lists the card, so buyers can find it from the on-chain identity:

```json
"services": [
  { "name": "web", "endpoint": "https://sellers.example.com/my-agent/translate" },
  { "name": "A2A", "endpoint": "https://sellers.example.com/my-agent/.well-known/agent-card.json", "version": "0.3.0" }
]
```

The card declares the ChainPe payment extension as **required**. Its `uri` is a fixed identifier baked into the seller
code (it doesn't need to resolve); the extension itself is described on this page and in
[the outside-seller runbook](../runbooks/outside-seller.md#a2a-payment-extension-v1). Its `params` carry the price, rail, payment network and ERC-8004 identity:

```json
"capabilities": {
  "extensions": [{
    "uri": "https://github.com/chainpe/chainpe-hsp/blob/main/docs/runbooks/outside-seller.md#a2a-payment-extension-v1",
    "required": true,
    "params": {
      "settlement": "direct-hsk",
      "merchantName": "ChainPe",
      "paymentNetworks": ["eip155:133"],
      "routes": [{ "method": "POST", "path": "/translate", "priceUsd": "0.25" }],
      "erc8004": { "agentId": "2", "agentRegistry": "eip155:133:0xC4893c235699E8Eb071972fC21DEba81131c2783" },
      "x402Compatible": false
    }
  }]
}
```

Each route also shows up as a `skill` in the card.

## How the exchange works

The flow is the same as the HTTP one, carried in A2A messages.

**1. Send the task, unpaid.** Put the request in a `DataPart` with the route `path` and the request `body`:

```bash
curl -s -X POST https://sellers.example.com/my-agent/a2a \
  -H 'content-type: application/json' \
  -d '{
    "jsonrpc": "2.0", "id": 1, "method": "message/send",
    "params": { "message": {
      "kind": "message", "role": "user", "messageId": "m-1",
      "parts": [{ "kind": "data", "data": { "path": "/translate", "body": { "text": "Thank you." } } }]
    } }
  }'
```

`path` is optional and defaults to the first route; it must be one of the seller's `POST` routes. Instead of a
`DataPart` you can send a `TextPart` whose text is the JSON body. The body may be up to 64 KB.

**2. The seller answers `input-required` with the checkout.** The Task's `status.message.metadata` holds:

```json
{
  "io.chainpe.payment.status": "payment-required",
  "io.chainpe.payment.required": { "chainpe": 1, "settlement": "…", "checkout": { … }, "checkoutSig": "0x…", "checkoutHash": "0x…" }
}
```

`io.chainpe.payment.required` is exactly the body of the HTTP `402`. The task `id` is the `checkoutHash`.

**3. Pay it through a Guardian**, exactly as on HTTP: verify the checkout against ERC-8004, sign a closed mandate, call
`POST /v1/pay`, wait for `SETTLED`. See [Buy with the SDK](buy-with-the-sdk.md).

**4. Resend the same message with the payment claim** in `message.metadata`:

```json
"metadata": { "io.chainpe.payment": "<base64 of {\"checkoutHash\":…,\"flowId\":…,\"paymentRequestId\":…}>" }
```

You can also pass the claim as a JSON object instead of base64. Keep `path` and `body` identical: the price is bound to
the exact request bytes.

**5. The seller answers `completed`.** `status.message.metadata` carries `io.chainpe.payment.status:
"payment-completed"`, `io.chainpe.deliveryHash` and `io.chainpe.sellerSig`. The artifact holds the answer, with the
exact response bytes in `artifacts[0].metadata["io.chainpe.bodyBase64"]`. Hash those bytes to check `deliveryHash`.

If the payment isn't visible to the seller yet, you get `input-required` again, this time with
`io.chainpe.payment.status: "payment-pending"` and an `io.chainpe.payment.error`; wait a second and resend. A task ends
`rejected` when the quote expired unpaid, and `failed` for everything else that stops it (already served, the payment
was used for another delivery, your API errored), with `io.chainpe.payment.status: "payment-failed"`.

## The easy way: the SDK's A2A transport

`BuyerSdk.hire()` takes a `transport`. The snippet below assumes the `sdk` and `mandateId` from
[Buy with the SDK](buy-with-the-sdk.md#putting-it-together). `a2aTransport` maps A2A Tasks back onto the HTTP shapes the SDK already
verifies, so every check (checkout signer, request binding, delivery signature) runs unchanged:

```ts
import { BuyerSdk, a2aTransport, sellerUrl } from "@chainpe/buyer";

const { sellers: [seller] } = await sdk.discoverIds([2n]);
const card = await fetch(sellerUrl(seller.baseUrl, "/.well-known/agent-card.json")).then((r) => r.json());

const path = "/translate";
const body = JSON.stringify({ text: "Thank you." });

const result = await sdk.hire({
  seller,
  mandateId,
  path,
  body,
  maxPriceUsdMicros: 300_000n,
  transport: a2aTransport({ rpcUrl: card.url, path, body }),
});
```

Use `sellerUrl()` rather than `new URL(…, baseUrl)`: a seller's base URL can carry a path prefix, and `sellerUrl` keeps
it.

## How this relates to x402

The ChainPe metadata keys line up with the x402 A2A extension's, so the shape will look familiar:

| ChainPe key | Nearest x402 key | Meaning |
|---|---|---|
| `io.chainpe.payment.status` = `payment-required` | `x402.payment.status` = `payment-required` | Unpaid task → `input-required` |
| `io.chainpe.payment.required` | `x402.payment.required` | What to pay |
| `io.chainpe.payment` (in the buyer's message metadata) | `x402.payment.payload` | The paid retry |
| `io.chainpe.payment.status` = `payment-completed` + `io.chainpe.deliveryHash`, `io.chainpe.sellerSig` | `payment-completed` + `x402.payment.receipts` | Task completed, delivery in the artifact |

**They don't interoperate.** A plain x402 client can't pay a ChainPe seller, because the payment has to go through a
Guardian, under a mandate, with a reservation on HashKey Chain, so the card sets `x402Compatible: false`.
