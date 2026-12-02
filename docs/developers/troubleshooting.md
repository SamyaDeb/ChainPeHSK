# Troubleshooting

Problems people actually run into, what causes them, and the fix. Find your symptom, or search this page for the exact
error text.

## Setup and the local stack

**`npm install` fails, or the build complains about syntax**
You're probably on an older Node. ChainPe needs **22.15 or newer**: check `node -v`. If you use nvm, `nvm install 22`
then `nvm use 22`.

**`port 8545 is busy (chainId 133); run npm run dev:down or pick other ports`**
A local stack from an earlier run is still up. Run `npm run dev:down`. If something else owns the port, find it with
`lsof -nP -iTCP:8545 -sTCP:LISTEN`.

**`npm run cosigner` / `npm run guardian` / `npm run seller` can't find their env file or `.data/local-env.json`**
Run `npm run dev:up` first. It creates those files. Run all of these from the repo root.

**The Guardian starts, but payments sit in `SIGNING`**
The co-signer isn't running, or it was started before `dev:up` finished. Restart `npm run cosigner`, then the Guardian.

## Seller

**`<path>: routes.0.priceUsd: USD amount like 0.50`** (or another field)
`chainpe.config.json` failed validation. The message names the field. Prices are strings with up to 6 decimals
(`"0.25"`, not `0.25`); `slug` is lowercase letters, digits and `-`; route paths start with `/`.

**`chainpe.config.json exists (use --force to overwrite)`**
`init` won't overwrite your config. Edit the file, or add `--force` if you really want a fresh one.

**`chainpe: invalid configuration — SELLER_KEY: …`** (or another variable)
A required variable is missing or malformed. Keys are `0x` + 64 hex characters, addresses `0x` + 40. If you use
`--env`, check the path: a missing env file is silently skipped, so every variable then looks missing.

**`my-agent: no agentId — run chainpe register first`**
`start` needs an `agentId` in the config. Run `chainpe register` (or the open-registry flow), which writes it.

**`seller: agentWallet(<id>) = 0x…, but SELLER key is 0x…`**
The wallet bound on chain isn't the key you're starting with. Either you're using a different key than the one you
registered, or the open-registry bind step never finished. Check `getAgentWallet(<agentId>)` on the explorer. If it's
`0x000…0`, redo the bind; if it's another address, start with that address's key.

**`HSK RPC reports chainId 177, expected 133`** (or `seller: HSK RPC chainId mismatch`)
`HSK_RPC_URL` and `HSK_CHAIN_ID` point at different networks. Mainnet is `https://mainnet.hsk.xyz` with `177`; testnet
is `https://testnet.hsk.xyz` with `133`.

**`registrar /v1/registry/request: …`**
The open registry refused. If it says the registration file could not be fetched, you forgot `--data-uri`. Other
common reasons: this wallet already registered on this network (one per wallet), the daily
cap was reached, the request expired (24 hours), or it was signed for another chain. Read the message after the colon.

**The bind step fails with a deadline error**
The registrar's bind deadline is about 4 minutes after the mint. Ask the registrar for a fresh bind request and sign it
straight away.

**Buyers get `502 upstream_failed`**
Your API returned a non-2xx status. Remember the proxy forwards the **same path** it sold: if you sell `POST /translate`,
your API must answer `POST /translate`. Test your API directly with the same request.

**Buyers get `402 not_paid` and never a delivery**
The proxy checks the payment itself. On the HSP rail it needs an RPC for the payment chain in `PAYMENT_RPC_URLS`; a
missing entry shows up as `no RPC for payment chain <id>` in your logs. On the direct rail it needs `HSK_USDC` and
reads the reservation on HashKey Chain. Your logs say why with a `not delivering` line and a `reason`.

**Buyers can't find me in `discover()`**
Check, in order: the identity has a wallet bound; your registration file loads over `https` (or is a `data:` URI);
it has an `io.chainpe` block and a `web` service; `active` isn't `false`. The SDK's `skipped` list gives the exact
reason for your `agentId`.

**I changed `publicUrl` and buyers still use the old one**
The on-chain identity points at the registration file URL you registered with. With `chainpe register` (you own the
identity), run it again so the URI matches. If you used the open registry, ask the ChainPe team.

## Buyer SDK

**`HireError: quote: expected 402, got 404`**
The path isn't one of the seller's paid routes, or the method is wrong. Use a route from `seller.routes`.

**`HireError: verify: checkout not signed by / payable to the seller's ERC-8004 agentWallet`**
The seller's signing key doesn't match its on-chain wallet. Don't pay it; tell the seller.

