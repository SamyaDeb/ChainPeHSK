/**
 * Per-mandate statement (audit export, DATA-FORMATS §13): generated IN THIS BROWSER from chain data with the same pure
 * code as ledger:cron, as of the snapshot generation's HSK block — so its sha256 equals the cron's published file. The
 * viewer can also generate it "as of the latest block" (a different file, not comparable). JSON + CSV downloads.
 */
import { useState } from "react";
import type { Hex } from "viem";
import type { HskIndex, LedgerNetwork, VerifyResult } from "@chainpe/ledger";
import type { SnapshotData } from "../lib/data";
import { download, statementFor } from "../lib/statement";
import { Badge, Hash } from "./ui";

type S = Awaited<ReturnType<typeof statementFor>>;

export function StatementPanel({ net, ix, snap, mandateId, verified }: { net: LedgerNetwork; ix?: HskIndex; snap: SnapshotData; mandateId: Hex; verified?: Map<string, VerifyResult> }) {
  const [st, setSt] = useState<S>();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const run = async (latest: boolean) => {
    if (!ix) return;
    setBusy(true);
    setErr(undefined);
    try {
      setSt(await statementFor(net, ix, snap, mandateId, { latest, ...(verified ? { verified } : {}) }));
    } catch (e) {
      setErr((e as Error).message.split("\n")[0]);
    } finally {
      setBusy(false);
    }
  };
  const h = st?.header as Record<string, unknown> | undefined;
  const asOf = h?.asOf as { hskBlock?: string } | undefined;
  return (
    <div className="border border-rule bg-sheet px-4 py-3" data-testid="statement" data-mandate={mandateId}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>Mandate <Hash value={mandateId} />{snap.latest?.exports?.[mandateId.toLowerCase()] ? <span className="text-sm text-soft"> · published by the ledger: {snap.latest.exports[mandateId.toLowerCase()]!.rows} row(s)</span> : null}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || !ix} className="rounded-sm border-2 border-ink px-3 py-1 font-semibold disabled:opacity-50" data-testid="statement-build" onClick={() => void run(false)}>{busy ? "Reading chain…" : "Download statement"}</button>
          <button type="button" disabled={busy || !ix} className="rounded-sm border border-rule px-3 py-1 text-sm disabled:opacity-50" title="A new statement at the current HSK head (not comparable with the published file)" onClick={() => void run(true)}>as of latest block</button>
        </div>
      </div>
      {err ? <p className="mt-2 text-bad" data-testid="statement-error">{err}</p> : null}
      {st && h ? (
        <div className="mt-3" data-testid="statement-ready" data-csv-sha={st.csvSha256} data-json-sha={st.jsonSha256}>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
            <div><dt className="text-soft">Budget</dt><dd className="text-[1.2rem] font-bold" data-testid="st-budget">{String(h.budget)} USDC</dd></div>
            <div><dt className="text-soft">Spent</dt><dd className="text-[1.2rem] font-bold" data-testid="st-spent">{String(h.spent)} USDC</dd></div>
            <div><dt className="text-soft">Reserved</dt><dd className="text-[1.2rem] font-bold">{String(h.reserved)} USDC</dd></div>
            <div><dt className="text-soft">Remaining</dt><dd className="text-[1.2rem] font-bold" data-testid="st-remaining">{String(h.remaining)} USDC</dd></div>
          </dl>
          <p className="mt-2 text-sm text-soft">As of HSK block {asOf?.hskBlock} ({st.asOfSource}) · {String(h.rows)} receipt row(s) · read from chain in this browser · sha256 CSV <span className="hash">{st.csvSha256.slice(0, 16)}…</span></p>
          {st.published ? (
            st.published.csv === st.csvSha256 && st.published.json === st.jsonSha256
              ? <p className="mt-1"><Badge tone="ok"><span data-testid="statement-match">byte-identical to the ledger's published statement</span></Badge> <span className="text-xs text-soft">(chain facts re-read here; HSP status fields come from the same published records)</span></p>
              : <p className="mt-1"><Badge tone="warn"><span data-testid="statement-match">differs from the ledger's published statement (e.g. a row could not be verified here)</span></Badge></p>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="rounded-sm border border-ink px-3 py-1 text-sm font-semibold" data-testid="dl-csv" onClick={() => download(`${st.fileBase}.csv`, st.csv, "text/csv;charset=utf-8")}>CSV</button>
            <button type="button" className="rounded-sm border border-ink px-3 py-1 text-sm font-semibold" data-testid="dl-json" onClick={() => download(`${st.fileBase}.json`, st.json, "application/json")}>JSON</button>
            <button type="button" className="rounded-sm border border-rule px-3 py-1 text-sm" onClick={() => window.print()}>Print / Save as PDF</button>
          </div>
          <ul className="mt-2 list-disc pl-5 text-xs text-soft">{(h.labels as string[]).map((l) => <li key={l}>{l}</li>)}</ul>
        </div>
      ) : null}
    </div>
  );
}
