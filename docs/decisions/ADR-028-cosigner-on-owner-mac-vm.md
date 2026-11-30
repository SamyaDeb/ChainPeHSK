# ADR-028: the mainnet co-signer runs in a VM on the owner's Mac, reached over Tailscale

Date: 2026-12-01 · Status: accepted (owner, in chat) · Amends: ADR-023 D1 (topology b), ops/cosigner/README.md §1/§3

## Context
Topology (b) needs share B on a host other than the Guardian VPS. The owner did not want a second paid server, and a
second user account on the shared VPS is not 2-of-2 (root on the VPS would hold both shares; Hostinger KVM has no enclave).

## Decision
- Share B lives in a Multipass Ubuntu 24.04 VM (`chainpe-cosigner`) on the owner's MacBook (Apple M2). Share A stays on
  the VPS `189.72.154.215`. Two machines, two trust domains: a VPS compromise alone cannot sign.
- The two hosts talk over the owner's Tailscale network: Guardian → `wss://100.64.221.19:8548`, mTLS with a pinned client
  and server certificate (CA key kept offline by the owner). VM firewall: 8548 only from the VPS Tailscale IP
  `100.68.117.47`; 8549 (read-only `/health`, `/v1/refusals`) open inside the VM. Tailscale on the VPS runs with
  `--accept-dns=false --accept-routes=false` (shared host untouched otherwise).
- The co-signer reads HSK through the official RPC only (ADR-023 D3).
- Production keygen ran between the two real hosts (not a laptop-only throwaway): MPC payer
  `0xCA8356cf09B1A3Fb1A331706940d0f59D429430c`.

## Consequences
- **Availability:** payments need the Mac on, awake and online. While it is not, the co-signer is unreachable and every
  MPC payment is refused (fail-safe, never fail-open). This includes the Dec 3–5 judging window.
- The runbook's "never a laptop" rule is bent: the laptop *is* the co-signer host. Stated in the README and evidence.
- The public refusal feed (8549) is reachable only inside the tailnet until it is proxied read-only through the VPS nginx.
- Local tooling (`preflight`, `mpcAddress()`) looks for both shares on this machine; with remote shares it reports the MPC
  payer as missing. The Guardian deploy session adapts it (e.g. an explicit payer address).
