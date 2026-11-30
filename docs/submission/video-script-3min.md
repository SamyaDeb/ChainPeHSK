# Demo video — 3-minute script (G8, G12)

Record on Dec 2 with **mainnet links only** (TODO(Dec 1): fill every URL and hash from the mainnet run). One take per beat;
cut between beats. Screen at 1920×1080, browser zoom 125 %. Voice-over in plain words; on-screen text ≤ 6 words.

| Time | Beat | On screen | Voice-over |
|---|---|---|---|
| 0:00–0:15 | **Hook: the four questions** | Black slide, the four questions appear one by one | "An AI agent just paid fifty cents. Who allowed it? Did the seller deserve it? What was delivered? Who is liable? Today, nobody can answer." |
| 0:15–0:30 | **One line** | Landing page, then the README diagram | "ChainPe is Know-Your-Agent settlement for HashKey's payment network. HSP moves the money. ChainPe proves it." |
| 0:30–1:10 | **Judge run on `/try`** | `https://⟨proof host — TODO(Dec 1)⟩/#/try` in a clean browser: pick "Translate to Korean" → captcha → Hire → the timeline fills → the Card | "No wallet. I pick a task and press Hire. The guardian reserves the payment on HashKey Chain. The co-signer reads that reservation and only then adds its half of the signature. HSP settles. The seller signs what it delivered, and the receipt is anchored. This Card was just re-verified in my browser, from public nodes." |
| 1:10–1:30 | **Claude Desktop hire (the AI beat, 20 s)** | Claude Desktop: type *"Find a translation agent on ChainPe and translate 'Thank you' into Korean if it costs under 60 cents."* → Claude shows the price → "yes" → Korean text + the Card link → click it: the same Card on `/proof` (receipt TODO(Dec 1)) | "Agents don't need our website. In Claude Desktop, Claude finds a seller, shows me the price, and pays only after I confirm — under the same signed budget. Here is its receipt on proof." |
| 1:30–2:05 | **Prevention vs detection** | `#/attacks`: A1–A5 refused; the co-signer refusal feed ("no signature exists"); the rogue row turning red (VIOLATION) | "Now let's attack it. A compromised guardian asks for a signature with no reservation: the co-signer refuses — the signature never exists. Over budget, wrong seller, replay, tampered receipt: all refused. A plain wallet paying outside the rules is caught by the alarm within seconds." |
| 2:05–2:30 | **Proof anyone can check** | `#/proof`: counters, one row → Verify (5 steps) → Download statement; hsk.blockscout.com contract page | "Every payment is here. Anyone can re-run five checks from public nodes, even with our servers off. The contracts are frozen, verified, and owned by a cold wallet. TODO(Dec 1): N payments, N attacks refused." |
| 2:30–2:50 | **Honest scope** | Text card, 3 lines | "To be clear: payments settle in test dollars through the payment network's QA environment; we run both services today — TODO(Dec 1): either 'on two separate hosts' or 'in detection-only mode on mainnet'; OKX support is detection only (TODO(Dec 1): real or mock); the signing library is licensed for non-commercial use." |
| 2:50–3:00 | **Close** | Logo + "HSP moves the money. ChainPe proves it." + the `/try` URL | "Try it yourself at the link below." |

## Notes
- **Claude Desktop beat:** record against the mainnet Guardian with the mandate from mainnet-day D1-8; keep the receipt
  hash. Setup: docs/runbooks/claude-desktop.md. Nothing in `/try` uses an LLM (G12: decided, not built).
- **Fallbacks:** if `/try` is down while recording, use the recorded run (the page's "recorded" mode), say "recorded", and
  never present it as live. If OKX never ran live, drop it from the video entirely (OKX-PLAN step 3).
- Record separate backups of the `/try` run and the Claude Desktop hire for the stage (Dec 5).
