# ChainPe × HSP — Product Requirements Document

| | |
|---|---|
| **Product** | ChainPe for HSP (HashKey Settlement Platform) |
| **Event** | HSK Chain Horizon Hackathon · Seoul — Track 2: *Agent Payments & A2A Settlement* |
| **Submission deadline** | **Dec 3, 2026, 13:00 KST (09:30 IST, 04:00 UTC)**. Registration and submission close together, and late entries are rejected |
| **Pitch** | Pitch list Dec 4 · Demo Day **Dec 5 in Seoul** · Winners Dec 6. **In-person teams get priority for demo selection [V]**, so aim to pitch in person (see A8) |
| **Prizes** | 6,000 USDT per track: 3k / 2k / 1k. Winners must be deployed on HSK mainnet to claim [V] |
| **Status** | Final plan v2, upgraded Nov 24, 2026 after competitive research (rationale in [WINNING-PLAN.md](./WINNING-PLAN.md)) |
| **Owner** | Samya (ChainPe) |

Evidence labels used across these docs:
- **[V]** verified from official docs, live HSP tool schemas or an on-chain check
- **[T]** third-party (other teams' notes or READMEs)
- **[A]** assumption to confirm during implementation

---

## 1. One-liner

> **ChainPe: Know-Your-Agent settlement for HSP.**
> **"HSP moves the money. ChainPe proves it."**
> Agents hire agents under a budget a human signed once. Every payment is pre-authorized on HSK and cannot be signed without that authorization. Every delivery carries a signed proof, and anyone can re-verify everything in a browser. Any developer can sell to agents with one command.

For any agent payment, ChainPe answers the four questions a regulator, an auditor or a counterparty will ask:

| Question | ChainPe answer |
|---|---|
| **Who allowed it?** | A principal-signed mandate, and a reservation on HSK mainnet that the payer key cannot sign without (Prevention mode) |
| **Did the seller deserve it?** | ERC-8004 identity on HSK mainnet that the payment actually depends on, plus **payment-backed** reputation |
| **What was delivered?** | A seller-signed `deliveryHash`, anchored with the receipt |
| **Who is liable?** | The Accountability Card: the full chain of signers for each payment, ending in a liability line, plus an audit export |

## 2. Problem

Agents can already pay through HSP. Nobody can prove afterwards:

- **who allowed** the payment. HSP has no delegation or Intent Mandate; the SDK only has an unused `IntentMandateDataKey` constant **[V]**.
- **whether the seller deserved it.** HSP has no agent identity or reputation **[V]**. Where agent reputation does exist (ERC-8004), a May 2026 study found **59–91% of reviewers are Sybils**, and concluded the registry "cannot serve as a trust signal" as deployed (arXiv 2606.26028) **[T]**.
- **what was delivered.** HSP has no proof of delivery and no receipts **[V]**. x402-style payments are final, with no dispute path.
- **who is accountable.** HSP's `query_payment` stops returning status 15–40 minutes after payment (errors 10003 / 30001) **[T]**, and `attribution_verified` is `true` even on unpaid orders **[T]**.

**Why now (cite on the slide):**
- **HKMA Project SAGE** (2 Nov 2026) names this agenda: *"verifying A.I. agents' identities and delegated authority … Know Your Agent (KYA)"*, *"governance arrangement, liability, consumer protection"*. Its use cases include **M2M usage-based payments for digital services** **[V, HKMA press release 20261102-4]**. Do not quote SAGE as saying "auditability", and do not claim SAGE endorsement.
- **Korea:**
  - KakaoPay ran a **Sept 2026 PoC of agents paying API and data sellers in stablecoin**, with limits and history.
  - KFTC is building a national AI-agent payment platform, and Mastercard and Shinhan Card ran Korea's first live agentic transactions in March 2026 **[T]**.
  - The Electronic Financial Transactions Act still assumes a human starts every payment, so **liability is the open gap**.
  - The Digital Asset Basic Act (won stablecoins) has **not passed**. Never claim KRW stablecoin support.

## 3. Users

| User | Need | What ChainPe gives |
|---|---|---|
| **Principal** (finance or compliance lead deploying an agent) | Control and evidence of what the agent spends | A mandate signed once; reservations on HSK mainnet; Prevention mode; revocation; threshold approvals; Accountability Cards; audit export |
| **Buyer agent developer** | Hire other agents safely | SDK + agent that discovers sellers, checks identity and payment-backed reputation, and pays through the Guardian |
| **Seller / API developer** | Get paid by agents without building payments | `chainpe start --settlement hsp` turns any API into an HSP-paid ERC-8004 seller agent; free mainnet registration for other builders |
| **Counterparty / auditor / judge** | Verify without trusting ChainPe | `/proof` re-verifies everything from public chain data in the browser; `/try` lets a judge trigger a real payment with no wallet |

## 4. Positioning and differentiation

### 4.1 The field (researched Nov 24)

**Seoul:**
- 15 BUIDLs in total, **10 in Track 2**.
- **No Seoul entry has a live HSP payment.** All are mock or waiting on the allowlist **[V]**.
- About 8 entries ship some form of EIP-712 mandate + spend cap + escrow/receipt on testnet. **This is commodity.**
- **Threats:**
  - **Leash:** mainnet PolicyVault with reservations and receipts; polished site, video and tests; HSP is mock.
  - **swiftbotlabs / CareMandate:** the hsk-meter team, who have 14 live HSP QA payments elsewhere, a verified mainnet contract and about 561 tests.
  - **Nundina:** ERC-8004 identity + reputation, testnet only, 114 tests.
  - **MandateRail:** testnet, clean console.
- Nobody has ERC-8004 on mainnet 177, unbypassable signing, or a seller CLI on mainnet.

**India (prior edition):**
- **All Agent ID (1st)** had **3** live HSP payments, used all 8 MCP tools, framed itself as an infrastructure trust layer, and had a KYC-tier compliance angle. It checked limits in agent code only.
- **PawProof (2nd)** had an emotional story and an escrow on mainnet.
- **InvoiceGuard (3rd)** had **30** live payments and the best judge experience ("try in 30 seconds"), but read as a point tool.
- **Lesson: payment count did not decide the ranking.**

**Revealed judge preferences, across the HK, Japan and India editions:**
- bounded autonomy (the AI can't sign or loosen limits)
- infrastructure over apps
- compliance framing
- depth of HSP integration
- claims judges can check, with an honest-scope section
- polish (video, hosted demo, website)

### 4.2 What we lead with (things nobody in the field has)

1. **Prevention mode.** The payer key is a 2-of-2 threshold key. The second share is held by a **Reservation Co-signer** that only signs if a matching reservation exists on HSK mainnet. **No reservation → no signature exists.** Competitors check limits in agent code (All Agent ID) or keep them in a vault the payment can bypass.
2. **Live HSP payments**, across 2 networks, varied and partly third-party.
3. **ERC-8004 identity on HSK mainnet that the payment depends on.** `pay_to` is resolved from the seller's `agentWallet`.
4. **Payment-backed reputation.** Only reviews tied to a settled, delivered, anchored payment count. Shown next to the raw ERC-8004 count, and backed by the Sybil study.
5. **Two-sided A2A.** A seller CLI plus open registration for outside builders. Competitors are buyer-only with one hard-coded seller.
6. **Judge sandbox (`/try`).** A judge triggers a real HSP payment with no wallet and watches every step live.
7. **Accountability Card + audit export.** The SAGE liability angle.
8. **Direct HSK-mainnet rail.** Real value moving on HSK through the same policy layer (labelled "direct, not HSP").
9. **Rogue-signer tripwire.** It remains as a second layer.

**Don't lead with** "AP2 mandates", "receipts", "spend caps" or "escrow". They are commodity. AP2 already defines receipts, and Mastercard Verifiable Intent covers authorization. Say ChainPe **composes** them into one chain of evidence (mandate → reservation → co-signature → payment → delivery → receipt → reputation) that no single standard provides.

### 4.3 The claims (exact wording to use)

| Claim | What we can prove | Do NOT claim |
|---|---|---|
| **Authorized** | The principal signs an AP2-aligned mandate once. Every payment is **reserved on HSK mainnet before signing**. In Prevention mode **the payer key cannot produce a signature without that reservation** unless the Guardian and the Co-signer collude. Anything else is **detected live** | "Trustless" / "impossible under any circumstances" — say **"prevented unless two independent services collude"** |
| **Earned** | Payees come from ERC-8004 identity on mainnet. Reputation counts only reviews backed by a verified, anchored payment; disputes reduce weight | "Sybil-proof" — say **"payment-backed, not Sybil-proof"** |
| **Delivered** | The seller signs a `deliveryHash` inside its delivery response; the buyer can dispute within 24 h | Proof that the content is *correct*; refunds |
| **Attributable** | A receipt binding the HSP IDs, hashes, transfer tx and delivery, anchored on HSK mainnet and re-verifiable in the browser; the Accountability Card names every signer | "AP2-conformant" — say **"AP2-aligned (EIP-712 profile)"**; "SAGE-compliant" |

### 4.4 Honest scope (one box: one slide, one README section, one line in the video; do not scatter caveats through the pitch)

- "HSP payments settle on **Base Sepolia / Ethereum Sepolia** through HSP's QA environment. HSK-testnet USDC is not obtainable, and HSK mainnet is not offered by HSP QA. Contracts, identity, reservations, receipts **and a direct mainnet rail** live on **HSK mainnet (177)**."
- "The Guardian and the Reservation Co-signer are both run by us today. They are separate deterministic services with separate key shares. The roadmap is a TEE or an independent operator for the co-signer."
- "AP2-aligned (EIP-712 profile), not SD-JWT-conformant."
- "Reputation is payment-backed, not Sybil-proof. Disputes affect reputation; there is no escrow or refund."
- "ERC-8004 v2.0.0 deployed at our own addresses on HSK (spec-compliant, not the canonical vanity addresses)."
- Never call a testnet payment "mainnet". Every receipt row shows its explorer links, and each rail is labelled.

## 5. Scope

Build capacity is not the constraint. The aim is **completeness and polish on every P0 item**, because judges score completeness.

### 5.1 P0 — must ship

| ID | Requirement |
|---|---|
| P0-1 | **HSP MCP adapter**: typed client for all 8 tools against `https://mcp-qa.hashkeymerchant.com/`; snapshots; 30043 handling (see HSP-INTEGRATION.md) |
| P0-1b | **HSP mock** (`packages/hsp-mock`): local MCP server implementing the 8 tools from the recorded live schemas (quote lock, 30043, status progression, `query_payment` expiry). Used for development and tests; switch with `HSP_MODE=mock\|live`. **Never presented as real HSP** |
| P0-2 | **Guardian**: persisted state machine; pre-sign checks (payee = ERC-8004 `agentWallet`, token, network, amount, fee/rate cap, recomputed `cart_hash`/`payment_hash`); reserve → co-sign → finalize → submit → settle/release; `cancelAuthorization` release path; two rails (`hsp`, `direct-hsk`) |
| P0-3 | **Contracts**: `MandateRegistry`, `ReceiptRegistry` (with disputes), ERC-8004 Identity + Reputation v2.0.0. Local Hardhat (Nov 25–26) → **HSK testnet 133** (Nov 27–30, verified) → **code freeze Nov 30** → **HSK mainnet 177 on Dec 1**, deployed once, verified on Blockscout. Mainnet smoke test (throwaway contract) on Nov 28. Scripted so mainnet is a re-run |
| P0-4 | **Seller CLI** `chainpe init / register / start --settlement hsp`: ERC-8004 registration, registration file, HSP order creation, 402 + signed checkout, payment-safe + own RPC check, deliver + signed `deliveryHash` |
| P0-5 | **Buyer SDK + LLM agent**: discover via ERC-8004, payment-backed reputation filter, request, closed mandate signed with the agent key, submit to Guardian, post feedback |
| P0-6 | **Ledger**: HSP status snapshots, on-chain reconciliation (payment chains ↔ HSK reservations), rogue-signer alarm, co-signer refusal log, reputation scoring; the same library runs in the browser and as a VPS cron |
| P0-7 | **Web app**: `/proof` (static-capable, verifies from public RPCs), attack panel, mandate page (MetaMask: sign / revoke / threshold approval), agent profiles (raw vs payment-backed reputation), Accountability Card |
| P0-8 | **Three seller agents**: KR market data, EN→KR translation, sanctions screening |
| P0-9 | **5 attacks**, one click each: prompt-injected payee, over-budget (mainnet revert), seller swaps `pay_to`, tampered receipt, fake review. **Plus the live rogue signer**, refused by the co-signer and detected for the single-key wallet |
| P0-10 | **Evidence batch on mainnet, Dec 1 afternoon** (§8): varied HSP payments on 2 networks + direct HSK payments + external seller + all attacks on mainnet |
| P0-11 | Tests per SECURITY-AND-TESTING.md (contracts, golden hash tests, Guardian refusals, co-signer rules, reconciliation, e2e) |
| **P0-12** | **Prevention mode — Reservation Co-signer** (`packages/cosigner`): a 2-of-2 threshold-ECDSA payer key (DKLs23). The Guardian holds share A and the co-signer holds share B. The co-signer independently decodes the `TransferWithAuthorization` and signs only if HSK mainnet holds a matching `Reserved` reservation (by `authNonce`). Output is a standard 65-byte signature that HSP accepts. Fallback: Lit PKP + Lit Action; last resort: the single-key `local` signer behind a flag (see A7) |
| **P0-13** | **Judge sandbox `/try`**: no wallet, choose a task, press Hire. It runs a **real** HSP payment under a pre-registered sandbox mandate (small budget, rate-limited, captcha) and streams each step with explorer links |
| **P0-14** | **Accountability Card + Audit Export**: per-payment signer chain + liability line; per-mandate statement (JSON + CSV, PDF if cheap), every row re-verifiable |
| **P0-15** | **Direct HSK-mainnet rail**: Bridged USDC (`0x054e…8D0a`, EIP-3009) on chain 177, same Guardian, MandateRegistry, co-signer and receipts; labelled "direct, not HSP" |
| **P0-16** | **Payment-backed reputation + disputes v1** (promoted from P1): ERC-8004 feedback with `proofOfPayment` + receipt reference; reviewer-set filter via `getSummary(agentId, clientAddresses[])`; wash flag; buyer dispute within 24 h anchored in ReceiptRegistry, which lowers reputation weight |
| **P0-17** | **Public presence by Nov 25** (judging Q13/Q17): landing page, public roadmap, X account with daily progress, DoraHacks BUIDL registered and kept updated |

### 5.2 P1 — should ship

| ID | Requirement |
|---|---|
| P1-1 | **OKX Agentic Wallet signer backend** (keys in TEE) on **Ethereum Sepolia** USDC. OKX is the example wallet in the official guide; "officially recommended products" earn bonus points [V]. A third signer backend, shown as "the payer key can also live in OKX's TEE" (not combined with MPC) |
| P1-2 | **Open registry for outside builders**: free one-command ERC-8004 registration on HSK mainnet (we pay gas). Target **≥ 2 sellers we don't control**, hired at least once. Ask the organizers before running their HSP orders under our `merchant_name` (A9) |
| P1-3 | **Claude Desktop MCP server** (`find_agents`, `hire_agent`, `mandate_status`, `list_receipts`) |
| P1-4 | A2A surface: `/.well-known/agent-card.json` per seller; JSON-RPC `message/send` |
| P1-5 | 1-minute teaser video + 6-slide pitch deck |

### 5.3 P2 — only if ahead

- `agent_recurrence` constraint (recurring purchases, each a fresh one-time HSP order)
- HashKey KYC SBT check (provider-published, not HashKey-official, 1 mainnet holder; fail open)
- SD-JWT export of mandates
- EAS anchor (predeploy `0x4200…0021`)
- ERC-8004 canonical vanity addresses (requires the 8004 team)
- Arbitrum Sepolia as a third HSP network
- Co-signer inside a TEE

### 5.4 Out of scope (decided)

| Item | Reason |
|---|---|
| HSP reusable orders | Not exposed by the MCP server (`create_order` has no reusable/multi_pay input) **[V]**; REST credentials are not issued to teams |
| Smart-wallet (ERC-1271) payer | `finalize_payment` requires a 65-byte EOA signature **[V]**. Prevention mode solves this with threshold ECDSA instead |
| ChainPeRegistry on HSK | Replaced by ERC-8004 registration files |
| x402 facilitator, PolicyVault, ICM, ReputationOracle, old indexer, Avalanche dashboard | Replaced by HSP / MandateRegistry + Guardian, or Avalanche-only |
| Escrow + refunds, marketplace fees, KYT/AML, CCIP, HSKSwap | Crowded, no real data source, or not relevant to Track 2. Disputes are a reputation consequence only |
| KRW / HKD stablecoin settlement | Not licensed or available; roadmap line only |
| Second project in Track 1 | Allowed (Q26) but dilutes focus |
| CI pipeline | Tests are required; CI is not |

## 6. Functional requirements (summary — details in the linked docs)

- **Mandate** (DATA-FORMATS.md §1–2): EIP-712 open mandate with AP2 field names (`vct = "mandate.payment.open.1"`). Fields:
  - budget, per-payment cap, approval threshold
  - allowed payee agentIds, min reputation, validity window
  - agent key (`cnf`), guardian
  - payer wallet (the MPC address in Prevention mode)
  - payment chain and token (the rail)

  Registered on HSK with the principal's signature; revocable by the principal.
- **Reservation** (CONTRACTS.md §1, PAYMENT-LIFECYCLE.md):
  - `spent + reserved ≤ budget`; per-payment cap
  - payee ∈ allowed set; `payTo == IdentityRegistry.getAgentWallet(payeeAgentId)`
  - not revoked or expired; agent signature valid
  - threshold approval present when required
  - concurrent reservations allowed
  - indexed by `authNonce` for the co-signer
- **Co-signature** (PAYMENT-LIFECYCLE.md §2, DATA-FORMATS.md §11): the co-signer reads the reservation by `(payer, authNonce)` on HSK and checks:
  - `to == payTo`
  - `value ≤ amount`
  - `validBefore` equal
  - token and chain equal the mandate's
  - status `Reserved`
  - not already co-signed

  Any failure → refusal record.
- **Payment**:
  - HSP rail: only via HSP MCP. The Guardian signs exactly the `eip712` returned by `prepare_payment`, after checks.
  - Direct rail: the Guardian builds the EIP-3009 authorization itself and submits it on HSK.
- **Settlement**: payment-safe **and** our own RPC check before `settle` (HSP rail); tx receipt + `AuthorizationUsed` (direct rail). Never wait for `payment-finalized`, which has never been observed in QA **[T]**.
- **Release**: after `validBefore`, or immediately after a recorded `cancelAuthorization` tx.
- **Receipt**: AP2-style Payment Receipt fields + rail + HSP IDs/hashes + tx + `deliveryHash` + seller signature; anchored once per `payment_request_id`; disputable once by the payer within 24 h.
- **Reconciliation**: every USDC transfer *from* a registered payer wallet on a payment chain must match a settled reservation; otherwise it is a violation.
- **Seller**: `pay_to` = its own ERC-8004 `agentWallet`; `details.id` = checkout id; `display_items` labels include the seller agentId.

## 7. Non-functional requirements

- **Latency**: reserve + co-sign must complete inside HSP's 5-minute quote lock (HSK ~2 s blocks **[V]**; MPC signing < 2 s target). End-to-end target < 2 min to delivery; `/try` < 2 min.
- **Availability for judges**: `/proof` must work with the VPS down (static build + public RPCs). `/try` needs the VPS, so show a clear "sandbox offline" state if it is down.
- **Security**:
  - The LLM never sees keys or raw addresses.
  - Separate keys: payer shares A/B, HSK writer, co-signer reader, deployer/owner.
  - Fail closed on any check failure.
  - Internal APIs are authenticated.
  - The sandbox is rate-limited, with a tiny budget.
- **Honesty**: every mocked or limited element is labelled.
- **Gas**: HSK mainnet base fee ~500 gwei **[V]**. Budget ~15 HSK (deploy + v2 redeploy + operations + gas for outside builders' registrations).

## 8. Success metrics (for the submission)

| Metric | Target |
|---|---|
| Judge sandbox | A judge triggers a real HSP payment from `/try`, no wallet, end to end < 2 min |
| Prevention | The co-signer refuses every unreserved signing attempt (tested + live demo); the rogue alarm fires for the single-key wallet |
| HSP depth | All 8 tools used; ≥ 20 HSP payments across ≥ 2 networks, with `attribution_verified=true` **and** `payment-safe`, each anchored on HSK mainnet |
| HSK | ≥ 10 direct HSK-mainnet payments; all contracts verified on `hsk.blockscout.com`; every attack run once on mainnet |
| Two-sided | ≥ 2 sellers we don't control, each hired at least once; one new seller onboarded on camera in ≤ 60 s |
| Variety | ≥ 1 payment above the approval threshold, ≥ 1 cancel/release, ≥ 1 dispute |
| Verification | Every `/proof` row re-verifies in the browser with the VPS down |
| Tests | Meaningful coverage on contracts, Guardian, co-signer and ledger; winners had 63–643 tests, but the count isn't the goal |
| Presence | Website, roadmap, X, video, deck, honest-scope box |

## 9. Assumptions and open questions

| # | Item | Status |
|---|---|---|
| A1 | HSP QA allowlist granted for VPS IP `189.72.154.215` (+ IPv6 `2a02:4780:63:daeb::1`) | **Pending.** Chase from **Nov 24** on every channel; ask swiftbotlabs (hsk-meter) how they got access. Needed by Nov 27–28; absolute cut-off Dec 1 morning |
| A2 | Our recomputed `cart_hash` / `payment_hash` match HSP's (sha256 hex of key-sorted canonical JSON **[V]**) | Prove with golden tests on the first live payment; fallback = field-level checks |
| A3 | Base Sepolia / Eth Sepolia / HSK Bridged USDC support `cancelAuthorization` (FiatToken v2) | **[A]** verify Day 1; fallback = release only after `validBefore` |
| A4 | `merchant_name` value registered for our team in HSP's attribution | Confirm with HSP; use one constant everywhere |
| A5 | OKX Agentic Wallet API-key login signs EIP-3009 typed data on Ethereum Sepolia headlessly | **DISPROVED (2026-11-25, ADR-020 D3):** signing exists (EIP-712 in OKX's TEE, Sepolia listed) but only through the `onchainos` CLI after a one-time BROWSER login; the HMAC Open API has no signing endpoint. The `okx` backend drives the CLI (detection only) |
| A6 | Mainnet is required for demo selection and prize claim; QA payments + mainnet contracts are acceptable (Q25) | **[V]** Deploy to mainnet once, Dec 1 (after the Nov 30 code freeze); smoke test Nov 28 |
| **A7** | `@silencelaboratories/dkls-wasm-ll-node` (DKLs23) supports a 2-of-2 key and produces a recoverable 65-byte ECDSA signature over an EIP-712 digest in Node | **[A]** Spike Nov 24–25, go/no-go Nov 25. Fallback 1: Lit PKP + Lit Action reading HSK (network status unverified). Fallback 2: single-key `local` signer + rogue alarm (detection only; update claims) |
| **A8** | Someone can pitch **in person** in Seoul on Dec 5 | **Open.** Ask in Telegram whether a remote pitch can play a recorded video; prepare both |
| **A9** | Organizers accept outside builders' sellers running HSP orders under our `merchant_name` | **Open.** Ask before launching P1-2; if no, outside sellers use the **direct HSK rail** only |
| **A10** | Bridged USDC on HSK mainnet obtainable in small amounts (≥ 5 USDC) for the direct rail | **[A]** Bridge or exchange withdrawal by Nov 30 (direct rail runs on a mock token on testnet until then) |

## 10. Related documents

- [WINNING-PLAN.md](./WINNING-PLAN.md) — research and rationale behind v2
- [ARCHITECTURE.md](./ARCHITECTURE.md) — components, folder structure, trust model
- [HSP-INTEGRATION.md](./HSP-INTEGRATION.md) — verified HSP facts, tool contracts, gotchas
- [PAYMENT-LIFECYCLE.md](./PAYMENT-LIFECYCLE.md) — Guardian state machine, reserve/co-sign/settle/release
- [CONTRACTS.md](./CONTRACTS.md) — MandateRegistry, ReceiptRegistry, ERC-8004 deployment
- [DATA-FORMATS.md](./DATA-FORMATS.md) — mandate, checkout, receipt, dispute, co-signer, export formats
- [SECURITY-AND-TESTING.md](./SECURITY-AND-TESTING.md) — threat model, keys, attacks, tests
- [DEMO-AND-SUBMISSION.md](./DEMO-AND-SUBMISSION.md) — story, demo script, pitch, submission checklist
- [ROADMAP.md](./ROADMAP.md) — day-by-day plan, owner actions
- [REUSE-MAP.md](./REUSE-MAP.md) — what to copy from the existing ChainPe repos
- [REFERENCES.md](./REFERENCES.md) — sources and saved evidence
