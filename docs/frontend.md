# Frontend plan: who uses ChainPe, and through what

- **Status:** plan, 2026-11-27. Nothing here is built yet.
- **Deadline:** submission Dec 3, 13:00 KST. Dec 1 is the mainnet deploy (docs/runbooks/mainnet-day.md).
- **Scope:** web only. No contract change (frozen, tag `contracts-frozen-2026-11-30`), no payment-policy change.

## 1. The problem with the frontend today
`apps/web` is a **receipt explorer built for judges**:
- the Landing page;
- `/try`;
- `/proof`;
- the Card;
- `/attacks`;
- `/agents` and the agent profiles;
- a Mandate page.

ChainPe itself is a **tool with four kinds of users** (PRD §3), and the site serves only one of them well. The tools for
principals are there, but they are hidden in a single Mandate page:
- signing a mandate with a wallet (`SignForm`);
- viewing a mandate and revoking it (`ViewRevoke`);
- signing an approval (`ApprovalForm`, which needs the Guardian's JSON pasted in by hand).

There is no dashboard, no onboarding and nothing for developers.

## 2. Users and how each one gets ChainPe
| User | What they need | Delivered as | Today |
|---|---|---|---|
| **Principal**: the finance or compliance lead whose agent spends money | Set the budget and rules once, approve large payments, stop the agent, see every payment, export evidence | **Web console**, signed in with their own wallet (no ChainPe account) | Partly: sign, revoke and approve all exist on `#/mandate` |
| **Agent developer**: builds the buyer agent | Let the agent hire other agents under a mandate, safely | **Not a website**: the MCP server `chainpe-mcp` (Claude Desktop, Claude Code, Cursor) and the buyer SDK `@chainpe/buyer`. The site only gives copy-paste setup | MCP works (docs/runbooks/claude-desktop.md). No developer page, nothing on npm |
| **Seller / API developer**: gets paid by agents | Turn any API into a paid ERC-8004 agent, then see earnings and reputation | **CLI** `chainpe start --settlement hsp`, plus a seller view in the console | CLI works. No seller view |
| **Auditor, counterparty or judge** | Check any payment without trusting ChainPe | **Public explorer** (no login): `/proof`, the Card, `/agents`, `/try` | Built and tested |

**One rule stays:** the site is static and holds no keys or tokens. Explorer data comes from the chain and the published
ledger files (`public/data/<network>/`). The console signs in the user's own wallet; ChainPe never holds the principal's key.

## 3. Site structure (three areas)
```
chainpe site
├── Explorer   (public)          #/  #/proof  #/card/<hash>  #/agents  #/agent/<id>  #/attacks  #/try
├── Console    (wallet login)    #/app  #/app/mandates  #/app/mandates/new  #/app/approvals  #/app/receipts  #/app/seller
└── Developers (public)          #/developers  (MCP · SDK · seller CLI · Guardian access · testnet funds)
```
Top navigation: **Explorer · Console · Developers**, plus "Try it" as the main button.

### 3.1 Landing (rewrite)
- **The line:** "HSP moves the money. ChainPe proves it." Then the four questions: who allowed it, did the seller deserve
  it, what was delivered, who is liable.
- **Four user cards**, one per role in §2. Each links to its area: Console, Developers (MCP), Developers (seller CLI),
  Explorer.
- **A cross-chain diagram:** "Settle anywhere HSP settles (Base Sepolia, Eth Sepolia, HSK direct), prove it on HSK."
- **Live counters** (exist: `counters`), the roadmap (exists), and a link to `/try`.

### 3.2 Explorer (polish, no new data)
- **Cross-chain badge** on every receipt row and Card, for example: "paid on Base Sepolia → anchored on HSK 177". It links
  to both explorers: the payment tx and the anchor tx.
- **Filters on `/proof`:** settlement chain, rail (HSP or direct), seller, mandate, and disputed only.
- **The Card:** keep the 5-step check and add a one-line summary at the top, for example "Verified from 2 chains in 1.8 s,
  without ChainPe".

### 3.3 Console (new; it reuses the Mandate page code)
| Screen | Content | Source |
|---|---|---|
| **Overview** `#/app` | Mandates of the connected wallet: budget, spent, reserved, remaining (exist: `st-*`); spend per settlement chain; last receipts; pending approvals count | Chain (`MandateRegistry`) and ledger files |
| **Mandates** `#/app/mandates` | List, view, revoke (the existing `ViewRevoke`) | Chain |
| **New mandate** `#/app/mandates/new` | A step-by-step form replacing the raw `SignForm`: agent key → budget and per-payment cap → allowed sellers / minimum reputation → approval threshold → expiry → review → sign | The wallet signs, as today |
| **Approvals** `#/app/approvals` | Today: the existing paste-and-sign `ApprovalForm`, restyled. Later: a live queue (§5) | Guardian |
| **Receipts** `#/app/receipts` | This principal's receipts with Cards; CSV and JSON export (exist: `dl-csv`, `dl-json`, `statement`) and a PDF statement | Ledger files and the chain |
| **Seller** `#/app/seller` | The connected wallet's ERC-8004 agents: earnings, receipts, raw and payment-backed reviews, disputes (reuses the agent-profile parts) | Chain and ledger files |

### 3.4 Developers (new, static)
- **Buyer agent via MCP:** a `claude_desktop_config.json` snippet, with the 4 tools and the safety rules from
  claude-desktop.md.
- **Buyer SDK:** a short `@chainpe/buyer` snippet (hire a seller under a mandate).
- **Seller CLI:** `chainpe start --settlement hsp`, the registration steps, and a link to docs/runbooks/outside-seller.md.
- **Guardian access:** how to get a Guardian URL and token. For the hackathon the owner hands these out by hand.
- **Networks:** contract addresses for testnet 133 and mainnet 177 (from `network.json`), RPCs, and faucet links.

## 4. Build order
| Pri | When | Work | Why |
|---|---|---|---|
| **P0** | Nov 27–28 | Landing rewrite (§3.1); cross-chain badges and `/proof` filters (§3.2); a clean `/try` → Card → `/proof` path | Judges see this first |
| **P1** | Nov 28–30 | Console: Overview, Mandates, New-mandate form, Receipts and export, restyled Approvals (§3.3) | Answers "who allowed it?" and makes ChainPe look like a product |
| **P1** | Nov 30 | Developers page (§3.4) | About one evening of work; shows it is a tool |
| — | Dec 1 | **Freeze the frontend.** Mainnet day: `npm run web:build -- --network mainnet` and deploy | No UI work on the deploy day |
| **P2** | Dec 2, only if it is green | Seller tab; PDF statement | Nice to have |
| Later | after Dec 3 | §5 | Needs backend work |

**Visual design:** settle the direction (a type scale, colours, one accent, the layout of Card and console) **before** P1,
as a mock-up of the Overview and the New-mandate screens for the owner to review.

## 5. After the hackathon (not before Dec 3)
- **A live approvals queue and Guardian reads.** Add a Guardian endpoint that lists pending approvals for a principal, with
  sign-in by wallet signature (SIWE-style), so no API token is ever shipped to the browser. The approval POST is then sent
  from the console; there is no more copying and pasting of JSON.
- **Publish to npm:** `@chainpe/buyer`, `chainpe-mcp`, and `chainpe` (the seller CLI). This is an owner action.
- **A hosted Guardian serving many principals,** with self-service Guardian tokens.
- **Teams:** several approvers and a multisig principal.

## 6. Constraints
- **Keep the Playwright hooks.** Every `data-testid` in `apps/web/src` stays: `card`, `row`, `rows`, `try-*`, `st-*`,
  `sign`, `revoke`, `a-*`, `statement*`, `dl-*`, `connect` and the rest. The suites `proof`, `phase5`, `phase6`, `fork` and
  `clean-browser` depend on them.
- **Old URLs keep working:** `#/mandate/<id>` redirects into the console, and `#/proof` / `#/card/<hash>` are unchanged
  (judges get links to them).
- **The judge run stays fast:** `/try` to a verified Card in a clean browser in about 20 s or less (the fork run measured
  18–19 s).
- **The browser never retries silently:** an unreachable RPC shows "UNVERIFIED" (ADR-025).
- **Accessibility:** the axe checks in Playwright stay green.
- **Run `npm run regress` before the Dec 1 freeze.**

## 7. Done when
- A judge can go Landing → `/try` → a verified Card → `/proof`, and see on which chain the payment settled and that it is
  anchored on HSK.
- A principal can connect a wallet and:
  - create a mandate with the step-by-step form;
  - see budget, spent and remaining;
  - revoke a mandate;
  - sign an approval;
  - export their receipts.
- A developer can copy a working MCP config or seller command from `#/developers`.
- `npm run regress` is green, and the mainnet build is deployed on Dec 1.
