# Phase 1 Implementation Prompt — Foundation + HSP Mock

> Paste everything below the line into a new Claude Code session started in `/Users/samya/Downloads/chainpeHSK`.

---

You are a senior blockchain protocol engineer and AI-agent infrastructure engineer. You are implementing **Phase 1 (Foundation + HSP mock)** of **ChainPe × HSP**, a submission to the HSK Chain Horizon Hackathon (Seoul), Track 2: *Agent Payments & A2A Settlement*. The submission deadline is Dec 3, 2026, 13:00 KST. Phase 1 is planned for **Nov 25**.

## 0. Ground rules (read first, follow throughout)

1. **The design docs in `docs/` are the source of truth.** Before writing any code, read them in this order: `README.md`, `docs/WINNING-PLAN.md`, `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/HSP-INTEGRATION.md`, `docs/PAYMENT-LIFECYCLE.md`, `docs/CONTRACTS.md`, `docs/DATA-FORMATS.md`, `docs/SECURITY-AND-TESTING.md`, `docs/ROADMAP.md`, `docs/REUSE-MAP.md`, `docs/REFERENCES.md`. If a doc is ambiguous or two docs conflict, **stop and ask me**. Do not guess. If you change any design decision, update the relevant doc in the same change and tell me.
2. **Never invent HSP behaviour.** Every HSP tool name, input field, output field and instruction comes from `docs/reference/hsp-mcp-live-fixtures/tools-list.json` and `get-chain-config.json`, the official docs in `docs/reference/hsp-official-docs/`, or the field notes in `docs/reference/field-notes/`. When the mock has to model something that is not specified (for example the exact JSON shape of an error), mark it in code with `// MOCK-ASSUMPTION:` and list it in `docs/HSP-INTEGRATION.md` under a new "Mock assumptions" heading.
3. **Verify library APIs against installed type definitions**, not memory. This covers `@modelcontextprotocol/sdk`, `viem`, Hardhat and OpenZeppelin 5.x. Pin exact versions after checking them with `npm view <pkg> version`.
4. **No live network actions in Phase 1.** Do not deploy to any public chain and do not call the real HSP server. The one exception is the single VPS access check in §7, and only if I approve that step.
5. **Git.** Do not commit, tag, push or rewrite history. I commit manually. You may run `git init` once, add `.gitignore` before any secret exists, and use read-only git commands.
6. **Secrets.** Never write a private key, API key or token into any tracked file. Provide `.env.example` only. Tests use Hardhat's default accounts or freshly generated keys.
7. **Honesty.** Anything produced by the mock must carry a `mock: true` marker in tool-result metadata, kept outside any object that gets hashed. Nothing in this repo may describe mock output as real HSP.
8. Work in small, verifiable steps. Run the tests after each section. At the end, report what you built, the test counts, any deviations from the docs, and open questions.

## 1. Context in one paragraph

HSP (HashKey Settlement Platform) is reached through a hosted MCP server with 8 tools: `get_chain_config`, `create_order`, `get_order`, `estimate_fee`, `prepare_payment`, `finalize_payment`, `submit_payment`, `query_payment`. It wraps x402 v2 / EIP-3009 USDC payments in AP2 v0.1-style Cart and Payment Mandates. The real server is IP-allowlisted and our access is still pending. That is why Phase 1 builds a **faithful local HSP mock**, so that development until live access arrives (Phases 0–2, Nov 24–26) does not depend on it. Switching to the real server later must be configuration only (`HSP_MODE=mock|live`). ChainPe adds what HSP lacks:
- principal-signed mandates, with every payment reserved on HSK before signing — and, in Prevention mode, a 2-of-2 MPC payer key whose second share (the Reservation Co-signer) only signs against that reservation;
- ERC-8004 identity, so payees are resolved from `agentWallet`;
- co-signed receipts anchored on HSK;
- payment reconciliation, including a rogue-signer alarm.

Contracts run on a local Hardhat chain in Phases 1–2, on **HSK testnet (133)** from Phase 3 (Nov 27), and are deployed **once** to **HSK mainnet (177) on Dec 1** (Phase 7) from code frozen on Nov 30. HSP payments settle on Base Sepolia through HSP; a direct rail uses HSK mainnet Bridged USDC. Phase 1 builds the foundation for all of this. The MPC spike (`docs/prompts/PHASE-0-MPC-SPIKE.md`) runs separately; Phase 1 does not implement the co-signer.

## 2. Phase 1 scope

