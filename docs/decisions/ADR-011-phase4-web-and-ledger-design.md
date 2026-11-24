# ADR-011 — Phase 4 web + ledger design (batched debate D1–D4, D7)

- **Status:** Accepted, 2026-11-24.
- **Process (decision protocol §4):** facts were measured by the lead with read-only calls (RPC CORS, getLogs limits,
  `npm view` versions, installed viem types) instead of a separate research subagent — deviation, as in ADR-003. Two
  advocates argued in parallel ("minimal, static-first" vs "rich, live-first"), one rebuttal round each, then an independent
  judge without the lead's leaning. The judge's verdict is implemented, with one override (D7, below).
- **Not debated (settled by docs/code):** A2's reverted tx (the Guardian already sends a would-revert `reserve` with fixed gas as
  evidence, `RESERVE_REVERT_EVIDENCE`, and rehearsal mines reverts); the smoke contract (Phase 4 prompt §3.6).

## Facts (2026-11-24)
CORS `*` (or reflected Origin) on testnet.hsk.xyz, mainnet.hsk.xyz, sepolia.base.org, base-sepolia-rpc.publicnode.com,
ethereum-sepolia-rpc.publicnode.com. getLogs ranges: 133/177 = 5 000, 84532 = 200. Blocks: 133/177 2.0 s, 84532 0.2 s.
133 has one public RPC. Versions: vite 8.3.8, react 19.3.1, tailwindcss 4.3.5, @vitejs/plugin-react 6.3.0, viem 2.58.4
(repo-wide); wagmi 3.7.11 / react-router 8.5.2 considered and not used.

## Verdict
| # | Decision | Reason |
|---|---|---|
| D1 router | hand-rolled **hash router** (~40 lines, ~6 routes) + explicit Not-found / bad-hash page + one error boundary | no rewrites on any static host; no new major dependency; both advocates conceded |
| D1 wallet/state | **plain viem** `createWalletClient(custom(window.ethereum))`, loaded only on `/mandate`; `useAsync` + a block-keyed cache; no wagmi / react-query. Before every write: `eth_chainId` check + explicit `chain` | four wallet calls; `/proof` never touches a provider; Playwright's injected EIP-1193 provider needs no EIP-6963 |
| D2 RPC | own `read(chainId, fn) → {value, rpcUrl, block}` rotation (4 s timeout); each check reads the head once per chain and **pins every read to that block**; range errors → the chunker (never rotation); pruned-state errors → re-head and restart the check; all down → "UNVERIFIED — RPC unreachable" + each host's error; 133 says "single public RPC" in the UI | "which RPC said so" is part of the proof; `fallback()` mixes heads |
| D3 alarm | **browser poll every 2 s** (+ an immediate check on `visibilitychange`) through the pure `reconcile()`; no SSE before Dec 3. A node `ledger:alarm` writes `alarms.jsonl` and serves a long-poll for ops/VPS only — `/proof` never depends on it | only option that meets "no VPS"; 50 Base Sepolia blocks per 10 s fit one getLogs |
| D4 snapshots | per-kind files under `apps/web/public/data/<network>/`, content-addressed (`payments.<sha12>.json` …) with `latest.json` (no-cache) as the only mutable pointer: `{schema: 1, generationId, network, headBlocks, generatedAt, files: {kind: {file, sha256}}}`; every file repeats `generationId` + `headBlocks`. The browser ignores a file whose hash / generation / schema mismatches, treats rows as candidates, and scans from `headBlocks + 1` | one coherent cut without all-or-nothing loss |
| D7 labels | pure `label(row, chainFacts)` that can only **downgrade**; "local rehearsal" decided by the build-time network config (rehearsal reuses chain ids 133/84532); rail from the anchored receipt; counters count only rows verified green in this browser session | a tampered snapshot can at worst make us under-claim |

**Override (D7).** The judge argued a mock row can never pass the "matching public Transfer" check because hsp-mock uses a
simulated tx hash. That holds only in `simulate` mode: on testnet the mock settles **real** EIP-3009 transfers on Base Sepolia
(`HSP_MOCK_SETTLEMENT=chain`). So "HSP live" additionally requires that the payment tx was **not** sent by a known hsp-mock
relayer address (from the network config / manifest), and the anchored `cartHash`/`paymentHash` must equal the HSP status
snapshot's. Everything else of the verdict is implemented as written.

## Risks the judge added (all adopted)
1. **False VIOLATION flash** during every honest payment: the Transfer lands before `settle` writes `paymentTxHash`. `reconcile()`
   gains **PENDING_SETTLE**: a Transfer whose `AuthorizationUsed` nonce equals a still-Reserved reservation's `authNonce`
   (same payer, chain, payee, amount ≤ reserved) within a grace window (default 120 s) is amber, not red; only a transfer with
   no matching reservation is a VIOLATION immediately; after the grace window it becomes a VIOLATION too.
2. **Payer set without the VPS:** scan `MandateRegistry` events from the manifest's deploy block (5 000-block chunks), then
   incrementally; one getLogs per payment chain with the payers OR-ed in the `from` topic. Base Sepolia history (≈ 430 k blocks/day)
   is not rescanned in the browser: the live alarm scans from page-load head − ~10 min; older findings come from the snapshot,
   labelled "unverified until Verify", which re-checks that tx and the absence of a reservation.
3. **XSS:** on-chain / registration / refusal strings render as React text only (never `dangerouslySetInnerHTML`); only `https:`
   URLs become links; explorer links are built from validated hex; CSV export neutralises `= + - @`.
4. **Projector:** banner with icon + large text (not colour alone); rows become cards below 640 px.

## How to reverse
Each choice is local to `apps/web` / `packages/ledger`: wagmi can replace the viem wallet module on `/mandate` only; SSE can be
added as a hint-only trigger of the same browser check (`VITE_ALARM_SSE_URL`).
