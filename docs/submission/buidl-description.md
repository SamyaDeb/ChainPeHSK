# ChainPe — Know-Your-Agent settlement for HSP
**HSP moves the money. ChainPe proves it.** · Track: **Agent Payments & A2A Settlement (HSP)**

## The problem
AI agents can now pay. Nobody can yet answer four questions about an agent's payment: **Who allowed it? Did the seller
deserve it? What was delivered? Who is liable?** This is not theoretical: in September 2026 KakaoPay tested AI agents paying API and data sellers in stablecoin, and Korea's
Electronic Financial Transactions Act still assumes a human starts every payment. In Hong Kong, HKMA's Project SAGE (Nov 2026)
asks how to verify an agent's identity and delegated authority ("Know Your Agent"), and who is liable. **The rails exist. The
accountability doesn't.**

## What ChainPe does
Every payment an agent makes through HSP:
1. is **reserved on HSK** against a principal-signed **mandate** (budget, allowed ERC-8004 sellers, expiry, approval
   threshold);
2. is **co-signed only if that reservation exists**. The payer key is a 2-of-2 MPC key (DKLs23), so a compromised agent
   or Guardian cannot pay anyone else. This is **Prevention mode**, not just detection;
3. settles through **HSP** (all 8 MCP tools, `payment-safe`, `attribution_verified`, merchant `ChainPe`);
4. ends in a **receipt anchored on HSK** with the seller's signed delivery hash, and an **Accountability Card** with a
   liability line;
5. is **re-verified by anyone in the browser** in 5 steps from public RPCs, on `/proof`.

## What's unique
- **Prevention mode:** the co-signer refuses without an on-chain reservation (shown live: "no signature exists").
- **Payment-backed reputation:** ERC-8004 reviews count only when they cite a real payment (raw vs backed shown side by
  side).
- **Detection everywhere else:** a rogue alarm flags any payer transfer without a reservation in under 10 s.
- **Two-sided:** `npx chainpe init/register/start` turns any HTTP service into a paid seller. The **open registry** pays
  the gas for outside sellers.
- **Judges can try it:** **`⟨url⟩/try`**: no wallet, a sandbox budget enforced on chain, captcha, the live timeline,
  then the Card.
- **Agents everywhere:** a **Claude Desktop MCP server** (4 tools, confirm + quote id); an **A2A v0.3.0** Agent Card +
  `message/send`; an **OKX Agentic Wallet** signer backend (detection only, honestly labelled).

## Built on HSK mainnet (Dec 1)
| Contract | Address |
|---|---|
| MandateRegistry | ⟨hsk.blockscout.com link⟩ |
| ReceiptRegistry | ⟨…⟩ |
| ERC-8004 IdentityRegistry | ⟨…⟩ |
| ERC-8004 ReputationRegistry | ⟨…⟩ |
Contracts are frozen (`contracts/FROZEN.json`): the deployed runtime equals the frozen bytecode (`npm run freeze:check -- --onchain`).

## Live numbers (from `/proof`, ⟨date⟩)
⟨N⟩ payments · ⟨networks⟩ · ⟨N⟩ outside sellers · ⟨N⟩ attacks refused · ⟨N⟩ co-signer refusals · judge run `/try`: ⟨s⟩ s

## Honest scope
- HSP payments settle on Base / Eth Sepolia via **HSP QA**. Contracts, identity, reservations, receipts and a direct rail
  are on HSK mainnet. HSP QA access is live for our egress IPs (first live payment-safe payment on Nov 25, golden
  `cart_hash` / `payment_hash` matched). Any row made through our local HSP mock (development, tests) is labelled
  "HSP mock" and never counted.
- The Guardian and the co-signer are both run by us (separate services and key shares). Roadmap: a TEE or an independent
  operator.
- AP2-aligned (EIP-712 profile), not SD-JWT-conformant.
- Reputation is payment-backed, not Sybil-proof. Disputes affect reputation; there is no escrow.
- OKX: OKX states its keys live in a TEE. For us that backend is detection only. ⟨"mock — no API key" unless a real login
  ran⟩.

## Built during the hackathon vs reused
Everything in this repo was written Nov 24 – Dec 2, 2026 as a new standalone project. Earlier ChainPe work (Avalanche and
Arbitrum x402 editions) was used only as a reference, copied and adapted (docs/REUSE-MAP.md):
- **Patterns adapted:** network/token config model, ERC-8004 registration-file loader, the seller reverse-proxy and CLI
  command shape, the buyer agent/planner structure, amount-weighted reputation scoring, receipt-verification reason codes,
  the UUPS deploy pattern, web UI primitives.
- **New for this hackathon:** the HSP MCP adapter + mock, the Guardian state machine and both rails, MandateRegistry +
  ReceiptRegistry (with disputes), ERC-8004 v2.0.0 refresh, the 2-of-2 MPC co-signer (Prevention mode), the ledger
  (reconciliation, rogue alarm, 5-step browser verification), `/proof`, `/try`, attacks A1–A5, the Accountability Card,
  the audit export, the open registry, the Claude Desktop MCP server, A2A, the OKX signer backend.

## Links
Repo https://github.com/SamyaDeb/ChainPeHSK (make it public before submitting) · `/proof` ⟨…⟩ · `/try` ⟨…⟩ · demo video ⟨…⟩ · teaser ⟨…⟩ · X ⟨…⟩ · roadmap: the landing page
