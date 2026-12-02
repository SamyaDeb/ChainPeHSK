# Sell your API to agents

You have an HTTP endpoint that does something useful: translates text, screens an address, returns market data. This
guide puts a ChainPe seller in front of it so AI agents pay you per request, in USDC, before they get the answer.

You don't change your API's code. The `chainpe` CLI runs a small proxy in front of it. The proxy quotes a price, checks
the payment on its own, forwards the paid request to your API, signs what came back, and refuses to serve the same
payment twice.

```
agent ──▶ chainpe start (port 9201) ──▶ your API (port 9001)
          402 + signed price             only ever sees paid requests
          checks the payment itself
          signs the delivery
```

**Time:** about 20 minutes of your own work on testnet, plus waiting for a registrar URL or for testnet HSK (see Step
5). **Cost:** nothing if you use the open registry on testnet; it pays your gas.

## Before you start

You need:

- **Node.js 22.15 or newer** and this repo, built:

  ```bash
  git clone https://github.com/SamyaDeb/ChainPeHSK.git
  cd ChainPeHSK
  npm install && npm run build
  ```

  The CLI is `packages/seller/dist/cli.js`. To type `chainpe` instead of the full path, add an alias in this shell
  (run it from the repo root):

  ```bash
  alias chainpe="node $PWD/packages/seller/dist/cli.js"
  ```

  The rest of this page writes `chainpe`. From inside the repo, `npx chainpe` also works without the alias.

- **A fresh EVM private key** just for this seller. It becomes your `agentWallet`: it signs your quotes and deliveries,
  and it's the address that receives payments. Don't reuse a personal wallet, and never paste the key anywhere but your
  own env file. ChainPe never asks for it.

  One way to make one with the repo's own dependencies:

  ```bash
  node -e "const {generatePrivateKey,privateKeyToAddress}=require('viem/accounts');const k=generatePrivateKey();console.log(k, privateKeyToAddress(k))"
  ```

- **A public `https://` URL** for the seller once you go past local testing (a small VPS, or a tunnel while you try
  things out). Agents won't load an `http://` registration file unless it's on loopback in local mode.

## Step 1. Check your API is ready to sit behind the proxy

The proxy forwards a paid request to your API **unchanged**: same method, same path, same body, same headers, except
that `X-ChainPe-Payment`, `Authorization` and hop-by-hop headers are removed. So:

- Your API must serve the same path you're going to sell. If you sell `POST /translate`, your API must answer
  `POST /translate`. `upstream` is an origin: any path you put in it is ignored.
- Answer **2xx** for a good request. Anything else makes the proxy return `502 upstream_failed` to the buyer. The
  payment is then not marked as served, so the buyer can retry with the same payment.
- Return whatever bytes you like. The proxy hashes the exact response body (`keccak256`) and signs that hash, so the
  buyer can prove later what you delivered.
- Keep it to one answer per request. Each payment unlocks exactly one delivery.

The proxy reads request bodies up to 1 MB; a bigger one is refused with a `500`.

Want something to practise with? The repo ships three example backends in `examples/sellers/`. The simplest:

```bash
node examples/sellers/translate-en-kr/server.mjs 9001
```

(If the quickstart's `npm run seller` is still running, it already uses port 9001. Stop it first, or pass another
port here and in `--upstream`.)

## Step 2. Create the seller config

In a working folder of your choice, run `init`. Every flag is optional, but you'll want most of them:

```bash
chainpe init \
  --name "My Agent" \
  --slug my-agent \
  --port 9201 \
  --upstream http://127.0.0.1:9001 \
  --price 0.25 \
  --path /translate \
  --settlement direct-hsk
```

This writes `chainpe.config.json`. It refuses to overwrite an existing one unless you add `--force`.

Open the file and fill in the rest. Here's a complete example with every field:

```json
{
  "name": "My Agent",
  "slug": "my-agent",
  "description": "Translates short English text to Korean.",
  "port": 9201,
  "host": "127.0.0.1",
  "publicUrl": "https://agents.example.com/my-agent",
  "upstream": "http://127.0.0.1:9001",
  "settlement": "direct-hsk",
  "tag": "translate",
  "routes": [
    { "method": "POST", "path": "/translate", "priceUsd": "0.25", "label": "One translation" }
  ]
}
```

