# Winning Plan — changes to the ChainPe × HSP plan (Nov 24, 2026)

**Status: merged.** *(Later change, Nov 24: the mainnet deploy moved to Dec 1, the last build stage, after a Nov 30 code freeze; development runs on a local chain, then on HSK testnet. See ROADMAP.md §1.)* All changes below were applied to PRD.md, ARCHITECTURE.md, PAYMENT-LIFECYCLE.md, CONTRACTS.md, DATA-FORMATS.md, SECURITY-AND-TESTING.md, DEMO-AND-SUBMISSION.md, ROADMAP.md, HSP-INTEGRATION.md, REFERENCES.md, REUSE-MAP.md and the prompts on Nov 24. This file is kept as the rationale. If anything here disagrees with those docs, **the docs win**. It is based on research done Nov 24 into the Seoul rules and Q&A, the 10 Seoul Track 2 entries, the India, Hong Kong and Japan winners, and the market and regulation around agent payments (AP2, x402, ERC-8004, Visa/Mastercard, HKMA SAGE, Korea).

---

## 0. What the research changed

| Belief in the current plan | What the evidence says | Change |
|---|---|---|
| Winning = many live HSP payments (30+) | India: **InvoiceGuard had 30 live payments and placed 3rd**; All Agent ID had **3** and won 1st | Payment count is evidence, not the headline. Lead with **design + depth + compliance**. Keep the batch, but make it varied and partly third-party |
| Remote pitch is fine | Rules: "Teams able to pitch **in person in Seoul** receive priority for demo selection" | Get a presenter to Seoul on Dec 5, or line up a Seoul-based co-presenter |
| Mainnet on Nov 30 | Mainnet is required for demo selection and for prize payout. Leash is **already on mainnet** | Deploy to mainnet **by Nov 26–27**. Freeze the contracts on Dec 1 and run the final evidence batch then |
| Detection, not prevention | "Trusted Guardian" is the first question judges will ask | Add **Prevention mode**: a 2-of-2 MPC payer key whose second share signs only if a reservation exists on HSK (§2.1) |
| Mandates are a differentiator | About 8 Seoul entries already ship signed mandates + caps + receipts | Mandates become plumbing. Lead with what nobody has (§1.3) |
| Website, socials and roadmap are P1 | Q13 and Q17 ask for them by name | Make them **P0, done by Nov 25** |
| Story: a Seoul research firm (made up) | Real Korean context exists: KakaoPay ran a Sept 2026 PoC of agents paying API/data sellers in stablecoin; KFTC is building an agent-payment platform; Korea's Electronic Financial Transactions Act assumes a human starts every payment; HKMA SAGE names M2M payments, agent identity and liability | Rebuild the story on real context (§3) |

Rules facts to keep in mind:
- No scoring rubric is published. Judges look at completeness, logical clarity, technical rationality and practical implementability.
- "Officially recommended products" earn bonus points.
- HSP is required for Track 2.
- 3 prizes per track (3k / 2k / 1k USDT).
- Q25 allows HSP QA payments when the contracts are on HSK mainnet.

---

## 1. Positioning

### 1.1 Category
**ChainPe is Know-Your-Agent settlement for HSP.** HSP moves the money; ChainPe answers the four questions a regulator, an auditor or a counterparty will ask about any agent payment:

> **Who allowed it? Did the seller deserve it? What was delivered? Who is liable?**

These map one-to-one onto HKMA Project SAGE's workstreams: agent identity and delegated authority (KYA), and governance, liability and consumer protection. Quote SAGE accurately and don't put words in its mouth.

### 1.2 One-liner
> **"HSP moves the money. ChainPe proves it."**
> Agents hire agents under a budget a human signed once; every payment is pre-authorized on HSK, delivered with a signed proof, and re-verifiable by anyone in a browser.

### 1.3 Lead with what only we have (Seoul field, Nov 24)
1. **Live HSP payments.** No Seoul entry has one yet.
2. **Spending that can't be bypassed** (Prevention mode). Others check budgets in agent code (All Agent ID) or in a vault (Leash). Ours makes an unreserved signature impossible without two independent parties colluding.
3. **ERC-8004 identity on HSK mainnet that the payment actually depends on.** `pay_to` is resolved from the seller's on-chain `agentWallet`. Nobody in Seoul has ERC-8004 on mainnet (Nundina is testnet only).
4. **Reputation that can't be faked by reviews alone.** A published study (arXiv 2606.26028) found 59–91% of ERC-8004 reviewers are Sybils and concluded the registry "cannot serve as a trust signal". We only count reviews backed by a settled, delivered, anchored payment.
5. **Two-sided marketplace.** One command turns any API into a paid HSP seller agent. Competitors are buyer-only.
6. **Rogue-signer tripwire.** It remains as a backstop under Prevention mode.

