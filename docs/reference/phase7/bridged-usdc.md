# Getting ≥ 5 Bridged USDC (USDC.e) on HSK mainnet 177 — research 2026-11-25 (read-only; nothing was signed or sent)

[V] read on a page or from on-chain state · [I] inferred.

## The token
- `0x054ed45810DbBAb8B27668922D110669c9D88D0a` on chain 177: name **"Bridged USDC"**, symbol **USDC.e**, decimals **6**,
  `version()` "2". It is a FiatTokenProxy (EIP-1967) with FiatTokenV2_2 implementation `0x82f67Bdea6CbCC6BD34526073300e619225b22DE`
  (verified source). `eip712Domain()` reverts, so build the domain from name and version [V].
- Listed on the official docs: https://docs.hskchain.net/docs/Build-on-HashKey-Chain/Token-Contracts [V].
- Activity is thin: 66 holders, ≈ 1 796.54 USDC.e supply, 2 recent mints (15 USDC on 2026-11-06, 4.63 on 2026-10-26) [V]
  (hsk.blockscout.com API).

## The legitimate path: Circle's Bridged USDC Standard (opUSDC) from Ethereum mainnet
- Native USDC (`0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`) is locked in the Ethereum adapter
  **`0xa5939F60212C3DB032032C1176e5Ac00bCEFc60E`**. The HSK adapter **`0x7BC37573d5CC18E9C42AC5c48FbE6BBFD95A68b1`**
  (L2OpUSDCBridgeAdapter) then mints USDC.e through an OP-Stack deposit (tx type 126). Both adapters are active [V on-chain].
- The official docs list the bridges as Superbridge https://bridge.hashkeychain.net (Ethereum L1 → HSK, "HSK and other
  supported assets") and Orbiter (https://docs.hskchain.net/docs/Build-on-HashKey-Chain/Tools/Bridges) [V].
  - That the Superbridge UI lists USDC is **unverified** (a JS app; it needs a wallet to show tokens).
  - Orbiter USDC support on 177 is unconfirmed.
- Inferred: no minimum beyond gas, Ethereum gas plus a small L2 fee, deposits in ≈ 1–5 min, no KYC (a permissionless
  contract). A withdrawal back to Ethereum takes ≈ 7 days [I].

## Not available
- **Exchanges:** no primary source shows USDC withdrawals on the HashKey Chain network. HashKey Exchange added USDC on
  XDC, not HSK. HashKey Global reportedly added USDT on HSK (secondary source). Treat it as unavailable unless the
  withdrawal screen shows "HashKey Chain" for USDC with contract 0x054e…8D0a.
- **DEX:** HyperIndex (≈ $872 TVL). None of the top 15 USDC.e holders is a pool, so there is no realistic swap route.

## Checks (owner)
- **Before:**
  - The token address equals the docs page and Blockscout: name "Bridged USDC", symbol USDC.e, decimals 6, version "2".
  - The bridge routes through the L1 adapter `0xa5939F60…c60E`. Its `LINKED_ADAPTER()` returns `0x7BC3…68b1` and its
    `MESSENGER()` returns `0x899F07862D3A03F70E07b7f01183934b485d2e97`.
  - On HSK, the adapter's `messengerStatus()` returns 0.
  - Send a small test deposit first.
- **After:**
  - Blockscout shows a Mint from `0x7BC3…68b1` to the payer, in a type-126 tx.
  - `balanceOf(payer) ≥ 5 000 000`.
  - `npm run preflight` under the mainnet profile prints "Direct-rail payer ✓".
