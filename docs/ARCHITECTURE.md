# Architecture

## 1. System overview

Contracts run on local Hardhat chains (Phases 1–2; Phase 2 uses two nodes — identity/HSK chain 133 and payment chain 84532, ADR-005 D1), then **HSK testnet (133)** (Phases 3–6), then **HSK mainnet (177) from Dec 1** (Phase 7), deployed once from code frozen on Nov 30. The scripts are the same for every network: `HSK_NETWORK=local|testnet|mainnet`. The diagram shows the final mainnet setup.

```
HSK MAINNET (177) ── ERC-8004 IdentityRegistry + ReputationRegistry (v2.0.0, own addresses, Blockscout-verified)
                  ── MandateRegistry  (register · reserve · settle · release · revoke · reservationOf(payer, authNonce))
                  ── ReceiptRegistry  (anchor · dispute; one receipt per payment_request_id)
                  ── Bridged USDC (direct rail, EIP-3009)
        ▲ register/revoke/approve     ▲ reserve/settle/release      ▲ read reservation     ▲ anchor   ▲ getAgentWallet
        │                             │                             │                      │          │
Principal ── apps/web mandate page    │                     RESERVATION CO-SIGNER          │          │
             (MetaMask)               │                     (share B, separate service)    │          │
                                      │                             ▲ 2-party sign (DKLs23)│          │
Buyer agent ── closed mandate ──► GUARDIAN (VPS, allowlisted IP, share A) ─────────────────┘          │
  LLM planner · discover ·            │  rails:  hsp ──► HSP MCP (8 tools) ──► Base Sepolia / Eth Sepolia USDC
  reputation filter                   │          direct-hsk ──► HSK mainnet Bridged USDC
  (also: /try sandbox, Claude MCP)    │  signer backends: mpc (P0, Prevention mode) · local (fallback) · okx (P1)
                                      │
Seller agents (VPS + outside builders) = `chainpe start --settlement hsp` ◄── request / 402 / delivery
   create_order · get_order · query_payment · own RPC transfer check · signed deliveryHash

LEDGER (VPS cron + same library in browser): HSP snapshots · reconciliation · rogue-signer alarm · co-signer refusal log
                                             · payment-backed reputation · disputes · audit export
apps/web: landing · /try (judge sandbox) · /proof (static-capable) · Accountability Card · attack panel · mandate page · agent profiles
```

Only the **VPS** talks to HSP (Guardian + sellers), so **only the VPS IP needs allowlisting**. The co-signer needs only an HSK RPC and a private channel to the Guardian. The buyer agent, the browser and the Mac talk to our own services and public RPCs.

## 2. Components and responsibilities

