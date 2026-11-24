# ChainPe — Know-Your-Agent settlement for HSP
**HSP moves the money. ChainPe proves it.** · Track: **Agent Payments & A2A Settlement (HSP)**

## The problem
AI agents can now pay. Nobody can yet answer four questions about an agent's payment: **Who allowed it? Did the seller
deserve it? What was delivered? Who is liable?** In Korea this is not theoretical: <⟨SAGE / FSC context, 1–2 lines⟩>.

## What ChainPe does
Every payment an agent makes through HSP:
1. is **reserved on HSK** against a principal-signed **mandate** (budget, allowed ERC-8004 sellers, expiry, approval
   threshold);
2. is **co-signed only if that reservation exists**. The payer key is a 2-of-2 MPC key (DKLs23), so a compromised agent
   or Guardian cannot pay anyone else. This is **Prevention mode**, not just detection;
3. settles through **HSP** (all 8 MCP tools, `payment-safe`, `attribution_verified`, merchant `⟨merchant_name⟩`);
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
  are on HSK mainnet. ⟨If the allowlist did not arrive: "HSP rows are labelled HSP mock and not counted."⟩
- The Guardian and the co-signer are both run by us (separate services and key shares). Roadmap: a TEE or an independent
  operator.
- AP2-aligned (EIP-712 profile), not SD-JWT-conformant.
- Reputation is payment-backed, not Sybil-proof. Disputes affect reputation; there is no escrow.
- OKX: OKX states its keys live in a TEE. For us that backend is detection only. ⟨"mock — no API key" unless a real login
  ran⟩.

## Built during the hackathon vs reused
⟨list: reused pieces per docs/REUSE-MAP.md (seller proxy shape, SDK shape) — everything else built Nov 2026⟩

## Links
Repo ⟨…⟩ · `/proof` ⟨…⟩ · `/try` ⟨…⟩ · demo video ⟨…⟩ · teaser ⟨…⟩ · X ⟨…⟩ · roadmap: the landing page
