# Co-signer host + production keygen (HSK mainnet) — 2026-12-01

Gate: `COSIGNER_HOST: mac-vm APPROVED`. Topology: ADR-028 (share B in a VM on the owner's Mac, share A on the VPS, Tailscale).

| | Guardian side (share A) | Co-signer side (share B) |
|---|---|---|
| Host | VPS `189.72.154.215`, Tailscale `chainpe-vps` 100.68.117.47 | Multipass VM `chainpe-cosigner` on the owner's Mac (Ubuntu 24.04.5, 1 vCPU, 1.5 GB), Tailscale 100.64.221.19 |
| Share | `/var/lib/chainpe/share-a.enc.json` (0600 chainpe) | `/var/lib/chainpe-cosigner/share-b.enc.json` (0600 cosigner) + journal |
| Env | `/etc/chainpe/guardian.env` (keygen keys only so far, 0600) | `/etc/chainpe-cosigner/cosigner.env` (0600) |
| TLS | `/etc/chainpe/tls/{client.crt,client.key,ca.crt}` | `/etc/chainpe-cosigner/{server.crt,server.key,ca.crt}` |
| Passphrase | generated on the host (`openssl rand -base64 32`), never printed | same |

- Certificates: P-256, one CA (`~/chainpe-ca/ca.key` on the owner's Mac → to be moved offline), server SAN `IP:100.64.221.19`,
  client fingerprint `6B:0B:15:30:…:47:F1` pinned in the co-signer, server fingerprint `B6:45:AB:FB:…:91:35` pinned in the
  Guardian env. Local copies of both service keys deleted after install.
- Keygen: co-signer `keygen --port 8550` (port opened to the VPS Tailscale IP only for the ceremony, rule removed after);
  Guardian `keygen --cosigner wss://100.64.221.19:8550`. Both logged the same address:
  **MPC payer `0xCA8356cf09B1A3Fb1A331706940d0f59D429430c`** (177: no code, 0 HSK, nonce 0).
- Restore test: each share decrypts with its own passphrase on its own host, address matches.
- Co-signer service: `chainpe-cosigner` enabled; `/health` from the VPS over Tailscale → `{"status":"ok", "address":"0xCA83…430c"}`;
  8548 reachable from the VPS, blocked from the Mac itself.
- HSK RPC of the co-signer: `https://mainnet.hsk.xyz` (official only).

Not done here: the Guardian service itself (deploy session), backups to four separate places (owner), USDC.e to the payer.
