# ADR-028 — The co-signer reads a keyed 177 RPC first, with the official RPC as its second

- **Status:** accepted (2026-11-30). **Amends ADR-023 D3** (the sentence "the co-signer stays on the official
  `https://mainnet.hsk.xyz` alone").
- **Scope:** configuration, docs and one preflight check only.
  - **No change to the co-signer's code or signing rules** (`packages/cosigner`), no contract change and no payment-policy
    change.
- **Context (ADR-025 O7):** the fork run replayed the services' measured read rate against `mainnet.hsk.xyz`:
  - up to 23 req/s, from one host;
  - 57 % of the requests got HTTP 429;
  - after the third run Cloudflare banned the IP for a while (error 1015).

  On Dec 1 the same load would stall the Guardian. It would also stall the co-signer, because it read the official RPC
  only and refuses to sign when it cannot read. A **keyed** 177 RPC (any provider that serves chain 177) is now an owner
  task (MANUAL-TASKS, IMPLEMENTATION-PLAN-FINAL A4).

## Decision
On HSK mainnet the co-signer host's env (`/etc/chainpe-cosigner/cosigner.env`, from `.env.cosigner.example`) sets:

| Variable | Value |
|---|---|
| `COSIGNER_HSK_RPC_URL` | the **keyed** 177 RPC |
| `COSIGNER_HSK_RPC_URL_2` | the official `https://mainnet.hsk.xyz` |

The Guardian likewise sets `HSK_MAINNET_RPC_URL=<keyed>` in `.env`. Its fallback stays `HSK_MAINNET_RPC_FALLBACK_URL`,
which defaults to `https://hashkey.drpc.org` (ADR-023 D3 item 3, unchanged).

Use a separate key for the co-signer, from a different provider than the Guardian's if you have one. ADR-005 asks for
the co-signer's own provider; one key that both services share is a weaker setup, but an accepted one.

## How the co-signer uses the two URLs today (read from the code)
`packages/cosigner/src/config.ts` builds `rpcUrls = [COSIGNER_HSK_RPC_URL, COSIGNER_HSK_RPC_URL_2?]`.
`packages/cosigner/src/reader.ts` (`chainReader`) then uses them as follows.

- **At boot:** every URL must report `COSIGNER_HSK_CHAIN_ID` (177), or the co-signer does not start (`assertChains`,
  ADR-009 A8).
- **It cross-checks; it does not fail over.** Two reads go to **both** RPCs in parallel, and **both** must answer:
  - the reserve tx confirmation (`awaitConfirmed`): both must see the tx at the required depth, with the same
    `reservationKey`;
  - the reservation itself (`reservationOf`): both must return the same view, field by field.

  If either RPC errors, times out, or disagrees, the read fails closed: a `ReaderError`, then a refusal. The order of the
  two URLs does not change this.
- **Where the order matters:**
  - Rule 10's check of a direct-rail authorization **on HSK itself** (`authorizationOutcome` for chain 177) reads the
    **primary only**.
  - The dev-chain probe for `COSIGNER_ALLOW_FRESH_JOURNAL` also reads the primary only. That probe applies to loopback
    chains only.
- **Error messages never contain an RPC URL**, so a key in a URL never reaches the public refusal feed.

## Security argument
ADR-023 D3 kept third-party RPCs away from the co-signer for one reason: a lying RPC could fake a `Reserved`
reservation, and the co-signer would then join a payment that has no reservation.

The keyed provider is now the primary, and the official RPC is the second. The cross-check covers that risk:
- Every reservation read and every confirmation is also checked against the official RPC.
- A lying or broken keyed provider can therefore cause only a **refusal**, never a signature.
- Against a forged reservation, the co-signer is at least as strict as it was with the official RPC alone.

**Residual, accepted:**
- **Liveness.** The official RPC is still in every co-sign. The co-signer runs on its own host, so it carries only its
  own low read rate, not the Guardian's 23 req/s. If the official RPC still bans or stalls the co-signer on the day, the
  owner can choose between two options, each a deliberate, logged change:
  - drop `_2` (sign against the keyed provider alone, the weaker trust);
  - or stay on (c) (ADR-023 D1).
- **Rule 10 on chain 177.** That check now reads the keyed provider, not the official RPC. A lying primary could hide a
  co-signed direct-rail authorization that was used after its reservation was released. This needs the provider and the
  Guardian to misbehave together. Rule 10 on the HSP payment chains is unchanged, since it reads their own payment-chain
  RPCs. Cross-checking rule 10 against `_2` would be a co-signer code change, which is out of scope here. It is
  recorded as a follow-up.

## Preflight
`npm run preflight` under `CHAINPE_NETWORK=mainnet` prints a "Mainnet 177 RPCs" block and a `mainnetRpc` row in
Go / no-go (`checkMainnetRpcs` in `scripts/preflight.ts`, tests in `scripts/test/preflight-mainnet-rpc.test.ts`).

- **NO-GO** when the Guardian's list (`rpcs().hsk`) or the co-signer's list is empty or its **first** entry is public.
  - The Guardian's list is `HSK_MAINNET_RPC_URL`, then the fallback.
  - The co-signer's list is `COSIGNER_HSK_RPC_URL` and `_2` from `.env.cosigner`, which mirrors the co-signer host's file.
    If that file has no such keys, the check uses the profile's `rpcs().cosignerHsk` instead.
  - "Public" means `mainnet.hsk.xyz`, or the bare `https://hashkey.drpc.org` default, a shared free tier with no key.
- The co-signer side is GO with a note when `_2` is not the official RPC.
- The co-signer side reads n/a under `CHAINPE_SIGNER=local`, where there is no co-signer.
- On testnet or rehearsal the check does not apply.
- Only hosts are printed, never paths or queries, which may carry the key.
