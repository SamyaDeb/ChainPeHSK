# ADR-001 — Prevention-mode signer: 2-of-2 DKLs23 (Silence Laboratories WASM)

- **Status:** Accepted, **GO** (technical). A licence condition is open for the owner: see "Licence" below and MANUAL-TASKS.md.
- **Date:** 2026-11-24 (Phase 0)
- **Spike:** `spikes/mpc/` (`npm --prefix spikes/mpc install && npm run spike:mpc`)
- **Related:** PRD P0-12 / A7, ARCHITECTURE §3–4, DATA-FORMATS §11, HSP-INTEGRATION §13, ROADMAP §3

## Context
HSP's `finalize_payment` needs a 65-byte EOA signature, so a smart-account payer is ruled out. Prevention mode splits the payer key 2-of-2 between the Guardian (share A) and the Reservation Co-signer (share B). The co-signer joins a signature only against a matching on-chain reservation. The question was whether a Node-usable DKLs23 implementation can produce a signature that is indistinguishable from an EOA signature: one that viem recovers to the MPC address and that USDC `transferWithAuthorization` accepts.

## Options considered
1. `@silencelaboratories/dkls-wasm-ll-node` 1.2.0 (DKLs23, WASM). The PRD candidate.
2. `@vultisig/lib-dkls` 0.9.0, a DKLs WASM fork. Same `SLL` licence, so no advantage.
3. `@toruslabs/tss-dkls-lib` 4.1.0. Last published 2024-10; no licence declared on npm.
4. Lit PKP + Lit Action (fallback 1). Needs a public network, which is not allowed in this session. `@lit-protocol/lit-client` 8.3.1 is MIT; network status is not verified.
5. Single-key `local` signer + rogue alarm (fallback 2). Detection only.

No decision debate was needed: the PRD names option 1, and the spike shows it works. The fallbacks only matter if it had failed.

## Decision
Use **`@silencelaboratories/dkls-wasm-ll-node@1.2.0`** for the 2-of-2 payer key. Keep the `local` signer behind `SIGNER_BACKEND=local` as the fallback (PRD A7). The product claims in PRD §4.3 stay as written ("prevented unless two independent services collude").

## Evidence (spike, verified by re-running it on 2026-11-24)
Machine: Apple M2 (arm64), Node v24.21.0. The spike agent also reported a pass on v22.22.0 (not re-verified by the lead); Node 20 untested. **All latencies are loopback (127.0.0.1) on one machine**; a cross-host sign adds ≈ 5 network round trips (request/response + S1–S4), not yet measured.

| Check | Result |
|---|---|
| 2-of-2 keygen in 2 separate processes over a local WebSocket | PASS, 310–415 ms protocol (≈ 0.5 s incl. encrypted save with scrypt N=2^15; ≈ 1.06 s after hardening to N=2^17) |
| 65-byte sig → viem `recoverTypedDataAddress` == MPC address | PASS |
| Local Hardhat `MockUSDC("USDC","2").transferWithAuthorization` with the MPC sig | PASS: funds moved, `AuthorizationUsed` emitted; 5 further sigs settled too |
| Domain chainId supplied as a hex string (`"0x14a34"`, as HSP sends it) | Normalised to a number before hashing; viem gives the same digest either way |
| Co-signer rule-gate stub refusals | NO_RESERVATION, AMOUNT, DIGEST, NOT_MY_KEY, REPLAY: no signature in each case |
| Guardian sends a wrong final-round message | `combine` aborts ("k256 error: signature error"). This only shows the co-signer's partial is bound to the digest **it** computed; it is not a security proof (a dishonest Guardian already holds the co-signer's S4 over the approved digest) |
| Sign latency, end to end, n = 5 | median 30–34 ms, max 40–79 ms on loopback (target < 2 s). DKLs rounds alone ≈ 26–29 ms. The share-decrypt cost (scrypt) is paid once per process and is not printed by the spike |

## Exact API (checked against the installed `.d.ts`)
For 2 parties, every broadcast and every P2P batch is exactly one message to the peer. Wire format: `{from, to|null, p: base64}`.

