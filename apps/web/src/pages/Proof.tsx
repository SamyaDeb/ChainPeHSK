/**
 * /proof (DEMO-AND-SUBMISSION §4). Works as a static build with no VPS: HSK is re-indexed from public RPCs, every row is
 * re-verified in this browser (5 steps), the rogue alarm runs here. Snapshot JSON only pre-fills (and is ignored on any
 * mismatch). Counters count only rows verified in this session; mock / rehearsal rows never count as HSP payments.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AlarmWatcher, countersOf, type AlarmEvent, type Finding, type HskIndex, type LedgerNetwork, type PaymentRow, type VerifyResult } from "@chainpe/ledger";
import { chainName, networkPinned, SHOW_MOCK, usd } from "../lib/net";
import { indexFromChain, loadSnapshot, rowsFrom, verifyRow, type SnapshotData } from "../lib/data";
import { Badge, Empty, Hash, Section, Tx } from "../components/ui";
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

  return (
    <div>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[2.2rem] font-extrabold leading-tight tracking-tight">Proof of every agent payment</h1>
          <p className="mt-1 max-w-[62ch] text-soft">Each row below is read from {net.label} and re-verified in your browser from public RPCs{networkPinned ? ", against contract addresses pinned into this page" : ""}. HSP status, attacks and refusals come from records our services publish, and are marked where they do.</p>
        </div>
        <div className="flex flex-wrap gap-2" data-testid="mode-badges">
          <Badge tone="plain">{net.label}</Badge>
          {net.name === "rehearsal" ? <Badge tone="warn">local rehearsal</Badge> : null}
          {mockMode ? <Badge tone="warn" title="HSP calls went to the ChainPe HSP mock, not the real HSP server">HSP mock</Badge> : <Badge tone="ok">HSP live</Badge>}
        </div>
      </header>

      {violations.length ? (
        <div role="alert" data-testid="rogue-banner" className="mt-6 flex items-start gap-4 border-2 border-bad bg-sheet px-5 py-4">
          <span aria-hidden className="stamp text-[2rem] leading-none text-bad">⚠</span>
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
      {liveFindings.some((f) => f.kind === "PENDING_SETTLE") ? <p className="mt-3 text-warn" data-testid="pending-settle">A payment landed and is waiting for its settle on HSK (normal for a few seconds).</p> : null}

      <dl className="mt-8 grid grid-cols-2 gap-x-6 gap-y-4 border-y border-rule py-5 sm:grid-cols-3 lg:grid-cols-6" data-testid="counters">
        <Counter label="HSP payments" value={counters.hspPayments} detail={Object.entries(counters.hspPaymentsByNetwork).map(([k, v]) => `${k}: ${v}`).join(", ") || "live and verified only"} testid="c-hsp" />
        <Counter label="Direct HSK payments" value={counters.directHsk} detail="direct HSK rail (not HSP)" testid="c-direct" />
        <Counter label="Outside sellers" value={counters.outsideSellers} detail={`via the open registry, bound, not ours${counters.selfTestSellers ? ` · ${counters.selfTestSellers} self-test (not counted)` : ""} · identity not vetted`} testid="c-outside" />
        <Counter label="Attacks refused" value={counters.attacksRefused} detail="of A1–A5 + rogue (recorded by our test runs)" testid="c-attacks" />
        <Counter label="Co-signer refusals" value={counters.cosignerRefusals} detail="no signature produced (co-signer feed)" testid="c-refusals" />
        <Counter label="Violations" value={counters.violations} detail={`${liveFindings.filter((f) => f.kind === "VIOLATION").length} seen by this page`} tone={counters.violations ? "bad" : "ok"} testid="c-violations" />
      </dl>
      {SHOW_MOCK ? <p className="mt-2 text-sm text-soft" data-testid="c-mock">Mock rehearsal payments (not counted above): {counters.mockRehearsal}</p> : null}

      {phase === "loading" ? <p className="mt-8 text-soft" data-testid="loading">Verifying from chain… reading {net.label} through {net.hsk.rpcs.length === 1 ? "its single public RPC" : `${net.hsk.rpcs.length} public RPCs`}.</p> : null}
      {phase === "error" ? <p className="mt-8 border-2 border-bad px-4 py-3 text-bad" data-testid="rpc-error">Could not read {net.label}: {err}. Rows are not verified and not counted. Try again in a moment.</p> : null}

      <Section title="Payments" aside={rpcHost ? <>Indexed via {rpcHost}{net.hsk.rpcs.length === 1 ? " (single public RPC)" : ""}</> : null}>
        {phase === "ready" && !rows.length ? <Empty>No settled payments on {net.label} yet.</Empty> : null}
        <ul className="divide-y divide-rule border-y border-rule" data-testid="rows">
          {rows.map((r) => <PaymentItem key={r.reservationKey} net={net} row={r} disputeTx={r.receiptHash ? ix?.anchors.get(r.receiptHash.toLowerCase())?.disputeTx : undefined} result={r.receiptHash ? verified.get(r.receiptHash.toLowerCase()) : undefined} open={focus === r.receiptHash?.toLowerCase()} onResult={(v) => r.receiptHash && setVerified((m) => new Map(m).set(r.receiptHash!.toLowerCase(), v))} />)}
        </ul>
      </Section>

      <Section title="Reconciliation" aside="payer-wallet transfers vs reservations on HSK">
        <FindingList net={net} live={liveFindings} snapshot={snapFindings} />
      </Section>

      <Section title="Co-signer refusals" aside="the co-signer published these; no signature exists for any of them">
        {(snap.refusals ?? []).length ? (
          <ul className="divide-y divide-rule border-y border-rule" data-testid="refusals">
            {snap.refusals!.map((x) => (
              <li key={x.sessionId} className="grid gap-1 py-3 sm:grid-cols-[10rem_1fr]">
                <span className="font-semibold">{x.rule}</span>
                <span>
                  Session <span className="hash">{x.sessionId}</span> from <Hash value={x.from} /> · {x.reservation.exists ? `reservation exists (${x.reservation.status})` : "no reservation on HSK"} · signature: none
                  {x.detail ? <span className="block text-sm text-soft">{x.detail}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        ) : <Empty>No refusal feed in this snapshot. The co-signer publishes it at /v1/refusals when it is reachable.</Empty>}
      </Section>

      <Section title="Attack panel" id="attacks" aside="what the attacker tried, what stopped it, the evidence">
        <AttackPanel net={net} attacks={snap.attacks ?? []} />
      </Section>

      <Section title="Audit export" id="export" aside="per mandate · JSON + CSV · generated here from chain data · every row re-verifiable (npm run verify-export)">
        {mandates.length ? <div className="grid gap-3" data-testid="statements">{mandates.map((m) => <StatementPanel key={m} net={net} {...(ix ? { ix } : {})} snap={snap} mandateId={m} verified={verified} />)}</div> : <Empty>No mandate with an anchored receipt yet.</Empty>}
      </Section>

      {snap.notes.length ? <p className="mt-8 text-sm text-soft" data-testid="snapshot-notes">Snapshot: {snap.notes.join("; ")}.</p> : snap.latest ? <p className="mt-8 text-sm text-soft">Snapshot generation {snap.latest.generationId} accepted as a starting point; every row above was re-read from chain.</p> : null}
    </div>
  );
}

function Counter({ label, value, detail, tone, testid }: { label: string; value: number; detail: string; tone?: "ok" | "bad"; testid: string }) {
  return (
    <div>
      <dt className="text-sm text-soft">{label}</dt>
      <dd className={`text-[2rem] font-extrabold leading-tight ${tone === "bad" ? "text-bad" : ""}`} data-testid={testid}>{value}</dd>
      <dd className="text-xs text-soft">{detail}</dd>
    </div>
  );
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
  return (
    <li className="py-4" data-testid="row" data-receipt={row.receiptHash ?? ""} data-counts={row.countsAs}>
      <div className="grid gap-x-6 gap-y-2 md:grid-cols-[1.2fr_1fr_1fr]">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[1.25rem] font-bold">{usd(row.amount)} USDC</span>
            <Badge tone={row.countsAs === "hsp-live" ? "ok" : row.countsAs === "direct" ? "plain" : "warn"}>{row.label}</Badge>
            {row.verified ? <Badge tone="ok">verified here</Badge> : shown && !shown.ok ? <Badge tone="bad">failed step {shown.failedStep}</Badge> : <Badge tone="plain">not verified yet</Badge>}
            {row.acknowledged === false ? <Badge tone="warn">unacknowledged</Badge> : null}
            {row.disputed ? <Badge tone="warn" title="the buyer's agent key disputed this receipt on HSK"><span data-testid="disputed-badge">⚑ disputed</span></Badge> : null}
          </div>
          <p className="mt-1 text-sm">Seller agent #{row.sellerAgentId}{row.sellerName ? ` · ${row.sellerName}` : ""} · mandate <Hash value={row.mandateId} /> · signer {row.signerLabel ?? row.signerMode}</p>
          {row.time ? <p className="text-sm text-soft">{new Date(row.time * 1000).toLocaleString()}</p> : null}
        </div>
        <div className="text-sm">
          <p>Payment on {chainName(net, row.paymentChainId)}: <Tx net={net} chainId={row.paymentChainId} tx={row.paymentTxHash} /></p>
          {row.rail === "hsp" ? <p>HSP {row.hsp ? <>request <span className="hash">{row.hsp.paymentRequestId}</span>{row.hsp.flowId ? <> · flow <span className="hash">{row.hsp.flowId.slice(0, 14)}…</span></> : null} · status {row.hsp.status ?? "?"}{row.hsp.mode === "mock" ? " (HSP mock)" : ""}</> : "status snapshot not published"}</p> : <p>direct HSK rail (not HSP)</p>}
        </div>
        <div className="text-sm">
          <p>Reserve <Tx net={net} chainId={hskId} tx={row.reserveTx} /> · settle <Tx net={net} chainId={hskId} tx={row.settleTx} /></p>
          <p>Anchor <Tx net={net} chainId={hskId} tx={row.anchorTx} />{disputeTx ? <> · dispute <Tx net={net} chainId={hskId} tx={disputeTx} /></> : null}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={busy || !row.receiptHash} onClick={() => void run(false)} className="rounded-sm border-2 border-ink px-3 py-1 font-semibold disabled:opacity-50" data-testid="verify">Verify</button>
            <button type="button" disabled={busy || !row.receiptHash} onClick={() => void run(true)} className="rounded-sm border border-rule px-3 py-1 text-sm disabled:opacity-50" title="Changes the amount you are shown by 1 unit, then verifies — attack A4" data-testid="tamper">Verify a tampered copy</button>
            {row.receiptHash ? <a href={`#/proof/card/${row.receiptHash}`} className="rounded-sm border-2 border-ink px-3 py-1 font-semibold text-ink no-underline" data-testid="card-link">Card</a> : null}
          </div>
        </div>
      </div>
      {error ? <p className="mt-2 text-bad">{error}</p> : null}
      {show && shown ? <StepTrail v={shown} /> : null}
    </li>
  );
}

export function StepTrail({ v }: { v: VerifyResult }) {
  return (
    <ol className="mt-3 border-l-4 border-rule pl-4" data-testid="trail" data-ok={String(v.ok)} data-failed={v.failedStep ?? ""}>
      {v.steps.map((s) => (
        <li key={s.n} className="grid grid-cols-[2rem_1fr] gap-2 py-1" data-testid={`step-${s.n}`} data-status={s.status}>
          <span aria-label={s.status} className={`stamp text-[1.3rem] font-bold leading-6 ${s.status === "pass" ? "text-ok" : s.status === "fail" || s.status === "error" ? "text-bad" : "text-soft"}`}>
            {s.status === "pass" ? "✓" : s.status === "fail" || s.status === "error" ? "✗" : s.status === "n/a" ? "–" : "·"}
          </span>
          <span className={s.status === "fail" ? "font-semibold text-bad" : ""}>
            {s.n}. {s.name}
            <span className="block text-sm text-soft">{s.detail}{s.rpcHost ? ` — answered by ${s.rpcHost} at block ${s.block}` : ""}</span>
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
    <ul className="divide-y divide-rule border-y border-rule" data-testid="findings">
      {all.map(({ f, src }, i) => (
        <li key={i} className="grid gap-1 py-3 sm:grid-cols-[10rem_1fr]" data-kind={f.kind}>
          <span className={`font-bold ${f.kind === "PENDING_SETTLE" ? "text-warn" : "text-bad"}`}>{f.kind.replace("_", " ")}</span>
          <span>
            {f.kind === "VIOLATION" ? <>Payment <Hash value={f.txHash} /> from <Hash value={f.payer} /> has no reservation on HSK.</> : f.kind === "PENDING_SETTLE" ? <>Payment <Hash value={f.txHash} /> landed; its reservation <Hash value={f.reservationKey} /> is waiting for settle.</> : <span className="break-words">{f.message}</span>}
            <span className="block text-sm text-soft">{src} · {f.evidence.map((e, j) => <span key={j}>{j ? ", " : ""}{e.what} <Tx net={net} chainId={e.chainId} tx={e.tx} /></span>)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
