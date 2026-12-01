# Phase 7 decision facts (research subagent, 2026-11-25; read-only)

[V] = verified in a primary source (repo path or URL), [I] = inferred.

## D1 co-signer topology
- guardian/src/config.ts:87 refuses a loopback co-signer on 177 ("use SIGNER_BACKEND=local otherwise"); okx refused on 177 [V].
- Guardian is the mTLS client: it dials the co-signer (wss). Co-signer opens 8548 only to GUARDIAN_IP (ufw), 8549 public (/health, /v1/refusals, /v1/approvals) (ops/cosigner/setup.sh) [V]. Option (a) needs the Mac's IP as GUARDIAN_IP — it is dynamic ("<home IP, redacted> (home, dynamic)", MANUAL-TASKS) [V/I].
- Keygen across two hosts works: co-signer `keygen --port 8550`, Guardian `keygen --cosigner wss://<ip>:8550`; README: "Production keygen runs on the real hosts, never on a laptop" [V] (conflicts with Guardian-on-Mac [I]).
- Sandbox reaches the Guardian at http://127.0.0.1 + bearer (stack.ts) [V]; sandbox config has no loopback check [V]. Under (a) sandbox + sellers sit on the Mac unless the Guardian API is exposed [I].
- Guardian AND sellers call HSP → every HSP-calling process needs an allowlisted egress IP [I].
- VPS: Hostinger KVM 2, 189.72.154.215 / 2a02:4780:63:daeb::1; planned Guardian, sellers, /proof static, cron/alarm; Caddyfile has NO /try route; README: "the only machine that talks to HSP" [V].
- testnet-cosigner-refusal.ts acts as the compromised Guardian and must run where the Guardian env lives [V].
- macOS: `caffeinate -i` (idle), `-s` (system sleep, AC only), `-w <pid>`; lid close still sleeps without external display [V/I].

## D2 evidence tiers
- ROADMAP §4 and PRD §8 counts (PRD also: ≥ 2 outside sellers; /proof verifies with the VPS down; /try < 2 min) [V].
- DEMO: recording Dec 2 after the batch; every HSK link mainnet; nothing from the HSP mock shown; judges Hire on /try "run from the VPS (allowlisted)" [V].
- ADR-017 gas (500 gwei): deploy 6.124 · 3 sellers 1.419 · outside 0.233 · mandate 0.167 · HSP payment 0.479 · direct 0.500 HSK. Feedback/dispute/release unmeasured [V].
- testnet-hsp/testnet-direct register a NEW mandate per purchase (+0.167 + feedback) [V]. A1/A3 = register only; A2 = register + full payment + mined reverted reserve; A4 none; A5 1 fake feedback; refusal script 5 HSK txs (3 refusals, no USDC); rogue = 1 Base Sepolia single-key transfer; sandbox-try = reserve/settle/anchor per run [V].

## D3 177 RPC
- TxSender retryCount 3 / 500 ms + failover; ledger/browser RpcPool retryCount 0, 4 s, failover between URLs [V]; /proof mainnet lists ONLY https://mainnet.hsk.xyz [V].
- Co-signer reader polls every 250 ms (not configurable) [V]. GUARDIAN_POLL_MS / GUARDIAN_SWEEP_MS 15 s env; seller pollMs 1 s hard-coded; alarm 2 s env; cron 30 s [V].
- Env-name drift: profile HSK_MAINNET_RPC_FALLBACK_URL → Guardian HSK_RPC_FALLBACK_URL (ADR-017 names the latter) [V].
- Public 177 RPCs: https://mainnet.hsk.xyz (official; ethereum-lists eip155-177) [V]; DefiLlama chainlist adds https://hashkey.drpc.org [V]; keyed: Chainstack, GetBlock [I]. No published rate limit [V].

## D4 HSP live mid-day
- go-live-merge.md: config-only switch; testnet:up refuses mock↔live with payments in flight (ADR-012 C4) [V].
- LiveGuard: ≤ 1 req/s; HSP_LIVE_PAYMENT_CAP ≤ 10 per session (counter file never resets; owner moves it aside); state is per machine [V] → ≥ 20 live payments need ≥ 2 sessions [I].
- Cloudflare latch stops every process until a human deletes the file [V]. As of Nov 24 all IPs got 403 [V].

## D5 hosting
- web:build = static, secret-scanned; /proof verifies from public RPCs (any static host) [V]; /try without VITE_SANDBOX_API_URL replays the recorded run [V].
- Mainnet sandbox: real Turnstile keys, TURNSTILE_HOSTNAME required, SANDBOX_LOCAL refused; CORS only for SANDBOX_WEB_ORIGIN; SANDBOX_TRUST_PROXY [V].
- Other hosts only with `COSIGNER_HOST: <name> APPROVED`; never create paid resources; no such line exists [V].
