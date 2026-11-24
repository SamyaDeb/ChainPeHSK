# Phase 7 decision debate (D1–D5) — advocates' opening positions (2026-11-25)

## Advocate A (boring / reversible)
- D1: (c) local signer committed; upgrade to (b) only if COSIGNER_HOST + VPS_DEPLOY approved by Nov 30 23:59 AND the A4 fork rehearsal of (b) is green; reject (a) (dynamic home IP pinned in ufw, keygen on a laptop, lid-close sleep, /try on a home machine). Fallback for (b) = (c).
- D2: minimum = §4, but under mock run ≤ 6 HSP-mock rows (mock rows never count; spending 13 HSK on them is waste); target = minimum + ≤ 20 /try; reduced = 1 payment per rail/network, 4 direct, 1 dispute, 3 reviews on one seller, A1–A5, 3 refusals (mpc only), rogue, 1 /try. Order: first payment per rail verified in the browser → bulk payments/reviews/dispute/cancel → attacks last (clean ledger first makes VIOLATIONs attributable).
- D3: pacing (GUARDIAN_POLL/SWEEP 30 s, alarm 5–10 s) + fallback RPC (hashkey.drpc.org; fix the env-name drift); proxy only if A4 still shows 429s.
- D4: never switch inside a tier; drain; separate live segment ≤ 10 per LiveGuard session; latch = stop.
- D5: static /proof uploaded by the owner; /try = labelled replay; ≥ 3 /try runs locally.

## Advocate B (strongest story)
- D1: (b) Guardian+sellers+sandbox+web+cron on the VPS, co-signer on a separate approved host (README's "second small VPS (preferred)"; single allowlisted egress; judges' /try from the VPS; keygen on real hosts). Fallback ladder: Nov 30 18:00 → time-boxed (a) for the batch window only (Mac on AC + caffeinate, current IP as GUARDIAN_IP) → Dec 1 08:30 → (c).
- D2: minimum = §4 exactly; target = + judge /try headroom sized from the measured base fee; reduced = keep deploy, sellers, A1–A5, refusals, rogue; direct ≥ 5, reviews ≥ 1/seller, /try 3; HSP block only if live. Order: deploy → sellers → sandbox mandate → refusals/A1–A5/rogue (cheap, no HSP) → direct (+ reviews, dispute) → HSP block → /try. Reuse mandates across purchases.
- D3: fix env drift + pacing first, fallback RPC (drpc) second, also add drpc to /proof's mainnet RPC list; proxy only if A4 re-check shows 429s.
- D4: HSP block as its own step; session 1 (≤ 10) Base + risky variants (approval, cancel, outside), owner moves the LiveGuard counter aside, session 2 (≤ 10) Eth Sepolia; /try stays on the direct rail after 20.
- D5: push for VPS_DEPLOY; else static host the owner names + labelled /try replay + live Hire from the presenter's machine.

## Rebuttals
### B
- Mock rows: agrees they buy no evidence; under the mock run at most 2 HSP-mock rows on mainnet (one per network), labelled, as a pipeline smoke test.
- Rejects attacks-last: refusals/A1/A3/A5 make no reconciliation row, A2 is a reverted reserve, only the rogue run creates a VIOLATION and it is attributable by payer address; a flaky bulk phase could trip "two consecutive failures" and kill the cheap differentiators; rogue early proves the alarm works.
- Order: deploy/sellers/sandbox mandate → 1 direct verified in the browser → refusals, A1–A5, rogue → bulk direct + reviews + dispute → HSP block (if live) → /try.
- D1: drops the (a) rung; ladder (b) → (c), gate: COSIGNER_HOST + VPS_DEPLOY approved by Nov 30 23:59 + the A4 rehearsal of (b) green. D3: accepts pacing; keeps drpc in /proof. D5: ≥ 3 /try runs must be real clean-browser mainnet runs; the replay is never counted.
### A
- Rejects any (a) rung (keygen on a laptop is permanent; dynamic IP; allowlist families). Now accepts (b) as the PRIMARY target, owner inputs by Nov 29 23:59 so the A4 rehearsal of (b) runs before Nov 30.
- Order: deploy/sellers/sandbox mandate → 1 direct + 1 HSP-rail payment verified in the browser → refusals, A1–A5, rogue → bulk direct, reviews, dispute, cancel → HSP block → /try.
- Mandate reuse accepted only if run on the A4 fork rehearsal and on testnet first. Adopts B's reduced tier (≥ 1 review/seller, ≥ 5 direct).
- D3: drpc in /proof accepted with a test that counters still equal the script-computed chain count. D4: accepts B's two-session split (same allowlisted host; only the owner moves the counter file). D5: presenter-machine Hire only over screen share; no judge-reachable home endpoint.
