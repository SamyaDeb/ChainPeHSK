# ADR-026 — Live HSP egress through the VPS (SSH SOCKS5 tunnel)

- **Status:** accepted (2026-11-26)
- **Scope:** network path of live HSP calls only. No contract, payment-policy, LiveGuard or allowlist change. Nothing is
  installed or changed on the VPS (it is an `ssh -D` session; the VPS also hosts other projects and stays untouched).
- **Context:** the HSP QA server is IP-allowlisted (`ALLOWLIST: CONFIRMED 189.72.154.215, <home IP, redacted>`). The home IP is
  dynamic and changed to `<later home IP, redacted>` on 2026-11-26, so the gate closed on this Mac. A full VPS deploy of the stack
  (ADR-023 topology (b)) still needs the co-signer host and `VPS_DEPLOY: APPROVED`.

## Decision
`HSP_EGRESS_PROXY=socks5://127.0.0.1:1080` (in `.env`) sends every **live** HSP call, and the gate's egress check, through
a SOCKS5 proxy: `npm run hsp:tunnel` (= `ssh -N -D 127.0.0.1:1080 root@189.72.154.215`). HSP then sees the VPS's fixed IPv4.

- **Same path for gate and calls:** `preflight`'s egress probe (api64.ipify.org) uses the same `familyFetch(family, proxy)` as
  `HspClient`, so the IP the gate checks is the IP HSP sees.
- **Family pinned:** with `HSP_IP_FAMILY=4` the target is resolved locally to an IPv4 address and the proxy gets the
  address (SOCKS atyp 1), so the VPS connects over IPv4 (its IPv6 is not on the allowlist). TLS SNI/verification still use
  the hostname.
- **Fail closed:** tunnel down → the gate reads "egress unknown … start scripts/hsp-tunnel.sh" and stays closed (HSP mock);
  a live call errors "egress proxy … unreachable" and never falls back to a direct connection.
- Mock mode ignores the proxy. The services get it through `scripts/lib/stack.ts` (they read only `.env`); a shell value
  that differs from `.env` closes the gate, like `HSP_IP_FAMILY`.

## Proof (2026-11-26)
- Gate without the proxy: closed, `IPv4 egress <later home IP, redacted> is not on the allowlist line`.
- Gate with the tunnel: **open**, `IPv4 egress 189.72.154.215 on the line … via egress proxy 127.0.0.1:1080`.
- HSP itself was not contacted. Tests: `packages/hsp/test/family-fetch.test.ts` (parse, SOCKS routing atyp 1/3, proxy down → error).

## Not changed
The allowlist line; the Cloudflare latch; the ≤ 1 req/s rate and the 10-payment cap. On Dec 1 the long-term answer is
still the services on the VPS (ADR-023 (b)); this tunnel removes the dependency on the home IP until then.
