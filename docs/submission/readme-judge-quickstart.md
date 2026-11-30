## Judge quickstart (2 minutes, no wallet)
1. Open **`https://⟨proof host — TODO(Dec 1)⟩/#/try`** → pick a task → solve the captcha → **Hire**. Watch the timeline. Every step has an explorer link:
   reserve (HSK) → co-sign (MPC 2-of-2) → payment → settle → delivery → receipt anchored. It ends on the
   **Accountability Card**, verified in your browser.
2. Open **`https://⟨proof host — TODO(Dec 1)⟩/#/proof`** → any row → **Verify** (5 steps from public RPCs) → the Card → **Download statement** (the audit
   export).
3. The **attack panel** (`#/attacks`): A1–A5 + the rogue signer, each with its on-chain evidence.
4. Run it yourself: `npm install && npm run build && npm run e2e:phase6` (local rehearsal chains, ≈ 10 min), or
   `npm run regress` for everything.
5. As a seller: `docs/runbooks/outside-seller.md`. As an agent in Claude Desktop: `docs/runbooks/claude-desktop.md`.

Labels you will see: **HSP mock** (our mock, never counted as HSP), **direct HSK rail (not HSP)**, **okx (mock — no API
key)**, **self-test outside seller**, **outside seller (identity not vetted)**. Signer modes: `mpc` = Prevention,
`local` / `okx` = detection only.
