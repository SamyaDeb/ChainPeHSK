# ChainPe × HSP

**Know-Your-Agent settlement for HSP. HSP moves the money. ChainPe proves it.**
Your agent hires other agents under a budget you signed once. The payer key cannot sign without a reservation on HSK mainnet, every delivery is signed, and anyone can re-verify everything in a browser. Any developer can sell to agents in one command.

Built for the **HSK Chain Horizon Hackathon · Seoul — Track 2: Agent Payments & A2A Settlement** (deadline Dec 3, 2026, 13:00 KST).

> Status (Nov 30): **contracts live on HSK mainnet** (above). Nov 26: **Phases 0–6 done**, contracts **frozen** (tag `contracts-frozen-2026-11-30`), **live HSP payments on
> HSP QA** (first payment-safe payment Nov 25, ADR-024). Next: the HSK mainnet deploy and the final evidence batch (Dec 1). See [docs/PROGRESS.md](./docs/PROGRESS.md), [docs/decisions/](./docs/decisions) and [docs/MANUAL-TASKS.md](./docs/MANUAL-TASKS.md). All design documents are in [`docs/`](./docs).
> Plan: Phase 0 MPC spike Nov 24 · local build Nov 25–26 · HSK testnet + live HSP from Nov 27 · code freeze Nov 30 · **HSK mainnet deploy + final evidence batch Dec 1** · submit Dec 2. See [docs/ROADMAP.md](./docs/ROADMAP.md).

## Live on HSK mainnet (chain 177, deployed 2026-11-30)

