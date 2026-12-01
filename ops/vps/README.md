# VPS checklist: run these yourself

**Host:** Hostinger KVM 2, Ubuntu 24.04.
**Addresses:** IPv4 `189.72.154.215`, IPv6 `2a02:4780:63:daeb::1`.

This VPS is the only machine that talks to HSP: the Guardian and the sellers run here, and this is the IP we asked HSP to allowlist. The co-signer (MPC share B) should live on a **different host or at least a different user** (see MANUAL-TASKS).

Claude did not SSH anywhere. Run the steps in order and stop if anything looks unexpected.

## 1. Inventory first (read-only, changes nothing)

```bash
ssh root@189.72.154.215     # or your usual user
hostnamectl; uptime; df -h /; free -h
systemctl list-units --type=service --state=running --no-pager
ss -ltnup                                   # every listening port and process
docker ps 2>/dev/null || echo "no docker"
ufw status verbose 2>/dev/null || echo "ufw not installed"
node -v 2>/dev/null; caddy version 2>/dev/null; nginx -v 2>/dev/null
sshd -T | grep -Ei '^(passwordauthentication|permitrootlogin|pubkeyauthentication) '
crontab -l 2>/dev/null; ls /etc/cron.d
```

Save the output and keep it. Note every port in `ss -ltnup` that must stay reachable from outside: these go into `EXTRA_PORTS` in step 3.

## 2. One-time HSP health check (from the VPS only, exactly once, do not retry)

```bash
curl -s -o /dev/null -w 'default %{http_code}\n' https://mcp-qa.hashkeymerchant.com/health
curl -4 -s -o /dev/null -w 'ipv4    %{http_code}\n' https://mcp-qa.hashkeymerchant.com/health
curl -6 -s -o /dev/null -w 'ipv6    %{http_code}\n' https://mcp-qa.hashkeymerchant.com/health
```

| Code | Meaning | What to do |
|---|---|---|
| `200` | The process is up and the edge lets this IP through | This does **not** prove MCP access; that comes when HSP confirms the allowlist |
| `403` | Cloudflare block (IP not allowlisted) | **Stop. Do not retry.** Hammering a blocked endpoint can hurt the allowlist request. Send the code to HSP Ops with the IPs |
| `000` (on `-6`) | No IPv6 route | Fine; we use IPv4 |

Write the three codes into `docs/MANUAL-TASKS.md` (HSP allowlist item).

## 3. Bootstrap (idempotent)

```bash
scp ops/vps/setup.sh root@189.72.154.215:/root/chainpe-setup.sh
ssh root@189.72.154.215
sudo EXTRA_PORTS="" ENABLE_UFW=no bash /root/chainpe-setup.sh       # first run: stage rules only
```

What it does:
- Creates the user `chainpe` (no password) and `/opt/chainpe` (0750) with `/opt/chainpe/data` (0700).
- Installs Node 20 LTS and Caddy, but only if they are missing. It never replaces an existing Node, and it does not start Caddy if :80/:443 are already taken.
- Adds ufw rules for 22, 80 and 443.

It never stops or restarts existing services, and never edits SSH.

When the inventory shows nothing else needs to be reachable, or you have listed those ports, enable the firewall:

```bash
sudo EXTRA_PORTS="8080/tcp" ENABLE_UFW=yes bash /root/chainpe-setup.sh   # example: keep 8080 open
sudo ufw status verbose
```

Keep your current SSH session open and test a **new** SSH login before closing it.

## 4. SSH (decide; the script only reports)

If `passwordauthentication yes` or `permitrootlogin yes` is shown, consider key-only login:
- Add your key to `~chainpe/.ssh/authorized_keys`.
- Set `PasswordAuthentication no` and `PermitRootLogin prohibit-password` in `/etc/ssh/sshd_config.d/99-chainpe.conf`.
- Run `sshd -t && systemctl reload ssh`.
- Test a new session before closing the old one.

## 5. Later phases (not now)
- Phase 3: put the repo in `/opt/chainpe/app` (owner `chainpe`) and the Guardian env in `/opt/chainpe/guardian.env` (0600).
- The co-signer goes on another host or user, with its own env and its own HSK RPC.
- Caddy will reverse-proxy the Guardian and sellers. A Caddyfile will be provided in Phase 3.

