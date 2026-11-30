You are continuing ChainPe × HSP (HSK Chain Horizon Hackathon, Seoul, Track 2). Deadline Dec 3, 09:30 IST (our submit target Dec 3, 05:00 IST). This session does Phase A steps 5–7 ONLY: DNS for the public hosts, Turnstile for /try, and the OKX CLI setup. No payments, no evidence batch, no mainnet writes, no merge into main. I (the owner) do every account, money and login action myself; you do the repo / config / verification work around it.

0. Setup
- Main checkout /Users/samya/Downloads/chainpeHSK (holds .env). Branch `phase7-mainnet` (mainnet deploy + sellers live). `git status` must be clean; if not, STOP and tell me. Don't switch branches, don't merge.
- Read: docs/IMPLEMENTATION-PLAN-FINAL.md §3 (A5, A6, A9) and §4 (D1-1, D1-5, D1-10, D1-11); ops/vps/README.md (§7 + the "Host names come from one file" section, ADR-029); docs/evidence/vps-sellers.md and ops/vps/nginx/ (the VPS is SHARED with other projects and serves sellers.chainpe.tech with nginx + certbot, NOT Caddy); docs/OKX-PLAN-2026-11-30.md (Step 1 and Step 2); docs/decisions/ADR-029-landing-hosting.md, ADR-030.
- State today: sellers.chainpe.tech → 189.72.154.215 (live, 200). proof. / try. / guardian.chainpe.tech have NO A records. No TURNSTILE_* in .env. `onchainos` not installed. No OKX_* in .env.
- `VPS_DEPLOY: APPROVED` is in docs/MANUAL-TASKS.md.

1. Hard rules
- Never: move funds, sign a transfer, use a faucet, solve a CAPTCHA, create an account, log in for me, print a private key or secret (mask keys/secrets in all output: show only the first 4 chars), push, merge into main, touch contracts/, change payment policy, post anything.
- On the VPS: inventory first; touch NOTHING that belongs to another project (other nginx sites, other services, other certs). Add new nginx site files only; `nginx -t` before every reload; never restart nginx (reload only). If a step would need to change an existing non-ChainPe file, STOP and ask me.
- Don't start the Guardian / sandbox / web services on mainnet here (that's the Phase B session). You may prepare their nginx vhosts and certs.
- Any guard or check fails: stop and report; don't work around it.

2. Step 5 — DNS (YOU add records, Claude checks and prepares the hosts)
5a. Tell me the exact records to add at my DNS provider (A records, TTL 300): `proof.chainpe.tech`, `try.chainpe.tech`, `guardian.chainpe.tech` → `189.72.154.215`. Also ask whether I want the landing on `chainpe.tech` (it currently resolves to 2.57.91.91, a different host: do NOT change it unless I say so) or on its own host per ADR-029 (e.g. `www.` or `proof.` root). Wait for my "added".
5b. Verify with `dig +short <host> A` (and @1.1.1.1 / @8.8.8.8) until all three resolve to 189.72.154.215. Report each.
5c. Repo: `cp ops/vps/hosts.env.example ops/vps/hosts.env` (git-ignored) and fill PROOF_HOST / TRY_HOST / GUARDIAN_HOST / SELLERS_HOST (+ the landing host I chose). Make the build env (NEXT_PUBLIC_APP_URL, VITE_SANDBOX_API_URL) come from it as ADR-029 / ops/vps/README.md say.
5d. VPS (nginx, as for sellers): add one nginx site per new host following ops/vps/nginx/chainpe-sellers.conf + chainpe-proxy.conf (static /proof + landing from /var/lib/chainpe/web and the landing dir; `/try` + `/api` proxied to the sandbox port; guardian proxied to the Guardian port; ports from ops/vps/README.md). Upstreams may be down for now (502 is fine). `certbot --nginx -d <host>` per host (non-interactive, my e-mail is already registered on the box from the sellers cert; if certbot asks for an e-mail or ToS, STOP and ask me). Commit the new site files under ops/vps/nginx/ + the README lines. Done when: https://<each host>/ answers with a valid certificate (502 / 404 acceptable until Phase B).

3. Step 6 — Turnstile (YOU create the widget, Claude wires it)
6a. Tell me exactly what to create in Cloudflare → Turnstile: a widget named "ChainPe try", hostnames try.chainpe.tech (+ the proof / landing host if /try is embedded there; check apps/web and the sandbox for where the widget renders), mode "Managed". I paste you the site key and the secret IN CHAT; that is my approval to store them.
6b. Put them in .env under the exact names the code reads (grep the repo: TURNSTILE_SITE_KEY / TURNSTILE_SECRET(_KEY) / TURNSTILE_HOSTNAME / any VITE_ variant; make sure the sandbox and the web build both get what they need, and that TURNSTILE_TEST is off for mainnet). Never echo the secret; confirm only "set (xxxx…)".
6c. Verify offline: the sandbox's Turnstile check in its unit tests passes; a request to Cloudflare's siteverify with a dummy token returns `invalid-input-response` (proves the secret is accepted, not a success). Note in docs/MANUAL-TASKS.md: Turnstile done (no key values). Commit only tracked, non-secret changes.

4. Step 7 — OKX CLI (YOU install + log in + fund; Claude verifies and configures)
7a. Give me the exact commands from docs/OKX-PLAN-2026-11-30.md Step 1 to run MYSELF in my terminal: `npx -y @okxweb3/onchainos-installer install`, `onchainos --version`, `onchainos wallet login` (browser login on this Mac, my own OKX account). Do not run the installer or the login yourself. Wait for my "done".
7b. Read-only: run `onchainos --version` and the CLI's read-only address listing (check docs/reference/okx/README.md for the command; nothing that signs). Write to .env: OKX_MODE=cli, OKX_WALLET_ADDRESS=<the EVM address it shows>, OKX_CLI_VERSION=<exact output>, OKX_CHAIN_IDS=11155111. Show me the address and ask me to confirm it is mine before writing.
7c. Tell me to send 1.5 Sepolia USDC (Ethereum Sepolia, faucet.circle.com) to that address myself. Then check the balance read-only (USDC 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238 on Sepolia).
7d. `npm run e2e:okx -- --network testnet --sign-only` with OKX_MODE=cli (OKX-PLAN Step 2, K2): it signs nothing on-chain; record the redacted probe output as the plan says. If it hits a confirmation e-mail / approval code, tell me and wait (≤ 4 min, then it fails closed: report it). Do NOT run the real payment (`e2e:okx` without --sign-only) — that is Phase B (D1-1 / D1-11).

5. Finish
- Update docs/MANUAL-TASKS.md (tick A5 / A6 / A9 with dates, no secrets) and docs/PROGRESS.md (a short top note). Commit on phase7-mainnet; do not push.
- Final message to me: each host → IP → HTTPS status; Turnstile set (masked) + the siteverify result; OKX version + address + Sepolia USDC + the --sign-only result; what failed or was skipped and why; what Phase B needs next (merge into main, D1-1 rehearsal, stack up, gate units, lean batch, /proof publish, 3 /try runs, OKX live).
