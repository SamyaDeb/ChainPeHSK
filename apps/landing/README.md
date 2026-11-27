# ChainPe — landing page

The public landing page for ChainPe (Know-Your-Agent settlement for HSP). The visual design is unchanged from the design
export; only the copy and link targets were rewritten. It is a static site (`output: "export"`): no server, no keys.

Every button and link points into the ChainPe explorer (`apps/web` in the chainpeHSK repo): `#/try`, `#/proof`,
`#/proof/card/<receipt>`, `#/attacks`, `#/agents`, `#/mandate`.

From the repo root:

```bash
npm install
npm run landing:dev                                                     # http://localhost:3000
NEXT_PUBLIC_APP_URL=https://<explorer-origin> npm run landing:build     # static site in apps/landing/out/
```

For local testing against the explorer dev server: `NEXT_PUBLIC_APP_URL=http://localhost:5173 npm run landing:dev`
(with `npm run web:dev` running).

`NEXT_PUBLIC_APP_URL` defaults to `https://proof.example.org` (the placeholder in `ops/vps/caddy/Caddyfile`). All links
live in `lib/links.ts`.

## Numbers on the page
All figures come from the HSK testnet snapshot of 2026-11-25 (`apps/web/public/data/testnet/`, generation
`20261125104535-dab418`): 33 receipts (all re-verify 5/5), 3 live HSP payments on Base Sepolia, 10 direct-HSK-rail
payments, 7 attack scenarios refused, 12 co-signer refusals, 4 rogue alarms. The example payment is the live HSP row
(payment `0x20acc46c…74587d`, receipt `0x632d…5054`, mandate `0x60f3…1fd3`, 0.20 test-USDC, MPC).

**After the Dec 1 mainnet deploy**, update: "HSK testnet · Nov 25", "HSK 133", "Receipts on HSK testnet", the counts,
and `LIVE_RECEIPT` in `lib/links.ts`. Nothing on the page says "mainnet" until then.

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
