# ChainPe — final demo video plan (founder cut, 3:00)

The founder narrates; the product does the talking. Built from four review passes: a HashKey/compliance judge, a security
skeptic, a video director, and a fresh full-product reviewer. This replaces the beat order in
[video-script-3min.md](./video-script-3min.md).

**Rules of the cut**
- Lead with strength, all the way through. Every beat shows something real and live.
- **Comfortable pace:** about 2.1 spoken words per second (≈ 380 words in 180 s). Every beat leaves 2–4 s where the screen moves and nobody talks, so a viewer at 1.5× can still follow.
- Explain before you show. A 20-second "how it works" diagram comes before the live demo, so every later screen has a place to land.
- No caveat monologue in the video. The README keeps its honest-scope section, which is where judges look for it.
- **Labels on screen stay exact:** "HSK mainnet", "HSP live · Base Sepolia", "HSK testnet". A judge who clicks through must find exactly what the video showed.
- Three ideas carry the video: ① **a key that can't sign outside the budget**, ② **one Card that answers who, what and who's liable**, ③ **anyone can verify it**.

---

## 1. Lines to own (say them the same way everywhere: video, pitch, README, X)

- **Tagline:** *HSP moves the money. ChainPe proves it.*
- **The difference:** *Other agents are asked to respect a budget. Ours holds a key that can't sign outside it.*
- **The proof:** *Every payment ends in a receipt anyone can re-check from public nodes.*
- **The field:** *A live HSP integration, not a mock, on four verified contracts on HashKey Chain mainnet.*
- **Business:** *PSPs and merchants pay per verified receipt; sellers list free.*

---

## 2. Beat map (3:00)

| # | Time | Length | Beat | What the viewer understands afterwards |
|---|---|---|---|---|
| 0 | 0:00–0:12 | 12 s | Cold open | AI agents pay each other now, and nobody can answer basic questions about it |
| 1 | 0:12–0:27 | 15 s | Founder + why now | This is a real, current problem in Korea and Hong Kong, and ChainPe sits on top of HSP |
| 2 | 0:27–0:47 | 20 s | How it works | Four players: owner, agent, seller, and ChainPe in the middle, with HSP moving the money |
| 3 | 0:47–1:15 | 28 s | The agent hires | A real agent finds a seller and pays, only inside the owner's budget, only after a yes |
| 4 | 1:15–1:47 | 32 s | The Card + verify | Every payment produces one Card answering the questions, and anyone can re-check it |
| 5 | 1:47–2:17 | 30 s | The difference | The key itself can't sign without the on-chain reservation, and no other team has that |
| 6 | 2:17–2:35 | 18 s | Attack it | Real attacks on mainnet are refused or caught |
| 7 | 2:35–2:50 | 15 s | It's infrastructure | Anyone can sell or buy through it, and it's live on mainnet |
| 8 | 2:50–3:00 | 10 s | Close | The tagline and where to see it |

---

## 3. The script, beat by beat

`[name]` is yours to fill. Word counts are the voice-over only. *Pauses* are where the screen carries the story alone.

### Beat 0 — Cold open (0:00–0:12, 26 words)
- **Screen:**
  - 0–3 s: Claude Desktop, the price line, then "**yes**".
  - 3–9 s: three questions slam one by one onto the matching Card rows: *Who allowed it?* → Authorized · *What was delivered?* → Delivered · *Who's liable?* → Liability.
  - 9–12 s: a red **REFUSED · PAYEE_NOT_ALLOWED** stamp, then the ChainPe logo.
- **Labels:** the stamp carries "HSK mainnet".
- **Voice-over:** "This is my AI agent paying another agent. Who allowed it? What was delivered? Who's liable? ChainPe answers all three — and blocks what you never approved."
- **Pause:** 1 s on the stamp.

### Beat 1 — Founder + why now (0:12–0:27, 33 words)
- **Screen:**
  - 0–4 s: a founder title card, "[name] · Founder, ChainPe".
  - 4–11 s: two headline cards side by side: "KakaoPay tests AI agents paying in stablecoin (Korea, Sept 2026)" and "HKMA Project SAGE asks: how do you Know Your Agent? (Hong Kong, Nov 2026)".
  - 11–15 s: the tagline card.
- **Voice-over:** "I'm [name], founder of ChainPe. Agents are starting to pay. KakaoPay is piloting it in Korea, and Hong Kong's central bank is asking who authorized them. HSP moves the money. ChainPe proves it."

