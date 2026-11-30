# Guardian live on the VPS (HSK mainnet, MPC prevention) — 2026-12-01

Gates: `VPS_DEPLOY: APPROVED`, `COSIGNER_HOST: mac-vm APPROVED` (ADR-028). No HSK spent; no payment run yet.

## Running
`chainpe-guardian` (systemd, enabled) on the VPS `189.72.154.215`, user `chainpe`, node `/opt/node/bin/node`:
```
guardian ready  signer=mpc  prevention=true  payer=0xCA8356cf09B1A3Fb1A331706940d0f59D429430c
                writer=0xE488E269fb61eb7F465a9A3c508AE5063DDd2bDF  hskChainId=177  hspMode=live
guardian API listening  http://127.0.0.1:8870   (loopback only; not exposed by nginx)
```

## Config (`/etc/chainpe/guardian.env`, 0600 chainpe; secrets sent over the ssh stdin pipe, never a command line)
- HSK: keyed dRPC primary, `mainnet.hsk.xyz` fallback; contracts from `contracts/deployments/hsk-mainnet.json`; `HSK_FROM_BLOCK` = the registries' deploy block.
- Signer: `SIGNER_BACKEND=mpc`, share A `/var/lib/chainpe/share-a.enc.json`, `COSIGNER_URL=wss://100.64.221.19:8548` (the Mac VM over
  Tailscale), client cert `/etc/chainpe/tls/`, server cert pinned (`COSIGNER_CERT_SHA256`).
- HSP: live, `HSP_IP_FAMILY=4`, no egress proxy (this is the allowlisted IP). Poll and sweep 30 s (ADR-023 D3).
- `HSP_GUARD_DIR=/var/lib/chainpe/hsp-guard` — shared by the Guardian and the 6 sellers (the default `<cwd>/.data` is
  read-only under `ProtectSystem=strict`; found and fixed before the first live call). Counter starts at 0 = session 1.
- `SESSION_SPEND_FILE=/var/lib/chainpe/session-spend.jsonl`, seeded with this Mac's mainnet ledger (the deploy spend counts
  toward the 50 HSK session cap).

## Checks
| Check | Result |
|---|---|
| config validation (`loadGuardianConfig`) on the VPS | OK: 177, mpc, remote co-signer, payment chains 84532 + 11155111 |
| `/health` | `{"status":"ok"}`; public route 200; authenticated routes 401 without the token; 0 errors in the log |
| mTLS to the co-signer as the Guardian | handshake `Verify return code: 0`, server fingerprint = the pinned one, WebSocket upgrade `101` |
| same without the client cert | refused: `tlsv13 alert certificate required` |
| `preflight` (mainnet, lean) | co-signer ✓ (VM health), refusal GO; payer seen via `MPC_PAYER_ADDRESS` |

## Code change
`scripts/lib/stack.ts` `mpcAddress()`: on the real mainnet profile, when the shares are not on this machine, it returns
`MPC_PAYER_ADDRESS` from `.env` (ADR-028). `scripts/preflight.ts`: the co-signer health URL can be set with
`COSIGNER_HEALTH_URL`. Typecheck clean; scripts tests 55/55.

## Not yet
A co-signed payment (needs the payer funded and a mandate) — the evidence session. USDC.e and test USDC on the payer.
