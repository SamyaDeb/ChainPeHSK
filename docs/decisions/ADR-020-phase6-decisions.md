# ADR-020 — Phase 6 decisions D1–D8 (judge sandbox, captcha, OKX, open registry, MCP, A2A, mainnet fork, freeze)

- **Status:** accepted (2026-11-25, Phase 6 autonomous session)
- **Process (§4 of the Phase 6 prompt):**
  - One batched debate for all eight decisions: framing (`decisions-phase6.md`, summarised below), primary-source research
    by two research subagents (saved under `docs/reference/okx/`, `docs/reference/a2a/`, `docs/reference/turnstile/`,
    `docs/reference/mcp/`), two advocates in parallel (A: "minimise Dec-1 risk and attack surface"; B: "judge-legible,
    interoperable, real integrations"), one rebuttal round each on the decisions they disagreed on (D3, D4), and one
    independent judge with no access to the lead's leaning.
  - The lead implemented the verdicts. Two judge refinements are overridden (marked **override** below, with the reason).

## D1 — where the /try sandbox backend runs
- **Verdict: a separate thin service, `packages/sandbox`** (both advocates, judge).
  - It holds ONLY the sandbox agent key. It calls the Guardian's authenticated `POST /v1/pay` like any buyer (through the
    buyer SDK), so `/try` exercises the real buyer path. The Guardian gets no new public write route.
  - It relays the Guardian's authenticated §7 SSE stream as public-safe events on its own
    `GET /v1/sandbox/runs/:checkoutHash/events`: state names, times, format-validated tx hashes and chain ids, fixed
    stage texts. Never signatures, tokens, free-text RPC / HSP errors, or the visitor's input (`publicDetail`, tested).
  - The browser talks only to the sandbox. CORS is pinned to `SANDBOX_WEB_ORIGIN`. The sandbox has its own kill switch,
    so pausing it never touches real payments.
- **Judge refinement, partly overridden:** "add tx hashes only after checking them against the run's own payment".
  The hashes come from our own Guardian's record of this run and are format-checked. The `/try` page links them to the
  explorer, and the run ends on the Card, which re-verifies every hash in the browser (5 steps, public RPCs). A second
  on-server verification would only duplicate that.
- **Deviation:** ARCHITECTURE §2 placed `POST /v1/sandbox/hire` on the Guardian. It now lives on the sandbox service
  (ARCHITECTURE updated). The browser follows the sandbox's relay of the Guardian SSE, not the Guardian directly.

## D2 — captcha and rate-limit store
- **Verdict: Cloudflare Turnstile + SQLite (better-sqlite3, as the Guardian), fail closed.**
  - The owner was already asked for `TURNSTILE_SECRET`. Cloudflare's official test keys (always-pass / always-fail /
    already-spent; dummy token `XXXX.DUMMY.TOKEN.XXXX`) make CI deterministic. They are labelled "Turnstile test keys",
    and the config refuses them on mainnet.
  - Verification is server-side `siteverify`. It fails closed on a network error, a non-200, a malformed answer, an
    over-long token, or (real keys only) a hostname that is not the pinned one.
  - The store does each check-and-increment in one transaction, in WAL mode. It persists across restarts. If the store
    is unusable, the request is refused (`store_unavailable`).
- **Judge refinement adopted:** no visitor IP is stored in plain text, only a salted SHA-256 (tested).
- **Note:** both advocates said `node:sqlite`. The Guardian actually uses `better-sqlite3` 13.2.0, so the same pinned
  dependency is reused (no new dependency).

## D3 — OKX integration path
- **Verdict: drive the `onchainos` CLI. The backend is opt-in and fenced, with a recorded-contract mock** (the
  advocates converged after the rebuttal; judge).
- **Research facts** (docs/reference/okx/README.md):
  - The OKX Agentic Wallet signs EIP-712 inside a TEE and lists Sepolia 11155111. It does so **only** through the CLI,
    after a one-time browser login.
  - The documented HMAC Open API has no signing endpoint. The `/priapi` endpoints are undocumented. There is no
    idempotency key.
  - So **the prompt's "HMAC request auth" does not apply** (deviation, recorded). PRD assumption A5 (a headless API-key
    login) is **disproved**.
- **Rules:**
  - The CLI runs with no shell (argv array) and a timeout. Only a 65-byte `signature` is accepted, and it must recover to
    the OKX wallet.
  - A journal allows one signature per (kind, authorizer, EIP-3009 nonce). The same digest returns the stored signature;
    a different digest for a journalled nonce is refused.
  - Retries happen only on transport errors, at most 2, with the same digest.
  - Chain allowlist: Eth Sepolia only. Detection only: the payer is in the rogue alarm's watched set, and it is never
    called Prevention.
  - The default signer stays `mpc`. `/try` and MCP never select `okx`. The OKX login happens on the owner's machine, not
    on the VPS.
  - Without an OKX login the backend runs as the recorded-contract mock, labelled "okx (mock — no API key)".
