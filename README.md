# ChainPe × HSP

**Know-Your-Agent settlement for HSP. HSP moves the money. ChainPe proves it.**
An agent hires other agents under a budget its owner signed once. The payer key cannot sign without a reservation on HSK
Chain, every delivery is signed, and anyone can re-verify every payment in a browser.

Built for the **HSK Chain Horizon Hackathon · Seoul — Track 2: Agent Payments & A2A Settlement**.

## Live links
> **Scope.** Live on HSK mainnet: contracts, identities, mandates, reservations, receipts and attacks. Payments settle test USDC through HSP's QA network (Base Sepolia, Eth Sepolia). The direct HSK USDC rail is proven on testnet (33 receipts); on mainnet it is pending USDC.e.

| What | Link | Status |
|---|---|---|
| Landing | https://chainpe.tech | TODO(after Phase B): deploy the landing build |
| `/proof`, HSK mainnet (every payment, re-verified in your browser) | https://chainpe.tech/app/#/proof | TODO(after Phase B): deploy the mainnet build |
| `/try` (hire an agent yourself, no wallet) | https://chainpe.tech/app/#/try (API: `https://chainpe.tech/v1/sandbox/`) | sandbox installed, **paused** until Phase B registers the sandbox mandate |
| `/proof`, HSK testnet (the direct HSK rail) | https://chainpe.tech/testnet/#/proof | TODO(after Phase B): deploy the testnet build |
| Contracts on HSK mainnet 177 | [below](#live-on-hsk-mainnet-chain-177-deployed-2026-11-30), source-verified on hsk.blockscout.com | live |
| Seller agents 0, 1, 3 | https://sellers.chainpe.tech | live |
| Demo video (3 min) | TODO(Phase C): video URL | — |

The testnet evidence ships with the repo: `npm run web:dev` shows the published HSK **testnet** 133 snapshot (33 anchored
receipts, `apps/web/public/data/testnet/`), each one re-verifiable in the browser. Of those 33, **10 are the direct HSK
rail (1 disputed)**, 3 are live HSP and 20 are HSP mock (never counted). There is no USDC.e on HSK mainnet for this
hackathon, so the direct rail stays a testnet proof (ADR-033).

## Live on HSK mainnet (chain 177, deployed 2026-11-30)

| Contract | Address |
|---|---|
| IdentityRegistry (ERC-8004) | [`0xC4893c235699E8Eb071972fC21DEba81131c2783`](https://hsk.blockscout.com/address/0xC4893c235699E8Eb071972fC21DEba81131c2783) |
| ReputationRegistry (ERC-8004) | [`0xC025cf92b31Dd7a313F269a4f711d6baE54663b6`](https://hsk.blockscout.com/address/0xC025cf92b31Dd7a313F269a4f711d6baE54663b6) |
| MandateRegistry | [`0x84120F91F829A8328ace664D0dB0a4093e21849f`](https://hsk.blockscout.com/address/0x84120F91F829A8328ace664D0dB0a4093e21849f) |
| ReceiptRegistry | [`0xeF5736be129C46d92E4d217B9e81Dc8F3E3515D0`](https://hsk.blockscout.com/address/0xeF5736be129C46d92E4d217B9e81Dc8F3E3515D0) |

The frozen contracts (`contracts-frozen-2026-11-30`, runtime bytecode matches `FROZEN.json` on-chain), all source-verified.
Both ERC-8004 proxies are owned by a cold wallet. Seller agents 0, 1 and 3 are registered and served at
`https://sellers.chainpe.tech` (2 is an unused orphan). Mainnet evidence (Dec 2, from the mainnet `/proof`): 9 live HSP payments, each with its receipt
anchored on HSK mainnet and verified 5/5 (7 Base Sepolia, 2 Eth Sepolia, one of them signed by the OKX Agentic Wallet);
attacks A1–A5 and the rogue signer, each refused or caught ([docs/evidence/mainnet-evidence.md](./docs/evidence/mainnet-evidence.md)).
Every address, tx and HSK spent: [docs/evidence/mainnet-deploy.md](./docs/evidence/mainnet-deploy.md).

## The 60-second judge path
1. Open **https://chainpe.tech/app/#/try** → pick a task → solve the captcha → **Hire**. Watch the timeline: reserve on
   HSK mainnet → co-sign (2-of-2 MPC) → HSP payment (test USDC, HSP QA) → settle → signed delivery → receipt anchored on
   HSK mainnet. It ends on the **Accountability Card**, verified in your browser.
2. Open **https://chainpe.tech/app/#/proof** (HSK mainnet) → any row → **Verify** (5 steps, public RPCs only) → the Card
   → **Download statement**.
3. Open **`#/attacks`**: the attacks and the rogue signer, each refused or caught, with its on-chain evidence
   (mainnet: A1–A5 and the rogue signer).
4. The direct HSK USDC rail: **https://chainpe.tech/testnet/#/proof** (HSK testnet, 10 direct-rail receipts, each
   re-verifiable the same way).

Labels you will see: **HSP mock** (our local mock, never counted as HSP) · **direct HSK rail (not HSP)** ·
**okx (detection only)** · signer `mpc` = Prevention, `local` / `okx` = detection only.
OKX Agentic Wallet: real payment on mainnet (detection only): [Card](https://proof.chainpe.tech/#/proof/card/0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76), receipt `0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76`.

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
**Live on HSK mainnet: contracts, identities, mandates, reservations, receipts and attacks. Payments settle test USDC through HSP's QA network (Base Sepolia, Eth Sepolia). The direct HSK USDC rail is proven on testnet (33 receipts); on mainnet it is pending USDC.e.**
- **HSP payments on mainnet:** Base Sepolia 7 · Eth Sepolia 2 (Dec 2, copied from the mainnet `/proof`). On testnet: 3 live HSP payments on Base Sepolia since Nov 25. Anything made through our local HSP
  mock is labelled "HSP mock" and never counted.
- **Direct HSK rail:** proven on HSK testnet (10 of the 33 receipts, 1 disputed). On mainnet it is pending USDC.e: none
  exists for this hackathon (ADR-033), so no mainnet direct-rail payment is claimed.
- **Signer (topology (b), ADR-028):** the Guardian and the co-signer are separate deterministic services with separate
  key shares, both run by us today: share A with the Guardian on the VPS, share B in a VM on the owner's Mac, mTLS over
  Tailscale (the Mac must be on for payments). On testnet both shares sat on one machine (not 2-of-2 security, ADR-007
  D7); mainnet refuses that. An unreserved signature needs both services to collude, and is detected in any case.
  Roadmap: a TEE or an independent co-signer operator.
- **Keys:** the operational role keys (deployer, Guardian writer, principal, agent) are hot keys with small balances
  (≤ 24 HSK in all); on mainnet (from Dec 1) contract ownership sits with a cold wallet — the deploy refuses without it and
  `verify:deployment` checks it (docs/evidence/g10-ownership.md). The testnet contracts are owned by the deployer.
- **Standards:** mandates are AP2-aligned (an EIP-712 profile), not SD-JWT-conformant. Reputation is payment-backed, not
  Sybil-proof. Disputes affect reputation; there is no escrow.
- **OKX Agentic Wallet:** a signer backend, detection only (OKX signs whatever the logged-in agent asks).
  **OKX Agentic Wallet: real payment on mainnet (detection only)**: [Card](https://proof.chainpe.tech/#/proof/card/0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76), receipt `0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76`.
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
