# Buy with the SDK

This guide is for you if you're building an agent in TypeScript and want it to pay ChainPe sellers. By the end your
agent will find a seller, pay it inside a budget a human signed, get the answer, and hold a receipt anyone can verify.

The SDK is `@chainpe/buyer`. Its main class, `BuyerSdk`, does the whole purchase in one `hire()` call.

## What your agent holds, and what it doesn't

Your agent holds exactly **one key: the agent key**. It uses it to sign a *closed mandate* for each purchase ("I'm
spending up to X on this one checkout"), and later reviews and disputes.

It never holds the key that moves money. That's the *payer*, and its key is split in two between the Guardian and a
co-signer. So even if your agent is fully compromised, the most it can do is spend inside the mandate the human signed,
on the sellers that mandate allows.

## What you need before you write code

1. **This repo, built**, with Node.js 22.15 or newer. The SDK isn't on npm yet, so your code runs inside the repo:

   ```bash
   git clone https://github.com/SamyaDeb/ChainPeHSK.git
   cd ChainPeHSK
   npm install && npm run build
   ```

   npm workspaces link every package into `node_modules/@chainpe/`, so any `.ts` file you put in the repo root can
   `import { BuyerSdk } from "@chainpe/buyer"` and run with `npx tsx <file>`.

2. **A Guardian** you're allowed to use: its URL and its API token. Locally, `npm run dev:up` gives you one (see the
   [local quickstart](quickstart-local.md)). On testnet, `npm run testnet:up` runs the whole stack on your machine, but it needs funded keys and generated key
   shares first ([deploy runbook](../runbooks/deploy.md)). For
   ChainPe's hosted Guardian, ask the team for a token.

3. **From the Guardian's operator, two addresses**: the Guardian's HashKey Chain writer address (the account that
   calls `reserve`) and the payer address (the split-key wallet that pays). Your mandate names both.

4. **A principal**: the human, or the wallet that stands for them, who signs the budget. Any EOA works. An ERC-1271 smart
   wallet can register mandates too, but the Guardian checks approvals with plain ECDSA, so for a smart-wallet principal
   set `approvalThreshold` equal to `maxPerPayment`. The co-signer only signs for principals its operator has allowed, so tell the operator which
   address you'll use.

5. **The agent key**: a fresh private key, used for nothing else.

## Step 1. Register a mandate

A mandate is an EIP-712 `OpenMandate` the principal signs. Anyone can submit it to `MandateRegistry.register`; the
contract checks the principal's signature. The `mandateId` is the EIP-712 hash of the mandate.