**In scope:**
- monorepo scaffold
- `packages/core`
- `packages/hsp` (adapter)
- `packages/hsp-mock` (local MCP server)
- `contracts/`: MandateRegistry, ReceiptRegistry, ERC-8004 v2.0.0, MockUSDC with EIP-3009, tests, and a deploy script exercised **only on the local Hardhat network**
- one local end-to-end script covering all 8 tools against the mock, with a real EIP-3009 transfer on the local chain
- VPS preparation, gated on my approval (§7)

**Out of scope** (later phases; do not start them): Guardian, co-signer, seller CLI, buyer SDK/agent, ledger, web app, `/try`, MCP-for-Claude, OKX signer, any testnet or mainnet deployment, any real HSP call. (The landing page/X/roadmap are owner tasks for Nov 25, not part of this prompt.)

## 3. Monorepo scaffold

- Node ≥ 20, npm workspaces, TypeScript (strict, ESM, `moduleResolution: bundler` or `nodenext`, consistent across packages), Vitest, ESLint optional.
- Layout, from `docs/ARCHITECTURE.md` §5:
  ```
  package.json            workspaces: packages/*, apps/*, examples/*, contracts
  tsconfig.base.json
  .gitignore              node_modules, dist, .env*, !.env.example, data/, coverage, typechain-types, artifacts, cache
  .env.example            exactly the keys in docs/ROADMAP.md §4, with comments, no values
  contracts/
  packages/core/  packages/hsp/  packages/hsp-mock/
  e2e/
  ```
  Create empty placeholder folders only for packages that already have content. Do not scaffold later-phase packages.
- Root scripts: `build`, `test`, `test:contracts`, `typecheck`, `mock:hsp` (starts the mock), `e2e:phase1`.

## 4. Contracts (`contracts/`)

Toolchain: match the existing ChainPe repo: Hardhat 2.22.x, `@nomicfoundation/hardhat-toolbox` 5.x (ethers v6, typechain, chai), Solidity **0.8.28**, `viaIR: true`, optimizer runs 1000, OpenZeppelin **5.4.0**. Reference: `/Users/samya/Downloads/chainpe/contracts/hardhat.config.ts`.

1. **`hardhat.config.ts`**:
   - networks `hardhat`, `hskTestnet` (133, `https://testnet.hsk.xyz`) and `hsk` (177, `https://mainnet.hsk.xyz`), with RPC URLs and keys read from env;
   - hardhat-verify `customChains` for Blockscout: 177 → `https://hsk.blockscout.com/api` / `https://hsk.blockscout.com`; 133 → `https://testnet-explorer.hskchain.net/api`.
   - Do not deploy anywhere public.
2. **ERC-8004 v2.0.0**:
   - Fetch Identity and Reputation from `github.com/erc-8004/erc-8004-contracts` (CC0) using `gh api repos/erc-8004/erc-8004-contracts/...`. Keep upstream headers and licenses. Confirm `getVersion()` returns `"2.0.0"`.
   - Confirm the exact names of `register`, `setAgentWallet`, `getAgentWallet`, `giveFeedback` and `getSummary` against the source.
   - Reuse the UUPS bootstrap deploy pattern from `/Users/samya/Downloads/chainpe/contracts/contracts/erc8004/*` and `contracts/scripts/lib/deployErc8004.ts`.
   - Skip the Validation Registry.
   - Record anything that differs from `docs/CONTRACTS.md` §3 in that doc.
3. **`MandateRegistry.sol`**:
   - Implement exactly per `docs/CONTRACTS.md` §1 and the EIP-712 types in `docs/DATA-FORMATS.md` §1–4: storage, `register`, `reserve`, `settle`, `release`, `revoke`, `remaining`, views, events and **custom errors**.
   - Use OpenZeppelin `EIP712` with domain `("ChainPe MandateRegistry", "1")` and `SignatureChecker` for the principal (EOA or ERC-1271).
   - Expose pure/view digest helpers: `hashOpenMandate`, `hashClosedMandate`, `hashApproval`, `hashCheckout`. TypeScript tests use them to prove `core` hashes identically.
   - `reserve` depends only on `IIdentityRegistry.getAgentWallet(uint256)`.
   - Track `activeCount` per mandate so `maxPayments` works (P2 feature; the field must exist and be enforced).
   - **v2 additions** (CONTRACTS.md §1): write-once `reservationByAuthNonce[payer][authNonce]` (`AuthNonceUsed()`), and the `reservationOf(payer, authNonce)` view returning the reservation plus the mandate's `paymentChainId`/`token` — the co-signer depends on it.