### Beat 2 — How it works (0:27–0:47, 44 words)
- **Screen:** an animated diagram that builds left to right, one box per sentence:
  1. **Owner**: signs a budget once (an icon with a signature).
  2. **Agent**: wants to buy a service.
  3. **ChainPe**, in the middle: *reserve → co-sign → receipt*, with "HashKey Chain" under it.
  4. **HSP**: moves the money.
  5. **Seller agent**: delivers and signs.

  An arrow loop ends on a Card icon.
- **Voice-over:** "Here's the idea. The owner signs a budget once. When the agent wants to buy, ChainPe first reserves the payment on HashKey Chain, then signs it, HSP moves the money, the seller delivers and signs, and everything ends in one receipt."
- **Pause:** 2 s on the finished diagram.

### Beat 3 — The agent hires (0:47–1:15, 55 words)
- **Screen:** Claude Desktop, zoomed to 150%.
  - 0–5 s: you type, or I type: *"Find a translation agent on ChainPe and translate 'Thank you.' into Korean if it costs under 0.60."*
  - 5–12 s: Claude calls `find_agents`, and seller #1 appears with its on-chain identity. Waits are sped up with a **3×** badge.
  - 12–17 s: Claude shows the price. Hold 1 s.
  - 17–20 s: **you type "yes"**. Hold 1 s.
  - 20–28 s: the Korean text and the Card link appear. Zoom on the link.
- **Labels:** "ERC-8004 identity · HSK mainnet" on the seller · "Budget signed once · HSK mainnet" when it pays.
- **Voice-over:** "Let's do it live. I ask Claude to translate a sentence for under sixty cents. It finds a translator by its on-chain identity on HashKey Chain, and shows me the price before anything moves. I say yes. It pays — but only inside the budget I signed once. And here's the result, with a receipt link."

### Beat 4 — The Card + verify (1:15–1:47, 70 words)
- **Screen:**
  - 0–16 s: the Card. A highlight box moves row by row, about 3 s each: **Authorized** (mandate, budget) → **Reserved** → **Paid** → **Delivered** → **Anchored** → **Liability**.
  - 16–19 s: hold on the HSP row: flow id · `payment-safe` · `attribution_verified ✓`.
  - 19–27 s: `/proof` → the same row → **Verify** → 5 green ticks, one per second, with a soft tick sound each.
  - 27–32 s: **Verify a tampered copy** → step 1 turns red.
- **Labels:**
  - "Reserved · HSK mainnet ✓"
  - "**HSP live — not a mock**"
  - "Delivery signed by the seller"
  - "Anchored · HSK mainnet ✓"
  - "5 checks · public nodes"
  - "1 byte changed → fails"
- **Voice-over:** "This is the Accountability Card — one page that answers the three questions. Who allowed it: my signed budget. Before anything was signed, the payment was reserved on HashKey Chain mainnet. It settled through HSP — live, not a mock — with attribution verified. The seller signed what it delivered, and the receipt is anchored on-chain. Now anyone can re-run five checks from public nodes. Change one byte — and it fails."

### Beat 5 — The difference (1:47–2:17, 66 words)
- **Screen:**
  - 0–8 s: animation of a key splitting into two halves. Half A goes to the "Guardian", half B to the "Co-signer". An eye icon on the co-signer looks at the "HashKey Chain reservation".
  - 8–16 s: a hijacked agent (red) sends "pay attacker" to the co-signer. The co-signer checks the chain and finds no reservation. A big red **NO SIGNATURE** appears.
  - 16–24 s: `chainpe.tech/testnet/`, the co-signer refusals panel (12 rows, each "no signature"), with one row zoomed in.
  - 24–30 s: the **real, uncut terminal take** of `npx tsx e2e/cosigner-refusal.ts`, speed-ramped with an "N×" badge, slowing to 1× on `refused: no reservation — co-signer → NO_RESERVATION · no signature exists`. 28 pt font.
- **Labels:** "HSK testnet · public record" on the panel.
- **Voice-over:** "And this is what nobody else in this track does. Most agents are asked to respect a budget. Ours can't step outside it. The payer key is split in two. The second half lives in a co-signer that checks the reservation on the chain itself. So when a hijacked agent asks it to pay an attacker — no reservation, no signature. It never exists. And every refusal is public."

