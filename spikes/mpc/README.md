# spikes/mpc: 2-of-2 DKLs23 threshold-ECDSA spike (Phase 0, PRD P0-12 / A7)

Standalone package (`@chainpe/spike-mpc`, private, **not** a workspace member). Local Hardhat only. No public chain, no HSP hosts.

**Verdict: GO (technical).** A 2-of-2 DKLs23 key split between two separate OS processes (guardian = party 0, WS client; cosigner = party 1, WS server) produces a standard 65-byte ECDSA signature over the EIP-712 `TransferWithAuthorization` digest. `viem.recoverTypedDataAddress` returns the MPC address, and `MockUSDC.transferWithAuthorization` (EIP-712 `USDC`/`2`, chainId 84532) accepts it and moves funds.

> **License blocker for anything beyond the hackathon demo.** `@silencelaboratories/dkls-wasm-ll-node` is under the *Silence Laboratories Non-Commercial Use License* (`LICENSE.md` in the package). It allows personal, research and educational use only, and any "anticipated commercial application" needs a Commercial Use License (info@silencelaboratories.com). `@vultisig/lib-dkls` is under the same `SLL`. The ADR must record this.

## Run

```sh
cd spikes/mpc
npm install          # exact-pinned deps, no workspace hoisting
npm run spike        # end-to-end: hardhat node -> 2 processes -> keygen -> refusals -> sign -> settle -> latency
npm run typecheck    # optional
```

Re-runnable. Each run starts a fresh Hardhat chain (random free ports) and does a **fresh keygen**, overwriting `.data/{guardian,cosigner}.share.enc.json`. The replay ledger `.data/cosigner.signed.jsonl` is append-only and keyed by `(from, nonce)`, so old entries never collide with a new key. `rm -rf .data` resets everything.

Passphrases come from `MPC_PASSPHRASE_GUARDIAN` / `MPC_PASSPHRASE_COSIGNER`, falling back to `MPC_SHARE_PASSPHRASE`. If none is set, each party generates a random passphrase into `.data/<party>.passphrase` (mode 0600). `.data/` is git-ignored. Shares are AES-256-GCM encrypted under a scrypt key (N=2^15, r=8, p=1), with the public metadata as AAD, written with fsync and an atomic rename. No share or passphrase is ever logged. Each share file is about 165 KB: a DKLs keyshare carries OT seed material, not just a scalar.

## What it does

1. Starts `hardhat node` (2.22.19, chainId **84532** = `0x14a34`) and compiles `contracts/MockUSDC.sol` with solc-js 0.8.28. The contract is a copy of the old repo's mock, with the EIP-712 name changed `"USD Coin"`→`"USDC"`, the ERC-20 name changed to `USDC`, and an `AuthorizationUsed` event added.
2. Forks `src/cosigner.ts` and `src/guardian.ts` as separate processes, which talk over `ws://127.0.0.1:<port>`. Node IPC is a spike-only control plane: it injects the reservation stub and drives the guardian.
3. Runs keygen, and each side persists its encrypted share. Both derive the address from the 33-byte compressed joint pubkey and must agree.
4. Deploys MockUSDC and mints 10 USDC to the MPC address. It then builds the HSP-shaped `eip712` (`chainId: "0x14a34"` hex string, uints as decimal strings).
5. **Refusals.** In every refusal case no signing round runs, so no signature exists:
   - `NO_RESERVATION`
   - `AMOUNT` (value > reserved)
   - `DIGEST` (the guardian's claimed digest differs from the cosigner's own `hashTypedData`)
   - `NOT_MY_KEY` (from ≠ MPC address)
   - `REPLAY` (same `(from, nonce)` after a success)
6. **Success.** A 2-party sign produces r,s. The guardian enforces low-s and picks v ∈ {27, 28} by recovery against the MPC address, then checks with `recoverTypedDataAddress`. A Hardhat relayer account submits `transferWithAuthorization`, and the run asserts the balances and the `AuthorizationUsed(mpc, nonce)` event.
7. **Malicious guardian.** The guardian passes the gate but feeds a different digest into the final round. `combine()` aborts with `k256 error: signature error`, and no valid signature is produced.
8. **Latency.** 5 sequential signs, each with its own reservation, all settled on-chain.

## Results (Apple M2, arm64, Node v24.21.0; also passes on Node v22.22.0)

```
=== MPC SPIKE SUMMARY ===  (arm64, Apple M2, node v24.21.0)
library: @silencelaboratories/dkls-wasm-ll-node 1.2.0 | MPC address 0x531052aF5a9ee3E63f60E85F32Db5Da8eFA60fE5 | token 0x5FbDB2315678afecb367f032d93F642f64180aa3
2-of-2 DKLs23 keygen (2 processes, WS)               | 311.7 ms protocol / 466.5 ms incl. persist             | PASS
probe: viem hashTypedData with raw hex chainId       | same digest (viem coerces)                             | info
Case 1 refusal: no reservation for nonce             | rule=NO_RESERVATION, no signature                      | PASS
Case 1 refusal: value > reserved amount              | rule=AMOUNT, no signature                              | PASS
Case 1 refusal: guardian-claimed digest != typedData | rule=DIGEST, no signature                              | PASS
Case 1 refusal: from != co-signer's MPC address      | rule=NOT_MY_KEY, no signature                          | PASS
Case 2: 65-byte sig, viem recoverTypedDataAddress    | == MPC address (v=27, highS=false)                     | PASS
Case 2: MockUSDC.transferWithAuthorization           | ok, AuthorizationUsed, MPC -1.000000 / payTo +1.000000 | PASS
Case 1 refusal: replay: re-sign same (from,nonce)    | rule=REPLAY, no signature                              | PASS
Case 3: guardian lies in final round (S4)            | aborted: k256 error: signature error                   | PASS
Sign latency e2e (n=5)                               | median 30.2 ms, min 27.6 ms, max 31.8 ms               | PASS (<2s)
  of which DKLs rounds (S1..S4+combine)              | median 25.8 ms                                         | info
high-s flips observed (of 6 signs)                   | 0                                                      | info
all 5 latency sigs settled on-chain                  | yes                                                    | PASS
VERDICT: GO — 2-of-2 DKLs23 signature accepted by viem and MockUSDC.transferWithAuthorization
```

