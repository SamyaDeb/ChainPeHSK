## Judge quickstart (2 minutes, no wallet)
> Live on HSK mainnet: contracts, identities, mandates, reservations, receipts and attacks. Payments settle test USDC through HSP's QA network (Base Sepolia, Eth Sepolia). The direct HSK USDC rail is proven on testnet (33 receipts); on mainnet it is pending USDC.e.

1. Open **https://chainpe.tech/app/#/try** → pick a task → solve the captcha → **Hire**. Watch the timeline; every
   step has an explorer link: reserve (HSK mainnet) → co-sign (2-of-2 MPC) → HSP payment (test USDC) → settle → delivery
   → receipt anchored (HSK mainnet). It ends on the **Accountability Card**, verified in your browser.
2. Open **https://chainpe.tech/app/#/proof** → any row → **Verify** (5 steps from public RPCs) → the Card →
   **Download statement** (the audit export).
3. The **attack panel** (`#/attacks`): the attacks and the rogue signer, each with its on-chain evidence.
4. The direct HSK USDC rail (testnet): **https://chainpe.tech/testnet/#/proof** → the "Direct HSK payments" counter → a row whose rail reads "direct HSK rail (not HSP)" → Verify.
5. Run it yourself: `npm install && npm run build && npm run e2e:phase6` (local rehearsal chains, ≈ 10 min), or
   `npm run regress` for everything.
6. As a seller: `docs/runbooks/outside-seller.md`. As an agent in Claude Desktop: `docs/runbooks/claude-desktop.md`.

Labels you will see: **HSP mock** (our mock, never counted as HSP), **direct HSK rail (not HSP)**, **okx (detection only)**,
**self-test outside seller**, **outside seller (identity not vetted)**. Signer modes: `mpc` = Prevention,
`local` / `okx` = detection only.
OKX Agentic Wallet: real payment on mainnet (detection only): [Card](https://proof.chainpe.tech/#/proof/card/0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76), receipt `0xf6e08bd1154d3b7334a132db78659096793436c32f23a7a42ab91a0d6ab39c76`.

<!-- TODO(after Phase B): the three URLs above go live when Phase B deploys the mainnet build, the testnet build under
/testnet/, and unpauses /try. Until then: proof 403, /testnet 403, try API answers "paused". -->
