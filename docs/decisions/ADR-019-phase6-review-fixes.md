# ADR-019 — Phase 6 end-of-phase review fixes (three fresh reviewers)

- **Status:** accepted (2026-11-25)
- **Process:** three reviewer subagents ran in parallel, with no access to the lead's reasoning:
  - (a) sandbox + registry abuse;
  - (b) signer + integration safety;
  - (c) mainnet readiness.
- The lead verified every finding against the code before fixing it.
- **Totals:** 5 HIGH, 9 MED, 16 LOW. All HIGH and MED are fixed, with tests where the behaviour is local. Two are owner
  actions (c-H2). The LOWs are fixed or recorded below.

## (a) /try sandbox + open registry
| # | Sev | Finding (verified) | Fix |
|---|---|---|---|
| H1 | HIGH | `/v1/registry/bind` broadcast a reverting `setAgentWallet` for any bogus signature: an explicit gas limit skips estimation, so the registrar paid 1.5 M gas per call (a gas drain) | The AgentWalletSet signature is recovered OFF-chain: it must be the seller's wallet, the owner must be the registrar, and the deadline must be within now … now + 300 s, all before any tx. ≤ 3 failed binds per identity, ≤ 30 per day; refusals are logged as `bind-refused` |
| H2 | HIGH | Concurrent requests passed every cap (the checks read the log, which is written at the end); a crash between mint and unset left an unlogged identity payable to the registrar | `request()` / `bind()` run one at a time (a mutex). A `pending` row is written before any network I/O and is counted by every cap, and a second `pending` row once minted. An identity is never invisible |
| M1 | MED | agentURI fetch: SSRF to private hosts (only literal loopback names were blocked); the whole body was read before the size check; error details leaked | DNS-resolved addresses must all be public (`isPrivateAddress`, tested: loopback, RFC 1918, link-local, CGNAT, ULA, multicast, IPv4-mapped). The body is streamed with a 16 KiB abort, redirects are refused, and the caller gets a generic error. Residual (recorded): DNS rebinding between the lookup and the fetch |
| M2 | MED | The rate-limit hit was recorded before the captcha, so bogus tokens could burn the global daily cap | A cheap in-memory per-IP pre-throttle (30/h) runs before the captcha. The real per-IP + global limits are recorded only after a passing captcha (tested: 5 bogus tokens do not use the one slot) |
| L1 | LOW | IPv6 rotation inside a /64 evaded the per-IP limit; `::ffff:a.b.c.d` ≠ `a.b.c.d` | IPv6 is keyed by its /64 and mapped IPv4 is normalised (`ipKey`, tested) |
| L2 | LOW | testnet:up ran the testnet `/try` at 12/h and 40/day per IP, not the T21 3/6 | testnet uses 3/6; only the local rehearsal raises them |
| L3 | LOW | `/status` and `/tasks` unthrottled: an RPC read per call, concurrent `discover()` runs | The budget is cached for 5 s; `discover()` is single-flight |
| L4 | LOW | The timeline said "Co-sign (MPC 2-of-2)" for any signer; "HSP live" came from the seller's own quote flag | The signing step is named from the run's signer (only `mpc` is a co-signer). "HSP live" needs the sandbox to be configured live **and** a non-mock quote |
| L5 | LOW | The Turnstile hostname pin was optional on mainnet | Required on mainnet (config refuses) |
| L6 | LOW | `sandbox:mandate register --force` created a second live 1-USDC mandate | Refused while a live one exists; `rotate` revokes first |
| minor | LOW | Every bad registry request wrote a `refused` row (log spam, published) | Refusals are not logged per request. The cron publishes `unbound` / `bound` rows only |

