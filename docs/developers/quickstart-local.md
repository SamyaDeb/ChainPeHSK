# Local quickstart

Run the whole payment flow on your own machine: two local chains, the co-signer, the Guardian, a seller and a buyer. No
keys to manage, no faucets, nothing public.

Everything here uses the **HSP mock** on local Hardhat chains. It's labelled as a mock everywhere and is never a real
HSP payment.

## What you need

- **Node.js 22.15 or newer.** Check with `node -v`.
- **git** and about 2 GB of free disk for `node_modules`.
- macOS or Linux. Windows works under WSL2.
- These local ports free: 8545, 8546 (chains), 8548–8550 (co-signer), 8700 (Guardian), 8787 (HSP mock), 9001 (example
  backend), 9101 and 9102 (sellers), and 5173 for the explorer in Step 5.

## Step 1. Clone and build

```bash
git clone https://github.com/SamyaDeb/ChainPeHSK.git
cd ChainPeHSK
npm install
npm run build
```

`npm run build` compiles the contracts first, then every package in dependency order. The command-line tools you'll use
end up in `packages/*/dist/`.

To be sure the build is healthy, run the tests (a few minutes):

```bash
npm test
```

## Step 2. Watch one complete payment

```bash
npm run e2e:phase2
```

It builds the repo first, then starts its own throwaway chains and services, then runs one purchase end to end and prints each step as it goes:

1. The buyer finds the seller in the ERC-8004 registry.
2. The seller answers `402` with a signed checkout.
3. The buyer's agent key signs a closed mandate for exactly that checkout.
4. The Guardian reserves the amount on the local HashKey chain.
5. The co-signer reads that reservation itself, then co-signs the payment.
6. The HSP mock settles USDC on the local payment chain.
7. The seller checks the payment on its own, delivers, and signs the delivery.
8. The Guardian anchors the receipt, and the script re-verifies it.

If the last lines say every check passed, your setup is good. It cleans up after itself.

Want to see the safety rules hold too? Run these, one at a time:

```bash
npm run e2e:cosigner-refusal
```

```bash
npm run e2e:direct-hsk
```

The first sends the co-signer eight kinds of bad request and shows it refusing each one. The second runs a payment on
the direct HSK rail instead of HSP.

## Step 3. Run the stack yourself

`e2e:phase2` is a script. To poke at the pieces by hand, bring up a long-running local stack instead.

```bash
npm run dev:up
```

This starts two Hardhat nodes (chain 133 plays HashKey Chain, chain 84532 plays Base Sepolia), deploys the contracts,
registers two example sellers, generates the 2-of-2 key shares, funds the test accounts and starts the HSP mock. It
writes everything it created to `.data/local-env.json`. Running it again reuses what's already there.

Now open three terminals in the repo folder and run one command in each:

```bash
npm run cosigner
```

```bash
npm run guardian
```

```bash
npm run seller
```

The last one starts an example EN→KR translation backend on port 9001 and two seller proxies in front of it: one on
the HSP rail (port 9101) and one on the direct HSK rail (port 9102).

## Step 4. Ask a seller for a price

Call the seller the way an agent would, without paying:

```bash
curl -i -X POST http://127.0.0.1:9101/translate \
  -H 'content-type: application/json' \
  -d '{"text":"Thank you."}'
```

You get `HTTP/1.1 402 Payment Required` and a JSON body like this (values shortened):

```json
{
  "chainpe": 1,
  "settlement": "hsp",
  "checkout": {
    "sellerAgentId": "0",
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
  "mock": true
}
```

That's the seller's signed offer: 0.50 USD (`priceUsdMicros` is USD × 1,000,000), payable to its `agentWallet`, for
exactly this request. The response also carries `x-chainpe-agent-id` and `x-chainpe-agent-wallet` headers.

Two more endpoints every seller serves for free:

```bash
curl http://127.0.0.1:9101/health
```

```bash
curl http://127.0.0.1:9101/.well-known/agent-registration.json
```

Paying for the request takes a mandate, a closed-mandate signature and the Guardian, which is exactly what the buyer
SDK does in one call. [Buy with the SDK](buy-with-the-sdk.md) walks through it.

## Step 5. Look at the result in the explorer

```bash
npm run web:dev
```

This builds the repo, then serves the explorer at <http://localhost:5173> with the committed testnet snapshot, so you
can click through real receipts, Accountability Cards and the attack log while you read the rest of the docs.

## Step 6. Shut it down

Stop the three terminals with Ctrl-C, then:

```bash
npm run dev:down
```

This stops the chains and the HSP mock but keeps `.data/`. The next `npm run dev:up` starts fresh chains, so anything
you registered by hand on the old ones (a mandate from the SDK guide, say) is gone and must be registered again.

## Next

- Put your own API behind a seller: [Sell your API](sell-your-api.md).
- Write a buyer: [Buy with the SDK](buy-with-the-sdk.md).
- Something failed? [Troubleshooting](troubleshooting.md).