**`HireError: verify: checkout.requestHash does not bind our request`**
Something between you and the seller changed the request (a proxy rewriting the path or body), or the seller is behind
a path prefix it doesn't advertise. Compare the seller's `web` endpoint with the URL you actually called.

**`HireError: verify: the seller's checkout asks … USD micros, above the approved …`**
The price is above your `maxPriceUsdMicros`. Show the user the new price and ask again.

**`HireError: guardian: pay rejected (401)`**
Wrong Guardian token.

**`HireError: guardian: pay rejected (422)`** or **`(409)`**
`422` means the request body was malformed (`BAD_REQUEST`, for example more than 2 pre-signed retries); `409` means
this checkout was already submitted. Start over with a fresh request to the seller.

**`hire()` returns `refused` with `payment.refusal.code`**
The Guardian accepted the request, then a check failed. Look the code up in
[Reference → Refusal codes](reference.md#refusal-codes). The usual ones: `MANDATE_UNKNOWN` (wrong `mandateId` or
network), `PAYEE_NOT_ALLOWED` (the seller isn't in your mandate), `NOT_OUR_MANDATE` (your mandate names a different
Guardian or payer address), `MANDATE_EXPIRED`, `FEE_CAP` (your `maxFeeBps` is above the Guardian's).

**`hire()` returns `refused` with state `COSIGN_REFUSED`**
The co-signer read the chain and said no. Usually the principal who signed the mandate isn't one the co-signer's
operator allows. Ask the operator.

**`hire()` returns `awaiting_approval`**
The amount is above your mandate's `approvalThreshold`. Pass `onApproval`, or register mandates with
`approvalThreshold` equal to `maxPerPayment`.

**`TxSender buyer-agent-key: a non-loopback RPC needs a session spend ledger`**
`feedback()` and `dispute()` send transactions, and on a public chain the SDK insists on a spend ledger. Pass
`spend: new SpendLedger("<path to a json file>")` (from `@chainpe/node-kit`) in the `BuyerSdk` config.

**`register` reverts when you register a mandate**
`InvalidMandate`: a zero address, `budget` of 0, `maxPerPayment` above `budget`, an empty `allowedPayeeAgentIds`, or
`validUntil` not after `validAfter`. `Expired`: `validUntil` is in the past. `BadPrincipalSignature`: the struct was
signed for another chain ID or contract address, or by someone other than `principal`. `AlreadyRegistered`: use a new
`salt`.

**`discover()` is very slow on a public chain**
It scans `Registered` events from `fromBlock`. Set `fromBlock` to the deploy block (`30855663` on mainnet,
`36171330` on testnet), or use `discoverIds([...])` if you already know the sellers.

**`dispute window (24 h after anchoring) is closed`** / **`less than 60 s of the dispute window left`**
Disputes are allowed for 24 hours after the receipt is anchored, and the SDK refuses in the last minute because the
transaction would likely land too late.

## Claude Desktop

**The `chainpe` server doesn't appear in Claude**
Check the log for a `chainpe-mcp: …` line. Then check that every path in `claude_desktop_config.json` is absolute,
that `packages/mcp/dist/cli.js` exists (run `npm run build`), and that `node` is on Claude's `PATH`. If it isn't, put
the full path to `node` in `"command"`.

**`… must never be in the MCP server's environment (it holds only an agent key)`**
The server found a payer key, key share, principal key or similar in its environment and refused to start. Remove it.
The MCP server only ever gets the agent key.

**`CHAINPE_GUARDIAN_TOKEN: …`**
The token must be at least 32 characters.

**`CHAINPE_NETWORK_JSON is not a ChainPe network.json`**
You pointed it at the wrong file, or at an HTML page (a download that went to the wrong URL saves the site's HTML).
Open the file and check it starts with `"schema": 1`.

**Claude says the seller is "not a discoverable ChainPe seller"**
The seller isn't in the identity registry for that network, or its registration file doesn't load. For a seller on
your own machine, add it to `CHAINPE_SELLER_URLS` and set `CHAINPE_LOCAL=true`.

**`confirm: true needs the quoteId of a quote shown to the user in the last 5 minutes`**
Quotes last 5 minutes and work once. Ask Claude to get a fresh price.

## Still stuck?

Run the end-to-end suite for the part you're working on. If it passes on your machine, the problem is in your
configuration rather than the code:

```bash
npm run e2e:phase2
```

```bash
npm run e2e:phase6
```

Then open an issue with the command you ran, the full error and your Node version. Leave out any keys or tokens.
