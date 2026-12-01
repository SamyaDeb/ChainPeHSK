# ADR-034 — One origin: everything on https://chainpe.tech (supersedes ADR-029's host split)

- **Status:** accepted (2026-12-01, owner: "site should be chainpe.tech and other pages chainpe.tech/*").
- **Scope:** hosting (nginx), build variables, the sandbox's origin + Turnstile hostname, docs. No code change, no
  contract change, no payment-policy change.

## Context
ADR-029 put the landing on `landing.chainpe.tech` and the explorer at the root of `proof.chainpe.tech`, because
`chainpe.tech` was recorded as "the owner's main website on another host". On 2026-12-01 `chainpe.tech` served
Hostinger's parked-domain page (2.57.91.91), not a site; the owner wants the product on the apex. ADR-029's reason
against a sub-path explorer (existing `https://<proof>/#/…` judge links would land on the landing) no longer applies:
nothing had been published and no judge holds a link.

## Decision
One server block, `ops/vps/nginx/chainpe-root.conf`, for `chainpe.tech` (+ `www` → 301 apex):

| Path | Serves |
|---|---|
| `/` | the landing (`/var/lib/chainpe/landing`, Next.js export) |
| `/app/` | the explorer, HSK mainnet (`/var/lib/chainpe/web`, incl. the ledger cron's `data/`) |
| `/testnet/` | the explorer, HSK testnet — the direct-rail evidence (`/var/lib/chainpe/web-testnet`) |
| `/proof`, `/try`, `/attacks` | 302 → `/app/#/<page>` (short links for the video and the BUIDL page) |
| `/v1/sandbox/*` | the /try sandbox API (127.0.0.1:8890), X-Forwarded-For replaced by the real peer |
| `/api/v1/public/*` | the Guardian's read-only public routes (127.0.0.1:8870) |

Builds (env vars win over `ops/vps/hosts.env`, so no script change):
- explorer: `VITE_SANDBOX_API_URL=https://chainpe.tech npm run web:build -- --network mainnet` (and `testnet`); the
  explorer's `base: "./"` makes it work under `/app/` and `/testnet/`.
- landing: `NEXT_PUBLIC_APP_URL=https://chainpe.tech/app npm run landing:build`.

Sandbox (`/etc/chainpe/sandbox.env`): `SANDBOX_WEB_ORIGIN=https://chainpe.tech`, `TURNSTILE_HOSTNAME=chainpe.tech`;
the Turnstile widget lists `chainpe.tech` (owner, Cloudflare). Guardian: `GUARDIAN_WEB_ORIGIN=https://chainpe.tech`.

`sellers.chainpe.tech` stays: the agents' on-chain registration files point at it. `proof.` / `try.` / `landing.`
keep their sites for now (nothing published there); they can become redirects to the apex.

## Consequences
- Every public link is `https://chainpe.tech/…`; the explorer's internal hash routes are unchanged.
- Owner steps: DNS A records `chainpe.tech` and `www` → 189.72.154.215 (replacing the parked records); add
  `chainpe.tech` to the Turnstile widget. Then `certbot --nginx -d chainpe.tech -d www.chainpe.tech --cert-name chainpe.tech --redirect`.
