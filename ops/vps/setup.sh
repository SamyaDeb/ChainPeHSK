#!/usr/bin/env bash
# ChainPe × HSP — VPS bootstrap (Hostinger KVM 2, Ubuntu 24.04, 189.72.154.215).
#
# Idempotent and safe to re-run. It ONLY ADDS things:
#   - user `chainpe` (no password login) + /opt/chainpe owned by it
#   - Node.js 22 LTS (NodeSource apt repo) if node ≥ 22.15 is not already installed (ADR-005 D9; was 20 in Phase 1)
#   - Caddy (official apt repo) if not installed — installed and enabled, but its default config is NOT replaced
#   - ufw rules allowing 22/80/443 (+ any port given in EXTRA_PORTS). ufw is only ENABLED if it was already
#     enabled or ENABLE_UFW=yes is set, and SSH (22) is always allowed first so you cannot lock yourself out.
# It never stops, restarts or reconfigures existing services, and never touches SSH settings.
#
# Usage (as root or with sudo):   sudo EXTRA_PORTS="" ENABLE_UFW=no bash setup.sh
# Read ops/vps/README.md first (inventory step) — do not run this blind.
set -euo pipefail

log() { printf '\n==> %s\n' "$*"; }
need_root() { [ "$(id -u)" -eq 0 ] || { echo "run as root (sudo)"; exit 1; }; }
need_root

export DEBIAN_FRONTEND=noninteractive
EXTRA_PORTS="${EXTRA_PORTS:-}"
ENABLE_UFW="${ENABLE_UFW:-no}"

# ------------------------------------------------------------------ 0. sanity
. /etc/os-release
if [ "${ID:-}" != "ubuntu" ]; then echo "expected Ubuntu, got ${ID:-unknown}; aborting"; exit 1; fi
log "OS: ${PRETTY_NAME}"

# ------------------------------------------------------------------ 1. user + directory
if id chainpe >/dev/null 2>&1; then
  log "user chainpe exists (unchanged)"
else
  log "creating user chainpe (no password; SSH keys can be added to ~chainpe/.ssh/authorized_keys)"
  useradd --create-home --shell /bin/bash chainpe
  passwd -l chainpe >/dev/null
fi
install -d -o chainpe -g chainpe -m 0750 /opt/chainpe
install -d -o chainpe -g chainpe -m 0700 /opt/chainpe/data
log "/opt/chainpe ready (owner chainpe, 0750; data/ 0700)"

# ------------------------------------------------------------------ 2. base packages (install only if missing)
pkgs=()
for p in ca-certificates curl gnupg debian-keyring debian-archive-keyring apt-transport-https ufw jq; do
  dpkg -s "$p" >/dev/null 2>&1 || pkgs+=("$p")
done
if [ "${#pkgs[@]}" -gt 0 ]; then
  log "installing: ${pkgs[*]}"
  apt-get update -y
  apt-get install -y --no-install-recommends "${pkgs[@]}"
else
  log "base packages present"
fi

# ------------------------------------------------------------------ 3. Node.js 22 LTS (≥ 22.15, ADR-005 D9)
node_ok() { node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=15)?0:1)'; }
if command -v node >/dev/null 2>&1 && node_ok; then
  log "node $(node -v) present (unchanged)"
elif command -v node >/dev/null 2>&1; then
  log "WARNING: node $(node -v) is installed and is older than 22.15 — NOT replacing it. Install v22 for chainpe via nvm under the chainpe user, or remove the existing node yourself."
else
  log "installing Node.js 22 LTS from NodeSource"
  install -d -m 0755 /etc/apt/keyrings
  if [ ! -f /etc/apt/keyrings/nodesource.gpg ]; then
    curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
  fi
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  apt-get update -y
  apt-get install -y nodejs
  log "node $(node -v), npm $(npm -v)"
fi

# ------------------------------------------------------------------ 4. Caddy
if command -v caddy >/dev/null 2>&1; then
  log "caddy $(caddy version | head -1) present (unchanged)"
else
  if ss -ltnH '( sport = :80 or sport = :443 )' | grep -q .; then
    log "WARNING: something already listens on :80/:443 — installing Caddy but NOT starting it (would conflict)."
    CADDY_START=no
  else
    CADDY_START=yes
  fi
  log "installing Caddy (official repo)"
  if [ ! -f /usr/share/keyrings/caddy-stable-archive-keyring.gpg ]; then
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  fi
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  # policy-rc.d prevents the package from auto-starting when :80/:443 are taken
  if [ "${CADDY_START}" = "no" ]; then printf '#!/bin/sh\nexit 101\n' > /usr/sbin/policy-rc.d; chmod +x /usr/sbin/policy-rc.d; fi
  apt-get install -y caddy
  rm -f /usr/sbin/policy-rc.d
  if [ "${CADDY_START}" = "no" ]; then systemctl disable caddy >/dev/null 2>&1 || true; fi
fi

# ------------------------------------------------------------------ 5. firewall (additive)
log "ufw rules (additive): 22, 80, 443 ${EXTRA_PORTS}"
ufw allow 22/tcp  >/dev/null   # always first — never lock out SSH
ufw allow 80/tcp  >/dev/null
ufw allow 443/tcp >/dev/null
for p in ${EXTRA_PORTS}; do ufw allow "${p}" >/dev/null; done
if ufw status | grep -q "Status: active"; then
  log "ufw already active; rules added"
elif [ "${ENABLE_UFW}" = "yes" ]; then
  log "enabling ufw (default deny incoming). Existing services on other ports become unreachable from outside — you listed them in EXTRA_PORTS?"
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  ufw --force enable
else
  log "ufw NOT enabled (set ENABLE_UFW=yes after checking the inventory). Rules are staged."
fi
ufw status verbose || true

# ------------------------------------------------------------------ 6. report (no changes)
log "SSH hardening check (read-only — change nothing here without deciding first):"
sshd -T 2>/dev/null | grep -Ei '^(passwordauthentication|permitrootlogin|pubkeyauthentication) ' || echo "  (sshd -T unavailable)"
log "done. Next: README.md steps 4–6."
