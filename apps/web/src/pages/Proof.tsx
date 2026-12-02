/**
 * /proof (DEMO-AND-SUBMISSION §4). Works as a static build with no VPS: HSK is re-indexed from public RPCs, every row is
 * re-verified in this browser (5 steps), the rogue alarm runs here. Snapshot JSON only pre-fills (and is ignored on any
 * mismatch). Counters count only rows verified in this session; mock / rehearsal rows never count as HSP payments.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AlarmWatcher, countersOf, type AlarmEvent, type Finding, type HskIndex, type LedgerNetwork, type PaymentRow, type VerifyResult } from "@chainpe/ledger";
import { chainName, networkPinned, SHOW_MOCK, usd } from "../lib/net";
import { indexFromChain, loadSnapshot, rowsFrom, verifyRow, type SnapshotData } from "../lib/data";
import { Badge, Banner, Empty, Hash, Icon, More, PageHeader, Section, Skeleton, StatTile, Tx } from "../components/ui";
import { pasteTarget } from "../lib/router";
import { AttackPanel } from "./Attacks";
import { StatementPanel } from "../components/Statement";

type Phase = "loading" | "ready" | "error";

export function Proof({ net, focus }: { net: LedgerNetwork; focus?: string }) {
  const [snap, setSnap] = useState<SnapshotData>({ notes: [] });
  const [ix, setIx] = useState<HskIndex>();
  const [phase, setPhase] = useState<Phase>("loading");
  const [err, setErr] = useState<string>();
  const [rpcHost, setRpcHost] = useState<string>();
  const [verified, setVerified] = useState<Map<string, VerifyResult>>(new Map());
  const [alarms, setAlarms] = useState<AlarmEvent[]>([]);
  const [rail, setRail] = useState<"all" | "hsp" | "direct-hsk">("all");
  const [onlyDisputed, setOnlyDisputed] = useState(false);
  const [paste, setPaste] = useState("");
  const [pasteErr, setPasteErr] = useState<string>();
  const watcher = useRef<AlarmWatcher | null>(null);

  useEffect(() => {
    let live = true;
    void loadSnapshot().then((s) => live && setSnap(s));
    const load = () => indexFromChain(net).then(({ ix: i, rpc }) => {
      if (!live) return;
      setIx(i);
      setRpcHost(rpc);
      setPhase("ready");
    }).catch((e: Error) => {
      if (!live) return;
      setErr(e.message);
      setPhase("error");
    });
    void load();
    const t = setInterval(() => void load(), 15_000);
    // the rogue alarm — in THIS browser, from public RPCs (ADR-011 D3)
    const w = new AlarmWatcher({ net, intervalMs: 2000, onEvent: () => live && setAlarms([...w.events]) });
    watcher.current = w;
    w.start();
    const vis = () => document.visibilityState === "visible" && void w.poke().then(() => live && setAlarms([...w.events]));
    document.addEventListener("visibilitychange", vis);
    return () => {
      live = false;
      clearInterval(t);
      w.stop();
      document.removeEventListener("visibilitychange", vis);
    };
  }, [net]);

  const rows = useMemo(() => (ix ? rowsFrom(net, ix, snap, verified) : []), [net, ix, snap, verified]);
  const mandates = useMemo(() => [...new Set(rows.filter((r) => r.receiptHash).map((r) => r.mandateId.toLowerCase() as `0x${string}`))], [rows]);

  // verify every anchored row once (sequentially, small counts); counters use only these results
  const started = useRef(new Set<string>());
  useEffect(() => {
    void (async () => {
      for (const r of rows) {
        const k = r.receiptHash?.toLowerCase();
        if (!k || started.current.has(k)) continue;
        started.current.add(k);
        try {
          const v = await verifyRow(net, r);
          setVerified((m) => new Map(m).set(k, v));
        } catch {
          /* shown as unverified */
        }
      }
    })();
  }, [rows, net]);

  const liveFindings: Finding[] = alarms.map((a) => a.finding);
  const snapFindings = (snap.findings ?? []).filter((f) => !liveFindings.some((l) => l.txHash === f.txHash && l.kind === f.kind));
  const violations = liveFindings.filter((f) => f.kind === "VIOLATION" || f.kind === "INCONSISTENT");
  const counters = countersOf({
    rows, findings: [...liveFindings, ...snapFindings], refusals: (snap.refusals ?? []) as never, attacks: snap.attacks ?? [],
    registry: snap.registry ?? [], ourAddresses: net.ourAddresses ?? [], chainName: (id) => chainName(net, id),
  });
  // ADR-015 c-M2: "HSP live" only from rows verified live IN THIS SESSION; the snapshot's `mode` can only downgrade
  const liveVerified = rows.some((r) => r.countsAs === "hsp-live" && r.verified === true);
  const mockMode = net.name === "rehearsal" || !liveVerified || snap.latest?.mode !== "live" || rows.some((r) => r.countsAs === "hsp-mock");

  const shownRows = rows.filter((r) => (rail === "all" || r.rail === rail) && (!onlyDisputed || r.disputed));
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const go = () => {
    const t = pasteTarget(paste);
    if (t) location.hash = t;
    else setPasteErr("Paste a receipt hash (0x + 64 hex) or an agent id (digits).");
  };

  return (
    <div>
      <PageHeader title="Proof of every agent payment" description={<>Every payment on {net.label}, re-verified in your browser from public RPCs. Nothing here is trusted from ChainPe.</>}
        actions={<div className="flex flex-wrap gap-2" data-testid="mode-badges">
          <Badge tone="plain">{net.label}</Badge>
          {net.name === "rehearsal" ? <Badge tone="warn">local rehearsal</Badge> : null}
          {phase === "ready" && !rows.length ? <Badge tone="plain">no payments yet</Badge> : mockMode ? <Badge tone="warn" title="HSP calls went to the ChainPe HSP mock, not the real HSP server">HSP mock</Badge> : <Badge tone="ok">HSP live</Badge>}
        </div>} />

      {violations.length ? (
        <div role="alert" data-testid="rogue-banner" className="mb-6 flex items-start gap-4 rounded-xl border border-[#e7b4b4] bg-bad-soft px-5 py-4">
          <span aria-hidden className="stamp text-[1.8rem] leading-none text-bad">⚠</span>
          <div>
            {violations.slice(-3).map((v, i) => (
              <p key={i} className="text-[1.2rem] font-bold text-bad">
                Payment <Hash value={v.txHash} /> has no matching reservation on {chainName(net, net.hsk.chainId)} — {v.kind === "VIOLATION" ? "violation" : "inconsistent"}.
              </p>
            ))}
            <p className="mt-1 text-soft">Detected by this page from {chainName(net, violations.at(-1)!.chainId)} logs. {violations.length > 3 ? `${violations.length} findings in total.` : ""}</p>
          </div>
        </div>
      ) : null}
      {liveFindings.some((f) => f.kind === "PENDING_SETTLE") ? <div className="mb-4"><Banner tone="warn" testid="pending-settle">A payment landed and is waiting for its settle on HSK (normal for a few seconds).</Banner></div> : null}

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6" data-testid="counters">
        <Counter label="HSP payments" value={counters.hspPayments} detail={Object.entries(counters.hspPaymentsByNetwork).map(([k, v]) => `${k}: ${v}`).join(", ") || "live and verified"} testid="c-hsp" />
        <Counter label="Direct HSK payments" value={counters.directHsk} detail="not HSP" testid="c-direct" />
        <Counter label="Outside sellers" value={counters.outsideSellers} detail="identity not vetted" testid="c-outside" />
        <Counter label="Attacks refused" value={counters.attacksRefused} detail="A1–A5 + rogue" testid="c-attacks" />
        <Counter label="Co-signer refusals" value={counters.cosignerRefusals} detail="no signature produced" testid="c-refusals" />
        <Counter label="Violations" value={counters.violations} detail={`${liveFindings.filter((f) => f.kind === "VIOLATION").length} seen live`} tone={counters.violations ? "bad" : "ok"} testid="c-violations" />
      </dl>
      {SHOW_MOCK ? <p className="mt-2 text-sm text-soft" data-testid="c-mock">Mock rehearsal payments (not counted above): {counters.mockRehearsal}</p> : null}

      <div className="sticky top-16 z-10 -mx-4 mt-6 border-b border-rule bg-paper/95 px-4 py-2 backdrop-blur sm:-mx-8 sm:px-8 print:hidden">
        <div className="flex flex-wrap items-center gap-1 text-sm font-semibold" role="navigation" aria-label="Proof sections">
          {[["payments", "Payments"], ["reconciliation", "Reconciliation"], ["refusals", "Refusals"], ["attacks", "Attacks"], ["export", "Export"]].map(([id, l]) => <button key={id} type="button" className="btn btn-ghost btn-sm" onClick={() => jump(id!)}>{l}</button>)}
        </div>
      </div>

      {phase === "loading" ? <div className="mt-6 space-y-3" data-testid="loading"><p className="text-sm text-soft">Verifying from chain… reading {net.label} through {net.hsk.rpcs.length === 1 ? "its single public RPC" : `${net.hsk.rpcs.length} public RPCs`}.</p><Skeleton rows={3} /></div> : null}
      {phase === "error" ? <div className="mt-6" data-testid="rpc-error"><Banner tone="warn" role="alert"><strong>UNVERIFIED.</strong> Could not read {net.label}: {err}. Rows are not verified and not counted. Try again in a moment.</Banner></div> : null}

      <Section id="payments" title="Payments" aside={rpcHost ? <>Indexed via {rpcHost}{net.hsk.rpcs.length === 1 ? " (single public RPC)" : ""}</> : null}
        actions={<form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); go(); }}>
          <label className="sr-only" htmlFor="proof-paste">Receipt hash or agent id</label>
          <input id="proof-paste" className="input h-8! w-64 text-sm" placeholder="Paste a receipt hash or agent id" value={paste} onChange={(e) => { setPaste(e.target.value); setPasteErr(undefined); }} />
          <button type="submit" className="btn btn-secondary btn-sm"><Icon name="search" size={14} />Open</button>
        </form>}>
        {pasteErr ? <p className="mb-3 text-sm text-bad">{pasteErr}</p> : null}
        <div className="mb-4 flex flex-wrap items-center gap-2 print:hidden" role="group" aria-label="Filter payments">
          {([["all", "All rails"], ["hsp", "HSP"], ["direct-hsk", "Direct HSK"]] as const).map(([k, l]) => <button key={k} type="button" className="chip" aria-pressed={rail === k} onClick={() => setRail(k)}>{l}</button>)}
          <button type="button" className="chip" aria-pressed={onlyDisputed} onClick={() => setOnlyDisputed(!onlyDisputed)}>⚑ Disputed only</button>
          <span className="ml-auto text-xs text-soft">{shownRows.length} of {rows.length} payments</span>
        </div>
        {phase === "ready" && !rows.length ? <Empty action={<a className="btn btn-primary btn-sm" href="#/mandate">Sign a mandate</a>}>No settled payments on {net.label} yet. The first one appears here the moment it is anchored.</Empty> : null}
        {rows.length && !shownRows.length ? <Empty>No payment matches these filters.</Empty> : null}
        <ul className="divide-rows overflow-hidden rounded-xl border border-rule" data-testid="rows">
          {shownRows.map((r) => <PaymentItem key={r.reservationKey} net={net} row={r} disputeTx={r.receiptHash ? ix?.anchors.get(r.receiptHash.toLowerCase())?.disputeTx : undefined} result={r.receiptHash ? verified.get(r.receiptHash.toLowerCase()) : undefined} open={focus === r.receiptHash?.toLowerCase()} onResult={(v) => r.receiptHash && setVerified((m) => new Map(m).set(r.receiptHash!.toLowerCase(), v))} />)}
        </ul>
      </Section>

      <Section id="reconciliation" title="Reconciliation" aside="Payer transfers vs reservations on HSK">
        <FindingList net={net} live={liveFindings} snapshot={snapFindings} />
      </Section>

      <Section id="refusals" title="Co-signer refusals" aside="Requests the co-signer refused — no signature exists">
        {(snap.refusals ?? []).length ? (
          <ul className="divide-rows" data-testid="refusals">
            {snap.refusals!.map((x) => (
              <li key={x.sessionId} className="grid gap-2 py-3 text-sm sm:grid-cols-[12rem_1fr]">
                <span><Badge tone="refused">{x.rule}</Badge></span>
                <span>
                  Session <span className="hash">{x.sessionId}</span> from <Hash value={x.from} /> · {x.reservation.exists ? `reservation exists (${x.reservation.status})` : "no reservation on HSK"} · signature: none
                  {x.detail ? <span className="block text-sm text-soft">{x.detail}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : <Empty>No refusal feed in this snapshot. The co-signer publishes it at /v1/refusals when it is reachable.</Empty>}
      </Section>

      <Section title="Attack panel" id="attacks" aside="What was tried, and what stopped it">
        <AttackPanel net={net} attacks={snap.attacks ?? []} />
      </Section>

      <Section title="Audit export" id="export" aside="Per-mandate statements, built here from chain data · JSON + CSV">
        {mandates.length ? <div className="grid gap-3" data-testid="statements">{mandates.map((m) => <StatementPanel key={m} net={net} {...(ix ? { ix } : {})} snap={snap} mandateId={m} verified={verified} />)}</div> : <Empty>No mandate with an anchored receipt yet.</Empty>}
      </Section>

      <More label="Data sources" className="mt-6">
        <ul className="list-disc space-y-1 pl-5 text-xs">
          <li>Rows are read from {net.label} through public RPCs and re-verified in this browser{networkPinned ? ", against contract addresses pinned into this page" : ""}.</li>
          <li>HSP status, attacks and co-signer refusals come from records our services publish; they are marked where they appear.</li>
          {snap.notes.length ? <li data-testid="snapshot-notes">Snapshot: {snap.notes.join("; ")}.</li> : snap.latest ? <li>Snapshot generation {snap.latest.generationId} accepted as a starting point; every row above was re-read from chain.</li> : null}
        </ul>
      </More>
    </div>
  );
}

function Counter({ label, value, detail, tone, testid }: { label: string; value: number; detail: string; tone?: "ok" | "bad"; testid: string }) {
  return <StatTile label={label} value={value} detail={detail} testid={testid} {...(tone ? { tone } : {})} />;
}

function PaymentItem({ net, row, result, open, onResult, disputeTx }: { net: LedgerNetwork; row: PaymentRow; result?: VerifyResult; open?: boolean; onResult: (v: VerifyResult) => void; disputeTx?: string | undefined }) {
  const [trail, setTrail] = useState<VerifyResult | undefined>();
  const [show, setShow] = useState(!!open);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const shown = trail ?? result;
  const run = async (tamper: boolean) => {
    setBusy(true);
    setShow(true);
    setError(undefined);
    try {
      const v = await verifyRow(net, row, { tamper });
      setTrail(v);
      if (!tamper) onResult(v);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const hskId = net.hsk.chainId;
  const time = row.time ? new Date(row.time * 1000) : undefined;
  return (
    <li className={`bg-white ${open ? "shadow-[inset_3px_0_0_#1f5fe6]" : ""}`} data-testid="row" data-receipt={row.receiptHash ?? ""} data-counts={row.countsAs}>
      <div className="grid items-center gap-x-5 gap-y-2 px-5 py-3.5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto]">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="num w-[6.5rem] shrink-0 whitespace-nowrap text-[1.05rem] font-bold">{usd(row.amount)} USDC</span>
          <Badge tone={row.countsAs === "hsp-live" ? "ok" : row.countsAs === "direct" ? "plain" : "warn"}>{row.label}</Badge>
          {row.verified ? <Badge tone="ok">verified here</Badge> : shown && !shown.ok ? <Badge tone="bad">failed step {shown.failedStep}</Badge> : <Badge tone="plain">not verified yet</Badge>}
          {row.acknowledged === false ? <Badge tone="warn">unacknowledged</Badge> : null}
          {row.disputed ? <Badge tone="warn" title="the buyer's agent key disputed this receipt on HSK"><span data-testid="disputed-badge">⚑ disputed</span></Badge> : null}
        </div>
        <div className="min-w-0 text-sm">
          <p className="truncate font-semibold">#{row.sellerAgentId}{row.sellerName ? ` · ${row.sellerName}` : ""}</p>
          <p className="truncate text-xs text-soft">{chainName(net, row.paymentChainId)}{row.paymentChainId !== hskId ? ` → ${chainName(net, hskId)}` : ""}{time ? ` · ${time.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}` : ""}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:justify-end">
          <button type="button" disabled={busy || !row.receiptHash} onClick={() => void run(false)} className="btn btn-primary btn-sm" data-testid="verify">{busy ? "Verifying…" : "Verify"}</button>
          {row.receiptHash ? <a href={`#/proof/card/${row.receiptHash}`} className="btn btn-secondary btn-sm" data-testid="card-link"><Icon name="receipt" size={14} />Card</a> : null}
          <button type="button" className="btn btn-ghost btn-sm" aria-expanded={show} onClick={() => setShow(!show)}>Details<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true" className={`transition-transform ${show ? "rotate-180" : ""}`}><path d="m6 9 6 6 6-6" /></svg></button>
        </div>
      </div>
      {/* always in the DOM (hidden until opened): the row's text — HSP request, tx links — stays searchable and testable */}
      <div className="border-t border-rule bg-paper/60 px-5 py-4" hidden={!show}>
          <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2 xl:grid-cols-3 [&_dt]:text-xs [&_dt]:text-soft">
            <div><dt>Mandate</dt><dd><Hash value={row.mandateId} /></dd></div>
            <div><dt>Signer</dt><dd>{row.signerLabel ?? row.signerMode}</dd></div>
            <div><dt>Payment on {chainName(net, row.paymentChainId)}</dt><dd><Tx net={net} chainId={row.paymentChainId} tx={row.paymentTxHash} /></dd></div>
            {row.rail === "hsp" ? (row.hsp ? <div><dt>HSP request</dt><dd className="break-all"><span className="hash">{row.hsp.paymentRequestId}</span> · {row.hsp.status ?? "?"}{row.hsp.mode === "mock" ? " (HSP mock)" : ""}</dd></div> : <div><dt>HSP</dt><dd>status snapshot not published</dd></div>) : <div><dt>Rail</dt><dd>direct HSK rail (not HSP)</dd></div>}
            <div><dt>Reserve · settle</dt><dd><Tx net={net} chainId={hskId} tx={row.reserveTx} /> · <Tx net={net} chainId={hskId} tx={row.settleTx} /></dd></div>
            <div><dt>Anchor{disputeTx ? " · dispute" : ""}</dt><dd><Tx net={net} chainId={hskId} tx={row.anchorTx} />{disputeTx ? <> · <Tx net={net} chainId={hskId} tx={disputeTx} /></> : null}</dd></div>
          </dl>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-soft">
            <button type="button" disabled={busy || !row.receiptHash} onClick={() => void run(true)} className="btn btn-secondary btn-sm" title="Changes the amount you are shown by 1 unit, then verifies — attack A4" data-testid="tamper">Verify a tampered copy</button>
            <span>Attack A4: one changed field must fail at step 1.</span>
          </div>
          {error ? <p className="mt-2 text-sm text-bad">{error}</p> : null}
          {shown ? <StepTrail v={shown} /> : null}
      </div>
    </li>
  );
}

export function StepTrail({ v }: { v: VerifyResult }) {
  return (
    <ol className="mt-4 rounded-xl border border-rule bg-paper px-4 py-2" data-testid="trail" data-ok={String(v.ok)} data-failed={v.failedStep ?? ""}>
      {v.steps.map((s) => (
        <li key={s.n} className="grid grid-cols-[2rem_1fr] gap-2 py-1" data-testid={`step-${s.n}`} data-status={s.status}>
          <span aria-label={s.status} className={`stamp grid h-6 w-6 place-items-center rounded-full text-sm font-bold ${s.status === "pass" ? "bg-ok-soft text-ok" : s.status === "fail" || s.status === "error" ? "bg-bad-soft text-bad" : "bg-neutral-soft text-soft"}`}>
            {s.status === "pass" ? "✓" : s.status === "fail" || s.status === "error" ? "✗" : s.status === "n/a" ? "–" : "·"}
          </span>
          <span className={`text-sm ${s.status === "fail" ? "font-semibold text-bad" : ""}`}>
            {s.n}. {s.name}
            <span className="block text-xs text-soft">{s.detail}{s.rpcHost ? ` — answered by ${s.rpcHost} at block ${s.block}` : ""}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function FindingList({ net, live, snapshot }: { net: LedgerNetwork; live: Finding[]; snapshot: Finding[] }) {
  const all = [...live.map((f) => ({ f, src: "found by this page" })), ...snapshot.map((f) => ({ f, src: "from the snapshot (re-check with Verify)" }))].filter(({ f }) => f.kind !== "OK");
  if (!all.length) return <Empty>Every payment from a watched payer matches a reservation. Nothing to reconcile.</Empty>;
  return (
    <ul className="divide-rows" data-testid="findings">
      {all.map(({ f, src }, i) => (
        <li key={i} className="grid gap-2 py-3 text-sm sm:grid-cols-[12rem_1fr]" data-kind={f.kind}>
          <span><Badge tone={f.kind === "PENDING_SETTLE" ? "warn" : "bad"}>{f.kind.replace("_", " ")}</Badge></span>
          <span>
            {f.kind === "VIOLATION" ? <>Payment <Hash value={f.txHash} /> from <Hash value={f.payer} /> has no reservation on HSK.</> : f.kind === "PENDING_SETTLE" ? <>Payment <Hash value={f.txHash} /> landed; its reservation <Hash value={f.reservationKey} /> is waiting for settle.</> : <span className="break-words">{f.message}</span>}
            <span className="block text-xs text-soft">{src} · {f.evidence.map((e, j) => <span key={j}>{j ? ", " : ""}{e.what} <Tx net={net} chainId={e.chainId} tx={e.tx} /></span>)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