### 1.4 What not to lead with
"AP2 mandates", "receipts", "spend caps", "escrow". These are commodity in this field. AP2 already defines receipts, and Mastercard Verifiable Intent covers authorization. Say we **compose** them into one chain of evidence (mandate → reservation → payment → delivery → receipt → reputation) that no single standard provides.

### 1.5 Honest labels
Keep every label in PRD §4.4, but put them in **one "Honest scope" box**: one slide, one README section, one line in the video. Don't scatter caveats through the pitch. Every winner had an honest-scope section, and none led with it.

---

## 2. Product changes (build list)

### 2.1 NEW P0: Prevention mode (2-of-2 MPC payer key)
**Problem:** HSP requires a 65-byte EOA signature, so a smart-account payer is ruled out. The payer key can therefore sign outside the Guardian, and today we can only *detect* that.

**Fix:** threshold ECDSA produces an ordinary 65-byte ECDSA signature, so HSP can't tell the difference, while no single party holds the key.
- Generate the payer key as a **2-of-2 DKLs23** key: share A in the Guardian, share B in the **Reservation Co-signer**, a separate tiny service.
  - Candidate library: `@silencelaboratories/dkls-wasm-ll-node` (npm, v1.2.0). **[A]** Verify 2-party support on day 1.
  - Fallback: Lit Protocol PKP + Lit Action (Naga network). **[A]** Network status unverified.
- The co-signer's whole rule set, deterministic and about 100 lines, open-sourced:
  1. Decode the EIP-712 `TransferWithAuthorization` it is asked to co-sign (to, value, nonce, validBefore, token, chainId).
  2. Read `MandateRegistry` on **HSK mainnet** and require a `Reserved` reservation with the same `authNonce`, `payTo`, `amount ≥ value` and `validBefore`.
  3. Sign once per nonce. Otherwise refuse and emit a refusal record.
- Result: "No reservation on HSK → no signature exists." The claim upgrades from *detected* to **prevented unless two independent services collude**. The rogue alarm stays as a second layer.
- Honest label: "The co-signer is a separate deterministic service run by us today; the roadmap is a TEE or an independent operator."
- Demo: the rogue script now **fails to obtain a signature** (co-signer refusal). Then show detection with a legacy single-key wallet as "what everyone else has".
- Keep the `local` single-key signer as a fallback behind a flag.

### 2.2 NEW P0: Judge sandbox ("try it in 30 seconds, no wallet")
InvoiceGuard's best feature. Ours goes further: **the judge triggers a real HSP payment.**
- On the landing page or `/try`, the judge picks a task ("Translate this paragraph to Korean", "Screen this company name", "Get KOSPI close") and presses Hire.
- It runs against a pre-registered sandbox mandate (for example 3 USDC budget, rate-limited per IP, 1 run per minute, captcha).
- The page streams each step live: discover → `402` → reserve (HSK tx link) → co-sign → HSP status → delivery → receipt → `/proof` row.
- A "Break it" tab holds the attack panel.

### 2.3 NEW P0: Accountability Card and Audit Export (the compliance angle)
- **Accountability Card** (per payment, on `/proof`): who authorized it (principal, mandate, signature), which agent requested it (agent key), who pre-authorized it (Guardian, plus the HSK reserve tx), who co-signed it, which seller delivered (ERC-8004 id, `deliveryHash`, signature) and the settlement tx. It ends with a plain-English **liability line**, for example "Delivered as signed; seller liable for content; principal authorized up to 5 USDC."
- **Audit export**: per mandate, a statement as JSON plus CSV (PDF if cheap) of all spend with proofs, the "what a finance lead hands an auditor" artifact. Each row is re-verifiable.
- Pitch it as "the audit trail SAGE's liability workstream is asking about". Don't claim it is SAGE-endorsed.