**Keygen:**
1. `new KeygenSession(2, 2, partyId)`
2. `createFirstMessage()` (K1) ⇄ exchange
3. `handleMessages([K1_peer])` (K2) ⇄ exchange
4. `calculateChainCodeCommitment()` ⇄ exchange, ordered `[C0, C1]` by party id
5. `handleMessages([K2_peer])` (K3) ⇄ exchange
6. `handleMessages([K3_peer], [C0, C1])` (K4) ⇄ exchange
7. `handleMessages([K4_peer])` → `keyshare()` → `Keyshare.toBytes()`

**Sign:**
1. `new SignSession(Keyshare.fromBytes(bytes), "m")`
2. `createFirstMessage()` (S1) ⇄ exchange
3. `handleMessages(S1)` (S2) ⇄ exchange
4. `handleMessages(S2)` (S3) ⇄ exchange
5. `handleMessages(S3)` → the pre-signature is ready
6. **The co-signer fsyncs its replay record (rule 8).**
7. `lastMessage(digest32)` (S4) ⇄ exchange
8. `combine([S4_peer])` → `[R, S]`

## Gotchas Phase 2 must keep
- **No recovery id.** `combine()` returns only R and S. Find `v` by trying 27 and 28 against the MPC address; both values occur in practice (runs printed v=27 and v=28), so a fixed v fails.
- **Low-s.** 0 high-s in the 6 signatures of each spike run (the spike agent reported 0/200 in a separate experiment, not part of `npm run spike`). Still normalise `s` (s → n − s) and let the v trial absorb the parity flip. MockUSDC and FiatToken reject high-s.
- **Hex chainId.** Always run typed data through `@chainpe/core` `decodeTransferWithAuthorization` / `normalizeChainId`. The co-signer computes the digest itself and refuses (DIGEST) if the Guardian's claimed digest differs.
- **WASM objects live in WASM memory.** Free them by hand. `SignSession` and `handleMessages` consume their inputs, so re-parse the share for every signature. Never reuse a pre-signature.
- **ESM import.** The package is CJS and loads the WASM synchronously on import: from ESM, use the default import and destructure it. No `init()` is needed.
- **Public key.** It is 33-byte compressed. Decompress it with `@noble/curves` (pin 1.9.1, the version viem uses). `publicKeyToAddress` comes from `viem/accounts`.
- **No transport security in the library.** Phase 2 must add mutual authentication and encryption between the Guardian and the co-signer (mTLS or a shared token + allowlist + TLS; ARCHITECTURE §6).
- **Shares.** Each share is ≈ 165 KB, stored AES-256-GCM (16-byte tag enforced) with a scrypt key (N = 2^17; weaker params in a file are refused), one directory per party (`spikes/mpc/.data/run-<ts>/<party>/`, git-ignored), written by separate processes. **The passphrase comes only from env `MPC_PASSPHRASE_<PARTY>` and is never written to disk** (the first spike version wrote it next to the share; fixed after review). Never log or print shares.
- **Refusal codes.** DATA-FORMATS §11 defines no code for rules 1–2. The spike uses `MALFORMED` (rule 1) and `NOT_MY_KEY` (rule 2), and these are now added to DATA-FORMATS §11.

## Review fixes applied to the spike (reviewer subagent, 2026-11-24)
- HIGH: `keygen.req` on the signing socket could overwrite share B → the co-signer now refuses keygen when a share exists (keygen is a one-time ceremony).
- HIGH: passphrase persisted beside the share → env-only, fail closed; per-party data dirs.
- MED: crafted uints ≥ 2^256 or non-JSON frames could crash the co-signer → uint256 bounds (also fixed in `@chainpe/core` `decodeTransferWithAuthorization`), try/catch around the rule gate, malformed frames dropped.
- MED: co-signer lost its address on restart → loads and authenticates its share at start-up.
- MED: reservation stub keyed by nonce only → keyed by `(from, nonce)`; domain name/version must be strings.
- LOW: directory fsync after rename; `authTagLength: 16`; scrypt floor; the VERDICT line is now computed and the exit code reflects it.

