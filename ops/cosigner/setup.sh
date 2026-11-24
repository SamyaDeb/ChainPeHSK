#!/usr/bin/env bash
# ChainPe × HSP — Reservation Co-signer host bootstrap (holds MPC share B). PREPARED BY CLAUDE, RUN BY THE OWNER.
#
# Target: a SECOND small Linux host (preferred) or at least a separate Linux user on another machine than the Guardian.
# Share A (Guardian) and share B (this host) must never share a host account, process, directory, env file, log or backup.
#
# Idempotent; it ONLY ADDS things:
#   - user `cosigner` (no password, no sudo) + /opt/cosigner (0750) and /etc/chainpe-cosigner (0700) owned by it
#   - Node.js 22 LTS (NodeSource) if `node -v` is not ≥ 22.15
#   - a systemd unit `chainpe-cosigner.service` (installed DISABLED; you enable it after keygen)
#   - ufw rules: 22 (SSH) always; COSIGNER_PORT (mTLS signing, default 8548) ONLY from GUARDIAN_IP; PUBLIC_PORT (8549, read-only
#     /health + /v1/refusals) from anywhere. ufw is only enabled if ENABLE_UFW=yes.
# It never stops/restarts other services, never touches sshd, never generates keys or shares (keygen is a separate ceremony).
#
# Usage:  sudo GUARDIAN_IP=189.72.154.215 COSIGNER_PORT=8548 PUBLIC_PORT=8549 ENABLE_UFW=no bash setup.sh
set -euo pipefail
log() { printf '\n==> %s\n' "$*"; }
[ "$(id -u)" -eq 0 ] || { echo "run as root (sudo)"; exit 1; }
GUARDIAN_IP="${GUARDIAN_IP:?set GUARDIAN_IP to the Guardian VPS public IP}"
COSIGNER_PORT="${COSIGNER_PORT:-8548}"
PUBLIC_PORT="${PUBLIC_PORT:-8549}"
ENABLE_UFW="${ENABLE_UFW:-no}"
export DEBIAN_FRONTEND=noninteractive

. /etc/os-release
[ "${ID:-}" = "ubuntu" ] || [ "${ID:-}" = "debian" ] || { echo "expected Ubuntu/Debian, got ${ID:-unknown}"; exit 1; }

log "1. user + directories"
id cosigner >/dev/null 2>&1 || useradd --system --create-home --home-dir /home/cosigner --shell /usr/sbin/nologin cosigner
install -d -o cosigner -g cosigner -m 0750 /opt/cosigner
install -d -o cosigner -g cosigner -m 0700 /etc/chainpe-cosigner /var/lib/chainpe-cosigner /var/log/chainpe-cosigner
if getent passwd chainpe >/dev/null; then echo "WARNING: user 'chainpe' (Guardian) exists on this host — a separate host is strongly preferred"; fi

log "2. Node.js ≥ 22.15"
NODE_OK=no
if command -v node >/dev/null 2>&1; then
  node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=15)?0:1)' && NODE_OK=yes
fi
if [ "$NODE_OK" != yes ]; then
  apt-get update -y && apt-get install -y ca-certificates curl gnupg
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -v

log "3. systemd unit (installed, NOT enabled)"
cat > /etc/systemd/system/chainpe-cosigner.service <<UNIT
[Unit]
Description=ChainPe Reservation Co-signer (MPC share B)
After=network-online.target
Wants=network-online.target

[Service]
User=cosigner
Group=cosigner
WorkingDirectory=/opt/cosigner
ExecStart=/usr/bin/node /opt/cosigner/packages/cosigner/dist/cli.js serve --env /etc/chainpe-cosigner/cosigner.env
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/chainpe-cosigner /var/log/chainpe-cosigner
StandardOutput=append:/var/log/chainpe-cosigner/cosigner.log
StandardError=append:/var/log/chainpe-cosigner/cosigner.log

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
echo "unit installed; enable after keygen:  systemctl enable --now chainpe-cosigner"

log "4. firewall rules"
if command -v ufw >/dev/null 2>&1; then
  ufw allow 22/tcp
  ufw allow from "$GUARDIAN_IP" to any port "$COSIGNER_PORT" proto tcp
  ufw allow "$PUBLIC_PORT"/tcp
  if [ "$ENABLE_UFW" = yes ]; then ufw --force enable; fi
  ufw status verbose || true
else
  echo "ufw not installed — restrict $COSIGNER_PORT to $GUARDIAN_IP in your provider firewall"
fi
log "done. Next: ops/cosigner/README.md §3 (code + TLS), §4 (keygen ceremony), §5 (backups)."
