# Demo, Pitch and Submission

> 2026-12-01: the final script, deck and BUIDL text are in `docs/submission/` (they supersede §2–§3 where they differ).

## 1. Story

**Opening (real facts; cite the sources on the slide):**
> "In September, KakaoPay tested AI agents paying API and data sellers in stablecoin. KFTC is building a national agent-payment rail. Hong Kong's HKMA just launched Project SAGE, which asks who verifies an agent's delegated authority, and who is liable. Korea's payment law still assumes a human starts every payment. **The rails exist. The accountability doesn't.**"

**The four questions** (the spine of the pitch): *Who allowed it? Did the seller deserve it? What was delivered? Who is liable?*

**Persona:** a Seoul fintech's **compliance-research agent**. Its finance lead signed a budget once. It hires three seller agents: **KR market data**, **EN→KR translation** and **sanctions screening**, which reinforces the compliance angle. Deliverables are in Korean. Every HSP payment is real, and ChainPe makes it accountable.

**Do not** claim KRW stablecoin support (the Digital Asset Basic Act has not passed), SAGE endorsement, or HashKey's membership in the SAGE expert group.

## 2. Demo video (3:00)

| Time | Scene | Must show |
|---|---|---|
| 0:00–0:20 | Opening + the four questions | One honest-scope line: **"Live on HSK mainnet: contracts, identities, mandates, reservations, receipts and attacks. Payments settle test USDC through HSP's QA network (Base Sepolia, Eth Sepolia). The direct HSK USDC rail is proven on testnet (33 receipts); on mainnet it is pending USDC.e."** |
| 0:20–0:40 | Mandate | Finance lead signs in MetaMask: 5 USDC budget, 3 allowed seller agentIds (ERC-8004), approval above 1 USDC, expiry 24 h. `MandateRegistered` on hsk.blockscout.com |
| 0:40–1:25 | Live hire | Agent ranks sellers by **payment-backed** reputation (raw vs backed counts visible) → `402` → **`Reserved` on HSK mainnet** → **co-signer verifies the reservation and signs** → HSP `payment-safe` (`attribution_verified: true`) → Korean deliverable → receipt anchored → **Accountability Card** with liability line |
| 1:25–1:50 | **Rogue signer** | A compromised Guardian tries to pay without reserving → **co-signer refuses, no signature exists**. Then a single-key wallet (the design everyone else uses) does it anyway → `/proof` turns red within seconds: "Payment 0x… has no reservation on HSK 177 — violation" |
| 1:50–2:15 | Attack panel | A1 injected payee refused · A2 over budget → reverted mainnet tx · A3 `pay_to` swap refused · A4 tampered receipt fails verification · A5 fake review rejected |
| 2:15–2:40 | Two-sided | `npx chainpe start --settlement hsp --price 0.50` → a new ERC-8004 seller on mainnet → hired by the agent. Counter: "N outside sellers registered". Quick cut: a direct HSK-mainnet rail payment; an OKX Agentic Wallet payment on Eth Sepolia (P1) |
| 2:40–3:00 | Proof + CTA | `/proof` counters (payments · networks · outside sellers · attacks refused · co-signer refusals) → audit export download → **"Try it yourself: <url>/try"** → roadmap |

**Recording rules:**
- 1080p; explorer tabs visible; large terminal font.
- Record on **Dec 2, after the Dec 1 mainnet deploy and the final evidence batch**.
- Every HSK link must be a mainnet (`hsk.blockscout.com`) link.
- Nothing from the HSP mock appears.

Also cut a **60-second teaser** (P1) for X and the BUIDL page.

## 3. Pitch (in person preferred)

- **In-person teams get priority for demo selection [V].** Aim to have a presenter in Seoul on Dec 5. If that isn't possible, attend the assigned online slot without fail [V], and ask in Telegram whether a recorded video may be played.
- **Live-demo plan:** the judges press **Hire** on `/try` themselves. Run it from the VPS (allowlisted). Pre-fund wallets, pre-register the sandbox mandate, and keep a recorded run plus a payment already in flight as backup. Show a "sandbox offline" fallback state.
- **Deck (6 slides):**
  1. The four questions + Korea/SAGE context
  2. What HSP gives vs what's missing
  3. ChainPe architecture: one diagram with mandate → reservation → co-signer → HSP → delivery → receipt → reputation
  4. Live demo (judge presses Hire; rogue signer refused)
  5. Proof numbers + honest-scope box
  6. Roadmap: co-signer in a TEE or run by an independent operator · HSK-native settlement when HSP supports it · AP2 SD-JWT conformance · KRW/HKD stablecoins once licensed · SAGE sandbox participation
