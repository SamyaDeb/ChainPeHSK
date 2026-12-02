# Pitch deck — the 6 slides, final text

Rule: **at most one acronym per slide** (the one in bold caps). Every number marked `TODO(after Phase B)` comes from the
mainnet `/proof` counters; never paste a testnet or mock number as mainnet. Speaker notes in italics, ~30 s per slide.

---

## 1 · Four questions nobody can answer (acronym: none)
**An agent just paid 50 cents for a translation.**
- Who allowed it?
- Did the seller deserve it?
- What was delivered?
- Who is liable?

The payment rails exist. The accountability doesn't.

*Speaker: "In September KakaoPay tested AI agents paying data sellers in stablecoin. Korea's payment law still assumes a
human starts every payment, and Hong Kong's central bank is asking the same 'know your agent' question. ChainPe answers
all four, for every payment."*

---

## 2 · How it works (acronym: **HSP**)
**HSP moves the money. ChainPe proves it.**

Owner signs a budget once → agent picks a seller with a payment-backed reputation → **reserve on HashKey Chain** →
the co-signer signs **only** that reservation → HSP settles → seller signs the delivery → receipt anchored →
Accountability Card.

The payer key is split in two. The co-signer holds one half and reads the chain itself.
**No reservation, no signature.**

*Speaker: "HSP settles the payment safely, but it can't say whose budget allowed it or what came back. We wrap every HSP
payment in a signed budget, an on-chain reservation, a signed delivery and a public receipt. The key split is what makes
this prevention, not just monitoring." Diagram: the README's mermaid chart, redrawn.*

---

## 3 · Live on HashKey Chain mainnet (acronym: **HSK**)
- Four contracts live and source-verified on HSK mainnet; the upgradeable ones owned by a cold wallet.
- Seller agents registered on mainnet with on-chain identities, served at sellers.chainpe.tech.
- Every payment: mandate, reservation and receipt on mainnet. TODO(after Phase B): N receipts anchored.
- Judges can hire an agent themselves at **chainpe.tech/try** — no wallet, a budget enforced on chain.

*Speaker: "This isn't a testnet demo. The identities, mandates, reservations and receipts are on mainnet; the links are
on the last slide and in the README." Screenshot: Blockscout contract page + the /try timeline.*

---

## 4 · Proof anyone can check — and attacks that fail (acronym: none)
- Every receipt re-verifies **in your browser**, five checks from public nodes, even with our servers off.
- Attacks on mainnet: a payee the budget never allowed — **refused**. TODO(after Phase B): the other attacks, N refused.
- A compromised guardian asks for a signature with no reservation: the co-signer refuses — **the signature never exists**.
- A plain wallet paying outside the rules is caught by the alarm within seconds.
- Ask Claude: "translate this into Korean if it costs under 60 cents" → Claude pays only after you confirm, under the same
  budget.

*Speaker: show the recorded run first; a live Hire is the bonus. Screenshot: Verify 5/5 + the attack panel.*

---

## 5 · Honest scope (acronym: none)
**Live on HSK mainnet: contracts, identities, mandates, reservations, receipts and attacks. Payments settle test USDC through HSP's QA network (Base Sepolia, Eth Sepolia). The direct HSK USDC rail is proven on testnet (33 receipts); on mainnet it is pending USDC.e.**
- Both signing services are ours today, on two separate machines.
- OKX Agentic Wallet: real payment on mainnet (detection only): [Card](https://proof.chainpe.tech/#/proof/card/0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76), receipt `0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76`.
- The signing library is licensed for non-commercial use.
- Reputation is payment-backed, not Sybil-proof.

*Speaker: "We'd rather tell you exactly what is live than have you find out. Test dollars move because HSP's payment
network is a QA environment today; everything that makes the payment accountable is on mainnet."*

---

## 6 · What comes next (acronym: none)
- Settlement on HashKey Chain itself once the payment network supports it, and the direct rail on mainnet with bridged USDC.
- An independent co-signer operator, or a secure enclave.
- Selectively-disclosed mandates (the agent-payments standard's credential format).
- Won and Hong Kong dollar settlement once licensed partners exist.
- A commercial licence, or an Apache-licensed threshold-signature library.

**Ask:** payment-network settlement on HashKey Chain mainnet, a production merchant account, and an introduction to a
Korean payment partner for an agent-payments pilot.

Links: chainpe.tech · github.com/SamyaDeb/ChainPeHSK · video TODO(Phase C)

*Speaker: close on the ask; leave the links slide up for Q&A.*
