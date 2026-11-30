# Pitch deck — the 6 slides, final text (G8)

Rule: **at most one acronym per slide** (the one in bold caps below). Every number marked TODO(Dec 1) comes from the
mainnet `/proof` counters; never paste a testnet or mock number as mainnet. Speaker notes are in italics.

---

## 1 · Four questions nobody can answer (acronym: none)
**An agent just paid 50 cents for a translation.**
- Who allowed it?
- Did the seller deserve it?
- What was delivered?
- Who is liable?

Today, nobody can answer. Payment rails exist; accountability doesn't.

*Korea's payment law still assumes a human starts every payment; Hong Kong's central bank asks the same "know your agent"
question. ChainPe answers all four for every payment.*

---

## 2 · What the payment network lacks (acronym: **HSP**)
**HSP moves the money. ChainPe proves it.**
- HSP settles the payment safely.
- It cannot say whose budget allowed it, whether the seller was trustworthy, or what came back.
- ChainPe wraps every HSP payment in a signed budget, a reservation on HashKey Chain, a signed delivery and a public
  receipt.

*We use all eight HSP tools, live on HashKey's test environment since Nov 25.*

---

## 3 · How it works (acronym: none — one diagram)
Owner signs a budget once → agent picks a seller with a payment-backed reputation → **reserve on HashKey Chain** →
the co-signer signs **only** that reservation → payment settles → seller signs the delivery → receipt anchored →
Accountability Card.

The payer key is split in two. One half lives with the co-signer, which reads the chain itself.
**No reservation, no signature.**

*Diagram: the mermaid chart in the README, redrawn.*

---

## 4 · The demo (acronym: none)
- **Try it:** a judge hires an agent with no wallet, in about TODO(Dec 1) seconds, and gets a verified Card.
- **Ask Claude:** "translate this into Korean if it costs under 60 cents" → Claude hires the agent under the owner's
  budget, after a confirmation.
- **Attack it:** five attacks on the guardian, all refused; a rogue wallet paying without a reservation is flagged in
  seconds.

*Show the recorded run first; a live press is the bonus.*

---

## 5 · Proof anyone can check (acronym: **HSK**)
- Contracts on HSK mainnet, frozen, owned by a cold wallet: TODO(Dec 1) links.
- TODO(Dec 1): N payments on ⟨1 or 2⟩ test networks · N direct payments on mainnet · N attacks refused · N outside sellers.
- Every receipt re-verifies in the browser in five steps from public nodes — even with our servers off.

**Honest scope:** payments settle in test dollars on Sepolia through the payment network's test environment; both services
are ours today (on two hosts, or "detection only" — TODO(Dec 1)); the signing library is licensed for non-commercial use;
reputation is payment-backed, not Sybil-proof.

---

## 6 · What comes next (acronym: none)
- An independent co-signer operator, or a secure enclave.
- Settlement on HashKey Chain itself once the payment network supports it.
- Selectively-disclosed mandates (the agent-payments standard's credential format).
- Won and Hong Kong dollar settlement once licensed partners exist.
- A commercial licence, or an Apache-licensed threshold-signature library.

**Ask:** payment-network settlement on HashKey Chain mainnet, a production merchant account, and an introduction to a
Korean payment partner for an agent-payments pilot.