4. **`ReceiptRegistry.sol`**:
   - Per `docs/CONTRACTS.md` §2: `anchor` requires a **Settled** reservation with matching fields.
   - One receipt per `paymentRequestIdHash` and per `paymentTxHash`.
   - The acknowledged flag comes from an optional seller `Delivery` signature that must recover to `payTo`. A non-empty but invalid signature reverts.
   - Domain `("ChainPe ReceiptRegistry", "1")`. Include `hashReceipt`, `hashDelivery` and `hashDispute` helpers.
   - **v2 additions**: `Receipt.rail` (0 = HSP, 1 = direct HSK; HSP hash fields zero for rail 1); `dispute(receiptHash, reasonHash, agentSig)` — agent key of the receipt's mandate, once, within 24 h of anchoring; `getReceipt` returns `disputed` and `anchoredAt`; custom errors per CONTRACTS.md §2.
5. **`mocks/MockUSDC.sol`**:
   - Start from `/Users/samya/Downloads/chainpe/contracts/contracts/mocks/MockUSDC.sol`, which currently has only `transferWithAuthorization`.
   - Extend it to cover the EIP-3009 surface Phase 1 needs: `transferWithAuthorization`, `receiveWithAuthorization`, `cancelAuthorization`, `authorizationState`, `AuthorizationUsed` and `AuthorizationCanceled` events, 6 decimals and a public `mint`.
   - Make the EIP-712 name and version constructor parameters, so the same mock can imitate `"USDC"/"2"` (Base Sepolia) and `"USD Coin"/"2"`.
6. **Tests:** at least the full list in `docs/CONTRACTS.md` §4 (including the v2 additions), plus EIP-3009 tests for MockUSDC (transfer, replay, cancel, cancel-then-use fails, expiry). Also deploy a second MockUSDC named `"Bridged USDC"`/`"2"` to imitate the HSK direct rail.
7. **`scripts/deploy.ts`**:
   - Deploys Identity → Reputation → MandateRegistry → ReceiptRegistry.
   - Writes `deployments/<network>.json`.
   - Is idempotent and re-runnable, so the Nov 27 testnet deploy, any testnet redeploys and the Dec 1 mainnet deploy are all just re-runs.
   - Phase 1 runs it **only on `hardhat`/localhost**.
   - Add `scripts/register-sellers.ts` (ERC-8004 `register` + `setAgentWallet`), tested locally.

## 5. `packages/core`

Pure code with no I/O and no secrets.

1. **Networks** (`networks.ts`):
   - Adapt the model from `saxux2/chainpe` `packages/chainpe-sdk/src/networks.ts` (fetch with `gh api repos/saxux2/chainpe/contents/packages/chainpe-sdk/src/networks.ts -H 'Accept: application/vnd.github.raw'`).
   - Identity chains: HSK 133/177, using viem's `hashkeyTestnet`/`hashkey` if present, after checking the installed viem. Payment chains: Base Sepolia 84532 and Ethereum Sepolia 11155111.
   - Add a function that **builds the token list from a `get_chain_config` response**: de-duplicate networks by `chain_id` (base-sepolia appears twice) and use only `payment_protocol: "eip3009"` tokens.
2. **EIP-712 types and hashing** (`eip712.ts`): OpenMandate, ClosedMandate, Approval, Checkout, Receipt (with `rail`), Delivery and Dispute, exactly as in `docs/DATA-FORMATS.md`. Also a pure `decodeTransferWithAuthorization(typedData)` that normalizes hex/number `chainId` (the co-signer and Guardian both use it). Provide typed builders and `hash*` functions using viem `hashTypedData`.
3. **Canonical JSON + SHA-256** (`canonical.ts`), per `docs/HSP-INTEGRATION.md` §9 and `docs/DATA-FORMATS.md` §10:
   - Keys are sorted at every level and arrays keep their order. Output is compact. Strings are not escaped by default, with an `asciiEscape` option for when live golden tests show HSP escapes them. Numbers are kept as given.
   - Exports: `cartHash(cartContents)` and `paymentHash(paymentMandateContents)`, both returning lowercase hex.
   - Tests must include Korean strings and nested objects.
4. **IDs** (`ids.ts`): `newCheckoutId()` returns `"cp-" + 24 random hex chars`; a `requestHash` helper per DATA-FORMATS §3.
5. **AP2 export helpers**: map a Receipt to the AP2-style JSON in DATA-FORMATS §5.
6. **Tests:**
   - Every TypeScript EIP-712 digest equals the Solidity helper's digest. Run against a Hardhat in-process node, or compare to vectors generated in the contract tests.
   - Canonical JSON vectors.
   - Chain-config parsing against `docs/reference/hsp-mcp-live-fixtures/get-chain-config.json`.