E2E sign latency covers the guardian side from session request through the gate, 4 rounds and assembly to the local self-verify, over loopback. It excludes the one-time share decrypt (scrypt, about 100 ms) on the first sign. On a VPS with a real network, add about 5 round trips. Across runs, keygen took 310–370 ms and the sign median 30–42 ms.

## Library API (verified against installed `dkls-wasm-ll-node.d.ts` / README, v1.2.0)

`KeygenSession(participants=2, threshold=2, partyId)`, `Keyshare.{toBytes,fromBytes,publicKey}`, `SignSession(keyshare, "m")`, `Message(payload, from, to?)`. With N=2, every broadcast and every P2P batch is exactly one message to the peer.

| Keygen round | each party does | sends |
|---|---|---|
| K1 | `createFirstMessage()` | broadcast |
| K2 | `handleMessages([K1_peer])` | P2P |
| KC | `calculateChainCodeCommitment()` (after K2) | 32-byte commitment, ordered `[C_0, C_1]` by party id |
| K3 | `handleMessages([K2_peer])` | P2P |
| K4 | `handleMessages([K3_peer], [C_0, C_1])` | broadcast |
| — | `handleMessages([K4_peer])`; `keyshare()` (consumes session) | — |

| Sign round | each party does | sends |
|---|---|---|
| S1 | `createFirstMessage()` | broadcast |
| S2 | `handleMessages([S1_peer])` | P2P |
| S3 | `handleMessages([S2_peer])` | P2P |
| — | `handleMessages([S3_peer])`: pre-signature ready, independent of the message | — |
| S4 | `lastMessage(digest32)` (cosigner fsyncs its replay record first) | broadcast |
| — | `combine([S4_peer])` → `[R, S]`, 32 bytes each (consumes session) | — |

## Gotchas

- **WASM init in Node.** The `-ll-node` build is a wasm-bindgen `nodejs` target: CommonJS that reads and instantiates the `.wasm` synchronously at `require`. No `init()` call is needed. From ESM, use the default import (`import dkls from …`) and destructure; see `src/lib/dkls.ts`. Objects live in the WASM heap and must be freed manually. `new SignSession()` and `handleMessages()` consume their inputs, so the share is re-parsed with `Keyshare.fromBytes` for every signature.
- **No recovery id.** `combine()` returns only `[R, S]`. v must be found by trying 27 and 28 against the known address. Over 200 signatures the split was 100/100, so a hard-coded v is wrong half the time.
- **Low-s.** The library already emits low-s (0 of 200 were high). The assembler still normalizes (s → n−s) because OZ `ECDSA.recover` and HSP may reject high-s. A forced high-s input assembled to the identical valid signature in 200 of 200 cases. Flipping s flips the parity, and the recovery trial absorbs that.
- **Public key format.** `Keyshare.publicKey` is 33-byte **compressed** SEC1. Decompress it with `@noble/curves` before `publicKeyToAddress`, which is imported from `viem/accounts`, not `viem`.
- **Hex chainId.** HSP sends `"0x14a34"`. viem 2.58.4 currently coerces it and yields the same digest (see the probe row), but the code still normalizes it explicitly (`parseChainId` → bigint). This rejects malformed values and avoids depending on lax coercion. When `EIP712Domain` appears in `types`, viem's TS types require `chainId: bigint`.
- **Chain id on the test chain.** The Hardhat chainId must be 84532, or the contract's domain separator won't match the signed domain.
- **Message serialization.** The wire format is `{from, to|null, p: base64(payload)}`. A broadcast has `to_id === undefined`, which JSON drops. Rebuild with `new Message(bytes, from, to ?? undefined)` and check routing (`from === peer`, `to ∈ {me, broadcast}`).
- **Transport security is not provided** by the library (README disclaimer). This spike uses plaintext loopback WS without authentication, so Phase 2 needs mTLS or Noise between guardian and cosigner.
- **Pre-signatures must never be reused.** The spike runs the whole protocol per payment (about 26 ms), so no pre-sign pooling is needed.
- **§11 enum gap.** Rules 1 and 2 have no refusal code in DATA-FORMATS §11. The spike uses `MALFORMED` and `NOT_MY_KEY`, which are proposed additions.

## Files

- `src/run.ts`: orchestrator (Hardhat, processes, cases, latency, summary)
- `src/guardian.ts`: party 0, WS client
- `src/cosigner.ts`: party 1, WS server, rule gate
- `src/lib/mpc.ts`: `keygen2of2` / `sign2of2` round drivers, symmetric per party
- `src/lib/rules.ts`: §11 rules 1, 2, 5, 8, 9, the `SignedSet` fsync ledger and refusal records
- `src/lib/eth.ts`: typed-data normalization, address derivation, low-s and v assembly
- `src/lib/share-store.ts`: scrypt + AES-256-GCM share files
- `src/lib/wire.ts`: WS `Peer` and Message serialization
- `src/lib/dkls.ts`: CJS/WASM import shim
- `src/lib/chain.ts`: Hardhat node and solc-js compile
- `contracts/MockUSDC.sol`, `hardhat.config.cjs`
