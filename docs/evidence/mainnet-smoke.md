# HSK mainnet smoke test (chain 177)

One throwaway contract (`contracts/contracts/smoke/SmokeTest.sol`: a constant + an event, nothing of value) deployed by a
dedicated smoke key through the narrow guard (`scripts/lib/smoke-guard.ts`). **Not** a ChainPe production contract.

| | |
|---|---|
| Contract | [`0x07172c850cC15110D6c64FD2a7B082AbDB9004E4`](https://hsk.blockscout.com/address/0x07172c850cC15110D6c64FD2a7B082AbDB9004E4) |
| Deploy tx | [`0x0dd1ea5dc0fdec616e200956556c33e2812b5c5c55f0dd91cb9cd1a6b242686c`](https://hsk.blockscout.com/tx/0x0dd1ea5dc0fdec616e200956556c33e2812b5c5c55f0dd91cb9cd1a6b242686c) |
| Gas used | 120113 × 500.001 gwei = 0.060056620113 HSK |
| Verification | Blockscout (https://hsk.blockscout.com/address/0x07172c850cC15110D6c64FD2a7B082AbDB9004E4#code) |
| Block time (200 blocks) | 2.00 s |
| Base fee | 500 gwei |
| eth_getLogs max range | 5000 blocks |
| Measured at | 2026-11-30T16:57:35.623Z (head 30855359, https://mainnet.hsk.xyz) |
