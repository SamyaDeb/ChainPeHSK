#!/usr/bin/env bash
# ops/deploy-testnet.sh — ships a BUILT bundle of this repo to the VPS and installs (disabled) systemd units + Caddyfile.
# Run it yourself from your laptop. Claude never runs it (no SSH, no VPS changes). No secret ever goes through this
# script's command line: env files are copied as files, 0600, and only if they do not already exist on the VPS.
#
#   VPS=root@189.72.154.215 ./ops/deploy-testnet.sh            # dry run (rsync --dry-run, prints the plan)
#   VPS=root@189.72.154.215 APPLY=yes ./ops/deploy-testnet.sh   # really copy + install (units stay DISABLED)
set -euo pipefail
VPS="${VPS:?set VPS=user@host}"
APPLY="${APPLY:-no}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DRY=(--dry-run); [[ "$APPLY" == "yes" ]] && DRY=()

echo "== 1. build locally (the VPS runs the same artifacts; npm ci there installs native deps)"
(cd "$ROOT" && npm run build --silent)

echo "== 2. rsync the bundle (no .env*, no .data, no keys, no shares)"
rsync -az "${DRY[@]}" --delete \
  --exclude '.git' --exclude 'node_modules' --exclude '.data' --exclude '**/.data' --exclude '.env' --exclude '.env.*' \
  --exclude '*.pem' --exclude '*.key' --exclude 'spikes/mpc/.data' --exclude '.playwright-mcp' \
  "$ROOT/" "$VPS:/opt/chainpe/"

if [[ "$APPLY" != "yes" ]]; then echo "dry run only — re-run with APPLY=yes"; exit 0; fi

echo "== 3. npm ci + units + Caddyfile on the VPS (units installed DISABLED)"
ssh "$VPS" 'set -e
  id chainpe >/dev/null 2>&1 || useradd --system --home /var/lib/chainpe --shell /usr/sbin/nologin chainpe
  install -d -m 0711 -o chainpe -g chainpe /var/lib/chainpe   # 0711: Caddy may traverse to web/ + landing/ (nothing listable)
  install -d -m 0700 -o chainpe -g chainpe /var/lib/chainpe/sellers /etc/chainpe /etc/chainpe/sellers
  install -d -m 0755 -o chainpe -g chainpe /var/lib/chainpe/web /var/lib/chainpe/web/data /var/lib/chainpe/landing
  install -d -m 0750 -o chainpe -g chainpe /var/log/chainpe
  cd /opt/chainpe && npm ci --omit=dev --no-audit --no-fund
  install -m 0644 ops/vps/systemd/chainpe-guardian.service ops/vps/systemd/chainpe-seller@.service ops/vps/systemd/chainpe-backend@.service ops/vps/systemd/chainpe-ledger-cron.service ops/vps/systemd/chainpe-ledger-alarm.service /etc/systemd/system/
  systemctl daemon-reload
  if command -v caddy >/dev/null; then install -m 0644 ops/vps/caddy/Caddyfile /etc/caddy/Caddyfile.chainpe; echo "Caddyfile staged at /etc/caddy/Caddyfile.chainpe (rendered by npm run vps:caddy; import it next to existing sites)"; fi
  echo "units installed (disabled): chainpe-guardian, chainpe-seller@<slug>, chainpe-backend@<slug>"'

echo "== 4. env files: copy them YOURSELF with scp (0600), never as arguments — see ops/vps/README.md §5"