| Package | Responsibility | Must not |
|---|---|---|
| `packages/node-kit` (Phase 2) | Node-only service helpers: redacting structured logger, fail-closed zod config loader, durable files / JSON-lines, HTTP helpers, dev PKI | Hold state |
| `packages/mpc` (Phase 2) | DKLs23 2-of-2 drivers, bounded wire channel, encrypted share store + idle zeroing, signature assembly (shared by Guardian and co-signer code — never both shares in one process) | Hold a share itself |
| `packages/core` | Network/token config (loaded from `get_chain_config`, never hard-coded for signing); AP2-aligned EIP-712 types (open/closed mandate, checkout, receipt, approval, dispute); canonical JSON + hashing; EIP-3009 decoding; shared types | Contain secrets or I/O |
| `packages/hsp` | Typed MCP client (Streamable HTTP, `@modelcontextprotocol/sdk`), tool wrappers, error-code parsing, status snapshotting | Modify HSP payloads; resubmit stale signatures |
| `packages/hsp-mock` | Local MCP server implementing the 8 tools from `docs/reference/hsp-mcp-live-fixtures/`. Models the schemas, 5-minute quote lock, 30043, status progression to payment-safe, `query_payment` expiry and the `attribution_verified` quirk. Can settle by executing the signed EIP-3009 transfer on a local chain or Base Sepolia. Used in development and tests | Be shown or described as real HSP |
| `packages/guardian` | Payment Agent. Verifies the closed mandate, runs pre-sign checks, calls `reserve`, obtains the signature from its signer backend, finalizes and submits, then settles or releases. Persisted state machine. Rails: `hsp`, `direct-hsk`. Signer backends: `mpc` (share A + co-signer), `local`, `okx` (detection only) | Run an LLM; accept a raw address from the agent; request a signature without a successful `reserve` |
| **`packages/cosigner`** | **Reservation Co-signer**. Holds MPC share B. For each signing session it decodes the EIP-712 `TransferWithAuthorization` itself, then reads `MandateRegistry.reservationOf(payer, authNonce)` on HSK mainnet from its own RPC. It joins the signature only if every rule in DATA-FORMATS.md §11 passes, at most once per nonce. Every refusal is logged and published (`/v1/refusals`) | Trust any field the Guardian supplies besides the raw typed data; hold share A; sign twice for one nonce; run an LLM |
| `packages/seller` | `chainpe` CLI: `init`, `register` (ERC-8004 mint + `setAgentWallet` + registration file), `start --settlement hsp` (reverse proxy: create order → 402 → wait for payment-safe + RPC check → deliver + sign `deliveryHash`) | Deliver before payment-safe **and** its own transfer check |
| `packages/buyer` | SDK (`discover`, `hire`, `dispute`) + LLM agent (planner from the ChainPe agent); agent-key (`cnf`) signing of closed mandates; feedback posting | Hold any payer share |
| `packages/ledger` | Reconciliation (payer-wallet transfers ↔ settled reservations); rogue alarm; co-signer refusal feed; receipt verification (5 steps); payment-backed reputation + disputes; Accountability Card + audit export builders; cron writer of JSON snapshots | Trust the indexer output in the browser; the browser re-verifies |
| `packages/mcp` (P1) | MCP server for Claude Desktop: `find_agents`, `hire_agent`, `mandate_status`, `list_receipts` | Expose keys |
| `packages/sandbox` (Phase 6) | `/try` judge sandbox: `POST /v1/sandbox/hire` + SSE relay, Turnstile server-side, rate limits, kill switch, fixed task list; holds ONLY the sandbox agent key and calls the Guardian like any buyer (ADR-020 D1) | Let a visitor choose payee, amount or network; hold a payer key or share |
| `contracts` | `MandateRegistry`, `ReceiptRegistry`, ERC-8004 v2.0.0 copies, tests, deploy/verify scripts | — |
| `apps/web` | Landing + roadmap, `/try`, `/proof`, Accountability Card, attack panel, mandate page, agent profiles, audit export download | Depend on the VPS for `/proof` verification |
| `examples/sellers` | 3 seller backends behind the CLI | — |

## 3. Trust model

| Actor | Trusted for | Not trusted for | Evidence that keeps it honest |
|---|---|---|---|
| Principal | Defining the mandate, approvals, revocation | — | EIP-712 signatures on HSK |
| LLM planner | Choosing what to buy | Keys, addresses, amounts beyond the mandate | Closed mandate is checked by the Guardian, the contract and the co-signer |
| Agent key (`cnf`) | Signing closed mandates | Moving money | Contract verifies its signature on `reserve` |
| **Guardian** | Running the flow; holding share A | **Producing a payer signature alone** (Prevention mode) | Every payment is reserved on HSK first; the co-signer independently re-checks the reservation |
| **Co-signer** | Holding share B; enforcing "no reservation, no signature" | Initiating payments (it can only join a session the Guardian started) | Deterministic open rules; public refusal log; reads HSK directly |
| HSP Gateway | Verifying and broadcasting the payment | Proving the payment by itself (`attribution_verified` is true on unpaid orders **[T]**) | Our own RPC check of `Transfer` / `AuthorizationUsed` |
| Seller | Delivering; quoting | Choosing an arbitrary `pay_to` | `pay_to` must equal its ERC-8004 `agentWallet` |
| Ledger/indexer (VPS) | Convenience snapshots | Final truth | Browser re-verifies from public RPCs |