## 6. Report back
Paste the inventory summary, the three health codes, and `ufw status` into `docs/MANUAL-TASKS.md` so the next session can continue.

> **2026-11-30: the sellers are deployed** (docs/evidence/vps-sellers.md). This host is shared and nginx owns :80/:443,
> so `ops/vps/nginx/chainpe-sellers.conf` replaces the Caddyfile; node is `/opt/node/bin/node`; no build tools
> (`npm ci --omit=dev --ignore-scripts`). The Guardian part below is still open.
>
> **2026-12-01: the other public hosts have nginx sites + certificates** (Phase A step 5; nothing behind them runs yet).
> Host names come from one file, `ops/vps/hosts.env` (ADR-029; on main). On this host the nginx files below replace the
> Caddyfile's blocks; `/etc/nginx/snippets/chainpe-{proxy,static-headers}.conf` are shared by them.
>
> | Host | nginx site (`/etc/nginx/sites-available/`) | Serves | 2026-12-01 |
> |---|---|---|---|
> | `proof.chainpe.tech` | `chainpe-proof` | `/var/lib/chainpe/web` (explorer at the root) + `/api/v1/public/*` → 127.0.0.1:8870 | 403 (empty dir) |
> | `try.chainpe.tech` | `chainpe-try` | → 127.0.0.1:8890 (sandbox; X-Forwarded-For replaced by the real peer) | 502 |
> | `guardian.chainpe.tech` | `chainpe-guardian` | **closed**: 404 for every path (the Guardian stays loopback-only; open = the commented proxy line) | 404 |
> | `landing.chainpe.tech` | `chainpe-landing` | `/var/lib/chainpe/landing` (Next.js export) | 404 (empty dir) |
>
> **2026-12-01, ADR-034:** everything moves to ONE origin, `https://chainpe.tech` (`ops/vps/nginx/chainpe-root.conf`):
> landing at `/`, explorer at `/app/`, testnet explorer at `/testnet/`, sandbox API at `/v1/sandbox/`, Guardian public
> routes at `/api/v1/public/`, short links `/proof` `/try` `/attacks`. (`chainpe.tech` was a Hostinger parked page.)
> The rows below are the earlier per-host layout. Certificates: `certbot --nginx
> --non-interactive -d <host> --cert-name <host> --redirect` (the box's existing ACME account; it has no contact e-mail),
> expiry 2027-02-28, renewed by the host's `certbot.timer`. `/var/lib/chainpe` is 0711 (as `ops/deploy-testnet.sh` sets
> it) so nginx reaches `web/` + `landing/` (0755); `sellers/` stays 0700. Deploy rule: copy the site, `ln -s` into
> `sites-enabled`, `nginx -t` (on failure remove the link), `systemctl reload nginx` (never restart); check the other
> projects' sites before and after.

## 5. Phase 3 — Guardian + sellers on the VPS (prepared by Claude; you run it)

Until this is done, the testnet runtime runs on your laptop (`npm run testnet:up`) and the sellers advertise local URLs.

1. DNS: `sellers.<your-domain>` (and optionally `guardian.<your-domain>`) → `189.72.154.215`.
2. Dry run, then apply (no secrets on any command line; units are installed **disabled**):
   ```bash
   VPS=root@189.72.154.215 ./ops/deploy-testnet.sh            # prints the rsync plan
   VPS=root@189.72.154.215 APPLY=yes ./ops/deploy-testnet.sh
   ```
3. Env files — copy as files, 0600, owner `chainpe` (generate them locally with `npm run testnet:up` once, then copy
   `packages/guardian/.data/testnet/env/guardian.env` and each `.data/testnet/sellers/<slug>/seller.env`, **editing the
   paths** to `/var/lib/chainpe/...`):
   ```bash
   scp guardian.env root@189.72.154.215:/etc/chainpe/guardian.env && ssh root@189.72.154.215 'chown chainpe:chainpe /etc/chainpe/guardian.env && chmod 600 /etc/chainpe/guardian.env'
   ```
   Share A goes to `/var/lib/chainpe/share-a.enc.json` (only after the production keygen — ops/cosigner/README.md §4).
   The VPS `guardian.env` must point `COSIGNER_URL` at the co-signer HOST (not loopback) — the Guardian refuses a loopback
   co-signer on mainnet (ADR-007 D7).