| Contract | Address |
|---|---|
| IdentityRegistry (ERC-8004) | [`0xC4893c235699E8Eb071972fC21DEba81131c2783`](https://hsk.blockscout.com/address/0xC4893c235699E8Eb071972fC21DEba81131c2783) |
| ReputationRegistry (ERC-8004) | [`0xC025cf92b31Dd7a313F269a4f711d6baE54663b6`](https://hsk.blockscout.com/address/0xC025cf92b31Dd7a313F269a4f711d6baE54663b6) |
| MandateRegistry | [`0x84120F91F829A8328ace664D0dB0a4093e21849f`](https://hsk.blockscout.com/address/0x84120F91F829A8328ace664D0dB0a4093e21849f) |
| ReceiptRegistry | [`0xeF5736be129C46d92E4d217B9e81Dc8F3E3515D0`](https://hsk.blockscout.com/address/0xeF5736be129C46d92E4d217B9e81Dc8F3E3515D0) |

The frozen contracts (`contracts-frozen-2026-11-30`, runtime bytecode matches `FROZEN.json` on-chain). Both ERC-8004 proxies
are owned by a cold wallet. Seller agents 0, 1 and 3 are registered (2 is an unused orphan). No mainnet payments have run yet.
Every address, tx and HSK spent: [docs/evidence/mainnet-deploy.md](./docs/evidence/mainnet-deploy.md).

## Judge quickstart (2 minutes, no wallet)
1. Open **⟨url⟩/try** → pick a task → solve the captcha → **Hire**. Watch the timeline. Every step has an explorer link:
   reserve (HSK) → co-sign (MPC 2-of-2) → payment → settle → delivery → receipt anchored. It ends on the
   **Accountability Card**, verified in your browser.
2. Open **⟨url⟩/proof** → any row → **Verify** (5 steps from public RPCs) → the Card → **Download statement** (the audit
   export).
3. The **attack panel** (`#/attacks`): A1–A5 + the rogue signer, each with its on-chain evidence.
4. Run it yourself: `npm install && npm run build && npm run e2e:phase6` (local rehearsal chains, ≈ 10 min), or
   `npm run regress` for everything.
5. As a seller: `docs/runbooks/outside-seller.md`. As an agent in Claude Desktop: `docs/runbooks/claude-desktop.md`.

Labels you will see: **HSP mock** (our mock, never counted as HSP), **direct HSK rail (not HSP)**, **okx (mock — no API
key)**, **self-test outside seller**, **outside seller (identity not vetted)**. Signer modes: `mpc` = Prevention,
`local` / `okx` = detection only.

### Phase 6 commands
| Command | What |
|---|---|
| `npm run regress` | everything, one pass: build → typecheck → test → e2e:all → rehearsal:all → e2e:phase4/5/6 (summary table) |
| `npm run e2e:phase6 [-- --network testnet]` | `/try` (captcha → Card, timed) · sandbox abuse + the on-chain budget race · open registry + self-test outside seller · A2A · MCP (stdio) · OKX (mock, labelled) |
| `npm run sandbox:mandate -- register\|show\|rotate` | the `/try` sandbox mandate (≤ 1 test-USDC, sandbox agent key) |
| `npm run register:external -- --serve\|--request\|--bind\|--list` | the open registry (testnet gas paid by us; caps + kill switch) |
| `npm run mcp` | the Claude Desktop MCP server on stdio (`docs/runbooks/claude-desktop.md`) |
| `npm run fork:mainnet` | the Phase 7 dress rehearsal on a LOCAL fork of HSK mainnet 177 (nothing broadcast) + the gas table |
| `npm run freeze:check [-- --onchain]` | the contract freeze (`contracts/FROZEN.json`, ADR-018) |
| `npm run clean-browser` | testnet static build + secret scan + a clean browser profile + axe accessibility |

## Read in this order

0. [docs/WINNING-PLAN.md](./docs/WINNING-PLAN.md) — research and rationale behind plan v2 (merged into the docs below)
1. [docs/PRD.md](./docs/PRD.md) — product, scope, requirements, honest labels
2. [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — components, trust model, folder layout
3. [docs/HSP-INTEGRATION.md](./docs/HSP-INTEGRATION.md) — verified HSP MCP facts and gotchas
4. [docs/PAYMENT-LIFECYCLE.md](./docs/PAYMENT-LIFECYCLE.md) — step-by-step flow + Guardian state machine
5. [docs/CONTRACTS.md](./docs/CONTRACTS.md) — MandateRegistry, ReceiptRegistry, ERC-8004 on HSK mainnet
6. [docs/DATA-FORMATS.md](./docs/DATA-FORMATS.md) — EIP-712 types, HTTP protocol, registration/feedback files
7. [docs/SECURITY-AND-TESTING.md](./docs/SECURITY-AND-TESTING.md) — threats, attacks, tests
8. [docs/DEMO-AND-SUBMISSION.md](./docs/DEMO-AND-SUBMISSION.md) — demo script, remote pitch, submission checklist
9. [docs/ROADMAP.md](./docs/ROADMAP.md) — day plan, cut order, owner actions, env config
10. [docs/REUSE-MAP.md](./docs/REUSE-MAP.md) — what to copy from the existing ChainPe repos
11. [docs/REFERENCES.md](./docs/REFERENCES.md) — sources and saved evidence (`docs/reference/`)

Implementation prompts, one per phase: [docs/prompts/](./docs/prompts) — to build Phases 0 + 1 autonomously in one session, paste [AUTONOMOUS-PHASE-0-1.md](./docs/prompts/AUTONOMOUS-PHASE-0-1.md) (it drives [PHASE-0-MPC-SPIKE.md](./docs/prompts/PHASE-0-MPC-SPIKE.md) and [PHASE-1.md](./docs/prompts/PHASE-1.md)). Phase 2: [AUTONOMOUS-PHASE-2.md](./docs/prompts/AUTONOMOUS-PHASE-2.md). Phase 3: [AUTONOMOUS-PHASE-3.md](./docs/prompts/AUTONOMOUS-PHASE-3.md). Phase 4: [AUTONOMOUS-PHASE-4.md](./docs/prompts/AUTONOMOUS-PHASE-4.md). Phase 5: [AUTONOMOUS-PHASE-5.md](./docs/prompts/AUTONOMOUS-PHASE-5.md). Phase 6: [AUTONOMOUS-PHASE-6.md](./docs/prompts/AUTONOMOUS-PHASE-6.md). Phase 7: [AUTONOMOUS-PHASE-7.md](./docs/prompts/AUTONOMOUS-PHASE-7.md).

## Honest scope

HSP payments settle on Base Sepolia / Ethereum Sepolia through HSP's QA environment; contracts, identity, reservations, receipts and a direct payment rail live on HSK mainnet (177). The Guardian and the Reservation Co-signer are separate deterministic services, both run by us today. Unreserved signatures are prevented unless the two collude, and detected in any case. Mandates are AP2-aligned (EIP-712 profile). Reputation is payment-backed, not Sybil-proof.

## Testnet (Phase 3)

HSK testnet 133 + Base Sepolia, same code paths as mainnet. Every tx path checks the chain id against an allowlist
(`31337, 133, 84532, 11155111`) before signing and holds gas/USDC in a session spend ledger. Runbook: **docs/runbooks/deploy.md**.

```bash
npm run preflight -- --init   # once: role keys → git-ignored .env / .env.cosigner (never overwritten), testnet MPC keygen
npm run preflight             # read-only go/no-go table (RPCs, balances, USDC domains, live-HSP gate, co-signer)
npm run deploy:testnet && npm run verify:testnet && npm run register:testnet
npm run testnet:up && npm run e2e:testnet && npm run e2e:testnet:restart && npm run testnet:down
npm run go-live               # only once HSP confirms the allowlist (see docs/MANUAL-TASKS.md)
npm run rehearsal:all         # the whole pipeline above on local chains that imitate 133 + 84532 (no public funds)
```

On testnet the co-signer runs as a separate **local** process: both MPC shares are on one machine, so this is **not
2-of-2 security** (ADR-007 D7); mainnet refuses that setup. HSP payments are **HSP mock** unless the allowlist gate is open (it is open since Nov 25 for our IPv4 egress; ADR-024).

## Develop (Phases 1–2)

Node ≥ 22.15 (ADR-005). Everything runs locally — two Hardhat chains (HSK-like 133, Base-Sepolia-like 84532) and the HSP
**mock**; no public chain, no real HSP, no LLM (unless you opt into `smoke:llm`).

```bash
npm install
npm run build && npm run typecheck && npm test     # contracts (Hardhat) + every package (Vitest, incl. local-chain tests)
npm run e2e:all        # Phase 1 + all Phase 2 e2e: happy path, 30043 variant, co-signer refusals, direct rail, rogue, restart
```

Individual Phase 2 e2e (each starts its own isolated local stack and tears it down):

| Script | Shows |
|---|---|
| `npm run e2e:phase2` | buyer → 402 → reserve (HSK) → MPC co-sign → HSP mock pays (84532) → settle → seller delivers → acknowledged receipt → verified → feedback |
| `npm run e2e:30043` | 30043 at submit → query first → co-signed `cancelAuthorization` → release → re-prepare (new nonce) → success |
| `npm run e2e:cosigner-refusal` | a compromised Guardian is refused: NO_RESERVATION, AMOUNT, PAYTO, CHAIN_TOKEN, STATUS, REPLAY, DIGEST — no signature exists; `/v1/refusals` |
| `npm run e2e:direct-hsk` | the same purchase on the **direct HSK rail (not HSP)**, receipt `rail = 1` |
| `npm run e2e:rogue-local` | a single-key payer pays without reserving → reconciliation `VIOLATION` |
| `npm run e2e:restart` | Guardian killed after SIGNED (resumes) and after SIGNING (cancel + release) |
| `npm run e2e:dispute` | purchase → feedback → T22 griefing refused → dispute at exactly anchoredAt + 24 h → §9 score drop → Guardian DISPUTED → Card + export show it |

Phase 5 (Accountability Card, audit export, disputes, profiles):

```bash
npm run e2e:phase5                         # rehearsal: both rails + dispute + cron (cards, exports) + verify-export + Playwright
npm run e2e:phase5 -- --network testnet    # the same on the running testnet stack (tops roles up first; HSP mock)
npm run verify-export -- --latest          # re-run the 5 steps for every row of every published statement
npm run buyer:dispute -- 0x<receiptHash> --code wrong_content --note "…"   # agent-key dispute (≤ 24 h after anchoring)
npm run measure:run-cost -- --since <iso> --until <iso>                    # real per-role testnet cost from the spend ledger
```
On `/proof`: **Card** per payment (`#/proof/card/<receiptHash>`), **Download statement** per mandate (JSON + CSV,
byte-identical to the cron's file), the amber **disputed** badge. Full profiles: `#/agents/<id>`. A principal's own
statement: `#/mandate/<mandateId>`.

Interactive local stack (separate terminals; the two MPC parties run as separate processes with separate env files and dirs):

```bash
npm run dev:up       # nodes + deploy + sellers + MPC keygen + funds + hsp-mock → .data/local-env.json
npm run cosigner     # Reservation Co-signer (share B)   — packages/cosigner/.data/dev/
npm run guardian     # Guardian / Payment Agent (share A) — packages/guardian/.data/dev/
npm run seller       # example EN→KR backend + both sellers (hsp :9101, direct-hsk :9102)
npm run dev:down
```

| Path | What |
|---|---|
| `contracts/` | MandateRegistry, ReceiptRegistry, ERC-8004 v2.0.0 (vendored), MockUSDC (EIP-3009), deploy scripts |
| `packages/core` | network/token config, AP2-aligned EIP-712 types + hashes, canonical JSON (HSP hashes), ids, typed ABIs |
| `packages/hsp` / `packages/hsp-mock` | typed client for HSP's 8 MCP tools (`HSP_MODE=mock\|live`) / local HSP mock (dev + tests only) |
| `packages/node-kit` | redacting logger, fail-closed config loader, durable files, HTTP helpers, dev PKI |
| `packages/mpc` | 2-of-2 DKLs23 drivers, bounded channel, encrypted share store |
| `packages/cosigner` | Reservation Co-signer (share B): DATA-FORMATS §11 rules from on-chain reads, mTLS WSS, `/v1/refusals`, keygen CLI |
| `packages/guardian` | Payment Agent: persisted state machine, both rails, signer backends `mpc` / `local` / `okx` (stub), HTTP API |
| `packages/seller` | `chainpe init / register / start --settlement hsp\|direct-hsk` |
| `packages/buyer` | SDK `discover / hire / feedback / dispute` + offline planner (default) / optional LLM planner |
| `packages/ledger` | minimal reconciliation (VIOLATION / STALE / INCONSISTENT) + payment-backed score (Phase 4 extends it) |
| `examples/sellers/translate-en-kr` | stub EN→KR backend behind the seller CLI |
| `e2e/`, `scripts/` | end-to-end scripts, local multi-chain orchestrator (`scripts/devenv.ts`) |
| `spikes/mpc/` | Phase 0 MPC spike (standalone) |
| `ops/vps/`, `ops/cosigner/` | host setup scripts + runbooks (run manually by the owner) |

Third-party notice: the MPC packages use `@silencelaboratories/dkls-wasm-ll-node`, licensed under the Silence Laboratories
Non-Commercial Use License — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and ADR-001.