**What the system guarantees in Prevention mode:**
- Every payer signature corresponds to a `Reserved` reservation on HSK mainnet whose `payTo`, amount, nonce, validity, token and chain match. The only way around this is for the Guardian and the co-signer to collude.
- `spent + reserved ≤ budget`.
- Payee ∈ allowed set, and `payTo` = the on-chain `agentWallet`.
- The agent and principal signatures are verified.
- Revocation is a principal transaction.

**What it cannot guarantee:**
- That the two services never collude. Today both are run by us; the roadmap is a TEE or an independent operator for the co-signer.
- Anything about wallets that are not MPC wallets (`local`, `okx` backends). For those, the claim falls back to **detection** (rogue alarm). The rogue alarm stays on for all wallets as a second layer.

## 4. Key management

| Key | Where | Chain(s) | Balance |
|---|---|---|---|
| Deployer / contract owner | Owner's machine only | HSK 177 | Deploy gas only |
| HSK writer (Guardian's tx sender for reserve/settle/release/anchor) | VPS env | HSK 177 | ~3 HSK |
| **Payer MPC share A** | Guardian (VPS env, encrypted at rest) | — (address = MPC public key) | — |
| **Payer MPC share B** | Co-signer (separate process, separate user and env; separate host preferred) | — | — |
| Payer MPC address (agent wallet) | — | Base Sepolia, Eth Sepolia, HSK 177 | ~20 test USDC per chain; ~5 Bridged USDC on HSK. It never sends transactions itself: it only signs EIP-3009 authorizations, which HSP's relayer or the Guardian's writer submit |
| Payer float — local signer (fallback / single-key demo) | VPS env | Base Sepolia | small test USDC |
| Payer — OKX Agentic Wallet (P1, detection only) | OKX TEE via the `onchainos` CLI (one-time browser login on the owner's machine — there is no API-key signing endpoint; ADR-020 D3) | Eth Sepolia | test USDC |
| Rogue demo wallet | Demo machine | Base Sepolia | tiny |
| Agent key (`cnf`) | Buyer machine | HSK 177 (also the ERC-8004 feedback `clientAddress`) | small HSK for feedback/dispute txs |
| Seller keys (one per seller; = `agentWallet`) | VPS env | Base/Eth Sepolia + HSK receive; HSK for registration | small HSK |
| Sandbox agent key | VPS env (sandbox only) | none | 0; bound to the sandbox mandate |
| Principal | MetaMask | HSK 177 (signatures, revoke tx) | small HSK |

- Never commit any key. `.env` files are git-ignored.
- The contract owner must not be the Guardian's writer key.
- Share A and share B must never be in the same env file or the same process.

## 5. Folder structure

```
chainpeHSK/
  README.md
  package.json                  npm workspaces: packages/*, apps/*, examples/*
  tsconfig.base.json
  .env.example                  every variable documented, no values
  contracts/
    contracts/MandateRegistry.sol
    contracts/ReceiptRegistry.sol
    contracts/erc8004/          IdentityRegistryUpgradeable.sol, ReputationRegistryUpgradeable.sol (+ proxy/bootstrap)
    test/                       Hardhat tests
    scripts/                    deploy.ts, verify.ts, register-sellers.ts, register-external.ts
    deployments/hsk-mainnet.json, hsk-testnet.json
    hardhat.config.ts           networks: hsk (177), hskTestnet (133); Blockscout customChains
  packages/
    core/  node-kit/  mpc/  hsp/  hsp-mock/  guardian/  cosigner/  seller/  buyer/  ledger/  mcp/
  apps/
    web/                        Vite + React + Tailwind (landing, /try, /proof, /agents, /mandate, /attacks)
  examples/
    sellers/kr-market-data/  translate-en-kr/  sanctions-screen/
  e2e/                          happy-path.ts (+ --variant 30043), direct-hsk.ts, cosigner-refusal.ts, rogue-local.ts, restart-recovery.ts (Phase 2); attacks/*.ts later
  scripts/                      devenv.ts (local multi-chain stack), dev-up.ts, dev-down.ts, seller-dev.ts, gen-abis.mjs
  ops/                          vps/ (Guardian host), cosigner/ (co-signer host runbook + setup.sh)
  docs/                         (this folder)
```

## 6. Integration boundaries

| Boundary | Protocol | Notes |
|---|---|---|
| Guardian/seller ↔ HSP | MCP Streamable HTTP to `https://mcp-qa.hashkeymerchant.com/` (`HSP_MODE=live`) or the local `hsp-mock` (`HSP_MODE=mock`) | Live is IP-allowlisted; protocol `2025-06-18` **[T]** |
| Guardian ↔ Co-signer | **WSS with mutual TLS** (ADR-005 D3/D4): the co-signer pins the Guardian client certificate's SHA-256 fingerprint; the Guardian can pin the server certificate. Carries `sign.req` `{reqId, kind, typedData, claimedDigest, reservationKeyHint, reserveTxHash}` and the DKLs23 rounds (DATA-FORMATS §11). Keygen is a separate one-shot ceremony on its own port | The co-signer re-derives everything from `typedData` and HSK; `reservationKey` is only a lookup hint. Public read-only port: `/health`, `/v1/refusals` |
| Co-signer ↔ HSK | JSON-RPC (own endpoint, not the Guardian's) | Read-only |
| Buyer ↔ seller | HTTP: request → `402` with HSP `flow_id` + signed checkout → buyer obtains payment via the Guardian → retry with `X-ChainPe-Payment: <flow_id>` → `200` + `X-ChainPe-Delivery` (deliveryHash + seller sig) | ChainPe-defined; documented in DATA-FORMATS.md §6 |
| Buyer ↔ Guardian | HTTPS JSON `POST /v1/pay` with closed mandate + agent signature | Authenticated |
| Browser ↔ sandbox (`/try`) → Guardian | `POST /v1/sandbox/hire` + SSE `/v1/sandbox/runs/:h/events` on the **separate sandbox service** (`packages/sandbox`, ADR-020 D1), which calls the Guardian's `/v1/pay` like any buyer and relays its SSE as public-safe events | Turnstile (server-side), per-IP + global limits (SQLite), kill switch, fixed tasks, sandbox mandate only; CORS pinned |
| Guardian/ledger ↔ HSK | JSON-RPC `https://mainnet.hsk.xyz` (+ fallback RPC) | Dedicated nonce manager for the writer key |
| Ledger/browser ↔ payment chains | Public RPCs (Base Sepolia, Eth Sepolia, HSK) | Read-only |
| Principal ↔ HSK | MetaMask | EIP-712 sign + revoke tx |

## 7. Data flow (happy path, condensed)

discover (ERC-8004 + payment-backed reputation) → request → seller `create_order` → `402` → agent signs closed mandate → Guardian: `get_order` + `prepare_payment` → checks → `reserve` (HSK) → **MPC session: co-signer verifies the reservation on HSK → signature** → `finalize_payment` → `submit_payment` → poll `query_payment` → payment-safe + RPC check → `settle` (HSK) → seller delivers + signs `deliveryHash` → `anchor` receipt (HSK) → buyer posts ERC-8004 feedback (or a dispute) → ledger reconciles → `/proof` + Accountability Card.

Direct rail: identical, except the Guardian builds the EIP-3009 authorization for HSK Bridged USDC itself and submits `transferWithAuthorization` on HSK. There are no HSP ids; `checkoutId` is used as the payment request id.

Full state machine: [PAYMENT-LIFECYCLE.md](./PAYMENT-LIFECYCLE.md).

## 8. Extensibility (post-hackathon)

- The co-signer moves into a TEE or is run by an independent operator (or a principal-run co-signer); threshold 2-of-3 with principal recovery.
- Signer backends are pluggable (`mpc`, `local`, `okx`; later a smart account once HSP accepts non-EOA signatures).
- Payment networks come from `get_chain_config`, so switching to HSK when HSP QA supports it is configuration only.
- Settlement providers sit behind the rail interface, so other AP2/x402 gateways and KRW/HKD stablecoins (once licensed) can be added.
