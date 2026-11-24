# OKX Agentic Wallet (Onchain OS) — what the `okx` signer backend relies on

Researched 2026-11-25 from primary sources: the official docs at https://web3.okx.com/onchainos/dev-docs/… and the CLI
source at https://github.com/okx/onchainos-skills (commit `a5ce05f6`, 2026-11-24, read only). Everything not confirmed
against a real OKX login is marked `OKX-ASSUMPTION` in the code.

## Products
- https://web3.okx.com/onchainos/dev-docs/wallet/product-and-service — "Onchain OS offers two services: Agentic Wallet and
  Wallet API." The Wallet API (Open API, HMAC) covers "check balances, send transactions, and track on-chain activity":
  Check Balance, Broadcast Transactions and Transaction History. **It has no signing endpoint.**
- The old WaaS docs (https://web3.okx.com/build/docs/waas/rest-authentication) return 404. There is no product named
  "Wallet-as-a-Service" or "Agent Trade Kit" in the current docs.

## EIP-712 signing — only through the `onchainos` CLI
From `skills/okx-agentic-wallet/references/wallet-cli-reference.md`:
```
onchainos wallet sign-message --chain <chain> --from <address> --message <message> [--type <type>] [--force]
| `--type` | No | `personal` (default, EVM + Solana) or `eip712` (EVM only — Solana returns an error). |
Returns `signature` (hex on EVM; base58 on Solana, plus `publicKey`).
```
"a Permit / Permit2 approval can return `confirming` with `scene=approval_code_sent`" (pauses for e-mail verification).

Under the CLI are **undocumented** private endpoints (`cli/src/commands/agentic_wallet/sign.rs`), which we do NOT call:
```
POST /priapi/v5/wallet/agentic/pre-transaction/gen-msg-hash
  {"chainIndex": chain_index, "payload": [{"msgType": "eip712", "message": typed_data}]}   → data[0].msgHash
POST /priapi/v5/wallet/agentic/pre-transaction/sign-msg
  {"chainIndex", "from", "sessionCert", "payload": [{"signType": "eip712", "message": typed_data, "sessionSignature"}]}
  → data[0].signature          (test fixture: json!([{ "signature": "0xabc123" }]))
```
A dedicated EIP-3009 path (`cli/src/commands/payment/dispatcher.rs`, `tee_sign_eip3009`) sends flat fields
`chainIndex, from, to, value, validAfter:"0", validBefore, nonce, verifyingContract` and "The TEE looks up `domainHash` by
token name/version internally". We use the generic `eip712` path (explicit domain) instead.

## Chains
https://web3.okx.com/onchainos/dev-docs/home/supported-chain lists **"Sepolia | ✓ | 11155111"** under Agentic Wallet → EVM
Networks. It is not listed for the Open API. There is no separate sandbox (the documented testnet is X Layer testnet 1952).

## Auth
- Open API (HMAC, https://web3.okx.com/onchainos/dev-docs/home/api-access-and-usage): headers `OK-ACCESS-KEY`,
  `OK-ACCESS-TIMESTAMP` (ISO, e.g. `2020-12-08T09:08:57.715Z`), `OK-ACCESS-PASSPHRASE`, `OK-ACCESS-SIGN` =
  Base64(HMAC-SHA256(timestamp + method + requestPath + body, SecretKey)); "must not differ from the server time by more
  than 30 seconds". `OK-ACCESS-PROJECT` does not appear on that page.
- **Agentic Wallet signing does not use HMAC.** `cli/src/client.rs` sends `Authorization: Bearer <accessToken>` plus a
  local Ed25519 session key; login is a one-time browser flow (even "API Key" login: "Your Agent will return a login URL.
  Open it… Click API Key… enter your API Key, Secret Key, and Passphrase"). Sessions expire.

## Rate limits / idempotency
- No rate limits documented for signing; the CLI handles HTTP 429 with backoff. "Each developer account supports up to 3
  projects, and each project supports up to 3 API keys."
- **No idempotency key** on the signing calls. Replay protection is the EIP-3009 `nonce` + `validBefore`. ChainPe keeps its
  own one-signature-per-authNonce journal (ADR-020 D3).

## Key custody — the exact claim we may make
- "key generation, storage, and signing all happen inside TEE. No one can touch the private key, not even OKX."
  (https://web3.okx.com/onchainos/dev-docs/home/agentic-wallet-overview)
- "Private key generation, storage, and signing are completed entirely within a TEE secure environment."
  (product-and-service page)
- No MPC is claimed. **Our wording: "OKX states that keys are generated, stored and used for signing inside a server-side
  TEE."** We never call it Prevention mode: OKX signs whatever the logged-in agent asks, so the `okx` backend is
  **detection only** (the rogue alarm), as ARCHITECTURE §3 says.
