#!/usr/bin/env bash
# scripts/vps-testnet-rehearsal.sh — G1/G2/G3: the TESTNET stack on the real hosts, topology (b), before mainnet day.
# (docs/IMPLEMENTATION-PLAN-FINAL.md D1-1; ops/vps/README.md §7; ops/cosigner/README.md §8; ADR-023 D1.)
#
#   bash scripts/vps-testnet-rehearsal.sh            # PLAN (default): checks the gate lines, prints every command. Touches nothing.
#   bash scripts/vps-testnet-rehearsal.sh --run      # runs the steps whose gates are open, prints each check, stops at the first failure
#
# Gates (docs/MANUAL-TASKS.md, each an exact line of its own — the ONLY authority):
#   G1  VPS_DEPLOY: APPROVED              → inventory (read-only) → deploy the testnet stack to the VPS → publish /proof
#   G2  COSIGNER_HOST: <name> APPROVED    → + the owner's production keygen done (COSIGNER_REMOTE_URL + cert pin in .env)
#                                           → ONE co-signed live HSP payment through (b) on testnet
#   G3  npm run preflight → sepoliaE2e GO → ONE live HSP payment on Eth Sepolia, anchored on HSK testnet 133
# Live HSP additionally needs the ALLOWLIST: CONFIRMED line and, from the Mac, `npm run hsp:tunnel` (ADR-026).
# Never touches anything on the VPS that is not ChainPe's (it hosts other projects): the inventory comes first, always.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
MODE="plan"; [[ "${1:-}" == "--run" ]] && MODE="run"
VPS="${VPS:-root@189.72.154.215}"
TASKS="docs/MANUAL-TASKS.md"
EVID="docs/evidence/vps-testnet-rehearsal.md"

gate() { grep -qxE "[[:space:]]*$1[[:space:]]*" "$TASKS"; }
say() { printf '%s\n' "$*"; }
run() { # run <check name> <command…>: prints, runs in --run mode, records to the evidence file
  local name="$1"; shift
  say "  \$ $*"
  [[ "$MODE" == "run" ]] || return 0
  if "$@"; then say "  ✓ $name"; printf -- '- ✓ %s — `%s` (%s)\n' "$name" "$*" "$(date -u +%FT%TZ)" >> "$EVID"
  else say "  ✗ $name — STOP"; printf -- '- ✗ %s — `%s` (%s)\n' "$name" "$*" "$(date -u +%FT%TZ)" >> "$EVID"; exit 1; fi
}

G1=no; gate 'VPS_DEPLOY: APPROVED' && G1=yes
G2=no; gate 'COSIGNER_HOST: [^ ]+ APPROVED' && G2=yes
ALLOW=no; gate 'ALLOWLIST: CONFIRMED .+' && ALLOW=yes
say "== gates (from $TASKS): VPS_DEPLOY=$G1 · COSIGNER_HOST=$G2 · ALLOWLIST=$ALLOW · mode=$MODE"
[[ "$MODE" == "run" ]] && { mkdir -p docs/evidence; printf '\n## %s — scripts/vps-testnet-rehearsal.sh --run\n' "$(date -u +%FT%TZ)" >> "$EVID"; }

