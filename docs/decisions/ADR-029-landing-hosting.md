# ADR-029 — The landing gets its own host; the explorer stays at the proof host's root

- **Status:** accepted (2026-11-30). Closes G6 + G9 (IMPLEMENTATION-PLAN-FINAL C5, D1-9).
- **Scope:** hosting config, build wiring and the landing's data source. No change to the explorer's routes, no contract
  change, no payment-policy change.

## Context
The Next.js landing (`apps/landing`, static export) was not hosted anywhere, and the Caddyfile was all `example.org`.
Judges already hold links into the explorer (`apps/web`, a hash router, `base: "./"`):
`https://<proof>/#/proof`, `https://<proof>/#/proof/card/<hash>` and `https://<proof>/#/try`. Two layouts were possible:

1. **Landing at `https://<proof>/`, explorer under `/app/`.** The browser never sends the hash to the server, so every
   existing link `https://<proof>/#/…` would load the **landing**. A script on the landing would then have to forward
   `/#/…` to `/app/#/…`. That forwarder fails without JS, adds a hop, and breaks if the landing's code changes. It also
   moves `/var/lib/chainpe/web` (the ledger cron's snapshot path), and the paths in the Card / export links.
2. **Landing on its own host (`LANDING_HOST`), explorer unchanged at the proof host's root.**

## Decision
Option 2.
- `ops/vps/hosts.env` (git-ignored; template `ops/vps/hosts.env.example`) is the one source of the host names:
  `PROOF_HOST`, `TRY_HOST`, `SELLERS_HOST`, `GUARDIAN_HOST`, `LANDING_HOST` and `ACME_EMAIL`.
- `npm run vps:caddy` renders `ops/vps/caddy/Caddyfile.template` into `ops/vps/caddy/Caddyfile` (git-ignored). It
  refuses a missing, duplicate or example value, so the rendered file never names `example.org`. The `LANDING_HOST`
  block serves `/var/lib/chainpe/landing` (a copy of `apps/landing/out`) as static files only.
- `npm run landing:build` sets `NEXT_PUBLIC_APP_URL=https://$PROOF_HOST`. `npm run web:build` sets
  `VITE_SANDBOX_API_URL=https://$TRY_HOST`. A variable set on the command line wins. Without the hosts file, both builds
  behave as before.
- `npm run landing:refresh -- --network testnet|mainnet` writes `apps/landing/lib/live-data.json` (the counts and the
  featured receipt, `LIVE_RECEIPT`) from that network's published snapshot (`apps/web/public/data/<net>/latest.json`
  → `counters` / `payments`, sha256-checked).
  - It refuses when the counters disagree with the rows.
  - HSP mock rows are never counted as HSP.
  - The featured receipt is the first verified live-HSP row, else a direct row labelled "Not HSP", never a mock row.
  - The page shows the network label (`HSK testnet` / mainnet).

## Why
- **Every judge link stays valid, with no JS and no redirect.** The explorer's origin, path and data layout do not move.
- **Nothing else moves either:** the ledger cron's snapshot path, the Guardian's `GUARDIAN_WEB_ORIGIN` and the
  sandbox's `SANDBOX_WEB_ORIGIN` (both `https://$PROOF_HOST`), and the explorer's own minimal landing at `#/`.
- **The landing's strict headers are its own.** It has no `/api` and no proxy.

## Cost / residual
- **One more DNS A record** (`LANDING_HOST` → the VPS). This is an owner action, together with the other four.
- **The landing and the explorer are two origins.** They share no state, so this is harmless.
- `ops/deploy-testnet.sh` installs `ops/vps/caddy/Caddyfile`, which now exists only after `npm run vps:caddy`. Render
  it before you deploy.