## 6. `packages/hsp` (adapter) and `packages/hsp-mock`

### 6.1 Adapter: `packages/hsp`

- An `HspClient` class over `@modelcontextprotocol/sdk` Streamable HTTP. The URL comes from config: `HSP_MCP_URL` when `HSP_MODE=live`, `HSP_MOCK_URL` when mock.
- One typed method per tool. Input and output types are derived from `tools-list.json`; check the field names there, including `structuredContent` vs text.
- Match tool names by suffix, because some clients prefix them.
- Read `structuredContent` when present, otherwise parse the text content.
- On `isError`, throw `HspError { code: number | undefined, message, raw }`, extracting the first 5-digit gateway code from the payload or message. Detect the Cloudflare 403 page as `HspBlockedError` and never retry it.
- Timeouts: default 30 s, `submit_payment` 120 s.
- A **snapshot hook** `onResult(tool, input, output, at)` so later phases can persist every response.
- `query_payment` must require `expected_merchant_name`; `merchant_name` comes from config `HSP_MERCHANT_NAME`.
- No retry loops on business errors. 30043 handling belongs to the Guardian (Phase 3). Just surface the code.

### 6.2 Mock: `packages/hsp-mock`

A local MCP server (Streamable HTTP, default `127.0.0.1:8787`, path `/`, plus `GET /health` → `{"status":"ok"}`).

- **Tool definitions:** load names, descriptions and input schemas directly from `docs/reference/hsp-mcp-live-fixtures/tools-list.json`, so the advertised surface is identical to the live server. Answer `initialize` the way `initialize.json` does, apart from the server name, which must say "mock".
- **`get_chain_config`:** returns the fixture's networks and tokens, duplicate row included. A config option replaces the token addresses with local MockUSDC deployments for local runs.
- **`create_order`:** validate per HSP-INTEGRATION §3:
  - every currency is USD;
  - `display_items` sum to `details.total`;
  - modifier formula;
  - `pay_to` is a 42-char 0x address;
  - `method_data` rows reference enabled tokens;
  - `details.id` is unique per merchant.

  Overwrite `contents.merchant_name` and every `data.pay_to`. Return `merchant_name`, `payment_request_id` (= `details.id`), `flow_id` and `payment_url`. Mark the URL `mock://`.
- **`get_order`:** return the documented fields, including `gas_fee_configs[]` per network with `gas_fee_advanced` true for base-sepolia/arbitrum-sepolia and false for sepolia, plus `cartmandate`.
- **`prepare_payment`:**
  - Reject `payer == pay_to`.
  - Lock a quote with `quote_expires_at = now + 300 s`.
  - Compute `token_total_raw` from the USD total and a configurable `usd_amount_rate` (default `0.9997`, which turns 0.01 USD into 10003), plus `gas_fee` when not advanced.
  - Return an `eip712` `TransferWithAuthorization` whose domain uses the token's name and version from the chain config, `chainId` **as a hex string**, `verifyingContract` = the token, `validAfter: "0"`, `validBefore = now + 3600` and a random 32-byte nonce.
  - Also return `cart_hash` (via `core` canonical hashing of `cartmandate.contents`), `payment_payload` (x402 v2 shape per field notes) and `payment_mandate_contents` (fields per the `submit_payment` description).
- **`finalize_payment`:**
  - Require a 65-byte signature and check that it recovers to the payer over the EIP-712 data.
  - Write the signature into the payload, compute `payment_hash`, build the HS256 `user_authorization` JWT keyed with the payer address string, with claims `iss`, `exp` and `transaction_data: [cart_hash, payment_hash]`.
  - Return `payment_mandate_json`, `payment_hash` and `cart_hash`.
- **`estimate_fee`:** implement per its schema.
- **`submit_payment`:**
  - Return **30043** if the quote has expired or network/asset/payTo differ.
  - Otherwise accept the payment and settle it according to `settlementMode`:
    - `chain` (default for e2e): a relayer key calls `transferWithAuthorization` on the configured chain (local Hardhat MockUSDC), and the real tx hash becomes `tx_signature`.
    - `simulate`: a synthetic tx hash, clearly marked.
