# Phase 0 Prompt — Prevention-mode MPC spike (Nov 24–25, go/no-go)

> Paste everything below the line into a new Claude Code session started in `/Users/samya/Downloads/chainpeHSK`.

---

You are a senior applied-cryptography and Ethereum engineer. Your job is a **time-boxed spike** for ChainPe × HSP (HSK Chain Horizon Hackathon Seoul, Track 2). Read these first:
- `docs/PRD.md` (P0-12, A7)
- `docs/ARCHITECTURE.md` §3–4
- `docs/DATA-FORMATS.md` §11
- `docs/HSP-INTEGRATION.md` §13

## Goal

Prove or disprove, in Node 20, that we can run a **2-of-2 threshold-ECDSA (DKLs23)** payer key whose signatures HSP and USDC accept as ordinary EOA signatures.

## Steps

1. Check what packages exist and pin exact versions after `npm view`.
   - Candidate: `@silencelaboratories/dkls-wasm-ll-node`. Read its types and README.
   - Confirm it supports a **2-party** keygen and sign. Its published example emulates 3 parties.
   - Never trust memory for its API.
2. In `spikes/mpc/`, a standalone package that is not part of the workspace build yet:
   - **Keygen:** run 2-party keygen in two separate processes (party A = "guardian", party B = "cosigner") that talk over a local WebSocket. Derive the Ethereum address from the joint public key.
   - **Sign:** sign the EIP-712 digest of a `TransferWithAuthorization` built from `docs/reference/hsp-mcp-live-fixtures/` shapes:
     - domain `{name:"USDC", version:"2", chainId: 84532, verifyingContract: <mock>}`
     - `chainId` supplied as a **hex string**, as HSP does
   - **Signature format:** produce `r, s, v`. Normalize `s` to low-s, compute `v` by recovery, and assemble 65 bytes.
   - **Verify:**
     - (a) viem `recoverTypedDataAddress` returns the MPC address;
     - (b) on a local Hardhat node, `MockUSDC.transferWithAuthorization` (from `/Users/samya/Downloads/chainpe/contracts/contracts/mocks/MockUSDC.sol`, name `"USDC"` and version `"2"`) succeeds with that signature and moves funds from the MPC address.
   - Measure keygen time and sign latency. The target is < 2 s per signature on the VPS class of machine.
   - In party B, implement a stub of the co-signer rule gate (DATA-FORMATS §11 rules 1, 2, 5, 8, 9 against an in-memory "reservation" object). Show one refusal and one success.
   - Persist each share encrypted (passphrase from env) in separate files and separate processes. Never print a share.
3. If DKLs23 fails (no 2-party support, broken WASM in Node, non-recoverable signatures):
   - Spend **at most 2 more hours** on the fallback: a Lit Protocol PKP plus a Lit Action that reads an HSK RPC and enforces the same rules.
   - First check the current Lit network (Naga or newer) and its SDK from the official docs.
4. Do not touch any public chain or HSP, and do not commit.

## Deliverable

A short report covering:
- **go / Lit fallback / no-go**
- library and version
- measured latencies
- exact API calls used
- gotchas (low-s, recovery id, hex chainId)
- what Phase 2 should copy into `packages/cosigner` and `packages/guardian/src/signers/mpc.ts`

If the result is no-go, list the doc changes needed to fall back to the detection-only claims (PRD §4.3, ROADMAP §3). Do not make them yourself until I confirm.
