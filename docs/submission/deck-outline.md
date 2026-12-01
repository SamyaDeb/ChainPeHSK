# Pitch deck — 6 slides (early draft; superseded by deck-6-slides.md)
1. **The four questions.** "An agent just paid 0.50 USDC. Who allowed it? Did the seller deserve it? What was delivered?
   Who is liable?" Today, nobody can answer. One line: HSP moves the money; ChainPe proves it.
2. **How it works (one diagram).** Principal signs a mandate → agent quotes a seller (ERC-8004) → **reserve on HSK** →
   **co-signer signs only that reservation** (2-of-2 MPC) → HSP payment-safe → delivery hash signed → receipt anchored →
   Accountability Card.
3. **Prevention vs detection (the demo moment).** Compromised Guardian → co-signer refuses (no signature exists).
   Single-key wallet → rogue alarm in < 10 s. Attack panel A1–A5: all refused.
4. **Two-sided + ecosystem.** Seller CLI in 3 commands, open registry (we pay the gas), Claude Desktop MCP, A2A agent
   card, OKX backend (labelled detection only). Counter: ⟨N outside sellers — TODO(Dec 1); if 0, say "self-test seller only"⟩.
5. **Proof anyone can check.** `/proof` re-verifies every receipt in the browser (5 steps, public RPCs). Audit export per
   mandate. `/try` live: ⟨s — TODO(Dec 1), from the 3 public runs⟩ s from captcha to Card. Contracts frozen; mainnet addresses.
6. **Honest scope + roadmap.** QA HSP / Sepolia payments, our own co-signer today → TEE / independent co-signer, SD-JWT
   AP2, mainnet HSP. Ask: HSP on HSK mainnet (settle on 177, not Sepolia), a production HSP merchant account, and an intro to KakaoPay / Korean PG partners for an agent-payments pilot.
