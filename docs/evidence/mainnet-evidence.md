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
| okx (S1-4) | **done** 5/5 (detection only) | [`0x3c96c3…2c92`](https://hsk.blockscout.com/tx/0x3c96c396379f9e65187f5d9ec0b3d757239d7a027141e8d1293a816afb222c92) mandate · [`0xe620be…ef8d`](https://hsk.blockscout.com/tx/0xe620be9f6d9cad7dfd1a77ec5613f30acb813e3776b598cf4448f0be4e0cef8d) anchor | OKX Agentic Wallet, live HSP on Eth Sepolia ([`0xce6cff…6b4f`](https://sepolia.etherscan.io/tx/0xce6cff1017877ff8b1de14c2b679f51677c5b971bf300378c5a4a73d72286b4f)), [Card](https://proof.chainpe.tech/#/proof/card/0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76); rogue VIOLATION [`0xa9faf3…1616`](https://sepolia.etherscan.io/tx/0xa9faf3c449ea542e1db916d82bd82d014ea832566a9363a0039be30e8bd11616). Run from the Mac (own LiveGuard counter); floor bypass for this unit only (owner OK). Writer 9.3017 → 8.8127, principal 1.3908 → 1.2468 HSK. docs/evidence/okx-mainnet.md |
| refusals | pending | — | needs share A + TLS client cert (VPS only) and stops/starts a local Guardian; not adapted (owner: pending). Stays pending: not runnable from the Mac |
| a1 | **done** 4/4 | [`0x901faf…33ef`](https://hsk.blockscout.com/tx/0x901fafb2ab1d9451e999ddd386709224c45deebf50ee9f88dcacbfdeddac33ef) mandate register | Guardian REFUSED `PAYEE_NOT_ALLOWED` (checkout `0x1e0b87b5…b17c`, nothing reserved/signed); raw `payTo` → HTTP 422. Earlier tries: slow discovery killed, then a Wi-Fi switch (0 txs each) |
| setup:sandboxMandate | **done** | [`0x2f106f…9b13`](https://hsk.blockscout.com/tx/0x2f106fc07f697273c7acaa78582568e6b89de37b7a0d4bf50f57c4f4ebc29b13) register | /try sandbox mandate `0xcc21bd…5d25`: budget 1.00 test-USDC, ≤ 0.52 per payment, payees #0/#1/#3, valid until 2026-12-15. Principal 334 055 gas = 0.167028 HSK. Journalled by hand (ADR-032); on the VPS in `sandbox.env`; sandbox still PAUSED |
| a2 | pending (Stage 1) | — | makes a real live-HSP 0.20 USDC payment first → after the LiveGuard reset |
| a3 | pending | — | 20:34 refused itself (preflight `hspE2e` NO-GO: principal 2.036 < the 2.18 whole-batch floor), 0 txs → ADR-032 |
| a4 | pending (Stage 1) | — | needs an anchored mainnet receipt |
| a5 | **done** 2/2 | [`0x76f920…f6c9`](https://hsk.blockscout.com/tx/0x76f92099e4a2c23baf6ccac045d7118818cd39e1032254be60997a98e059f6c9) fake review | A fake 100/100 review for agent #0 citing a receipt that does not exist: raw 0 → 1, payment-backed 0 → 0. Agent gas 219 738 (≈ 0.110 HSK). The first try (14:08) was killed during log discovery, 0 txs |
| rogue | **done** 2/2 | [`0x1a45f3…1d26`](https://sepolia.basescan.org/tx/0x1a45f3d8e034fa74a21fb10485ba14dd4264333a6b6650ec1e6c22ce9e1d1d26) (Base Sepolia) | Single-key local payer → seller #3, 0.01 test-USDC, no reservation, no co-signer → **VIOLATION 5 ms** after the receipt (2 s poll, public RPCs). No HSK |

## Balances
| When (UTC) | deployer | writer | principal | agent | MPC payer USDC@84532 | local payer USDC@84532 | payment writer ETH@84532 |
|---|---|---|---|---|---|---|---|
| 2026-11-30 19:57 (start) | 0.738372 | 12.269489 | 2.18 | 0.77 | 11.79874 | 0.96 | 0.002397 |
| 20:33 after a1 (principal −0.143960) | 0.738372 | 12.269489 | 2.036040 | 0.77 | 11.79874 | 0.96 | 0.002397 |

| 2026-12-01 16:10 after a5 + rogue + sandbox mandate | 0.738372 | 12.269489 | 1.724945 | 0.660050 | 11.79874 | 0.95 | 0.002397 |

Stage 0 spend (2026-12-01): principal −0.167028 HSK (sandbox mandate) · agent −0.109950 HSK (a5) · local payer −0.01
test-USDC (rogue). Eth Sepolia: the owner funded the payment writer `0x5E24…ff54` (2.5 ETH) for the Sepolia units.

## Guard change (owner OK, 2026-12-01): ADR-032
The mainnet HSK floors were the whole batch budget, so a3 refused after a1. Now each floor is lowered by the PLANNED cost
of the units the journal records as done (never the actual spend; never raised). With a1 done, principal floor 2.18 → 2.0145.

## Infra changes this session
- Co-signer VM: `COSIGNER_HSK_RPC_URL` = keyed dRPC, `COSIGNER_HSK_RPC_URL_2` = `https://mainnet.hsk.xyz` (was the official
  RPC only → preflight `mainnetRpc` NO-GO). Backup `cosigner.env.bak-2026-12-01`; service restarted; `/health` OK from the
  Mac and the VPS. `.env` mirrors it as `COSIGNER_HSK_MAINNET_RPC_URL`. Preflight `mainnetRpc` → GO.
- `ops/vps/hosts.env` (git-ignored) was missing on main; recreated with the five chainpe.tech hosts (no ACME e-mail).