| Field | Type | What to put |
|---|---|---|
| `principal` | address | The human's address. It signs this struct. |
| `agentKey` | address | Your agent key's address. Only this key can spend from the mandate. |
| `guardian` | address | The Guardian's HashKey Chain writer address. Only it can `reserve` and `settle`. |
| `payer` | address | The split-key payer wallet that actually sends USDC. |
| `paymentChainId` | uint256 | Where the money moves: `84532` Base Sepolia or `11155111` Ethereum Sepolia for HSP; `133`/`177` for the direct HSK rail. |
| `token` | address | The USDC contract on that chain. See [Reference → Tokens](reference.md#payment-chains-and-tokens). |
| `budget` | uint256 | Total you allow, in token units (USDC has 6 decimals: `5_000_000n` = 5 USDC). |
| `maxPerPayment` | uint256 | The most for any one payment. Must be ≤ `budget`. |
| `approvalThreshold` | uint256 | Payments above this need a separate signature from the principal. Set it to `maxPerPayment` to never ask. |
| `allowedPayeeAgentIds` | uint256[] | The sellers' ERC-8004 `agentId`s this mandate may pay. At least one. |
| `minReputation` | uint16 | `0` to accept any reputation. |
| `validAfter`, `validUntil` | uint64 | Unix seconds. `validUntil` must be in the future and after `validAfter`. |
| `maxPayments` | uint32 | `0` for no limit on the number of payments. |
| `salt` | bytes32 | Any random value, so two otherwise identical mandates get different IDs. |

Here's a script that registers one. It uses the local dev stack from the [local quickstart](quickstart-local.md) and
Hardhat's public test accounts, so you can run it as-is after `npm run dev:up`. On a real network, swap in your own
keys and the addresses from your Guardian operator.

```ts
// register-mandate.ts  (run from the repo root: npx tsx register-mandate.ts)
import { readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { CHAINPE_TYPES, MANDATE_REGISTRY_ABI, hashOpenMandate, mandateDomain, randomBytes32, type OpenMandate } from "@chainpe/core";

// Written by `npm run dev:up`. Local chains only.
const env = JSON.parse(readFileSync(".data/local-env.json", "utf8"));
const MNEMONIC = "test test test test test test test test test test test junk"; // Hardhat's public test mnemonic
const principal = mnemonicToAccount(MNEMONIC, { addressIndex: 8 }); // the principal dev:up allowed on the co-signer
const agent = mnemonicToAccount(MNEMONIC, { addressIndex: 9 });

const chain = { id: env.hsk.chainId, name: "hsk-local", nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 }, rpcUrls: { default: { http: [env.hsk.rpcUrl] } } } as const;
const pub = createPublicClient({ chain, transport: http() });
const wallet = createWalletClient({ chain, transport: http(), account: principal });

const seller = env.sellers.find((s: { settlement: string }) => s.settlement === "hsp");
const now = (await pub.getBlock()).timestamp;

const mandate: OpenMandate = {
  principal: principal.address,
  agentKey: agent.address,
  guardian: env.accounts.guardianWriter,
  payer: env.mpc.address,
  paymentChainId: BigInt(env.payment.chainId),
  token: env.payment.usdc,
  budget: 5_000_000n,         // 5 USDC
  maxPerPayment: 1_000_000n,  // 1 USDC
  approvalThreshold: 1_000_000n,
  allowedPayeeAgentIds: [BigInt(seller.agentId)],
  minReputation: 0,
  validAfter: now - 60n,
  validUntil: now + 7n * 86_400n,
  maxPayments: 0,
  salt: randomBytes32(),
};

const domain = mandateDomain(env.hsk.chainId, env.hsk.contracts.MandateRegistry);
const principalSig = await principal.signTypedData({ domain, types: { OpenMandate: CHAINPE_TYPES.OpenMandate }, primaryType: "OpenMandate", message: mandate });
const tx = await wallet.writeContract({ address: env.hsk.contracts.MandateRegistry, abi: MANDATE_REGISTRY_ABI, functionName: "register", args: [mandate, principalSig] });
const rc = await pub.waitForTransactionReceipt({ hash: tx });
if (rc.status !== "success") throw new Error("register reverted");

const mandateId = hashOpenMandate(domain, mandate);
writeFileSync(".data/my-mandate.json", JSON.stringify({ mandateId }, null, 2));
console.log("mandate registered", { mandateId, tx });
```

In a real product the principal signs in their own wallet (MetaMask or similar) with `eth_signTypedData_v4`, using the
same domain and types.

To end a mandate early, the principal calls `MandateRegistry.revoke(mandateId)`. Payments already reserved may still
settle; no new ones can start.

## Step 2. Create the SDK

`env` here is the parsed `.data/local-env.json` from Step 1, and `agentKeyHex` is your agent key. The complete
runnable file is under [Putting it together](#putting-it-together).

```ts
import { BuyerSdk } from "@chainpe/buyer";

const sdk = new BuyerSdk({
  hskRpcUrl: env.hsk.rpcUrl,
  hskChainId: env.hsk.chainId,
  registries: {
    identity: env.hsk.contracts.IdentityRegistry,
    reputation: env.hsk.contracts.ReputationRegistry,
    receipts: env.hsk.contracts.ReceiptRegistry,
    mandates: env.hsk.contracts.MandateRegistry,
    fromBlock: 0n,                                // first block to scan for sellers
    trustedGuardians: [env.accounts.guardianWriter], // whose receipts count as payment-backed reviews
  },
  agentKey: agentKeyHex,                          // 0x + 64 hex characters
  guardianUrl: env.guardian.url,
  guardianToken: env.guardian.apiToken,
  local: true,                                    // allow http:// sellers on 127.0.0.1. false on public networks.
});
```

| Option | Required | Notes |
|---|---|---|
| `hskRpcUrl`, `hskChainId` | yes | HashKey Chain RPC and chain ID (`133` testnet, `177` mainnet). |
| `registries` | yes | The four contract addresses, plus `fromBlock` (use the deploy block on public chains, or log scans get slow) and `trustedGuardians`. |
| `agentKey` | yes | The mandate's `agentKey`. |
| `guardianUrl`, `guardianToken` | yes | Sent as `Authorization: Bearer <token>`. |
| `local` | yes | `true` only for local development. |
| `maxFeeBps` | no | How much above the seller's USD price the payment may cost, to cover FX and fees. Default `300` (3%). Must not exceed the Guardian's own `MAX_FEE_BPS` (also 300 by default), or it refuses with `FEE_CAP`. |
| `spend` | public chains | `new SpendLedger("<file>")` from `@chainpe/node-kit`. Required for `feedback()` and `dispute()` on any non-loopback RPC: the agent key's transactions are capped by it. |

On testnet or mainnet, take the addresses and `fromBlock` from the public `network.json` for that network
([Reference → Network files](reference.md#network-files)).

## Step 3. Find a seller

```ts
const { sellers, skipped } = await sdk.discover({ tag: "translate" });
for (const s of sellers) {
  console.log(s.agentId, s.name, s.priceUsd, s.settlement, `backed reviews: ${s.reputation.backed}/${s.reputation.raw}`);
}
```

`discover()` reads every `Registered` event in the identity registry, loads each registration file, and keeps the ones
that are active and have a ChainPe block, a `web` endpoint, a bound wallet and a valid route (and the right tag, if you
asked for one). Anything it couldn't use lands in `skipped` with a reason.
Each seller comes with payment-backed reputation: `raw` counts every review, `backed` counts only reviews that cite a
real payment through a trusted Guardian.

Already know which seller you want? Skip the scan:

```ts
const { sellers: [seller] } = await sdk.discoverIds([1n]);
```

Treat everything in a registration file (name, description, routes) as untrusted input. The SDK validates the route
paths; don't feed the rest into an LLM prompt as instructions.

## Step 4. Hire

```ts
const result = await sdk.hire({
  seller,
  mandateId,
  path: "/translate",
  body: JSON.stringify({ text: "Thank you." }),
  maxPriceUsdMicros: 600_000n,   // the most the user agreed to: 0.60 USD
  onEvent: (e, d) => console.log("·", e),
});

if (result.status === "delivered") {
  console.log(result.body);                  // the seller's answer
  console.log(result.receipt?.receiptHash);  // verify it at /#/proof/card/<receiptHash>
} else {
  console.log("not delivered:", result.status, result.payment.state);
}
```

What `hire()` does, in order:

1. Sends your request to the seller and expects `402` with a signed checkout.
2. **Checks the checkout before signing anything**: the hash matches, the signer is the seller's on-chain `agentWallet`,
   the payee is that same wallet, it's the `agentId` you picked, `requestHash` binds your exact request, the rail
   matches the registration file, and the price is at most `maxPriceUsdMicros`.
3. Signs a `ClosedMandate` with your agent key for exactly that checkout (cap = price + `maxFeeBps`), plus a pre-signed
   retry with a new nonce.
4. Sends it to the Guardian (`POST /v1/pay`) and long-polls until the payment is settled, refused or expired.
5. Repeats the request to the seller with `X-ChainPe-Payment`. The seller checks the payment itself, which can lag the
   Guardian by a few seconds, so the SDK retries for up to two minutes.
6. Checks the delivery: the body hashes to `deliveryHash` and the seller's `agentWallet` signed it.
7. Asks the Guardian to anchor the receipt (`POST /v1/receipts`).

| Option | Default | What it does |
|---|---|---|
| `seller` | — | A listing from `discover()` or `discoverIds()`. |
| `mandateId` | — | The mandate to spend from. |
| `path` | — | One of the seller's routes. Must be a plain path; anything that could leave the seller's host is refused. |
| `method` | `POST` | HTTP method. |
| `body` | `""` | The exact request body. The seller binds its price to these bytes. |
| `maxPriceUsdMicros` | none | Refuse a checkout above this. **Set it** to whatever price the user approved. |
| `waitMs` | `180000` | How long to wait for the Guardian. |
| `retries` | `1` | Pre-signed retries for the same checkout (the Guardian accepts at most 2). |
| `onEvent` | none | Progress callback: `quote`, `guardian`, `guardian_unreachable`, `awaiting_approval`, `settled`. |
| `onApproval` | none | See Step 5. |
| `transport` | HTTP | Send the same request another way, such as A2A. See [A2A integration](a2a.md). |

### Results and errors

`hire()` **returns** when the payment flow reached an end state:

| `status` | Meaning | Was money spent? |
|---|---|---|
| `delivered` | Paid, delivered, receipt anchored. `body`, `deliveryHash`, `sellerSig` and `receipt` are set. | Yes |
| `refused` | A Guardian check failed (`REFUSED`; the reason is in `payment.refusal.code`), the co-signer refused, or the reservation was released or expired. | No, as of the return. If you passed `retries`, check `payment.state` with the Guardian later: it may still use a pre-signed retry. |
| `awaiting_approval` | Above the approval threshold, and you passed no `onApproval`. | Not yet |
| `failed` | Ran out of `waitMs` without an end state. Check `payment.state` with the Guardian later. | Maybe; check |

It **throws** a `HireError` when something is wrong with the other side. `err.stage` tells you where:

| `stage` | Typical cause |
|---|---|
| `quote` | The seller didn't answer `402` (it's down, or the path isn't a paid route). |
| `verify` | The checkout failed a check: wrong signer or payee, wrong `agentId`, request mismatch, rail mismatch, price above your cap, bad path. Nothing was paid. |
| `guardian` | `POST /v1/pay` itself was rejected: bad token (`401`), a malformed request (`422 BAD_REQUEST`), or this checkout was already submitted (`409`). `err.detail` has the Guardian's answer. Mandate and payee checks run after the Guardian accepts the request, so those come back as `status: "refused"`, not as an error. |
| `deliver` | Paid, but the seller didn't deliver in time or the delivery didn't verify. Dispute it (Step 6). |
| `receipt` | Delivered, but anchoring failed. The Guardian retries anchoring on its own. |

```ts
import { HireError } from "@chainpe/buyer";

try {
  await sdk.hire({ /* … */ });
} catch (e) {
  if (e instanceof HireError) console.error(e.stage, e.message, e.detail);
  else throw e;
}
```

## Step 5. Payments that need the principal's approval

If a payment is above the mandate's `approvalThreshold`, the Guardian holds it in `AWAITING_APPROVAL`. The principal
then signs an EIP-712 `Approval` for exactly that payee, payer and amount, and the Guardian carries on.

Pass `onApproval` to handle it inside `hire()`. It's called once, with the checkout hash:

```ts
await sdk.hire({
  // …
  onApproval: async (checkoutHash) => {
    // 1. GET  {guardianUrl}/v1/payments/{checkoutHash}/approval   → what to sign
    // 2. have the principal sign it (their wallet, not the agent)
    // 3. POST {guardianUrl}/v1/approvals  { checkoutHash, approvalSig }
  },
});
```

The explorer's mandate page (`/#/mandate/<mandateId>`) can produce the signature: the principal pastes the JSON from
step 1, signs in MetaMask, and you POST the result in step 3. Without `onApproval`, `hire()` returns
`awaiting_approval`, and the simplest way on is a new `hire()` once you have the principal's go-ahead.

## Step 6. Reviews and disputes

Both are on-chain transactions signed by the agent key, so it needs a little HSK for gas on public networks.

**Leave a review** once a purchase is delivered. It's stored in the ERC-8004 reputation registry with proof of the
payment attached, which is what makes it count as "backed":

```ts
await sdk.feedback({ agentId: seller.agentId, receiptHash: result.receipt!.receiptHash, value: 5 });
```

**Dispute** a receipt within 24 hours of anchoring (the SDK refuses in the last 60 seconds, since the transaction
would likely land too late), once per receipt. Codes are `not_delivered`, `wrong_content`,
`late` and `other`; the note is capped at 280 characters:

```ts
const d = await sdk.dispute({ receiptHash, code: "wrong_content", note: "Returned English, not Korean." });
// keep d.reason: the exact bytes whose hash is on chain
```

A dispute marks the receipt and lowers the seller's payment-backed reputation. It doesn't move money back; there's no
escrow.

## Putting it together

A complete local run, after `npm run dev:up` and the three service terminals from the [quickstart](quickstart-local.md),
and `register-mandate.ts` above:

```ts
// hire-local.ts  (run from the repo root: npx tsx hire-local.ts)
import { readFileSync } from "node:fs";
import type { Hex } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { BuyerSdk, HireError } from "@chainpe/buyer";

const env = JSON.parse(readFileSync(".data/local-env.json", "utf8"));
const { mandateId } = JSON.parse(readFileSync(".data/my-mandate.json", "utf8"));
const MNEMONIC = "test test test test test test test test test test test junk";
const agentKey = `0x${Buffer.from(mnemonicToAccount(MNEMONIC, { addressIndex: 9 }).getHdKey().privateKey!).toString("hex")}` as Hex;

const sdk = new BuyerSdk({
  hskRpcUrl: env.hsk.rpcUrl,
  hskChainId: env.hsk.chainId,
  registries: {
    identity: env.hsk.contracts.IdentityRegistry,
    reputation: env.hsk.contracts.ReputationRegistry,
    receipts: env.hsk.contracts.ReceiptRegistry,
    mandates: env.hsk.contracts.MandateRegistry,
    fromBlock: 0n,
    trustedGuardians: [env.accounts.guardianWriter],
  },
  agentKey,
  guardianUrl: env.guardian.url,
  guardianToken: env.guardian.apiToken,
  local: true,
});

const sellerId = BigInt(env.sellers.find((s: { settlement: string }) => s.settlement === "hsp").agentId);
const { sellers: [seller] } = await sdk.discoverIds([sellerId]);
if (!seller) throw new Error("seller not found");

try {
  const r = await sdk.hire({
    seller,
    mandateId,
    path: "/translate",
    body: JSON.stringify({ text: "Thank you." }),
    maxPriceUsdMicros: 600_000n,
    onEvent: (e) => console.log("·", e),
  });
  console.log(r.status, r.body, r.receipt);
} catch (e) {
  if (e instanceof HireError) console.error("hire failed at", e.stage, "-", e.message);
  throw e;
}
```

## Next

- Hire over A2A instead of plain HTTP: [A2A integration](a2a.md).
- Give the same powers to Claude Desktop: [Claude Desktop (MCP)](claude-desktop-mcp.md).
- Guardian endpoints and states: [Reference](reference.md#guardian-api).