## Must fix in Phase 2 before copying (from review; NOT fixed in the spike)
- **Rule 6 is missing** in `checkRules` (domain chainId/verifyingContract vs the mandate's `paymentChainId`/`token`), and rules 3/4/7 are stubs: implement them from the real `reservationOf(from, nonce)` read.
- **Session ids** must be issued by the co-signer (reject duplicates); bound queues; remove waiters on timeout; abort on socket close (`wire.ts`).
- **Authenticated, encrypted channel** (the spike's WebSocket is unauthenticated loopback). Keygen must not be reachable over the signing channel at all.
- Zero the decrypted share when idle (or keep it only for the duration of a session).
- `claimedDigest` is part of the spike's session request but not of DATA-FORMATS §11 — add it there when the co-signer protocol is finalised (the co-signer still computes the digest itself; the claim only lets it detect a mismatch).
- Measure cross-host latency once the co-signer has its own host.

## What Phase 2 copies
- **Into `packages/cosigner` and `packages/guardian/src/signers/mpc.ts`:**
  - `spikes/mpc/src/lib/mpc.ts`: the symmetric `keygen2of2` / `sign2of2` drivers, with the `beforeFinal` hook used for the rule-8 fsync
  - `spikes/mpc/src/lib/dkls.ts`, and `wire.ts` / `share-store.ts` **with the "Must fix" items above applied**
  - from `eth.ts`: `assembleSignature` and `addressFromCompressed`. Replace its typed-data helpers with `@chainpe/core`'s `decodeTransferWithAuthorization`.
- **Guardian (`signers/mpc.ts`):** take the `sign()` flow from `src/guardian.ts`:
  1. Compute the digest.
  2. Send `{sessionId, typedData, claimedDigest, reservationKeyHint, reserveTxHash}`.
  3. Wait for accept or refusal.
  4. Run the rounds.
  5. Normalise low-s and find v.
  6. Verify with `recoverTypedDataAddress` before returning.
- **Co-signer:** take `src/lib/rules.ts` (`checkRules` and the fsync'd `SignedSet`) and the **sign** handler in `src/cosigner.ts` (not the keygen handler). Then:
  - Replace the in-memory reservation map with `MandateRegistry.reservationOf(payer, authNonce)` read from its **own** HSK RPC, after `reserveTxHash` has ≥ 1 confirmation (rules 3, 4, 6, 7). `reservationOf` now also returns `mandateRevoked` / `mandateValidUntil` for rule 7.
  - Add `GET /v1/refusals`.
- **Do not copy:** the IPC control plane in `run.ts` (spike harness only).

## Licence (open — owner action)
`@silencelaboratories/dkls-wasm-ll-node` is under the **Silence Laboratories Non-Commercial Use License** (`LICENSE.md` in the package, npm `license: "SLL"`).
- Non-commercial use is allowed, provided we include the NOTICE (copyright line + conditions + disclaimer) as a text file and make the source of the "Resulting Program" available. Our repo will be public, which covers the second condition.
- Commercial use, including internal business use, needs a commercial licence from info@silencelaboratories.com.
- A hackathon entry is arguably non-commercial, but a prize-bearing competition and any product follow-up are a judgement call for the owner. This is a manual task. Until the owner confirms, Phase 2 adds `THIRD_PARTY_NOTICES.md` with the required NOTICE.
- Contingency if the owner says no: Lit PKP (MIT SDK; network not verified), or fallback 2 (detection-only claims).

## Consequences
- Prevention mode stays P0. The latency budget (5-min quote lock) is a non-issue.
- The new runtime dependency is WASM in Node ≥ 20 (tested on 22 and 24).

## How to reverse
Set `SIGNER_BACKEND=local` (detection-only), and change the claims per PRD §4.3 / ROADMAP §3 fallback 2. Only the signer backend changes: HSP payloads and contracts are untouched.
