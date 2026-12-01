# Recording checklist (owner) — the 3-minute video

Script and shot list: [video-script-3min.md](./video-script-3min.md). Record **after Phase B**; shots 0, 1, 9, 10 (and 8
locally) can be recorded now.

## Before Phase B is done — do NOT record shots 2–7 until all of these hold
- [ ] `https://proof.chainpe.tech/#/proof` serves the **mainnet** build (counters show HSK mainnet, not testnet).
- [ ] `https://proof.chainpe.tech/testnet/#/proof` serves the **testnet** build (for shot 8).
- [ ] Sandbox mandate registered, `SANDBOX_MANDATE_ID` set on the VPS, `/var/lib/chainpe/sandbox/PAUSED` removed:
      `curl -s https://try.chainpe.tech/v1/sandbox/status` → `"paused":false` and a non-zero `remaining` budget.
- [ ] The co-signer VM on the Mac is running (topology (b): no Mac VM, no payment).
- [ ] Claude Desktop configured with a **mainnet** mandate (docs/runbooks/claude-desktop.md), one dry run done.

## Machine and screen
- [ ] 1920×1080 recording area (or a 1920×1080 display); browser zoom 125 %; macOS Do Not Disturb on.
- [ ] A **clean browser profile** (no extensions, no bookmarks bar, no autofill, no other tabs, no signed-in accounts
      visible); light theme; cookie banners already dismissed.
- [ ] Hide the Dock and menu-bar clock; close Slack, mail, password managers, terminals showing `.env` or keys.
- [ ] Never show: `.env`, `/etc/chainpe/*`, any key / share / passphrase / API token, your home IP, the OKX account.

## Tabs to have open, in order
1. Title card (hook) — slides app or a black HTML page.
2. hsk.blockscout.com — MandateRegistry `0x84120F91F829A8328ace664D0dB0a4093e21849f`
3. hsk.blockscout.com — ReceiptRegistry `0xeF5736be129C46d92E4d217B9e81Dc8F3E3515D0`
4. hsk.blockscout.com — IdentityRegistry `0xC4893c235699E8Eb071972fC21DEba81131c2783` (Read as proxy → owner)
5. https://proof.chainpe.tech/#/try
6. https://proof.chainpe.tech/#/proof
7. https://proof.chainpe.tech/#/attacks
8. Claude Desktop (separate window), chat empty, the ChainPe MCP server connected
9. https://proof.chainpe.tech/testnet/#/proof
10. Scope + close cards.

## Receipts / numbers to fill in after Phase B (from the mainnet `/proof` and docs/evidence/mainnet-evidence.md)
| Where | What | Value |
|---|---|---|
| shot 3–5 | the `/try` receipt hash + its reserve / payment / anchor txs | TODO(after Phase B) |
| shot 5 voice-over | mainnet receipts anchored (N) | TODO(after Phase B) |
| shot 6 | attacks refused on mainnet (A1 done; A2–A5, rogue) + co-signer refusals | TODO(after Phase B) |
| shot 7 | the Claude Desktop hire's receipt hash | TODO(after Phase B) |
| shot 8 | one testnet direct-rail receipt hash to open | pick from `apps/web/public/data/testnet/` |
| BUIDL + deck slide 3 | HSP payments on Base Sepolia / Eth Sepolia, `/try` seconds captcha → Card | TODO(after Phase B) |

## Takes
- One take per shot; record shots 2–5 as one continuous take (the timeline is the proof it's live).
- Record a backup of shots 2–5 and shot 7 for the stage (Dec 5).
- If `/try` fails mid-take: stop, re-take; never splice a recorded run in as live (say "recorded").
- Export 1080p H.264; upload unlisted; put the URL in README "Live links", buidl-description.md, deck slide 6.
