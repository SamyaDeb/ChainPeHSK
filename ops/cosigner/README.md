# Reservation Co-signer host — owner runbook (prepared by Claude; Claude never SSHes anywhere)

The co-signer holds **MPC share B** and joins a payer signature only against a matching `Reserved` reservation that it
reads from HSK through **its own RPC** (DATA-FORMATS §11, ADR-001, ADR-005). Isolation rules (ARCHITECTURE §4, T23):

- Share A (Guardian VPS) and share B (this host) never share a host account, process, directory, env file, log or backup.
- Production keygen runs on the **real hosts**, never on a laptop. The local `npm run dev:up` keys are throwaway test keys.
- The passphrase of each share lives only in that party's env file / secret store, never next to the backup of the share.

> **2026-12-01 (ADR-028):** the mainnet co-signer runs in a Multipass VM on the owner's Mac, reached over Tailscale
> (`wss://100.64.221.19:8548`). Keygen done: payer `0xCA8356cf09B1A3Fb1A331706940d0f59D429430c`. docs/evidence/cosigner-keygen.md.

## 1. Host
A second small VPS (preferred) or a separate machine user. Ubuntu/Debian, Node ≥ 22.15.

## 2. Bootstrap (idempotent; only adds things)
```bash
scp ops/cosigner/setup.sh cosigner-host:/tmp/
ssh cosigner-host 'sudo GUARDIAN_IP=189.72.154.215 COSIGNER_PORT=8548 PUBLIC_PORT=8549 ENABLE_UFW=no bash /tmp/setup.sh'
```
It creates user `cosigner`, `/opt/cosigner`, `/etc/chainpe-cosigner` (0700), `/var/lib/chainpe-cosigner`, a **disabled**
systemd unit, and ufw rules (8548 only from the Guardian IP; 8549 public read-only).

## 3. Code + TLS (mTLS, ADR-005 D3)
```bash
# on the co-signer host, as the cosigner user
git clone <your public repo> /opt/cosigner && cd /opt/cosigner && npm ci && npm run build
```
Certificates (one CA; do NOT keep the CA key on either service host — keep it offline with the owner):
```bash
# on the OWNER's machine, in an empty directory
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout ca.key -out ca.crt -days 365 -subj "/CN=ChainPe CA"
# co-signer server cert (SAN = the co-signer's public IP or DNS name)
openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout server.key -out server.csr -subj "/CN=chainpe-cosigner"
printf "subjectAltName=IP:<COSIGNER_IP>\nextendedKeyUsage=serverAuth\n" > server.ext
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt -days 365 -extfile server.ext
# Guardian client cert
openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout client.key -out client.csr -subj "/CN=chainpe-guardian"
printf "extendedKeyUsage=clientAuth\n" > client.ext
openssl x509 -req -in client.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out client.crt -days 365 -extfile client.ext
openssl x509 -in client.crt -noout -fingerprint -sha256   # → COSIGNER_GUARDIAN_CERT_SHA256 (co-signer env)
openssl x509 -in server.crt -noout -fingerprint -sha256   # → COSIGNER_CERT_SHA256 (Guardian env)
```
Copy `server.crt`, `server.key`, `ca.crt` to `/etc/chainpe-cosigner/` (0600, owner `cosigner`); copy `client.crt`,
`client.key`, `ca.crt` to the Guardian VPS. Delete the local copies of `server.key`/`client.key` afterwards; keep `ca.key` offline.

## 4. Env file + keygen ceremony (one time, on the real hosts)
`/etc/chainpe-cosigner/cosigner.env` (0600) from `.env.cosigner.example`: set `COSIGNER_MPC_SHARE_B_PASSPHRASE`
(`openssl rand -base64 32`), `COSIGNER_HSK_RPC_URL` (its **own** RPC; e.g. a different provider than the Guardian;
on mainnet a **keyed** 177 RPC, ADR-028), `COSIGNER_HSK_RPC_URL_2` (optional on testnet; on mainnet the official
`https://mainnet.hsk.xyz`; every reservation read must agree on both, or the co-signer refuses), `COSIGNER_MANDATE_REGISTRY`, TLS paths, `COSIGNER_GUARDIAN_CERT_SHA256`,
`COSIGNER_DATA_DIR=/var/lib/chainpe-cosigner`, `COSIGNER_MPC_SHARE_B_PATH=/var/lib/chainpe-cosigner/share-b.enc.json`,
`COSIGNER_HOST=0.0.0.0`, `COSIGNER_PUBLIC_HOST=0.0.0.0`.