### 2.4 NEW P0: Direct HSK-mainnet rail (labelled "direct, not HSP")
- HSP QA can't settle on HSK. HashKey judges still want real value moving on HSK.
- Add a second settlement rail inside the same Guardian, MandateRegistry and co-signer: **Bridged USDC on HSK mainnet** (`0x054ed45810DbBAb8B27668922D110669c9D88D0a`, EIP-3009), with tiny payments of $0.01–0.10.
- This proves the layer is **independent of the payment rail** and gives real mainnet transfers. hsk-meter and InvoiceGuard both did direct mainnet payments.
- Label: "HSP rail (QA, Base Sepolia) + direct HSK mainnet rail".

### 2.5 PROMOTE to P0: Payment-backed reputation
It is now a headline, backed by the arXiv numbers.
- Score inputs: settled + delivered + anchored payments, amount-weighted with a cap, one review per payment.
- Exclusions and filters: wash flag (payer funded by the seller), reviewer-set filter, unacknowledged and disputed receipts.
- Add **dispute v1**: the buyer can flag a receipt as disputed within 24 h. This is a signed message anchored in ReceiptRegistry. Disputed receipts lower the reputation weight and show on the profile. No refunds; label it "reputation consequence, not escrow".
- Show a side-by-side on the agent profile: "raw ERC-8004 reviews: 47 · payment-backed: 6".

### 2.6 NEW P1: Open registry for other builders
- Turn the seller CLI into an ecosystem play.
- Publish "Register your agent on HSK mainnet in one command (we pay the gas)" in the Seoul Telegram group and on X.
- Goal: **≥ 2 sellers we don't control**, ideally other Seoul teams or friends, each hired at least once on camera or on `/proof`. One outside seller beats 30 payments to yourself.
- ⚠️ Only our allowlisted server talks to HSP, so their payments carry our `merchant_name`. Ask the organizers before you offer that. Registration and discovery are fine either way.

### 2.7 Keep from the current plan (unchanged in substance)
HSP adapter (all 8 tools, 30043 handling, status snapshots) · minimal HSP mock (only enough to unblock development and tests; shrink its fidelity goals) · Guardian state machine · MandateRegistry + ReceiptRegistry · ERC-8004 v2.0.0 on mainnet · seller CLI · buyer SDK + LLM agent · ledger + reconciliation + rogue alarm · `/proof` with browser verification · attacks A1–A5 · 3 sellers · A2A agent-card · Claude Desktop MCP · OKX Agentic Wallet signer (Eth Sepolia).

**OKX note:** "officially recommended products" earn bonus points, and OKX Agentic Wallet is the example wallet in the official guide. Keep it, but as a third signer backend. It doesn't combine with MPC, so show it as "the payer key can also live in OKX's TEE".

### 2.8 Change: the evidence batch
Replace "30+ payments" with a **varied, honest batch** after the contract freeze (Dec 1):
- ≥ 20 HSP QA payments across ≥ 2 networks (Base Sepolia + Eth Sepolia via OKX), all 3 sellers, ≥ 1 external seller, ≥ 1 above the approval threshold, ≥ 1 cancel/release.
- ≥ 10 direct HSK-mainnet payments.
- Every attack run once on mainnet (reverted txs on Blockscout).
- ≥ 3 judge-sandbox runs before submission.
- `/proof` header counters: payments · sellers (external) · networks · attacks refused · co-signer refusals.

---

## 3. Story, demo, pitch

### 3.1 Story
- **Opening (real facts, cite sources on the slide):** "In September KakaoPay tested agents paying API and data sellers in stablecoin. KFTC is building a national agent-payment rail. HKMA's SAGE asks who verifies an agent's delegated authority, and who is liable. Korea's Electronic Financial Transactions Act still assumes a human starts every payment. The rails exist. The accountability doesn't."
- **Persona:** a Seoul fintech's compliance-research agent with a budget the finance lead signed once. It buys KR market data, EN→KR translation and sanctions screening (keep these; screening reinforces compliance).
- **No won-stablecoin claims:** the Digital Asset Basic Act hasn't passed. Use "stablecoin-agnostic; ready for KRW/HKD stablecoins when licensed" as a roadmap line only.