- **Status progression** on a timer, with configurable step delays: `payment-submitted → payment-verified → payment-processing → payment-included → payment-safe`. By default it never reaches `payment-finalized`, matching field notes; make that configurable. Support injected `payment-failed` and `payment-timeout` scenarios.
- **`query_payment`:**
  - `attribution_verified` compares `expected_merchant_name` with the stored name and is `true` even when unpaid, reproducing the documented quirk.
  - Return the `payment` object fields (`tx_signature`, `network`, `to_pay_address`, `payer_address`, `status_reason`).
  - Expiry quirks: return **10003** after `cart_expiry`, and optionally **30001** after a configurable delay. An unknown id also returns **10003**.
- **Fault injection** through a small admin HTTP endpoint (`POST /__mock/faults`): force 30043 on the next submit, force failure, freeze status, change `usd_amount_rate`. Later phases use these for the attack and failure tests.
- Every tool result includes `mock: true` in metadata. Every deviation from the live server is commented with `// MOCK-ASSUMPTION:` and documented.

### 6.3 Tests

- Adapter against the mock, for every tool: happy path, the 30043 path, payer == pay_to, display_items mismatch, unknown id, expiry quirks, and the `attribution_verified` quirk.
- Mock schemas are deep-equal to `tools-list.json`.
- Snapshot hook fires for every call.

## 7. VPS preparation (ASK ME BEFORE DOING ANYTHING HERE)

The VPS is a Hostinger KVM 2, Ubuntu 24.04, IPv4 `189.72.154.215`. It will later host the Guardian, sellers and ledger, and it is the IP we asked HSP to allowlist.

1. Before any change, list what is already running (services, containers, open ports, disk) and show me. **Do not modify or stop anything that exists.**
2. After I approve:
   - create a non-root user `chainpe` and `/opt/chainpe`;
   - install Node 20 LTS and Caddy;
   - configure `ufw` to allow only 22, 80 and 443, without breaking existing services;
   - check SSH is key-only, and tell me before changing any SSH setting.
3. Run **one** access check from the VPS: `curl -s -o /dev/null -w '%{http_code}\n' https://mcp-qa.hashkeymerchant.com/health`, plus the same with `-4` and `-6`. Report the codes. Do not retry, because HSP's guide says not to hammer a blocked endpoint.
4. Deploy nothing in Phase 1.

## 8. End-to-end script: `e2e/phase1-mock-flow.ts`

Starts an in-process Hardhat node (or uses `npx hardhat node`), deploys MockUSDC with name `"USDC"` and version `"2"`, mints to a payer, starts `hsp-mock` in `chain` mode pointed at it, then uses `packages/hsp` to run, in order:

`get_chain_config` → `create_order` (`details.id` = `newCheckoutId()`, Korean `display_items` label, `pay_to` = seller) → `get_order` → `prepare_payment` → verify locally:
- `eip712.message.to == pay_to`
- `from == payer`
- `value == token_total_raw`
- `cart_hash` recomputed with `core` equals the returned one

→ sign the `eip712` with viem → `finalize_payment` → recompute `payment_hash` → `submit_payment` → poll `query_payment` until `payment-safe` → assert on the local chain:
- the `Transfer` from payer to seller equals `token_total_raw`;
- `AuthorizationUsed` was emitted.

Print a summary table. Also run one scenario where a 30043 is injected and show the error surfacing correctly.

## 9. Definition of done for Phase 1

- [ ] `npm install && npm run build && npm run typecheck && npm test` pass from a clean checkout.
- [ ] Contract tests cover every item in `docs/CONTRACTS.md` §4 and the MockUSDC EIP-3009 cases; all pass.
- [ ] `core` EIP-712 digests equal the Solidity helpers' digests (tested).
- [ ] Mock tool schemas equal the live `tools-list.json` (tested).
- [ ] Adapter-vs-mock tests pass, including the 30043, expiry and attribution quirks.
- [ ] `npm run e2e:phase1` completes the 8-tool flow with a real EIP-3009 transfer on the local chain, and demonstrates the 30043 path.
- [ ] `deploy.ts` and `register-sellers.ts` run cleanly on local Hardhat and write `deployments/localhost.json`.
- [ ] `.env.example` complete; no secrets in any tracked file; `.gitignore` correct.
- [ ] "Mock assumptions" section added to `docs/HSP-INTEGRATION.md`; any doc deviations recorded.
- [ ] VPS: inventory shown to me; setup done only if I approved; HSP health-check codes reported.
- [ ] Final report: files created, test counts per package, deviations, mock assumptions, open questions, and exactly what Phase 2 (core payment flow on the local chain, Nov 26) and Phase 3 (HSK testnet deploy, Nov 27) need from me: testnet HSK from faucet.hsk.xyz, plus the deployer key in `.env`.