```bash
# co-signer host (opens a separate one-shot mTLS port; exits after one ceremony; refuses if a share exists)
sudo -u cosigner node /opt/cosigner/packages/cosigner/dist/cli.js keygen --env /etc/chainpe-cosigner/cosigner.env --port 8550
# Guardian VPS (temporarily allow 8550 from the Guardian IP only: ufw allow from <GUARDIAN_IP> to any port 8550 proto tcp)
node packages/guardian/dist/cli.js keygen --env /opt/chainpe/.env --cosigner wss://<COSIGNER_IP>:8550
```
Both print the same **MPC payer address**. Record it in docs/MANUAL-TASKS.md → it is the `payer` of every Prevention-mode
mandate and receives test USDC. Close 8550 again (`ufw delete allow …8550`). Then `systemctl enable --now chainpe-cosigner`
and check `curl http://<COSIGNER_IP>:8549/health`.

## 5. Backups (T23) — immediately after keygen
- **Share B:** `share-b.enc.json` is already AES-256-GCM encrypted (scrypt N=2^17). Copy it to a location the Guardian
  operator account cannot read (e.g. an offline USB key or a separate password-manager vault entry). Store the passphrase in a
  **different** place from the share backup.
- **Share A:** the same on the Guardian side, in yet another location. Never put both share backups, or a share and its
  passphrase, in the same vault/folder.
- Restore test: copy the backup to a scratch dir and run `node -e` with `@chainpe/mpc` `loadShare(file, pass)` — it must
  decrypt (do not print the share).
