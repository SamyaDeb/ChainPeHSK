# ChainPe — landing page

The public landing page for ChainPe (Know-Your-Agent settlement for HSP). The visual design is unchanged from the design
export; only the copy and link targets were rewritten. It is a static site (`output: "export"`): no server, no keys.

Every button and link points into the ChainPe explorer (`apps/web` in the chainpeHSK repo): `#/try`, `#/proof`,
`#/proof/card/<receipt>`, `#/attacks`, `#/agents`, `#/mandate`.

From the repo root:

```bash
npm install
npm run landing:dev                                                     # http://localhost:3000
npm run landing:build                                                   # static site in apps/landing/out/
```

`landing:build` sets `NEXT_PUBLIC_APP_URL=https://$PROOF_HOST` from `ops/vps/hosts.env` (git-ignored; see
`ops/vps/hosts.env.example` and ADR-029). An explicit `NEXT_PUBLIC_APP_URL=…` wins. Without the hosts file it defaults to
`https://proof.example.org`. All links live in `lib/links.ts`. The landing is served on its own host (`LANDING_HOST`),
so the explorer keeps every `https://$PROOF_HOST/#/…` link.

For local testing against the explorer dev server: `NEXT_PUBLIC_APP_URL=http://localhost:5173 npm run landing:dev`
(with `npm run web:dev` running).

## Numbers on the page
The counts, the network label and the featured receipt (`LIVE_RECEIPT`) come from `lib/live-data.json`. It is
**generated**, never hand-edited:

```bash
npm run landing:refresh -- --network testnet    # today: HSK testnet snapshot 2026-11-25, generation 20261125104535-dab418
npm run landing:refresh -- --network mainnet    # Dec 1, after the mainnet snapshot is published (runbook 13:30)
```

It reads `apps/web/public/data/<net>/latest.json` and the `counters` / `payments` files it names (sha256-checked), and
refuses when the counters disagree with the rows.
- HSP mock rows are never counted as HSP. "HSP live" is the `hspPayments` counter.
- Direct rows are "direct HSK rail (not HSP)".
- The featured receipt is the first verified live-HSP row (MPC first), else a direct row tagged "Not HSP".
- The page shows the network label ("HSK testnet" / "HSK mainnet").

The social icons in the footer are decorative until real accounts and the demo video exist. The original design-tool
export (`Main.dc.html`) is not part of this app.

## Motion
`components/Motion.tsx` runs everything; the styles are at the end of `app/globals.css`.
- Smooth scrolling: Lenis (`lenis`), anchors included. Off when the visitor prefers reduced motion.
- Scroll reveals: add `data-reveal="up|rise|down|blur|zoom|pop|fade|slide-l|slide-r|draw-l|draw-r"` and optionally
  `data-d="<delay ms>"` to any element. Hidden states apply only when JS runs (`@media (scripting: enabled)`), and a 2.5 s
  fallback shows everything if the script never starts.
- Count-ups: `data-count="<n>"` (+ `data-suffix`). Parallax: `data-parallax="<speed>"` (do not combine with
  `data-reveal` on the same element: both use `translate`).
- Ambient loops: `.float`, `.beam`, `.beam-sm`, `.grid-drift`, `.hero-glow`, `.cta-glow`, `.shine`, `.tg.live`.
- `prefers-reduced-motion: reduce` turns all of it off: content is shown at once, numbers are final.
