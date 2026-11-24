/**
 * Phase 7 §2 honesty rule: "Counters on /proof mainnet must equal a script-computed count from chain data." PURE —
 * unit-tested in scripts/test/proof-reconcile.test.ts; run by `npm run evidence:batch -- --reconcile` after ledger:cron.
 *
 * Inputs: the evidence-batch journal (what the batch did, receipt by receipt) and the cron's published snapshot — the
 * PaymentRows /proof renders, rebuilt from chain data (MandateRegistry reservations + ReceiptRegistry anchors, 5-step
 * verified) and the counters it shows. Checks:
 *   1. every receipt the journal recorded as done is a /proof row, in the SAME honesty category
 *      (HSP live → "hsp-live"; HSP mock → "hsp-mock" | "rehearsal"; direct → "direct"), and is verified;
 *   2. a journal dispute is a disputed row;
 *   3. recomputed from the rows (verified only, the countersOf rule), the batch's own rows give exactly the journal's
 *      HSP-live and direct counts — a mock row can never raise the HSP counter;
 *   4. the published counters equal the counters recomputed from the published rows (no stale or hand-edited counter).
 */
import type { JournalRow } from "./evidence-plan.js";
import { latestByUnit } from "./evidence-plan.js";

export interface ProofRow { receiptHash?: string; countsAs: string; verified: boolean; disputed?: boolean; paymentChainId: number }
export interface ProofCounters { hspPayments: number; directHsk: number; mockRehearsal: number; hspPaymentsByNetwork?: Record<string, number> }

// a LOCAL network (the rehearsal / the fork rehearsal) labels EVERY row "rehearsal" and counts none of them — by design
const category = (label: string | undefined, local: boolean): string[] => (local ? (label ? ["rehearsal"] : []) : label === "HSP live" ? ["hsp-live"] : label === "HSP mock" ? ["hsp-mock", "rehearsal"] : label === "direct HSK rail (not HSP)" ? ["direct"] : []);

export function reconcileProof(journal: JournalRow[], rows: ProofRow[], published: ProofCounters, o: { local?: boolean } = {}): { ok: boolean; problems: string[]; batch: { hspLive: number; direct: number; mock: number } } {
  const problems: string[] = [];
  const byReceipt = new Map(rows.filter((r) => r.receiptHash).map((r) => [r.receiptHash!.toLowerCase(), r]));
  let hspLive = 0;
  let direct = 0;
  let mock = 0;
  let jHsp = 0;
  let jDirect = 0;
  for (const j of latestByUnit(journal).values()) {
    if (j.status !== "done" || !j.receiptHash) continue;
    const want = category(j.label, !!o.local);
    if (!want.length) continue;
    if (j.label === "HSP live" && !o.local) jHsp++;
    if (j.label === "direct HSK rail (not HSP)" && !o.local) jDirect++;
    const r = byReceipt.get(j.receiptHash.toLowerCase());
    if (!r) {
      problems.push(`${j.unit}: receipt ${j.receiptHash.slice(0, 12)}… is not a /proof row`);
      continue;
    }
    if (!want.includes(r.countsAs)) problems.push(`${j.unit}: journal "${j.label}" but /proof counts it as "${r.countsAs}"`);
    if (!r.verified) problems.push(`${j.unit}: the /proof row is not verified (5 steps)`);
    if (j.disputed && !r.disputed) problems.push(`${j.unit}: disputed in the journal, not on /proof`);
    if (r.countsAs === "hsp-live" && r.verified) hspLive++;
    else if (r.countsAs === "direct" && r.verified) direct++;
    else if (r.countsAs === "hsp-mock" || r.countsAs === "rehearsal") mock++;
  }
  if (hspLive !== jHsp) problems.push(`HSP-live: the batch's /proof rows give ${hspLive}, the journal ${jHsp}`);
  if (direct !== jDirect) problems.push(`direct: the batch's /proof rows give ${direct}, the journal ${jDirect}`);
  // 4. the published counters are the rows' own count (countersOf: verified only; mock never in hspPayments)
  const all = { hsp: rows.filter((r) => r.countsAs === "hsp-live" && r.verified).length, direct: rows.filter((r) => r.countsAs === "direct" && r.verified).length, mock: rows.filter((r) => r.countsAs === "hsp-mock" || r.countsAs === "rehearsal").length };
  if (published.hspPayments !== all.hsp) problems.push(`published hspPayments ${published.hspPayments} ≠ ${all.hsp} recomputed from the rows`);
  if (published.directHsk !== all.direct) problems.push(`published directHsk ${published.directHsk} ≠ ${all.direct} recomputed from the rows`);
  if (published.mockRehearsal !== all.mock) problems.push(`published mockRehearsal ${published.mockRehearsal} ≠ ${all.mock} recomputed from the rows`);
  if (published.hspPayments < jHsp) problems.push(`published hspPayments ${published.hspPayments} < the journal's ${jHsp} HSP-live payments`);
  return { ok: problems.length === 0, problems, batch: { hspLive, direct, mock } };
}
