# ADR-035 — The mainnet Card states the real co-signer topology; HSP records come from the VPS Guardian

- **Status:** accepted (2026-12-01, Phase B S1-1, after the first mainnet HSP Card). Rule: "any mismatch on a Card: stop + ADR".
- **Scope:** `scripts/lib/ledger-net.ts` (one string), the publish procedure. No contract, payment-policy or guard change.

## What the first mainnet Card showed (receipt 0xa0008d7a…c6fb, HSP live, Base Sepolia)
1. **Wrong scope line.** Every Card carries `network.json → cosignerScope`. It was one hardcoded string for every
   network: "co-signer runs as a separate local process on this machine — not 2-of-2 security (testnet / rehearsal)".
   On mainnet that is false: topology (b) (ADR-028) puts share B in a VM on the owner's Mac and share A with the
   Guardian on the VPS.
2. **"HSP (unverified)", not counted** (first snapshot). The ledger cron runs on the Mac (the VPS has no `tsx`) and
   reads HSP status records from the Mac-side Guardian path; the live Guardian runs on the VPS and writes them to
   `/var/lib/chainpe/guardian/hsp-snapshots.jsonl`. With no record, the row cannot be labelled HSP live (by design).

## Decision
1. On mainnet `cosignerScope` = "co-signer on a separate host (topology b: share B in a VM on the owner's Mac, mTLS over
   Tailscale; share A with the Guardian on the VPS) — both run by the ChainPe team (ADR-028)". Testnet / rehearsal keep
   their line. It still says both services are ours: no overclaim of independence.
2. Before every mainnet `ledger:cron`, copy the VPS file to `packages/guardian/.data/mainnet/hsp-snapshots.jsonl`
   (git-ignored, 0600). The records are HSP API responses (order / prepare / finalize / query: request id, flow id,
   attribution, payment hash) with no secret; the published `hsp.*.json` carries the same data.

## Not changed
"Rules passed: unknown — no matching co-signer record": the co-signer's approval feed lives in the Mac VM, not in the
snapshot. The Card says "unknown" rather than claim a record it has not seen; that is honest and stays.