### 3.2 Demo video (3:00)
| Time | Scene |
|---|---|
| 0:00–0:20 | The opening above + the four questions |
| 0:20–0:40 | Finance lead signs a mandate (MetaMask); `MandateRegistered` on hsk.blockscout.com |
| 0:40–1:25 | Live hire with Korean deliverable: discover by payment-backed reputation → 402 → **reserve on HSK** → **co-signer signs** → HSP `payment-safe` → delivery → receipt → Accountability Card |
| 1:25–1:50 | **Rogue agent tries to pay without a reservation → co-signer refuses, no signature exists.** Then a single-key wallet does it anyway → `/proof` turns red within seconds |
| 1:50–2:15 | Attacks A1–A5, rapid cuts, each with its evidence |
| 2:15–2:40 | `npx chainpe start` → new seller registered on mainnet → hired; external sellers counter |
| 2:40–3:00 | `/proof` counters + Audit Export + "try it yourself" URL + one honest-scope line |

Nothing from the mock appears. Every HSK link is mainnet.

### 3.3 Live pitch (in person if at all possible)
- 6 slides: four questions → why HSP alone can't answer them → ChainPe architecture (one diagram) → live demo (the judges press Hire) → proof numbers → roadmap (TEE co-signer, HSK-native HSP settlement, AP2 SD-JWT conformance, KRW/HKD stablecoins, SAGE sandbox application).
- Q&A cheat sheet: update DEMO-AND-SUBMISSION.md §3. The co-signer answers "is spending enforced?" with "Yes. Two independent signers, one of which only signs against an HSK reservation."

### 3.4 Presence (P0, Nov 25)
Landing page · public roadmap page · X account posting daily progress (tag @HashKeyHSK) · 1-minute teaser · DoraHacks BUIDL registered early and updated.

---

## 4. Revised schedule

| Date | Goals |
|---|---|
| **Nov 24** | Chase the allowlist on every channel. Ask swiftbotlabs (hsk-meter) how they got access. In the Telegram group, ask: in-person or remote pitch; is a recorded video allowed; is it OK for other teams' sellers to run under our `merchant_name`. Register the BUIDL. Spike DKLs23 2-of-2 in Node (go / no-go by Nov 25). |
| Nov 25 | Monorepo, `core`, contracts + tests, minimal mock, VPS. Landing page + X + roadmap live |
| Nov 26 | **HSK mainnet deploy** (testnet rehearsal the same morning); ERC-8004 + 3 sellers registered; Guardian lifecycle against the mock |
| Nov 27 | Seller CLI + buyer agent; MPC co-signer integrated; **first live HSP payment** if allowed; golden hash tests |
| Nov 28 | Receipts + ledger + `/proof` + rogue alarm + attacks A1–A5 |
| Nov 29 | Direct HSK rail · payment-backed reputation + disputes · Accountability Card + Audit Export |
| Nov 30 | Judge sandbox (`/try`) with rate limits · OKX signer · Claude MCP · A2A card |
| Dec 1 | External seller onboarding · test sweep · **contract freeze** (redeploy v2 here if any bug) · **final evidence batch** |
| Dec 2 | Record video, deck, README, submit by evening |
| Dec 3 | Buffer (deadline 13:00 KST) |
| Dec 4–5 | Pitch list; Demo Day (Seoul) |

Allowlist fallback is unchanged: build on the mock. Even then, the direct HSK rail, Prevention mode and the rest keep the entry competitive, labelled honestly.

## 5. Updated success metrics
- A judge can trigger a real payment from `/try` with no wallet, end to end in under 2 min.
- Co-signer refuses every unreserved signing attempt (tested), and the rogue alarm fires for the single-key case.
- All 8 HSP tools used; every payment on `/proof` re-verifies in the browser with the VPS down.
- ≥ 2 external sellers; ≥ 2 HSP networks + the direct HSK rail.
- All contracts verified on hsk.blockscout.com.
- Tests: meaningful coverage on contracts, Guardian, co-signer and ledger. The number isn't the goal; for reference, the winners had 63–643.

## 6. Threat watch (re-check Nov 28 and Dec 1)
- **Leash:** reservations on mainnet, polished. Beat it on live HSP, ERC-8004 identity, Prevention mode and the two-sided marketplace.
- **swiftbotlabs (CareMandate / hsk-meter):** the one team with live HSP and a strong test culture. Beat it on breadth, compliance framing and the judge sandbox.
- **Nundina:** ERC-8004 + reputation (testnet). Beat it on mainnet and payment-backed reputation.
- India entries resubmitted (AgentSettle, Concord, Proviso).
