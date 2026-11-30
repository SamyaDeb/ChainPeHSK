# Sellers live on the VPS — https://sellers.chainpe.tech (2026-11-30)

Gate: `VPS_DEPLOY: APPROVED` (owner, in chat). Scope: the sellers only; the Guardian waits for the co-signer host
(ADR-007 D7: it refuses a loopback co-signer on 177). No HSK spent, HSP not contacted by this session.

## The host (read-only inventory first)
Hostinger KVM, Ubuntu 24.04, `189.72.154.215`, **shared** with other live projects (cardflex, cfarena, finity, fallrush,
ovelo, arena). nginx + certbot own :80/:443 → the Caddyfile is NOT used here; `ops/vps/nginx/chainpe-sellers.conf`
replaces its `sellers` block. Node v24.21.0 at `/opt/node` (shared). ufw (22/80/443) unchanged; every ChainPe port binds
127.0.0.1 only. Other projects' sites checked 200 before and after the nginx reload.

## What was installed
| Item | Where |
|---|---|
| user `chainpe` (system, nologin) | — |
| code (rsync, no `.env*`/keys/`.data`) + `npm ci --omit=dev --ignore-scripts` | `/opt/chainpe` (root-owned) |
| seller env (SELLER_KEY = the agentWallet key, checked = on-chain agentWallet before copying), 0600 chainpe | `/etc/chainpe/sellers/<slug>.env` |
| backend env (`MARKET_SOURCE=live SDN_SOURCE=live TRANSLATE_ENGINE=glossary`) | `/etc/chainpe/sellers/<base>.backend.env` |
| seller configs (`publicUrl` = https://sellers.chainpe.tech/<slug>) | `/var/lib/chainpe/sellers/<slug>/chainpe.config.json` |
| units (repo units with node → `/opt/node/bin/node`; seller@ no longer `Requires=backend@%i`, since direct instances share the base backend) | `/etc/systemd/system/chainpe-{backend,seller}@.service` |
| nginx site + snippet; certbot cert (Let's Encrypt, expires 2027-02-28, auto-renew by the host's certbot timer) | `/etc/nginx/sites-available/chainpe-sellers`, `/etc/nginx/snippets/chainpe-proxy.conf` |
| logs | `/var/log/chainpe/{backend,seller}-<slug>.log` |

`--ignore-scripts`: the host has no `make`/`g++`, so `better-sqlite3` (Guardian only) cannot build. The sellers do not
use it. The Guardian session needs build tools or a prebuilt binary.

## Running (systemd, enabled)
| Instance | Port | agentId | Settlement | Backend |
|---|---|---|---|---|
| kr-market-data | 8811 | 0 | HSP live (Base Sepolia; Eth Sepolia RPC also set) | 8821 (live data) |
| translate-en-kr | 8812 | 1 | HSP live | 8822 (glossary; no ANTHROPIC_API_KEY on the VPS) |
| sanctions-screen | 8813 | 3 | HSP live | 8823 (live list) |
| translate-en-kr-direct | 8814 | 1 | direct HSK rail (177, USDC.e) | 8822 |
| kr-market-data-direct | 8818 | 0 | direct HSK rail | 8821 |
| sanctions-screen-direct | 8819 | 3 | direct HSK rail | 8823 |

HSK RPC: the keyed dRPC endpoint (switched 2026-11-30; it was `mainnet.hsk.xyz` at first).
HSP: `HSP_MODE=live`, `HSP_IP_FAMILY=4` (the VPS IPv6 is not allowlisted), no egress proxy (this IS the allowlisted IP).

## Checks
- `https://sellers.chainpe.tech/<slug>/.well-known/agent-card.json` and `agent-registration.json`: 200 for all 6.
- The served registration file of agents 0, 1, 3 is **identical** to the on-chain `agentURI` (data: URI) decoded.
- HTTP → 301 HTTPS. Certificate CN `sellers.chainpe.tech`, issuer Let's Encrypt.
- Not exercised: a paid call (it would create a live HSP order); that is the evidence session's job.

## Operate
```bash
ssh root@189.72.154.215 'systemctl status "chainpe-*" --no-pager'
ssh root@189.72.154.215 'systemctl restart chainpe-seller@kr-market-data'
ssh root@189.72.154.215 'tail -f /var/log/chainpe/seller-kr-market-data.log'
```
Stop everything: `systemctl disable --now 'chainpe-seller@*' 'chainpe-backend@*'`. Remove the site:
`rm /etc/nginx/sites-enabled/chainpe-sellers && nginx -t && systemctl reload nginx`.
Redeploy code: the same rsync (README §5 excludes) + `npm ci --omit=dev --ignore-scripts` + restart the units.