### Beat 6 — Attack it (2:17–2:35, 40 words)
- **Screen:** `/attacks`, one title card per attack, each about 4 s, ending on a REFUSED or CAUGHT stamp:
  - **1/3** injected payee → REFUSED
  - **2/3** seller swaps its wallet → REFUSED (only if A3 shows on the live `/attacks`; otherwise skip it)
  - **3/3** fake five-star review → raw 1, payment-backed 0

  Then 3 s on the rogue row turning red.
- **Labels:** "HSK mainnet" on each attack · rogue row: "Base Sepolia".
- **Voice-over:** "We attacked it on mainnet. A prompt-injected payee: refused. A seller swapping its wallet: refused. A fake five-star review: worth zero. And a payment that tries to go around us is flagged within seconds."

### Beat 7 — It's infrastructure (2:35–2:50, 33 words)
- **Screen:**
  - 0–5 s: the **real, uncut terminal take** at 24 pt: `chainpe init` → `chainpe register --open` → `chainpe start`, speed-ramped with an "N×" badge. The take runs against local chains; it is labelled so.
  - 5–10 s: a three-tile collage: Claude Desktop · A2A agent card · SDK.
  - 10–15 s: Blockscout, a 2-s pan across the four contracts with ✓ verified.
- **Labels:** "Sell: 3 commands" · on the `register` line: "gas paid by ChainPe's open registry" · "local chains" (small) · "Buy: Claude · A2A · SDK" · "4 contracts verified · HSK mainnet".
- **Voice-over:** "It works for both sides. Any API becomes a paid seller in three commands. Buyers hire from Claude, any A2A agent, or our SDK. Four contracts, verified, live on HashKey Chain mainnet."

### Beat 8 — Close (2:50–3:00, 22 words)
- **Screen:** the logo · "HSP moves the money. ChainPe proves it." · **chainpe.tech** held for at least 5 s. Music resolves.
- **Voice-over:** "Agents can spend now. ChainPe makes every payment provable. HSP moves the money — ChainPe proves it. See it live at chainpe.tech."

**Cuts if footage is missing:** beat 6's second attack, then beat 7's collage. If the Claude hire can't be recorded on a
mainnet mandate, beats 0, 3 and 4 use the **existing** mainnet Card (0.20, already passing Verify 5/5) and the voice-over
drops "under sixty cents".

**Footage integrity (applies to every beat)**
- Live screens are real recordings of the real product. Nothing is mocked, re-typed or replayed.
- Terminal and app takes are never cut mid-run. Shorten them only with speed ramps carrying a visible "N×" badge.
- Every network label matches what the screen shows. Local, testnet and mainnet are never mixed under one label.
- Motion graphics (beats 0, 2 and 5's animation) are explanations, styled to look different from live footage.

---

## 4. Who records what

I can record about **70% autonomously**. Four things need you. Two are the product's own human checkpoints (a captcha I'm
not allowed to solve, and the payment "yes", which should be yours), one is a macOS permission, and one is your voice.

| Piece | Who | How |
|---|---|---|
| Screen Recording permission | **You, once** | System Settings → Privacy & Security → Screen Recording → enable the Claude app, then **quit and reopen it** |
| Diagram (beat 2), split-key animation (beat 5), all title, headline, attack and close cards | **Me** | HTML/animated cards recorded through Cap |
| `/proof` Card walk, Verify 5/5, tampered copy (beat 4) | **Me** | `browser_shoot` (its own browser window; your mouse is untouched) with scripted zooms |
| Testnet co-signer refusals panel (beat 5) | **Me** | `browser_shoot` |
| `/attacks` and the Blockscout pans (beats 6, 7) | **Me** | `browser_shoot` |
| Claude Desktop hire (beats 0, 3) | **Me + you** | I drive the Claude window and the zooms; **you type "yes"** at the price. That's the payment approval, and the voice-over says it's you |
| Terminal: refusal run + seller CLI (beats 5, 7) | **Me** | Real commands in the Claude app's built-in Terminal panel (a real shell; Claude may not type into Terminal.app), pre-built first, recorded **uncut** with Cap from the prompt to the last line, cropped to the panel. In the video: speed ramps with a visible badge, never cuts. The raw uncut takes are published and linked in the README as "unedited terminal takes" |
| Voice-over | **You** | One file per beat from §3, 2 takes each, in a quiet soft room, mic or phone about 15 cm away, plus 10 s of room silence. Read slowly; the timings already allow for pauses |
| Assembly: speed ramps, badges, captions, music, export | **Me** | Cap + ffmpeg. 2560×1440, 30 fps, H.264 |
| QA | **Me, then you** | I check frames at every beat. You watch it once on your phone at 1.5× with the sound off |