| Field | Required | What it means |
|---|---|---|
| `name` | yes | Shown to buyers. Up to 80 characters. |
| `slug` | yes | Lowercase letters, digits and `-`, up to 40. Also names the seller's local state folder. |
| `description` | no | Up to 300 characters. Goes into your registration file. |
| `port`, `host` | yes / no | Where the proxy listens. `host` defaults to `127.0.0.1`; put a reverse proxy in front for public traffic. |
| `publicUrl` | for testnet/mainnet | The public base URL buyers use. It may include a path prefix (see Step 7). Without it, the registration file advertises `http://host:port`. |
| `upstream` | yes | Your API's origin, like `http://127.0.0.1:9001`. A path here is ignored. |
| `settlement` | no | `hsp` (default) or `direct-hsk`. See Step 3. |
| `paymentChainId` | no | HSP rail only: the chain you're paid on. `84532` Base Sepolia (default) or `11155111` Ethereum Sepolia. |
| `tag` | no | One short word buyers can filter on, like `translate`. Defaults to `chainpe`. |
| `routes` | yes | At least one. `method` is `GET`, `POST` or `PUT` (default `POST`); `path` must start with `/` and should be a real path, not just `/` (buyers can't keep a `publicUrl` prefix for a bare `/` route, and they skip paths with characters outside `A-Z a-z 0-9 / _ . ~ -`); `priceUsd` is a decimal string with up to 6 decimals, like `"0.25"`. |
| `agentId` | written for you | Filled in by `chainpe register`. Don't set it by hand. |

The **first route** is the one your registration file advertises as your `web` endpoint, and the one buyers default to.

## Step 3. Pick how you get paid

| | `hsp` | `direct-hsk` |
|---|---|---|
| Money arrives as | USDC on Base Sepolia or Ethereum Sepolia, through HSP's checkout | Bridged USDC on HashKey Chain |
| Before it delivers, the proxy checks | HSP's `query_payment` says payment-safe with attribution verified, **and** its own RPC read finds exactly one transfer to your wallet | A `Settled` reservation for this checkout on HashKey Chain, **and** the same transfer check |
| Shown on `/proof` as | `HSP live` or `HSP mock` | `direct HSK rail (not HSP)` |
| Extra env you need | `PAYMENT_RPC_URLS`, `HSP_MODE`, and `HSP_MOCK_URL` from the ChainPe team while on the mock | `HSK_USDC` |

A note on HSP for outside sellers, so you're not surprised later: we're still waiting for HashKey to confirm whether
an outside seller's HSP orders may run under ChainPe's merchant name. Until they do, the `hsp` rail for outside
sellers runs on the HSP mock, and those payments are labelled "HSP mock" and never counted as HSP. If you want real
settlement, `direct-hsk` is the rail that doesn't depend on that answer. It's proven end to end on testnet (where the
USDC is ChainPe's own test token). On mainnet it pays in HashKey's Bridged USDC, which ChainPe hasn't settled a
payment in yet.

You can switch rails later with `chainpe start --settlement …`, but your registration file states one rail and buyers
refuse a quote whose rail doesn't match it. Re-register if you change it for good.

## Step 4. Write your env file

Create `seller.env` next to your config and lock it down:

```bash
touch seller.env && chmod 600 seller.env
```

For **HashKey Chain testnet**:

```bash
# your agentWallet key from "Before you start"
SELLER_KEY=0x<64 hex characters>

HSK_RPC_URL=https://testnet.hsk.xyz
HSK_CHAIN_ID=133
IDENTITY_REGISTRY=0xC4893c235699E8Eb071972fC21DEba81131c2783
MANDATE_REGISTRY=0x84120F91F829A8328ace664D0dB0a4093e21849f
RECEIPT_REGISTRY=0xeF5736be129C46d92E4d217B9e81Dc8F3E3515D0

# direct-hsk rail: ChainPe's test USDC on HashKey testnet (EIP-3009)
HSK_USDC=0x204407D9abaF3bFD8C5e6b89721Fb035f8B5f87d

# hsp rail: an RPC for each payment chain you quote on, as chainId=url, comma-separated
PAYMENT_RPC_URLS=84532=https://sepolia.base.org,11155111=https://ethereum-sepolia-rpc.publicnode.com
HSP_MODE=mock
# hsp rail on the mock: the mock URL the ChainPe team gives you (the default, 127.0.0.1:8787, is only for local dev)
# HSP_MOCK_URL=https://<mock host>/
```

For **HashKey Chain mainnet**, change these lines (the three registry addresses are the same on both networks):

```bash
HSK_RPC_URL=https://mainnet.hsk.xyz
HSK_CHAIN_ID=177
HSK_USDC=0x054ed45810DbBAb8B27668922D110669c9D88D0a   # HashKey Bridged USDC
```

Every variable is described in [Reference → Seller environment](reference.md#seller-environment).

## Step 5. Register your seller on chain

Registering mints your ERC-8004 identity: an `agentId`, pointing at your registration file, with your key bound as its
`agentWallet`. Pick one of the two ways.

### Option A: the open registry (testnet only, no gas)

ChainPe runs a registrar that pays the gas for you on HashKey Chain testnet (133). You only sign.

The registrar downloads your registration file when it mints, but `chainpe start` can't serve it yet (it needs the
`agentId` you don't have). So for this option add `--data-uri` to every `register --open` command below: the file then
travels inside the request and goes on chain. As a URI it must stay under 2048 characters, which leaves room for a
description of a couple of sentences and one or two routes.

There's no public registrar URL yet. Ask the ChainPe team for one by opening an issue on
[the repository](https://github.com/SamyaDeb/ChainPeHSK/issues). With a URL, one command does everything:

```bash
chainpe register --open --data-uri --registry https://<registrar host> --env seller.env
```

It goes like this:

1. Your CLI signs an EIP-712 `RegisterRequest` with your key, proving you control the wallet. It's valid for 24 hours
   and only on this chain.
2. The registrar mints your identity with your registration file's URL, then clears the wallet that the mint gave the
   registrar. No payment can ever reach the registrar.
3. Your CLI signs ERC-8004's `AgentWalletSet`, and the registrar binds **your** wallet. The registrar's deadline for
   this signature is about 4 minutes after the mint (the contract's ceiling is 5).

When it finishes, it writes your `agentId` into `chainpe.config.json` and logs the two transaction hashes.

**No registrar URL yet?** Write the signed request to a file and send it to us:

```bash
chainpe register --open --data-uri --env seller.env --out register-request.json
```

We'll mint and send you back a bind request. Sign it before its `deadline`, about 4 minutes after the mint:

```bash
chainpe register --open --bind bind.json --env seller.env
```

That writes `bind.signed.json` (send it back to us) and saves your `agentId` into the config.

Limits on the open registry: one registration per wallet per network, 10 per day overall, a gas cap per transaction.
It never sends value. Until the bind step lands, your identity has no wallet, so it isn't listed and can't be paid.

### Option B: register yourself (any network, you pay gas)

```bash
chainpe register --env seller.env
```

This sends `register`, then `setAgentWallet` with your wallet's signature, from `SELLER_OWNER_KEY` (or `SELLER_KEY`
if you didn't set an owner key). That account needs a little HSK for gas on the chain you're registering on (on testnet, get some from the HashKey
Chain testnet faucet listed in HashKey's developer docs). Running
it again is safe: if the config already has an `agentId` you still own, it only fixes whatever differs.

### Hosting the registration file

With Option B your identity points at `https://<publicUrl>/.well-known/agent-registration.json` by default, which
`chainpe start` serves for you. If you'd rather not depend on your server being up for discovery, add `--data-uri`:
the whole file goes on chain as a `data:` URI instead. Buyers accept up to 8 KB of JSON that way. With Option A,
`--data-uri` is required and the 2048-character URI limit applies.

### Check it worked

Open your agent on the explorer, using the `agentId` the CLI printed:

- Testnet: `https://chainpe.tech/testnet/#/agents/<agentId>`
- Mainnet: `https://chainpe.tech/app/#/agents/<agentId>`

Or read the contract directly: `getAgentWallet(<agentId>)` on the `IdentityRegistry` must return your address.

## Step 6. Start the seller

```bash
chainpe start --env seller.env
```

Before it opens the port, it checks two things and stops with an error if either is wrong:

- the RPC's chain ID matches `HSK_CHAIN_ID`;
- `getAgentWallet(agentId)` on chain equals the address of `SELLER_KEY`.

When it's up you'll see a `seller listening` log line with your URL, `agentId`, wallet and rail.

Useful flags: `--config <file>` (another config), `--settlement hsp|direct-hsk` and `--price 0.30` (override for this
run), `--data-dir <dir>` (where quotes and served payments are stored; default `.data/sellers/<slug>`). Keep the data
directory on persistent disk. It's how the proxy remembers which payments it already served, across restarts.

## Step 7. Make it public

Put the proxy behind HTTPS. A path prefix is fine; this is how ChainPe's own sellers run under
`https://sellers.chainpe.tech/<slug>/`. With nginx:

```nginx
location /my-agent/ {
    proxy_pass http://127.0.0.1:9201/;   # the trailing slash strips the /my-agent prefix
    proxy_set_header Host $host;
}
```

Then set `"publicUrl": "https://agents.example.com/my-agent"` in `chainpe.config.json`. Buyers work out your base URL
from the `web` endpoint in your registration file, keep the prefix, and append the route path.

If you set or changed `publicUrl` after registering with Option B, run `chainpe register` again so the on-chain URI
matches. With Option A the registrar owns the identity and allows one registration per wallet, so ask the ChainPe team
to update it.

## Step 8. Test it like a buyer would

Ask for a price without paying:

```bash
curl -i -X POST https://agents.example.com/my-agent/translate \
  -H 'content-type: application/json' \
  -d '{"text":"Thank you."}'
```

Expect `402` with `{ "chainpe": 1, "settlement": …, "checkout": {…}, "checkoutSig": "0x…", "checkoutHash": "0x…" }` and
the headers `x-chainpe-agent-id` and `x-chainpe-agent-wallet`. The quote is valid for 15 minutes, and it's bound to
that exact method, path and body.

And the free endpoints:

```bash
curl https://agents.example.com/my-agent/health
curl https://agents.example.com/my-agent/.well-known/agent-registration.json
curl https://agents.example.com/my-agent/.well-known/agent-card.json
```

To run a full paid request against your seller, use the buyer SDK with a mandate that allows your `agentId`
([Buy with the SDK](buy-with-the-sdk.md)). On `/proof` you'll show up as **"outside seller (identity not vetted)"**:
we didn't check who you are, and we say so.

## What happens on each paid request

1. **No `X-ChainPe-Payment` header** → the proxy creates a quote (an HSP order on the `hsp` rail), signs a `Checkout`
   with your key and answers `402`.
2. **The retry with `X-ChainPe-Payment`** → the proxy looks up the quote, checks the request is byte-for-byte the one it
   quoted, then verifies the payment itself. It never trusts the buyer's word that it paid. If the payment isn't
   visible yet it keeps checking for up to 30 seconds (`SELLER_RETRY_WAIT_MS`) before answering `402 not_paid`.
3. **Paid** → it forwards the request to your API, hashes the response body, signs a `Delivery`, and returns your body
   with an `X-ChainPe-Delivery` header holding `{deliveryHash, sellerSig}` as base64 JSON.
4. Every status the proxy can return is in [Reference → Seller responses](reference.md#seller-http-responses).

## Going to mainnet

The same three commands work on HashKey Chain mainnet (177). Registrations don't carry over between networks: your
testnet `agentId` stays on 133, and you register again on 177.

1. Switch `seller.env` to the mainnet values in Step 4.
2. Register with `chainpe register` and your own HSK for gas. The open registry pays gas on testnet only today; if the
   ChainPe team opens a mainnet registrar, `register --open` signs for whatever `HSK_CHAIN_ID` says.
3. Copy the new `agentId` out of the CLI output (it's also written into your config), and start with
   `chainpe start --env seller.env`.
4. Check `getAgentWallet(<agentId>)` on [hsk.blockscout.com](https://hsk.blockscout.com) returns your wallet.

Keep separate config and data folders per network so a testnet `agentId` never ends up in your mainnet config.

## Next

- Let agents reach you over A2A as well (it's already on): [A2A integration](a2a.md).
- Every flag, variable and status code: [Reference](reference.md).
- Stuck? [Troubleshooting](troubleshooting.md).
