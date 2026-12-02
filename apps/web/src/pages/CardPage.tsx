/** /proof/card/:receiptHash — the Accountability Card computed in this browser from chain data (+ this session's 5-step
 *  verification). The ledger's own Card for the same receipt is compared field by field when the snapshot has one. */
import { useEffect, useState } from "react";
import type { Hex } from "viem";
import type { AccountabilityCard, LedgerNetwork } from "@chainpe/ledger";
import { indexFromChain, loadSnapshot, type SnapshotData } from "../lib/data";
import { cardFor } from "../lib/statement";
import { CardView } from "../components/CardView";
import { Badge, Banner, Icon, Skeleton } from "../components/ui";

export function CardPage({ net, receiptHash }: { net: LedgerNetwork; receiptHash: string }) {
  const [card, setCard] = useState<AccountabilityCard>();
  const [snap, setSnap] = useState<SnapshotData>({ notes: [] });
  const [err, setErr] = useState<string>();
  useEffect(() => {
    let live = true;
    void (async () => {
      const s = await loadSnapshot();
      if (!live) return;
      setSnap(s);
      const { ix } = await indexFromChain(net);
      const { card: c } = await cardFor(net, ix, s, receiptHash as Hex);
      if (live) setCard(c);
    })().catch((e: Error) => live && setErr(e.message.split("\n")[0]));
    return () => {
      live = false;
    };
  }, [net, receiptHash]);
  const ledgerCard = snap.cards?.[receiptHash.toLowerCase()];
  // the ledger's card was verified by the cron; ours by this browser — compare what both computed from chain
  const same = card && ledgerCard ? JSON.stringify({ ...ledgerCard, provenance: undefined, verified: undefined, liability: undefined, label: undefined, cosigned: { ...ledgerCard.cosigned } }) === JSON.stringify({ ...card, provenance: undefined, verified: undefined, liability: undefined, label: undefined, cosigned: { ...card.cosigned } }) : undefined;
  const reason = snap.disputes?.find((d) => typeof d.receiptHash === "string" && d.receiptHash.toLowerCase() === receiptHash.toLowerCase())?.reasonJson;
  const [copied, setCopied] = useState(false);
  return (
    <div className="mx-auto max-w-[780px]">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <a href={`#/proof/${receiptHash}`} className="flex items-center gap-1.5 text-sm font-semibold text-soft"><Icon name="arrowLeft" size={14} />Back to the payment on /proof</a>
        <button type="button" className="btn btn-secondary btn-sm print:hidden" onClick={() => void navigator.clipboard?.writeText(location.href).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1400); })}><Icon name="link" size={14} />{copied ? "Link copied ✓" : "Copy link"}</button>
      </div>
      {err ? <div data-testid="card-error"><Banner tone="bad"><div className="flex flex-wrap items-center justify-between gap-3"><span>Could not build the Card: {err}</span><button type="button" className="btn btn-secondary btn-sm" onClick={() => location.reload()}>Retry</button></div></Banner></div> : null}
      {!card && !err ? <div className="panel space-y-4 p-6"><p className="text-sm text-soft">Reading the signer chain from {net.label} and verifying the receipt (5 steps)…</p><Skeleton rows={5} /></div> : null}
      {card ? (
        <div>
          {same === undefined ? null : same ? <p className="mb-3 flex flex-wrap items-center gap-2"><Badge tone="ok"><span data-testid="card-matches-ledger">matches the ledger's Card for this receipt</span></Badge> <span className="text-xs text-soft">(chain facts re-read here; HSP and co-signer fields come from the same published records)</span></p> : <p className="mb-3"><Badge tone="warn"><span data-testid="card-matches-ledger">differs from the ledger's Card (the chain moved on, or our records changed)</span></Badge></p>}
          <CardView net={net} card={card} {...(reason ? { reasonJson: reason } : {})} />
        </div>
      ) : null}
      <details className="panel mt-6 p-5 print:hidden">
        <summary className="cursor-pointer font-semibold">What is this?</summary>
        <p className="mt-2 text-sm text-soft">An AI agent paid another agent for a task. ChainPe records who allowed the payment (a mandate a person signed), who asked for it, who paid, and what was delivered — and anchors that record on HashKey Chain. This page re-checks all of it from public blockchain data in your browser; you don't have to trust ChainPe. <a href="#/">What is ChainPe?</a></p>
      </details>
    </div>
  );
}