- **Judge refinement, overridden:** "if the pinned version check fails, fall back to the labelled mock". A Guardian
  configured for the real CLI that silently switched to a mock would misreport its own signer. Instead it **refuses to
  start** (fail closed). The mock is chosen only explicitly (`OKX_MODE=mock`).

## D4 — open registry: signed request, expiry, mainnet replay
- **Verdict: a chain-bound `RegisterRequest`** (judge, after the advocates crossed over).
  - EIP-712 domain `{name: "ChainPe Open Registry", version: "1", chainId}`. Message
    `RegisterRequest{agentWallet, agentURIHash, nonce, expiresAt}`.
  - The bind step needs the seller's own ERC-8004 `AgentWalletSet` signature, which has a deadline ≤ now + 5 min. So the
    seller is necessarily online on every chain, and one command (`chainpe register --open --registry <url>`) signs
    both. A chain-agnostic request would only let the registrar mint on 177 for a seller who never came back.
  - Expiry is short: 24 h by default, capped at 7 days. The nonce is per chain.
  - **Phase 7: the documented re-sign step.** The seller re-runs the same command against the mainnet registrar. The
    phase plan allows either reuse or a documented re-sign.
- **Kept from the losing position:**
  - Our registrar pays gas, with caps (one registration per agentWallet per network, a global daily cap, a gas cap per
    registration) and a kill switch.
  - A mint whose bind did not complete is "unbound". It is not counted and not hireable.
- Discovery already skips an agent whose wallet is unset. The registrar unsets its own wallet right after minting, so no
  payment can ever reach the registrar.

## D5 — MCP SDK + `hire_agent` confirmation
- **Verdict: `@modelcontextprotocol/sdk` 1.32.2 (installed = latest on npm; already pinned for the HSP client), stdio
  transport.**
  - `confirm` is a boolean, default false. A call without it returns the price and a **server-held, single-use
    `quoteId`** (valid 5 min, bound to the seller, route, body hash and price), and pays nothing.
  - `confirm: true` must echo that `quoteId`. It is refused for a different seller, route or body, a changed price, or a
    reused or expired quote (tested). Elicitation was rejected because client support is uneven.

## D6 — A2A version and the payment mapping
- **Verdict: A2A v0.3.0 with a ChainPe extension URI, and no x402 claim.**
  - v1.0.1 (2026-05-28) is the latest release. But its JSON schema is a non-normative build artifact with no `required`
    arrays. v0.3.0 has the normative draft-07 schema, which is saved and validated against (with Ajv 8.20.0, a root dev
    dependency for tests only). DATA-FORMATS §8 already says "0.3.0".
  - An unpaid `message/send` returns a Task in `input-required` whose status message carries
    `io.chainpe.payment.status: "payment-required"` and the 402 body (the seller-signed checkout) as a DataPart.
  - A paid call puts the `X-ChainPe-Payment` claim in `message.metadata`. It returns a Task in `completed` with the
    delivery as an artifact and `deliveryHash` + `sellerSig` in metadata.
  - `docs/runbooks/outside-seller.md` has a table mapping `io.chainpe.*` keys to their nearest `x402.*` counterparts. It
    states that the flows are **similar but do not interoperate**: buyers must use the HSP / ChainPe flow.

## D7 — the mainnet-fork tool
- **Verdict: a Hardhat node forking HSK mainnet 177 at a pinned recent block, with the base fee set to the measured
  500 gwei; impersonation on the fork only.**
- A guard test proves:
  - the sender's RPC is loopback and answers chain id 177;
  - the real mainnet RPC is never a sender RPC;
  - the real mainnet deployer key is not in the fork run's environment.
- **Judge refinement adopted:** the fork block and fork RPC are printed and recorded in the gas table.

## D8 — what `contracts/FROZEN.json` hashes
- **Verdict: the full manifest.** Per contract:
  - the source file hashes, including the vendored ERC-8004 and OpenZeppelin sources;
  - the compiler settings;
  - the creation bytecode keccak;
  - the runtime bytecode keccak with solc `immutableReferences` zeroed;
  - the testnet address and its `eth_getCode` hash with the same positions zeroed (proxies: the implementation behind the
    EIP-1967 slot).
- `freeze:check` recompiles and fails on any difference. The mainnet deploy refuses creation bytecode that is not in
  `FROZEN.json` (checked before each tx) and re-runs the `eth_getCode` comparison after deploying (judge refinement,
  adopted).

## How to reverse
Each decision is local:
- D1: the sandbox is one process; removing it removes `/try`'s live mode only.
- D2: the store is one file.
- D3: `SIGNER_BACKEND` is a config switch.
- D4: the registry is a script plus an optional server mode.
- D5: the tools are one module.
- D6: the A2A routes are additive on the seller.
- D7, D8: scripts and tests only, with no contract change.