4. Caddy: edit `/etc/caddy/Caddyfile.chainpe` (DNS names, ACME email), import it, `systemctl reload caddy`.
5. Start: `systemctl enable --now chainpe-backend@kr-market-data chainpe-seller@kr-market-data` (same for
   `translate-en-kr`, `sanctions-screen`), then `systemctl enable --now chainpe-guardian`.
   Eth Sepolia HSP (Phase B Stage 1, 2026-12-01): `chainpe-seller@translate-en-kr-sepolia` — a copy of translate-en-kr's
   config with `paymentChainId: 11155111`, port 8816, no publicUrl; env copied from `translate-en-kr.env` (0600, chainpe).
6. Switch the agents' registration files to https (one `setAgentURI` each; ADR-007 D5):
   `SELLER_BASE_URL=https://sellers.<your-domain> npm run register:testnet` (from your laptop; idempotent).

## 7. Phase 4 — static /proof + ledger services (prepared by Claude; you run it unless `VPS_DEPLOY: APPROVED`)

Nothing here holds a key. Inventory first (§1); do not stop or alter existing services.

**Host names come from one file** (ADR-029): `cp ops/vps/hosts.env.example ops/vps/hosts.env` (git-ignored) and set
`PROOF_HOST`, `TRY_HOST`, `SELLERS_HOST`, `GUARDIAN_HOST`, `LANDING_HOST`, `ACME_EMAIL`. Each host needs a DNS A record →
189.72.154.215. The explorer stays at the root of `PROOF_HOST` (every `https://$PROOF_HOST/#/…` link keeps working); the
landing gets its own `LANDING_HOST`.

```bash
# on your machine (reads ops/vps/hosts.env; refuses a missing or example host)
npm run vps:caddy                                      # → ops/vps/caddy/Caddyfile (git-ignored), no example.org
npm run web:build -- --network testnet                 # VITE_SANDBOX_API_URL=https://$TRY_HOST; fails on any secret
npm run landing:refresh -- --network testnet           # landing numbers + LIVE_RECEIPT from the published snapshot
npm run landing:build                                  # NEXT_PUBLIC_APP_URL=https://$PROOF_HOST → apps/landing/out
set -a; . ops/vps/hosts.env; set +a                    # $PROOF_HOST etc. for the lines below
rsync -a --delete apps/web/dist/ root@189.72.154.215:/var/lib/chainpe/web/
rsync -a --delete apps/landing/out/ root@189.72.154.215:/var/lib/chainpe/landing/
scp ops/vps/caddy/Caddyfile root@189.72.154.215:/etc/caddy/Caddyfile.chainpe
# on the VPS (repo already deployed to /opt/chainpe by ops/deploy-testnet.sh):
install -d -o chainpe -g chainpe /var/lib/chainpe/web/data
cp /opt/chainpe/ops/vps/systemd/chainpe-ledger-*.service /etc/systemd/system/ && systemctl daemon-reload
systemctl enable --now chainpe-ledger-cron chainpe-ledger-alarm
# Guardian public routes for the web origin (adds CORS for that origin only): in /etc/chainpe/guardian.env
#   GUARDIAN_WEB_ORIGIN=https://$PROOF_HOST        (the sandbox's SANDBOX_WEB_ORIGIN is the same origin)
# Caddy: `import /etc/caddy/Caddyfile.chainpe` from /etc/caddy/Caddyfile (once), then
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile && systemctl reload caddy
# back on your machine (hosts.env loaded as above):
curl -s https://$PROOF_HOST/data/testnet/latest.json | head -c 300   # snapshot reachable
curl -s https://$PROOF_HOST/api/v1/public/payments | head -c 300      # public, no token
curl -sI https://$LANDING_HOST/ | head -1                             # landing up (200)
```
`/proof` still works if the VPS is down: the static build verifies from public RPCs; the snapshots only pre-fill rows.
