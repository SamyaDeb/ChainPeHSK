# Phase 5 evidence — Accountability Card, audit export, disputes (HSK testnet)

Generated from ledger snapshot generation `20261124185550-ff9986` (HSK block 36179916, 2026-11-24T18:55:58.902Z). Mode: **HSP mock** — every HSP-rail row below is labelled "HSP mock" and is not an HSP payment.

## Disputes (on chain)

| Receipt | Dispute tx | Reason (hash-checked) | Card label |
|---|---|---|---|
| `0x2baabfc8cbe099a6…` | [0x23e91ad85f…](https://testnet-explorer.hskchain.net/tx/0x23e91ad85fa628c765c1d0eb58a752b1bfd78b090cec52fe0052d4aa157355d6) | wrong_content | HSP mock |

## Reputation after disputes (payment-backed, not Sybil-proof)

| Agent | Raw | Backed | Disputes | Score |
|---|---|---|---|---|
| #0 | 5 | 3 | 1 | 67.5 |
| #1 | 0 | 0 | 0 | — |
| #2 | 0 | 0 | 0 | — |

## Audit exports (this generation; byte-identical to the in-browser download)

| Mandate | Rows | CSV | JSON |
|---|---|---|---|
| `0xa622922b3f0e34b7…` | 1 | `apps/web/public/data/testnet/export/0xa622922b3f0e34b7925aa462f4e0dc9160c8b41f991a59813dd5bea4ab78ae2e.9350c92069f6.csv` (sha256 `9350c92069f6921e…`) | `export/0xa622922b3f0e34b7925aa462f4e0dc9160c8b41f991a59813dd5bea4ab78ae2e.a0e4a7396e71.json` (sha256 `a0e4a7396e71172f…`) |
| `0x3f73949bf2b048a7…` | 1 | `apps/web/public/data/testnet/export/0x3f73949bf2b048a780efc6e8947b83bbb431e89d1debf08fd1508b819a2a0487.a625cd12450c.csv` (sha256 `a625cd12450c6d1a…`) | `export/0x3f73949bf2b048a780efc6e8947b83bbb431e89d1debf08fd1508b819a2a0487.600769ffa76f.json` (sha256 `600769ffa76fb2ae…`) |
| `0x5903b574485be94e…` | 1 | `apps/web/public/data/testnet/export/0x5903b574485be94ef1ac44d2b478c755c14ff36842294f567b6fab95d34bdda4.6d5bf9fc0cd9.csv` (sha256 `6d5bf9fc0cd90b3e…`) | `export/0x5903b574485be94ef1ac44d2b478c755c14ff36842294f567b6fab95d34bdda4.dc2b22c6b04d.json` (sha256 `dc2b22c6b04dd409…`) |
| `0x256c372139badacd…` | 1 | `apps/web/public/data/testnet/export/0x256c372139badacdf8a5a0e78f6de558d901351752fa878b6e7345a0ea9842bb.a72d1ae21ef9.csv` (sha256 `a72d1ae21ef9e10a…`) | `export/0x256c372139badacdf8a5a0e78f6de558d901351752fa878b6e7345a0ea9842bb.e89d0648bc4d.json` (sha256 `e89d0648bc4d8b94…`) |
| `0x62b2e040305fed47…` | 1 | `apps/web/public/data/testnet/export/0x62b2e040305fed47dbfc511a45b43d2fd29a54ae37fdd0e8538638f16a846e5f.eec2d68c7b51.csv` (sha256 `eec2d68c7b512201…`) | `export/0x62b2e040305fed47dbfc511a45b43d2fd29a54ae37fdd0e8538638f16a846e5f.918845f0e2b9.json` (sha256 `918845f0e2b9a5b2…`) |
| `0x34a9e9ce169c0fa1…` | 1 | `apps/web/public/data/testnet/export/0x34a9e9ce169c0fa10b34c6f84ef1e667b8e37287f03c9186601218efc0415952.7fdba476707d.csv` (sha256 `7fdba476707d4c8a…`) | `export/0x34a9e9ce169c0fa10b34c6f84ef1e667b8e37287f03c9186601218efc0415952.0507a23b7d29.json` (sha256 `0507a23b7d29c6b4…`) |
| `0x536f4285fdad2602…` | 1 | `apps/web/public/data/testnet/export/0x536f4285fdad2602822605b093e7ac04f4007594b25b42914a7f180bd3aba640.aae6eee8a8bc.csv` (sha256 `aae6eee8a8bca676…`) | `export/0x536f4285fdad2602822605b093e7ac04f4007594b25b42914a7f180bd3aba640.ce51c611d541.json` (sha256 `ce51c611d541a5d2…`) |
| `0x6d101970f62d3955…` | 1 | `apps/web/public/data/testnet/export/0x6d101970f62d39550932c15ac9538b2befc5410a51339fd325667a06f54e1d6a.3d65e327b4c0.csv` (sha256 `3d65e327b4c0e861…`) | `export/0x6d101970f62d39550932c15ac9538b2befc5410a51339fd325667a06f54e1d6a.81a66bf1ca28.json` (sha256 `81a66bf1ca282f4f…`) |
| `0x5612e3c51b3774dc…` | 1 | `apps/web/public/data/testnet/export/0x5612e3c51b3774dc11693e22215bc6a59c9ade5875ebe4044ed843d1f05156f8.8daa9d48d49f.csv` (sha256 `8daa9d48d49f3811…`) | `export/0x5612e3c51b3774dc11693e22215bc6a59c9ade5875ebe4044ed843d1f05156f8.dc843e7fd6f7.json` (sha256 `dc843e7fd6f7d949…`) |

Re-verify every row: `npm run verify-export -- --latest`.

## Example Accountability Card (HSP mock, 5 steps verified by the cron)

```json
{
  "receiptHash": "0x2baabfc8cbe099a6372612ce795c60b5821fb5f185c527bc97cb7bb279335aae",
  "rail": "hsp",
  "label": "HSP mock",
  "authorized": {
    "principal": "0x476410BeD24520F0649530204E9B6f6B9c34bee0",
    "mandateId": "0x5612e3c51b3774dc11693e22215bc6a59c9ade5875ebe4044ed843d1f05156f8",
    "mandateTx": "0xa920f5ccb35944d03b41e78811e28de1b1fc9dd0e232498335cfcfd2a157033e",
    "budget": "2.00",
    "approval": "mandate"
  },
  "requested": {
    "agentKey": "0x30CCd3EE7aAcd2723b0C9bd62Af05c5C12699dA1",
    "closedMandate": "0x45ef58fbcd7405a6af9bb03bdd96826ba26a17d37ea2e872b89025031c7981d2"
  },
  "reserved": {
    "guardian": "0xE488E269fb61eb7F465a9A3c508AE5063DDd2bDF",
    "reserveTx": "0x43416a1f4cb134c6a4568e08df9021294f59e9c489e4208a027bde8ca55be0e3"
  },
  "cosigned": {
    "mode": "mpc",
    "status": "co-signed (chain-proven)",
    "cosigner": "0x23c1c6544b8544859fb8615301c1A9b5F55e590B",
    "rulesPassed": 11,
    "rulesSource": "co-signer records",
    "scope": "co-signer runs as a separate local process on this machine — not 2-of-2 security (testnet / rehearsal)"
  },
  "paid": {
    "hsp": {
      "paymentRequestId": "cp-7e09adb718530b38d56be3bc",
      "flowId": "93103080-d846-460e-9a95-a5c421ecde55",
      "status": "payment-safe",
      "attributionVerified": true,
      "label": "HSP mock"
    },
    "tx": "0x0d4aafa528ac0f96b1a333ce79bdf3619b6ea4ce61efd469739cf5f46fa83f0d",
    "paymentChainId": 84532,
    "amount": "0.20006"
  },
  "delivered": {
    "sellerAgentId": "0",
    "deliveryHash": "0xe6a923b2798e6a1e8114b98a4a8c09546520a4b0fbd977ab2dabb5aab10713e2",
    "acknowledged": true,
    "disputed": true,
    "disputeTx": "0x23e91ad85fa628c765c1d0eb58a752b1bfd78b090cec52fe0052d4aa157355d6",
    "reasonHash": "0x928abc7c92293500dbc4b9e005ba5ec94505b07446ddc83487d868d3bb969f12"
  },
  "anchored": {
    "anchorTx": "0x7ad966659f34229ee64782b0ddfb1d53fa5405eaffe226139d63547295087cf4"
  },
  "verified": true,
  "liability": "Authorized by principal 0x476410BeD24520F0649530204E9B6f6B9c34bee0 up to 2.00 USDC; payment pre-committed against a reservation on HSK and co-signed by the 2-of-2 MPC payer against that reservation; 0.20006 USDC settled through the HSP mock (not an HSP payment); seller agent #0 signed delivery 0xe6a923b2798e6a1e8114b98a4a8c09546520a4b0fbd977ab2dabb5aab10713e2 and is accountable for its content (it signed that delivery hash — not a legal finding). The buyer's agent key disputed this receipt on HSK (tx 0x23e91ad85fa628c765c1d0eb58a752b1bfd78b090cec52fe0052d4aa157355d6); the dispute counts against the seller's payment-backed score. All 5 verification steps passed.",
  "provenance": {
    "authorized.principal": {
      "source": "chain",
      "note": "chain events (index)"
    },
    "authorized.mandateId": {
      "source": "chain-verified",
      "step": 3,
      "block": "36179937",
      "rpcHost": "testnet.hsk.xyz"
    },
    "authorized.mandateTx": {
      "source": "chain",
      "note": "chain events (index)"
    },
    "authorized.budget": {
      "source": "chain",
      "note": "chain events (index)"
    },
    "authorized.approval": {
      "source": "chain",
      "note": "amount vs the mandate's approval threshold: above it reserve() requires and checks the principal's signature"
    },
    "requested.agentKey": {
      "source": "chain",
      "note": "chain events (index)"
    },
    "requested.closedMandate": {
      "source": "chain",
      "note": "EIP-712 digest of the ClosedMandate in the reserve() calldata"
    },
    "reserved.guardian": {
      "source": "chain",
      "note": "the mandate's guardian — one of ours (network config)"
    },
    "reserved.reserveTx": {
      "source": "chain",
      "note": "chain events (index)"
    },
    "cosigned.mode": {
      "source": "config",
      "note": "payer signer mode from the network configuration"
    },
    "cosigned.status": {
      "source": "chain-verified",
      "step": 4,
      "note": "an EIP-3009 signature by the MPC payer, bound to the reserved nonce"
    },
    "cosigned.cosigner": {
      "source": "config"
    },
    "cosigned.rulesPassed": {
      "source": "records",
      "note": "from the co-signer's records (chainpe-cosigner rules 1-11 (DATA-FORMATS §11)), matched to the verified payment by payer + nonce + reservation"
    },
    "paid.tx": {
      "source": "chain-verified",
      "step": 4,
      "block": "63123315",
      "rpcHost": "sepolia.base.org"
    },
    "paid.hsp": {
      "source": "records",
      "note": "from our records (not verified in this browser): our HSP status snapshot store — HSP mock"
    },
    "delivered.sellerAgentId": {
      "source": "chain-verified",
      "step": 3,
      "block": "36179937",
      "rpcHost": "testnet.hsk.xyz"
    },
    "delivered.deliveryHash": {
      "source": "chain-verified",
      "step": 2,
      "block": "36179937",
      "rpcHost": "testnet.hsk.xyz"
    },
    "delivered.acknowledged": {
      "source": "chain-verified",
      "step": 5,
      "block": "36179938",
      "rpcHost": "testnet.hsk.xyz"
    },
    "delivered.disputed": {
      "source": "chain-verified",
      "step": 2,
      "block": "36179937",
      "rpcHost": "testnet.hsk.xyz"
    },
    "delivered.disputeTx": {
      "source": "chain",
      "note": "chain events (index)"
    },
    "anchored.anchorTx": {
      "source": "chain-verified",
      "step": 5,
      "block": "36179938",
      "rpcHost": "testnet.hsk.xyz"
    },
    "receiptHash": {
      "source": "chain-verified",
      "step": 1
    }
  }
}
```

Spend ledger: `.data/testnet/session-spend.jsonl` (session caps: ≤ 25 test-USDC, ≤ 1 per payment, ≤ 5 testnet HSK).
