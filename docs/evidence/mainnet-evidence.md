# Mainnet evidence (Phase B, lean tier) — HSK 177 + Base / Eth Sepolia

Gates: `MAINNET_SMOKE`, `MAINNET_DEPLOY`, `MAINNET_OWNER`, `VPS_DEPLOY`, `COSIGNER_HOST`, `ALLOWLIST` (docs/MANUAL-TASKS.md).
`EVIDENCE_TIER=lean`. Topology (b): Guardian + share A on the VPS, share B in the Mac VM `chainpe-cosigner` (ADR-028).
Raw balance snapshots: `.data/mainnet/phase-b-balances.jsonl` (git-ignored). Journal: `.data/mainnet/evidence-batch.jsonl`.

## How the batch reaches the stack (owner OK, 2026-12-01)
`testnet:up` would start a LOCAL Guardian that needs share A; share A lives only on the VPS. So the batch runs on the Mac
against the VPS stack: `.data/mainnet/stack.json` (git-ignored, written by hand) points at the VPS Guardian
(`127.0.0.1:8870`) and the 6 VPS sellers (`127.0.0.1:8811–8814, 8818, 8819`) through `ssh -N -L`, co-signer public
URL `http://192.168.252.2:8549` (the VM), `hspMode: live`, no Eth Sepolia sellers.
**Known limit:** the batch's tier cap reads the Mac's spend ledger only; the VPS Guardian writer's gas is not in it.
Mitigation: the writer's balance is read before and after every unit (below).

## Units
| Unit | Status | Txs | Notes |
|---|---|---|---|
| refusals | pending | — | needs share A + TLS client cert (VPS only) and stops/starts a local Guardian; not adapted (owner: pending) |
| a1 | **done** 4/4 | [`0x901faf…33ef`](https://hsk.blockscout.com/tx/0x901fafb2ab1d9451e999ddd386709224c45deebf50ee9f88dcacbfdeddac33ef) mandate register | Guardian REFUSED `PAYEE_NOT_ALLOWED` (checkout `0x1e0b87b5…b17c`, nothing reserved/signed); raw `payTo` → HTTP 422. Earlier tries: slow discovery killed, then a Wi-Fi switch (0 txs each) |
| a2 | pending (Stage 1) | — | makes a real live-HSP 0.20 USDC payment first → after the LiveGuard reset |
| a3 | pending | — | 20:34 refused itself (preflight `hspE2e` NO-GO: principal 2.036 < the 2.18 whole-batch floor), 0 txs → ADR-032 |
| a4 | pending (Stage 1) | — | needs an anchored mainnet receipt |
| a5 | pending | — | |
| rogue | pending | — | |

## Balances
| When (UTC) | deployer | writer | principal | agent | MPC payer USDC@84532 | local payer USDC@84532 | payment writer ETH@84532 |
|---|---|---|---|---|---|---|---|
| 2026-11-30 19:57 (start) | 0.738372 | 12.269489 | 2.18 | 0.77 | 11.79874 | 0.96 | 0.002397 |
| 20:33 after a1 (principal −0.143960) | 0.738372 | 12.269489 | 2.036040 | 0.77 | 11.79874 | 0.96 | 0.002397 |

## Guard change (owner OK, 2026-12-01): ADR-032
The mainnet HSK floors were the whole batch budget, so a3 refused after a1. Now each floor is lowered by the PLANNED cost
of the units the journal records as done (never the actual spend; never raised). With a1 done, principal floor 2.18 → 2.0145.

## Infra changes this session
- Co-signer VM: `COSIGNER_HSK_RPC_URL` = keyed dRPC, `COSIGNER_HSK_RPC_URL_2` = `https://mainnet.hsk.xyz` (was the official
  RPC only → preflight `mainnetRpc` NO-GO). Backup `cosigner.env.bak-2026-12-01`; service restarted; `/health` OK from the
  Mac and the VPS. `.env` mirrors it as `COSIGNER_HSK_MAINNET_RPC_URL`. Preflight `mainnetRpc` → GO.
- `ops/vps/hosts.env` (git-ignored) was missing on main; recreated with the five chainpe.tech hosts (no ACME e-mail).