---

## 5. Before recording (ops, in this order)

| # | Do | Who | Unblocks |
|---|---|---|---|
| 1 | **README to match the live site**: real mainnet evidence, testnet explorer link, remove the TODOs | Me | Judges read it before the video |
| 2 | Confirm **A3** shows on the live mainnet `/attacks`; update `mainnet-evidence.md` | You look, I update | Beat 6's second attack |
| 3 | **Claude Desktop on a mainnet mandate**, plus one dry run | You (keys) + me (config steps) | Beats 0, 3 |
| 4 | After the recorded hire: copy the VPS HSP records → `ledger:cron` → redeploy the mainnet `/proof` (ADR-035), so the Card shown is the hire's Card | You + me | Beat 4 matches beat 3 |
| 5 | Optional: **A2** over-budget revert on mainnet → re-snapshot | You | A fourth mainnet attack |
| 6 | **`/try`:** unpause it with about 5 test-USDC and keep the Mac and co-signer VM awake through Dec 5, **or** remove "try it" from the landing and README | You decide | Judges who click |
| 7 | Mac: Do Not Disturb on, Dock hidden, a clean Chrome profile, no `.env` open | You | Every take |

---

## 6. Run sheet (deadline Dec 3, 04:00 UTC; own target 05:00 IST)
1. **Now:** restart the Claude app so the Screen Recording permission takes effect. I update the README and build the cards and the diagram.
2. **In parallel:** you record the voice-over from §3 (it needs nothing else). I shoot beats 4, 5, 6 and 7's Blockscout pan, which are live today.
3. **Mandate ready:** the Claude Desktop hire (I drive, you say yes), then the two terminal takes.
4. **Re-snapshot and redeploy `/proof`;** I reshoot beat 4 if the Card changed.
5. **I assemble v1** and QA it from frames. You watch it once, notes go in one pass, then v2.
6. **Export.** You upload it unlisted; the link goes in the README, BUIDL and deck. Make the repo public. Submit.

---

## 7. Live pitch, Dec 5 (founder, 3:00)

| Time | Say / show |
|---|---|
| 0:00–0:25 | Walk on, no slide. *"An AI agent just paid another agent. Who allowed it? What was delivered? Who's liable? Today there's no shared record that answers that. I'm [name], and ChainPe is that record."* |
| 0:25–0:45 | The beat-2 diagram as a slide; explain it in the same words |
| 0:45–1:55 | Play beats 3–5 **muted** and narrate live from §3. Never depend on live HSP QA, the RPC or the Mac on stage |
| 1:55–2:15 | Attack slide: *"We attacked it on mainnet. Every attack refused or caught, with the transaction to prove it."* |
| 2:15–2:40 | *"It's infrastructure: three commands to sell, Claude or A2A to buy, four verified contracts on HashKey Chain mainnet. PSPs and merchants pay per verified receipt; sellers list free."* |
| 2:40–3:00 | *"Agents can spend now. ChainPe makes every payment provable. HSP moves the money — ChainPe proves it."* Then stop |

### Pitch script, word for word (3:00, about 380 spoken words; time it, and trim the cut lines below if you run long)

**Roast of the previous draft, and what this version fixes**
1. **It read like a spec sheet.** Lists, "Here's how", diagram narration. Founders tell a story; this version has one: *your agent did something, and you can't prove what*.
2. **It didn't put HSP at the centre.** Judges are HashKey's people. This version frames ChainPe as the layer that makes *HSP* the agent-payment rail a regulator can trust: HSP's win is ChainPe's win.
3. **It narrated the screen.** Judges can see the screen. This version says what it *means* ("it can't"), never what it *shows* ("this is the Card").
4. **Too many "mainnet"s and checks.** Repeating proof words sounds defensive. Now "mainnet" appears twice, with weight, at the moments that matter.
5. **The attacks were a list.** Now it's one dare ("we tried to break it") and three short results.
6. **It ended on "Thank you".** A strong close ends on the line, and you let the silence work.
7. **400 words was too tight.** Stage nerves speed you up. 340 words leaves room for every pause.

