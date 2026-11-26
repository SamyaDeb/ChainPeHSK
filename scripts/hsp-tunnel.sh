#!/usr/bin/env bash
# ADR-026: live HSP egress through the VPS. Opens an SSH SOCKS5 tunnel on 127.0.0.1:1080 so every live HSP call (and the
# gate's egress check) leaves from the VPS's fixed, allowlisted IPv4 (189.72.154.215) instead of this Mac's dynamic IP.
# Nothing is installed or changed on the VPS: it is only an `ssh -D` session. Needs in .env:
#   HSP_EGRESS_PROXY=socks5://127.0.0.1:1080
#   HSP_IP_FAMILY=4          (the VPS IPv6 is NOT on the allowlist; the pin makes the VPS connect over IPv4)
# Usage: scripts/hsp-tunnel.sh            (foreground; Ctrl-C closes it)
#        scripts/hsp-tunnel.sh --check    (tunnel up? which IPv4 does the internet see through it?)
set -euo pipefail
VPS="${HSP_TUNNEL_HOST:-root@189.72.154.215}"
PORT="${HSP_TUNNEL_PORT:-1080}"
if [[ "${1:-}" == "--check" ]]; then
  ip=$(curl -s -m 10 --socks5 "127.0.0.1:${PORT}" https://api.ipify.org) || { echo "tunnel DOWN on 127.0.0.1:${PORT}"; exit 1; }
  echo "tunnel UP on 127.0.0.1:${PORT}; egress IPv4 seen by the internet: ${ip}"
  exit 0
fi
echo "SOCKS5 127.0.0.1:${PORT} → ${VPS} (Ctrl-C to close)"
exec ssh -N -D "127.0.0.1:${PORT}" \
  -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o BatchMode=yes "${VPS}"
