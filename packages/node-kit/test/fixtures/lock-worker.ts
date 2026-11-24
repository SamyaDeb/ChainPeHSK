/** Child process for the ADR-010 A14 test: hammers a shared spend ledger / live guard from another process. */
import { SpendLedger, SpendCapError, PHASE3_CAPS } from "../../src/index.js";
import { LiveGuard } from "../../../hsp/src/live-guard.js";

const [mode, file, tag, n] = process.argv.slice(2) as [string, string, string, string];
if (mode === "spend") {
  const l = new SpendLedger(file, { ...PHASE3_CAPS, usdcPerPayment: 1n, usdcTotal: 10n });
  let ok = 0;
  for (let i = 0; i < Number(n); i++) {
    try {
      l.holdUsdc(`${tag}-${i}`, 84532, 1n, "race");
      ok++;
    } catch (e) {
      if (!(e instanceof SpendCapError)) throw e;
    }
  }
  console.log(JSON.stringify({ ok }));
} else if (mode === "pace") {
  const g = new LiveGuard({ dir: file, minIntervalMs: 150, paymentCap: 10 });
  const at: number[] = [];
  for (let i = 0; i < Number(n); i++) {
    at.push(await g.pace(1)); // the slot start reserved under the lock (not when this process happened to resume)
  }
  console.log(JSON.stringify({ at }));
} else if (mode === "pay") {
  const g = new LiveGuard({ dir: file, minIntervalMs: 0, paymentCap: 3 });
  let ok = 0;
  for (let i = 0; i < Number(n); i++) {
    try {
      g.reservePayment(`${tag}-${i}`);
      ok++;
    } catch {
      /* cap */
    }
  }
  console.log(JSON.stringify({ ok }));
}