say ""
say "== G1 · the testnet stack on the VPS (ops/vps/README.md §1, §7) — $([[ $G1 == yes ]] && echo OPEN || echo 'GATED: add the line VPS_DEPLOY: APPROVED')"
if [[ "$G1" == "yes" || "$MODE" == "plan" ]]; then
  [[ "$G1" == "yes" ]] || say "  (plan only — nothing below runs without the gate)"
  [[ "$G1" == "yes" || "$MODE" == "plan" ]] && {
  run "inventory (read-only; saved, nothing changed)" bash -c "ssh '$VPS' 'hostnamectl; uptime; df -h /; free -h; systemctl list-units --type=service --state=running --no-pager; ss -ltnup; docker ps 2>/dev/null || true; ufw status verbose 2>/dev/null || true; node -v 2>/dev/null; caddy version 2>/dev/null; ls /etc/caddy 2>/dev/null' > .data/vps-inventory-\$(date -u +%Y%m%dT%H%M%SZ).txt"
  say "  → READ the inventory. If anything listens on :80/:443 that is not Caddy, or Caddy serves other sites, STOP and"
  say "    import ChainPe's block alongside them by hand (never replace /etc/caddy/Caddyfile)."
  run "hosts file present (ops/vps/hosts.env, from hosts.env.example)" test -f ops/vps/hosts.env
  run "render the Caddyfile from the hosts file (ADR-029; refuses example values)" npm run vps:caddy --silent
  run "deploy dry run (rsync plan, no .env / .data / keys)" env VPS="$VPS" bash ops/deploy-testnet.sh
  run "deploy apply (units installed DISABLED)" env VPS="$VPS" APPLY=yes bash ops/deploy-testnet.sh
  run "static /proof build for testnet (secret scan)" npm run web:build --silent -- --network testnet
  run "publish /proof (rsync dist → /var/lib/chainpe/web/)" rsync -a --delete apps/web/dist/ "$VPS:/var/lib/chainpe/web/"
  run "landing build + publish (numbers from the testnet snapshot)" bash -c "npm run landing:refresh --silent -- --network testnet && npm run landing:build --silent && rsync -a --delete apps/landing/out/ '$VPS:/var/lib/chainpe/landing/'"
  say "  → env files: copy guardian.env + each seller.env YOURSELF (0600, ops/vps/README.md §5 step 3); then:"
  run "services up (ChainPe units only)" ssh "$VPS" 'for s in kr-market-data translate-en-kr sanctions-screen; do systemctl enable --now chainpe-backend@$s chainpe-seller@$s; done; systemctl enable --now chainpe-guardian chainpe-ledger-cron chainpe-ledger-alarm'
  run "Guardian health from outside" bash -c "set -a; . ops/vps/hosts.env; curl -fsS https://\$GUARDIAN_HOST/health"
  run "snapshot reachable" bash -c "set -a; . ops/vps/hosts.env; curl -fsS https://\$PROOF_HOST/data/testnet/latest.json | head -c 200"
  run "public payments route" bash -c "set -a; . ops/vps/hosts.env; curl -fsS https://\$PROOF_HOST/api/v1/public/payments | head -c 200"
  }
fi

say ""
say "== G2 · topology (b): the co-signer on its own host (ops/cosigner/README.md §2–§5, §8) — $([[ $G2 == yes ]] && echo OPEN || echo 'GATED: add COSIGNER_HOST: <name> APPROVED, then the OWNER runs the production keygen')"
say "  The production keygen and the backups are OWNER-ONLY (two real hosts, never a laptop). Then:"
if [[ "$G2" == "yes" && "$G1" == "yes" || "$MODE" == "plan" ]]; then
  run "co-signer reachable from its own host" bash -c ". ./.env; curl -fsS \"\${COSIGNER_PUBLIC_URL:-http://\$COSIGNER_IP:8549}/health\""
  run "the VPS Guardian is configured for the REMOTE co-signer (no loopback)" ssh "$VPS" "grep -qE '^COSIGNER_(REMOTE_)?URL=wss://' /etc/chainpe/guardian.env && ! grep -qE '^COSIGNER_(REMOTE_)?URL=wss://(127\\.|localhost)' /etc/chainpe/guardian.env"
  say "  → one co-signed LIVE HSP payment through (b), from the VPS (its IP is on the allowlist):"
  run "one co-signed testnet HSP payment through (b)" ssh "$VPS" 'cd /opt/chainpe && sudo -u chainpe npx tsx e2e/testnet-hsp.ts --hsp live'
fi

say ""
say "== G3 · the first live HSP payment on Eth Sepolia (lean gate unit first-sepolia, on TESTNET)"
if [[ "$MODE" == "run" ]]; then
  npx tsx scripts/preflight.ts >/dev/null 2>&1 || true   # read-only; writes .data/testnet/preflight.json
  if node -e 'const j=require("./.data/testnet/preflight.json");process.exit(j.ready&&j.ready.sepoliaE2e?0:1)' 2>/dev/null; then G3=yes; else G3=no; fi
else G3=plan; fi
say "  sepoliaE2e: $G3 (GO needs Sepolia ETH on the payment writer + mock relayer and Sepolia USDC on the MPC payer: npm run fund:roles -- --send --sepolia)"
if [[ "$G3" == "yes" && "$ALLOW" == "yes" || "$MODE" == "plan" ]]; then
  run "HSP egress through the VPS (Mac)" bash scripts/hsp-tunnel.sh --check
  run "stack up, live HSP gate open" npm run testnet:up --silent
  run "first-sepolia (one live HSP payment on Eth Sepolia, anchored on 133)" npm run evidence:batch --silent -- --tier lean --only first-sepolia
  run "cron + verify the receipt 5/5" bash -c "npm run ledger:cron --silent && npm run verify-export --silent -- --latest"
fi
say ""
say "done ($MODE). Evidence (run mode): $EVID"
