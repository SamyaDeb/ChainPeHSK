# /try sandbox installed on the VPS, PAUSED — 2026-12-01

Gate: `VPS_DEPLOY: APPROVED`. No chain write, no HSK spent, HSP not contacted. Guardian and sellers not touched
(still active since 2026-11-30 18:48 UTC). nginx not reloaded (the `chainpe-try` site + cert already existed). ufw unchanged.

## What changed (before/after inventory diff: exactly these)
| Item | State |
|---|---|
| `/var/lib/chainpe/sandbox/` (chainpe, 0700) + `PAUSED` | created; **`PAUSED` created before the first start** |
| `/var/lib/chainpe/web/data/` (chainpe, 0755) | created (ledger cron output) |
| `/opt/chainpe/.data/` (chainpe, 0700) | created (the ledger units' `ReadWritePaths`) |
| `/etc/systemd/system/chainpe-sandbox.service` | repo unit with node → `/opt/node/bin/node`; **started, not enabled** |
| `/etc/systemd/system/chainpe-ledger-{cron,alarm}.service` | repo units, installed **disabled** |
| `/etc/chainpe/sandbox.env` (chainpe:chainpe, 0600) | written over ssh stdin, never on a command line |
| new listener | `127.0.0.1:8890` (sandbox) — the only port change |

`sandbox.env`: `SANDBOX_NETWORK=mainnet`, the 4 Turnstile lines from `.env` (`TURNSTILE_HOSTNAME=proof.chainpe.tech`,
`SANDBOX_TURNSTILE_TEST=no`), `SANDBOX_AGENT_KEY` from `.env`, `GUARDIAN_API_TOKEN` + HSK RPC + registries +
`HSK_FROM_BLOCK` + `HSP_MODE=live` copied from the VPS `guardian.env`, `GUARDIAN_URL=http://127.0.0.1:8870`,
`TRUSTED_GUARDIANS` = the Guardian writer, `SANDBOX_SELLERS` = agents 0/1/3 at `https://sellers.chainpe.tech/<slug>`,
`SANDBOX_WEB_ORIGIN=https://proof.chainpe.tech`, `SANDBOX_TRUST_PROXY=yes`, `SANDBOX_DATA_DIR=/var/lib/chainpe/sandbox`,
default limits (3/h, 6/day per IP; 20/h, 60/day global).
Owner 0600 **chainpe**, not root: the process loads the file itself as user `chainpe` (`--env`), so a root-only file
would fail at start (same as `guardian.env`).

**`SANDBOX_MANDATE_ID` is a placeholder (all zeros)** — the sandbox mandate is NOT registered (that is a chain write).

## Checks
- `systemctl is-active chainpe-sandbox` → active; log: `sandbox ready … network=mainnet label="HSP live" captchaTestKeys=false`,
  agent `0x1B65…8bFa`.
- `https://try.chainpe.tech/v1/sandbox/status` → `"network":"mainnet","paused":true`, budget 0 (placeholder mandate),
  `testKeys:false`. Was 502.
- `POST https://try.chainpe.tech/v1/sandbox/hire` → `503 sandbox_paused`.
- `https://try.chainpe.tech/` → 404 (the API has no root page; the UI is `https://proof.chainpe.tech/#/try`).

## For Phase B
1. `CHAINPE_NETWORK=mainnet npm run sandbox:mandate -- register` (its agent key must be the `.env` `SANDBOX_AGENT_KEY`).
2. Put its id in `/etc/chainpe/sandbox.env` (`SANDBOX_MANDATE_ID=`), `systemctl restart chainpe-sandbox`, check `/status`
   shows the budget; `systemctl enable chainpe-sandbox`.
3. Deploy the mainnet web build to `/var/lib/chainpe/web/` and the testnet build to `/var/lib/chainpe/web/testnet/`
   (relative base: no nginx change); then `rm /var/lib/chainpe/sandbox/PAUSED` when Stage 1 allows hires.
4. Ledger units: **`/opt/chainpe/node_modules/.bin/tsx` does not exist** (the VPS install is `--omit=dev`), so
   `chainpe-ledger-cron` / `-alarm` will fail as written. Either install tsx in `/opt/chainpe`, or run the cron from the
   Mac and rsync the snapshots. The static `/proof` works without them (public RPCs).

## 2026-12-01 — task list / seller lookup fix
`GET /v1/sandbox/tasks` hung on mainnet: pricing a task ran the buyer SDK's full `discover()` (a `Registered` log scan
plus three reputation log scans per agent, through a 100-block getLogs RPC). The sandbox now reads only its three
configured agent ids (`discoverIds`: tokenURI + getAgentWallet, no reputation, which the sandbox never used), warms
that at start, refreshes in the background, and the task list answers within 8 s at worst. `hire()` still re-checks
the seller-signed checkout against getAgentWallet on chain. Deployed: `packages/buyer/dist` + `packages/sandbox/dist`
only (backup `/root/sandbox-buyer-dist.bak-2026-12-01.tgz`), `systemctl restart chainpe-sandbox` only; Guardian and
sellers untouched. After: `/v1/sandbox/tasks` 200 in 0.18–0.28 s, prices 0.20 / 0.50 / 0.30, still paused.