- **Re-key procedure** (share lost or suspected compromise): run a new ceremony with fresh shares → new MPC address → register new
  mandates with the new payer; revoke the old mandates (`MandateRegistry.revoke`) and move remaining funds out of the old address
  (needs both old shares — if one is lost, the old address's funds are lost; keep balances minimal).

## 6. Operations
- Public refusal feed: `http://<COSIGNER_IP>:8549/v1/refusals` (read-only, no secrets) — link it from `/proof`.
- Logs: `/var/log/chainpe-cosigner/cosigner.log` (JSON lines, secrets redacted).
- The co-signer refuses to start if `MPC_SHARE_A_PASSPHRASE` or `GUARDIAN_API_TOKEN` is in its environment, if TLS files are
  missing/expired or not issued by the CA, or if the share's passphrase is wrong.
- Cross-host latency (ADR-001 open item): after setup, run one signature and record the `co-signed` log timestamp delta.

## 7. Phase 3 status and the testnet stand-in (ADR-007 D7)

- Until this host exists, `npm run testnet:up` runs the co-signer as a **separate local process** on the laptop (own env
  file, data dir, share B, TLS key; config refuses Guardian secrets). This is a **testnet-only deviation**: both shares are
  on one machine, so it is **not 2-of-2 security** — `/health` and every e2e output say so.
- **Mainnet gate:** with `HSK_CHAIN_ID=177` and `SIGNER_BACKEND=mpc`, the Guardian refuses a loopback `COSIGNER_URL`.
  Without this host, mainnet runs `SIGNER_BACKEND=local` (detection-only claims).
- New in Phase 3: `COSIGNER_ALLOWED_PRINCIPALS` (rule 11, required: the principal address(es) whose mandates may spend
  from the MPC payer); `COSIGNER_HSK_CHAIN_ID` is required for a public RPC; the confirmation depth defaults to the
  shared table (5 on HSK); the co-signer **refuses to start if its journal (`signed.jsonl`, `cosigned.jsonl`,
  `journal.json`) is missing while share B exists** — back the journal up with the share (§5), restore both together.
- Deploy the code: same as §3 (git clone or rsync the built bundle, `npm ci`), then §4 keygen ceremony for production.

## 8. Phase 7 — HSK mainnet, topology (b) (ADR-023 D1; owner-run, Claude never SSHes here)

**Topology (b):** the Guardian, sellers, sandbox, web and cron run on the VPS `189.72.154.215` (share A). The co-signer
(share B) runs on a **second host you approve** by adding `COSIGNER_HOST: <name> APPROVED` to docs/MANUAL-TASKS.md. A
separate machine user on the VPS is NOT enough on mainnet: shares A and B must be on different hosts.

| When | Step |
|---|---|
| by Nov 29 23:59 | approve + provision the co-signer host; `COSIGNER_HOST: <name> APPROVED`; `VPS_DEPLOY: APPROVED`, or you run ops/vps §7–§8 yourself |
| by Nov 30 | §2 bootstrap with **both** VPS addresses allowed to 8548 (`GUARDIAN_IP=189.72.154.215`, and run `ufw allow from 2a02:4780:63:daeb::1 to any port 8548 proto tcp` if the Guardian may dial over IPv6; or pin the co-signer URL to its IPv4) |
| by Nov 30 | §3 certificates (SAN = the co-signer host's IP or DNS name; the CA key stays offline with you) |
| by Nov 30 | §4 env + **production keygen on the two real hosts**. Mainnet values below |
| by Nov 30 | §5 backups, kept separately (share A, share B and each passphrase in four different places) + the restore test |
| by Nov 30 | one co-signed **testnet** payment through (b), then `npm run fork:mainnet -- --services` green (the A4 rehearsal) |

Mainnet values for `/etc/chainpe-cosigner/cosigner.env`:
```
COSIGNER_HSK_CHAIN_ID=177
COSIGNER_HSK_RPC_URL=<keyed 177 RPC>                   # primary: a KEYED provider (ADR-028; the public RPC banned our IP, ADR-025 O7)
COSIGNER_HSK_RPC_URL_2=https://mainnet.hsk.xyz        # the OFFICIAL RPC: both are read and must agree, else a refusal (no failover)
COSIGNER_PAYMENT_RPC_URLS=84532=https://base-sepolia-rpc.publicnode.com,11155111=https://sepolia.gateway.tenderly.co
COSIGNER_MANDATE_REGISTRY=<MandateRegistry from contracts/deployments/hsk-mainnet.json>
COSIGNER_ALLOWED_PRINCIPALS=<the mainnet demo principal address>
COSIGNER_HOST=0.0.0.0  COSIGNER_PUBLIC_HOST=0.0.0.0
```
Why a keyed primary (ADR-028, amending ADR-023 D3): a lying RPC could fake a reservation, so the official RPC stays
in every read as `_2`. A broken or lying keyed provider can only cause a refusal, never a signature. Use a key of its
own for the co-signer, from a different provider than the Guardian's `HSK_MAINNET_RPC_URL` if you can. Mirror both
values into the Mac's `.env.cosigner`: `CHAINPE_NETWORK=mainnet npm run preflight` reports **NO-GO `mainnetRpc`** if the
Guardian or the co-signer would read 177 from `mainnet.hsk.xyz` (or the bare public drpc default) first.
The Guardian side (VPS `/opt/chainpe/.env`): `COSIGNER_REMOTE_URL=wss://<COSIGNER_IP>:8548`,
`COSIGNER_REMOTE_CERT_SHA256=<server.crt fingerprint>`, `GUARDIAN_TLS_CERT/KEY/CA=<client.crt, client.key, ca.crt>`.
`testnet:up` then starts no local co-signer (scripts/lib/stack.ts).

**The mainnet MPC payer is a NEW address** (printed by the production keygen; it is not the testnet payer). The direct
rail's **≥ 5 Bridged USDC** goes to **that** address. Under the fallback (c) it goes to the local payer instead (the
`PAYER_PRIVATE_KEY` address; `npm run preflight` prints it as "Direct-rail payer").

**Fallback (c)** if any row above is missing on Dec 1 08:00: put `CHAINPE_SIGNER=local` in `.env`. Every row then says
`local` = **detection only**. The refusal item of the evidence batch is skipped (nothing to refuse), and the pitch reads
"detected, not prevented" (ROADMAP §3). Never use topology (a) (the Guardian on a laptop): ADR-023 D1.