## (b) signer + integrations
| # | Sev | Finding (verified) | Fix |
|---|---|---|---|
| 1 | HIGH | MCP: the user confirmed the price from the seller's registration file, but the amount paid is the seller-signed 402 checkout. A seller could quote 0.01 and charge up to `maxPerPayment` | `BuyerSdk.hire({maxPriceUsdMicros})` refuses a checkout above the approved price (`HireError("verify")`). MCP passes the held quote's price, and the sandbox passes the task's listed price |
| 2 | MED | `OKX_CHAIN_IDS` was a string denylist ("01" → chain 1; every other mainnet accepted) | A numeric allowlist {11155111, 84532 (the local rehearsal imitation)} in config, intersected again inside `okxSigner` |
| 3 | MED | The OKX mock was published as payer mode `okx`, indistinguishable from a real OKX wallet on `/proof` and Cards | The payer entry carries `label` ("okx (mock — no API key) · detection only"). Rows show it (`signerLabel`), and the Card's `cosigned.scope` names it. Additive: existing Cards and goldens are unchanged |
| 4 | MED | A2A decoded the delivery as UTF-8 and re-encoded it, so a non-UTF-8 body broke the deliveryHash after the seller had marked it served | `bodyBase64` carries the raw bytes the seller hashed and signed |
| 5 | MED | Seller route paths (untrusted) reached the model as prose in the quote text | Discovery accepts only plain route paths (and valid methods / prices). The MCP quote text quotes the cleaned path as seller data |
| 6 | LOW | `new URL(path, baseUrl)` with a registration path like `//other.host/x` left the seller's origin | `hire()` requires a plain path and the same origin |
| 7 | LOW | `FORBIDDEN_IN_MCP` missed `OKX_MOCK_KEY`, `GUARDIAN_PAYMENT_WRITER_KEY`, `HSP_MOCK_RELAYER_KEY`, `SANDBOX_AGENT_KEY` | Added (and the same three to the sandbox's list) |

## (c) mainnet readiness
| # | Sev | Finding (verified) | Fix |
|---|---|---|---|
| H1 | HIGH | `scripts/deploy-testnet.ts` hard-coded `assertSendAllowed(id, 133)`, so the Dec 1 deploy could never run under `CHAINPE_NETWORK=mainnet` | Uses the profile chain (`HSK_TESTNET` = 177 under mainnet) |
| H2 | HIGH | No commit, no tag: `git commit -am` commits nothing, and `git revert HEAD` has nothing to revert | **Owner action** (MANUAL-TASKS). `mainnet-day.md` gains a T-1 gate (`git describe --exact-match contracts-frozen-2026-11-30`, a clean `contracts/`) and uses `git add -A && git commit` |
| H3 | HIGH | `testnet:up` always pointed the Guardian at a loopback co-signer, which the Guardian refuses on 177 | `COSIGNER_REMOTE_URL` + `COSIGNER_REMOTE_CERT_SHA256` (+ production `GUARDIAN_TLS_*`) point it at the separate host, and no local co-signer is started. `CHAINPE_SIGNER=local` is the explicit, labelled detection-only fallback |
| M1 | MED | Preflight floors on 177 were the testnet amounts (0.08 / 0.012 / 0.005 HSK), so GO with far too little | Under the mainnet profile the floors ARE the fork budget (17.5 / 29 / 1.4 / 0.1 HSK). The unused funding table was removed from the patch |
| M2 | MED | `e2e:testnet` on mainnet would send funding txs and run attack scripts; the evidence batch had no command | New `e2e:mainnet -- --hsp N --direct M` (no funding, no attacks, ≤ 30 purchases) |
| M3 | MED | `deploy.md` §6 contradicted `mainnet-day.md` (25 HSK cap, 20/5 HSK, hand edits) | §6 now points to `mainnet-day.md` |
| L1 | LOW | The fork's read proxy forwarded any method to the real 177 RPC | Read methods only; anything else gets 403 |
| L2 | LOW | The fork guard does not tie "fresh keys" to the sender | **Recorded:** `hardhat_metadata` + loopback + fresh unfunded keys make a send to the real 177 impossible in practice. A nonce/balance check against the real RPC is a later hardening |
| L3 | LOW | Nothing re-proved the 177 code against FROZEN after the deploy | `freeze.ts check --onchain mainnet` (`hsk-mainnet.json`; the real Bridged USDC is skipped as not ours), in `mainnet-day.md` |
| L4 | LOW | The fork script's header described only the impersonated holder | Header fixed (holder, else the fork-only slot write) |
| Q3 | info | Not proven by the fork: real nonces, confirmation depth 5, the 50 HSK cap live, base-fee drift, an L1 fee on 177 (none known), mempool / replacement, 429 under live load, Blockscout verification, `OWNER_ADDRESS` transfer, the service processes on 177, real HSP, Bridged USDC acquisition, the real hardfork | Listed in ADR-017 "fidelity limits"; `mainnet-day.md` covers each by a gate or a step |

## How to reverse
Each fix is tagged `ADR-019 <reviewer>-<id>` in the code.
