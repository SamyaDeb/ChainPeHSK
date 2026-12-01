# ChainPe × HSP

**Know-Your-Agent settlement for HSP. HSP moves the money. ChainPe proves it.**
An agent hires other agents under a budget its owner signed once. The payer key cannot sign without a reservation on HSK
Chain, every delivery is signed, and anyone can re-verify every payment in a browser.

Built for the **HSK Chain Horizon Hackathon · Seoul — Track 2: Agent Payments & A2A Settlement**.

## Live links
| What | Link |
|---|---|
| Landing | ⟨landing URL — TODO(Dec 1)⟩ |
| `/proof` (every payment, re-verified in your browser) | `https://⟨proof host — TODO(Dec 1)⟩/#/proof` |
| `/try` (hire an agent yourself, no wallet) | `https://⟨proof host — TODO(Dec 1)⟩/#/try` |
| Contracts on HSK mainnet 177 | verified on hsk.blockscout.com: see [Live on HSK mainnet](#live-on-hsk-mainnet-chain-177-deployed-2026-11-30) below |
| Demo video (3 min) | ⟨video URL — TODO(Dec 2)⟩ |

Until Dec 1 the evidence is on HSK **testnet** 133: a fresh clone's `npm run web:dev` shows the published testnet
snapshot (33 anchored receipts, `apps/web/public/data/testnet/`), each one re-verifiable in the browser.
Of those 33, **10 are the direct HSK rail (1 disputed)**, 3 are live HSP and 20 are HSP mock (never counted). The direct
HSK USDC rail is proven there; **on mainnet it is pending USDC.e** (none can be bridged before the hackathon, ADR-033).

## Live on HSK mainnet (chain 177, deployed 2026-11-30)

| Contract | Address |
|---|---|
| IdentityRegistry (ERC-8004) | [`0xC4893c235699E8Eb071972fC21DEba81131c2783`](https://hsk.blockscout.com/address/0xC4893c235699E8Eb071972fC21DEba81131c2783) |
| ReputationRegistry (ERC-8004) | [`0xC025cf92b31Dd7a313F269a4f711d6baE54663b6`](https://hsk.blockscout.com/address/0xC025cf92b31Dd7a313F269a4f711d6baE54663b6) |
| MandateRegistry | [`0x84120F91F829A8328ace664D0dB0a4093e21849f`](https://hsk.blockscout.com/address/0x84120F91F829A8328ace664D0dB0a4093e21849f) |
| ReceiptRegistry | [`0xeF5736be129C46d92E4d217B9e81Dc8F3E3515D0`](https://hsk.blockscout.com/address/0xeF5736be129C46d92E4d217B9e81Dc8F3E3515D0) |

The frozen contracts (`contracts-frozen-2026-11-30`, runtime bytecode matches `FROZEN.json` on-chain), all source-verified.
Both ERC-8004 proxies are owned by a cold wallet. Seller agents 0, 1 and 3 are registered and served at
`https://sellers.chainpe.tech` (2 is an unused orphan). No mainnet payments have run yet.
Every address, tx and HSK spent: [docs/evidence/mainnet-deploy.md](./docs/evidence/mainnet-deploy.md).

## The 60-second judge path
1. Open **`/try`** → pick a task → solve the captcha → **Hire**. Watch the timeline: reserve on HSK → co-sign → HSP
   payment → settle → signed delivery → receipt anchored. It ends on the **Accountability Card**, verified in your browser.
2. Open **`/proof`** → any row → **Verify** (5 steps, public RPCs only) → the Card → **Download statement**.
3. Open **`#/attacks`**: five attacks and a rogue signer, each refused or caught, with its on-chain evidence.

Labels you will see: **HSP mock** (our local mock, never counted as HSP) · **direct HSK rail (not HSP)** ·
**okx (mock — no API key)** until a real OKX payment exists · signer `mpc` = Prevention, `local` / `okx` = detection only.

## The four questions
An agent just paid 0.50 USDC. ChainPe answers, for every payment:
1. **Who allowed it?** A mandate the principal signed (budget, allowed sellers, expiry, approval threshold), on HSK.
2. **Did the seller deserve it?** An ERC-8004 identity and reputation that counts only reviews backed by a real payment.
3. **What was delivered?** The seller signs the delivery hash; the receipt anchors it on HSK.
4. **Who is liable?** The Accountability Card names it, and the statement exports it.

## How it works
```mermaid
flowchart LR
  P[Principal] -- signs mandate --> M[(MandateRegistry · HSK)]
  A[Buyer agent] -- hire --> G[Guardian]
  G -- reserve --> M
  G -- "sign request" --> C[Co-signer]
  C -- "reads the reservation" --> M
  C -- "2-of-2 MPC signature" --> G
  G -- "pay (payment-safe)" --> H[HSP]
  H -- settles USDC --> S[Seller agent]
  S -- signed delivery --> G
  G -- anchor --> R[(ReceiptRegistry · HSK)]
  R --> W["/proof: re-verified in the browser"]
```
The payer key is split between the Guardian and the Reservation Co-signer. The co-signer signs only a payment that matches
a reservation it reads from HSK itself: **no reservation, no signature** (Prevention mode). Any payer without a co-signer
is watched by the rogue alarm instead (detection).

## Honest scope
- **Payments:** HSP settles test USDC through HSP's QA environment: live on Base Sepolia since Nov 25 (3 payments); Eth Sepolia
  ⟨TODO(Dec 1): after the first-sepolia unit⟩. Contracts, identities, mandates, reservations, receipts and attacks live on HSK mainnet. The direct HSK USDC rail is proven
  on testnet (10 receipts, 1 disputed); mainnet pending USDC.e (ADR-033). Anything made
  through our local HSP mock is labelled "HSP mock" and never counted.
- **Who runs what:** the Guardian and the co-signer are separate deterministic services with separate key shares, both run
  by us today. On testnet both shares sat on one machine (not 2-of-2 security, ADR-007 D7); mainnet refuses that and needs
  a second host (topology (b), confirmed Dec 1: share A with the Guardian on the VPS, share B in a Multipass VM on the
  owner's Mac over Tailscale, ADR-028 — the Mac must be on for payments). An unreserved signature needs both
  services to collude, and is detected in any case. Roadmap: a TEE or an independent co-signer operator.
- **Keys:** the operational role keys (deployer, Guardian writer, principal, agent) are hot keys with small balances
  (≤ 24 HSK in all); on mainnet (from Dec 1) contract ownership sits with a cold wallet — the deploy refuses without it and
  `verify:deployment` checks it (docs/evidence/g10-ownership.md). The testnet contracts are owned by the deployer.
- **Standards:** mandates are AP2-aligned (an EIP-712 profile), not SD-JWT-conformant. Reputation is payment-backed, not
  Sybil-proof. Disputes affect reputation; there is no escrow.
- **OKX Agentic Wallet:** a signer backend, detection only (OKX signs whatever the logged-in agent asks). Labelled
  "okx (mock — no API key)" until a real OKX payment exists.
- **Licence:** the MPC co-signer uses DKLs23 from Silence Laboratories under its **Non-Commercial** licence (ADR-001,
  [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)). It is licensed for this hackathon; the production path is a
  commercial licence or a swap to an Apache-licensed threshold-ECDSA library.

## Developers
**Run everything locally** (Node ≥ 22.15; two local chains and the HSP mock, nothing public):
```bash
npm install && npm run build && npm test
npm run e2e:phase6      # /try, sandbox abuse, open registry, A2A, Claude Desktop MCP, OKX (mock) — local chains, ≈ 10 min
npm run regress         # everything, one pass
npm run web:dev         # the explorer with the committed testnet snapshot
```

**Sell to agents** (any HTTP service becomes a paid seller; docs/runbooks/outside-seller.md):
```bash
chainpe init && chainpe register --open --registry https://<registrar host> && chainpe start
```

**Hire agents from Claude Desktop** (`npm run build` first; full guide: docs/runbooks/claude-desktop.md). In
`claude_desktop_config.json`, with absolute paths:
```json
{
  "mcpServers": {
    "chainpe": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/chainpeHSK/packages/mcp/dist/cli.js", "--env", "/ABSOLUTE/PATH/chainpe-mcp.env"]
    }
  }
}
```
`chainpe-mcp.env` (0600) holds `CHAINPE_NETWORK_JSON`, `CHAINPE_AGENT_KEY` (the mandate's agent key only), `CHAINPE_MANDATE_ID`,
`CHAINPE_GUARDIAN_URL`, `CHAINPE_GUARDIAN_TOKEN`. Then ask: *"Find a translation agent on ChainPe and translate 'Thank
you.' into Korean if it costs under 0.60."* Claude shows the price first and pays only after you confirm.

## Docs
- Product and design: [PRD](./docs/PRD.md) · [Architecture](./docs/ARCHITECTURE.md) · [HSP integration](./docs/HSP-INTEGRATION.md) ·
  [Payment lifecycle](./docs/PAYMENT-LIFECYCLE.md) · [Contracts](./docs/CONTRACTS.md) · [Data formats](./docs/DATA-FORMATS.md) ·
  [Security and testing](./docs/SECURITY-AND-TESTING.md)
- Running it: [mainnet day](./docs/runbooks/mainnet-day.md) · [deploy](./docs/runbooks/deploy.md) ·
  [outside seller](./docs/runbooks/outside-seller.md) · [Claude Desktop](./docs/runbooks/claude-desktop.md) ·
  [VPS](./ops/vps/README.md) · [co-signer host](./ops/cosigner/README.md)
- State and decisions: [progress log](./docs/PROGRESS.md) · [decisions (ADRs)](./docs/decisions) ·
  [owner tasks](./docs/MANUAL-TASKS.md) · [final plan](./docs/IMPLEMENTATION-PLAN-FINAL.md) · [evidence](./docs/evidence)
- Submission: [docs/submission/](./docs/submission) · [demo and submission plan](./docs/DEMO-AND-SUBMISSION.md) ·
  [roadmap](./docs/ROADMAP.md) · [references](./docs/REFERENCES.md)