- **Q&A prep** (expected questions and honest answers):
  - *"Is spending enforced?"* — "Yes, for the MPC wallet: the payer key is split 2-of-2, and the second share only signs if HSK mainnet holds a matching reservation. No reservation, no signature. Both services are ours today, so collusion is the remaining trust; the roadmap moves the co-signer to a TEE or an independent operator. Any other wallet is covered by live detection."
  - *"Why not a smart account?"* — "HSP's `finalize_payment` requires a 65-byte EOA signature. Threshold ECDSA gives us smart-account-like policy while HSP still sees a normal EOA signature."
  - *"Why Base Sepolia?"* — "Those are HSP QA's settlement networks, and HSK-testnet USDC is not obtainable. Q25 confirms QA payments with mainnet contracts are acceptable. The direct HSK rail shows the same policy settling on HSK itself; it is proven on testnet and pending USDC.e on mainnet."
  - *"Is it AP2?"* — "AP2-aligned field model in an EIP-712 profile. SD-JWT export is on the roadmap."
  - *"Is reputation Sybil-proof?"* — "No. It's payment-backed: only reviews tied to an anchored, verified payment count, and disputes lower the weight. Raw ERC-8004 reviews are 59–91% Sybil on other chains (arXiv 2606.26028), which is why we show both counts."
  - *"Doesn't the Guardian ignore HSP's confirm-before-signing rule?"* — "Each HSP rule maps to a durable confirmation (HSP-INTEGRATION.md §10). Above the threshold, the principal approves exactly `pay_to`, payer and `token_total_raw`."
  - *"Who is liable if delivery is wrong?"* — "The Accountability Card names the seller agent that signed the delivery; the buyer can dispute within 24 h, which hits the seller's reputation. Refund and escrow are out of scope, on purpose."

## 4. `/proof` and `/try` requirements

**`/proof`:**
- **Header counters:** HSP payments (by network) · direct HSK payments · sellers (outside) · attacks refused · co-signer refusals · violations.
- **One row per payment:** time, rail label, buyer mandate, seller (agentId + name), amount, HSP `payment_request_id` / `flow_id`, HSP status snapshot, **payment tx link**, **reserve/settle/anchor tx links (HSK)**, signer mode (mpc/local/okx), acknowledged and disputed flags, `Verify` button, `Card` button.
- **`Verify` runs in the browser** and shows which step fails:
  1. recompute the receipt EIP-712 digest
  2. read the `ReceiptRegistry` anchor
  3. read the `MandateRegistry` reservation (Settled, fields equal)
  4. fetch the payment tx receipt from a public RPC and check `Transfer` / `AuthorizationUsed`
  5. verify the seller's `Delivery` signature against `agentWallet`
- **Panels:**
  - reconciliation: VIOLATION / STALE / INCONSISTENT rows
  - co-signer refusal feed
  - audit export per mandate
- Works as a static build (no VPS) using public RPCs; VPS JSON snapshots are optional acceleration.

**`/try`:**
- No wallet. Pick one of 3 tasks, optionally edit the input, solve the captcha, press **Hire**.
- Live SSE timeline with a link at every step.
- Ends on the Accountability Card and the new `/proof` row.
- Rate-limited; shows the sandbox mandate's remaining budget.

## 5. DoraHacks submission checklist

Deadline **Dec 3 13:00 KST / 09:30 IST**. Aim to submit **Dec 2 evening**. The BUIDL form doesn't require video or repo links, but **include both**. One track per BUIDL [V].

- [ ] BUIDL registered early (Nov 24–25) and updated as work lands
- [ ] Track: Agent Payments & A2A Settlement (HSP)
- [ ] Title and tagline: "ChainPe — Know-Your-Agent settlement for HSP. HSP moves the money. ChainPe proves it."
- [ ] Description: the four questions; Korea/SAGE context; what's unique (Prevention mode, live HSP, ERC-8004 on mainnet, payment-backed reputation, seller CLI, `/try`); HSP usage (all 8 tools); honest-scope box; what was built during the hackathon vs reused from earlier ChainPe work (entries must be built or rebuilt during the hackathon)
- [ ] Public GitHub repo with README (quick start, architecture diagram, contract addresses, honest scope, test counts)
- [ ] Demo video (≈ 3 min) + teaser
- [ ] HSK mainnet contract addresses + Blockscout links (MandateRegistry, ReceiptRegistry, ERC-8004 Identity, Reputation)
- [ ] Live `/proof` and `/try` URLs + counts
- [ ] `merchant_name` used for HSP attribution
- [ ] Website, roadmap and social links (judging FAQ Q13)
- [ ] Team info; in-person or online presenter confirmed; registration done before the deadline