**[0:00 · walk to centre · no slide · look at the judges · 2 s silence]**
"Imagine your AI agent spent fifty dollars last night.
*[beat]*
Who said it could? What did it actually get? And if it was wrong — who pays for that?
*[beat]*
Right now, nobody can answer that. Not you, not the seller, not the regulator.
And Korea and Hong Kong are already asking exactly that."

**[0:25 · slide: HSP logo + ChainPe logo]**
"I'm [name], founder of ChainPe.
HSP already solved the hard part of moving money — an agent can pay safely, in stablecoin, today.
What HSP doesn't carry is *authority*. Who allowed this payment, what came back, who's accountable.
That's ChainPe. We sit on top of HSP and turn every agent payment into one that can answer for itself.
HSP moves the money. ChainPe proves it."

**[0:55 · play the video, beats 3–5, muted · talk over it, don't describe it]**
"Here's my agent hiring another agent through Claude. It finds a seller by its on-chain identity, shows me the price,
waits for my yes — and pays through HSP. A live HSP integration, all eight tools, not a mock.
*[Card on screen]*
And every payment ends up here — one page that answers those three questions. My signed budget, the live HSP payment
with its attribution verified, the seller's signed delivery, anchored on HashKey Chain mainnet. You don't have to trust
us. Anyone can re-check it.
*[key split on screen · slow down]*
But here's the part I'm proudest of. Most teams *ask* their agent to respect a budget. We made it *unable* not to.
The agent's key is split in two, and the second half only signs if the budget says yes — on-chain.
No reservation, no signature.
*[1-second pause]*
It doesn't get refused. It never exists."

**[1:55 · slide: attacks]**
"So we tried to break it. On mainnet.
Fake payee — refused. Swapped wallet — refused. Fake five-star review — worth nothing.
Every one has a transaction you can look up tonight."

**[2:10 · slide: infrastructure, with HSP in the centre of the diagram]**
"And this isn't an app. It's the layer that brings agents onto HSP.
Any API becomes a paid HSP seller in three commands. Any agent can buy — from Claude, A2A, or our SDK.
Payment companies and merchants pay us per verified receipt.
So every agent we bring in is another payment on HSP — and every one of them is auditable."

**[2:40 · slide: tagline · slow right down]**
"Agents are already spending money. The question is which rail regulators will trust with it.
With ChainPe, that's HSP.
*[beat]*
HSP moves the money. ChainPe proves it."
**[stop · don't say thank you · hold eye contact · let them ask]**

**Delivery notes**
- **Speak to one judge at a time,** a full sentence each, not to the room.
- **Say less, slower.** If you run over 3:00, cut in this order: "And Korea and Hong Kong are already asking exactly that." → "Every one has a transaction you can look up tonight." → "Any agent can buy — from Claude, A2A, or our SDK." Never speed up.
- **Three silences matter most:** after the opening question, before "It never exists", and before the final tagline.
- **Hands open, feet still.** Don't hold the clicker in front of your chest.
- **Rehearse 5 times out loud with a timer,** twice standing, once filmed on your phone. Watch the filmed take once and fix one thing.
- **Never stream on stage.** Keep the video local on the laptop, plus a copy on a USB stick.
- **"Fifty dollars"** is a hypothetical, framed as "imagine", so it's fine. Don't put any other number in the pitch unless you read it off `/proof` that morning.

**Q&A: short, calm, true** (prepare these, don't volunteer them)
1. **"Who runs the co-signer?"** "Today we run both halves, on separate machines with separate rules, and any collusion is still caught. Next, it moves into a TEE or to an independent operator."
2. **"Did real money move on mainnet?"** "Authority, reservations and receipts are on HashKey Chain mainnet. HSP's QA network settles test USDC today; when HSP opens mainnet, it's a configuration switch."
3. **"Is the refusal on mainnet?"** "The refusals are public on HSK testnet, and the same co-signer code is running for mainnet now."
4. **"Tickrail verifies on-chain too. What's different?"** "Verifying after the fact flags a bad payment. Our co-signer stops the signature from existing."
5. **"Leash keeps the key in the human's wallet."** "Then a human signs every payment. Ours lets the agent run on its own, and still can't step outside the budget."
6. **"What about Sybil reviews?"** "Payment-backed reputation. You saw a fake five-star review score zero."
7. **"Can this ship?"** "Yes. The MPC library moves to a commercial licence or an Apache one; everything else is ours."
8. **"Who pays?"** "PSPs and merchants pay per verified receipt; sellers list free."
