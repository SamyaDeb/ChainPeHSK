# Demo video — final 3-minute script + shot list

Record **after Phase B** (the mainnet `/proof` and `/try` must be deployed and the sandbox unpaused). Mainnet links only,
except shot 8, which is explicitly the **testnet** tab. Never show the HSP mock. Every number and hash below marked
`TODO(after Phase B)` comes from the mainnet `/proof` or `docs/evidence/mainnet-evidence.md` — never invent one.
Setup: [recording-checklist.md](./recording-checklist.md).

**Scope line (say it, and put it on screen in shot 9):** Live on HSK mainnet: contracts, identities, mandates, reservations, receipts and attacks. Payments settle test USDC through HSP's QA network (Base Sepolia, Eth Sepolia). The direct HSK USDC rail is proven on testnet (33 receipts); on mainnet it is pending USDC.e.

## Shot list
| # | Time | Shot | Screen | Status |
|---|---|---|---|---|
| 0 | 0:00–0:12 | Hook | Black title card, the four questions one by one | **ready now** |
| 1 | 0:12–0:30 | Blockscout contracts (mainnet) | hsk.blockscout.com: MandateRegistry `0x8412…849f` (verified ✓ tab) → ReceiptRegistry `0xeF57…15D0` → IdentityRegistry `0xC489…2783` "Read as proxy" → owner = the cold wallet | **ready now** |
| 2 | 0:30–0:45 | `/try` hire | https://chainpe.tech/app/#/try: pick "Translate to Korean", input "Thank you.", captcha, **Hire** | **needs Phase B evidence** (mainnet build deployed, sandbox mandate registered, sandbox unpaused) |
| 3 | 0:45–1:00 | Timeline | The SSE timeline filling: reserve (HSK mainnet link) → co-sign (mpc) → HSP payment (Base Sepolia link) → settle → delivery → anchor (HSK mainnet link) | **needs Phase B evidence** |
| 4 | 1:00–1:12 | Accountability Card | The Card: mandate, seller agent #1, delivery hash, liability line, "verified" | **needs Phase B evidence** |
| 5 | 1:12–1:32 | `/proof` verify 5/5 | https://chainpe.tech/app/#/proof: counters → the row just made → **Verify** → 5/5 green → **Download statement** | **needs Phase B evidence** (receipt TODO(after Phase B)) |
| 6 | 1:32–2:02 | Attacks + rogue | `#/attacks`: A1 (mainnet: its mandate tx [`0x901faf…33ef`](https://hsk.blockscout.com/tx/0x901fafb2ab1d9451e999ddd386709224c45deebf50ee9f88dcacbfdeddac33ef), then the Guardian refused `PAYEE_NOT_ALLOWED`; nothing reserved or signed) + the other attacks TODO(after Phase B); the co-signer refusal feed ("no signature exists"); the rogue row turning red | A1 **ready now** (on Blockscout); the page **needs Phase B evidence** |
| 7 | 2:02–2:24 | Claude Desktop MCP hire | Claude Desktop: the prompt → price shown → "yes" → Korean text + Card link → click → the same Card on `/proof` | **needs Phase B evidence** (a mainnet mandate for the MCP agent; receipt TODO(after Phase B)) |
| 8 | 2:24–2:40 | Testnet tab: the direct rail | https://chainpe.tech/testnet/#/proof: the "Direct HSK payments" counter → a "direct HSK rail (not HSP)" row → Verify 5/5. The chain names read "HSK testnet" | **ready now** locally (`npm run web:dev`); the hosted tab **needs Phase B** (testnet build under `/testnet/`) |
| 9 | 2:40–2:52 | Honest scope | Text card: the scope line (3 lines) | **ready now** |
| 10 | 2:52–3:00 | Close | Logo + "HSP moves the money. ChainPe proves it." + `chainpe.tech/try` | **ready now** |

## Voice-over
| # | Voice-over |
|---|---|
| 0 | "An AI agent just paid fifty cents. Who allowed it? Did the seller deserve it? What was delivered? Who is liable? Today, nobody can answer." |
| 1 | "ChainPe is Know-Your-Agent settlement for HashKey's payment network. Its four contracts are live and verified on HashKey Chain mainnet, and the upgradeable ones are owned by a cold wallet." |
| 2 | "No wallet needed. I pick a task, solve the captcha and press Hire." |
| 3 | "The guardian reserves the payment on HashKey Chain mainnet. The co-signer reads that reservation itself, and only then adds its half of the signature. HSP settles test dollars on its QA network. The seller signs what it delivered, and the receipt is anchored on mainnet." |
| 4 | "This is the Accountability Card: who allowed it, which seller, what was delivered, and who is liable." |
| 5 | "Every payment is on proof. Anyone can re-run five checks from public nodes, even with our servers off. TODO(after Phase B): N payments on mainnet." |
| 6 | "Now let's attack it. A payee the mandate never allowed: refused, on mainnet. TODO(after Phase B): the other attacks. A compromised guardian asking for a signature with no reservation: the co-signer refuses, so the signature never exists. A plain wallet paying outside the rules is caught by the alarm." |
| 7 | "Agents don't need our website. In Claude Desktop, Claude finds a seller, shows me the price, and pays only after I confirm, under the same signed budget. Here is its receipt." |
| 8 | "One more rail: paying in USDC directly on HashKey Chain. That one is proven on testnet, here, because there is no bridged USDC on mainnet yet." |
| 9 | "To be clear: identities, mandates, reservations, receipts and attacks are live on mainnet. Payments settle test USDC through HSP's QA network. We run both signing services today, on two separate machines. OKX's Agentic Wallet made a real payment on mainnet too, as detection only. The signing library is licensed for non-commercial use." |
| 10 | "Try it yourself at the link below." |

## Notes
- **Fallbacks:** if `/try` is down while recording, use the page's recorded run, say "recorded", and never present it as
  live. If shot 7 has no mainnet receipt, cut it rather than show a testnet one as mainnet.
- **OKX:** OKX Agentic Wallet: real payment on mainnet (detection only). Add 5 s to shot 7 with its [Card](https://proof.chainpe.tech/#/proof/card/0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76) (receipt `0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76`): signer `okx (detection only)`, all 5 steps verified.
- Record separate backups of shots 2–5 and shot 7 for the stage (Dec 5).
- Nothing in `/try` uses an LLM.
