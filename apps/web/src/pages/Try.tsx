/**
 * #/try — the judge sandbox (P0-13, DEMO §4, T21). No wallet: pick one of 3 fixed tasks, optionally edit the input,
 * solve the captcha (Cloudflare Turnstile, verified SERVER-side), press Hire → a live timeline (reserve → co-sign →
 * payment → settle → delivery → anchor), each step with an explorer link → the Accountability Card (re-verified in this
 * browser) and the /proof row. Everything mock-backed says "HSP mock". Without a backend (VITE_SANDBOX_API_URL unset) the
 * page says so and replays the latest recorded run from the static snapshot.
 */
import { useEffect, useRef, useState } from "react";
import type { LedgerNetwork } from "@chainpe/ledger";
import { txUrl } from "../lib/net";
import { Badge, Banner, CtaArrow, Hash, Icon, PageHeader, Section } from "../components/ui";
import { CardPage } from "./CardPage";

export const SANDBOX_API = (import.meta.env.VITE_SANDBOX_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";
const H32 = /^0x[0-9a-f]{64}$/;

interface Task { id: string; title: string; description: string; inputLabel: string; defaultInput: string; priceUsd: string | null }
interface Status { network: string; paused: boolean; label: string; signer: string; note: string; budget: { remaining: string; budget: string; spent: string; reserved: string } | null; limits: { globalHourLeft: number; globalDayLeft: number; inFlight: number; maxInFlight: number }; captcha: { siteKey: string; testKeys: boolean } }
interface Step { id: number; at: string; kind: "state" | "stage"; name: string; txs?: Record<string, string>; chainIds?: Record<string, number>; receiptHash?: string; note?: string }
interface Run { checkoutHash: string; taskId?: string; label: string; signer: string; startedAt?: string; events: Step[]; outcome?: string; receiptHash?: string; seconds?: number }

const usd = (raw: string) => (Number(raw) / 1e6).toFixed(2);

/** The fixed timeline: which run events complete each step, and which tx it links. */
const TIMELINE: { key: string; title: string; done: (s: Step) => boolean; tx?: string; chain: "hsk" | "pay" }[] = [
  { key: "quote", title: "Seller quotes (signed checkout, checked against ERC-8004)", done: (s) => s.name === "quoted", chain: "hsk" },
  { key: "reserve", title: "Reserve against the sandbox mandate (HSK)", done: (s) => s.name === "RESERVED", tx: "reserveTx", chain: "hsk" },
  { key: "cosign", title: "Co-sign (MPC 2-of-2, only for the reservation)", done: (s) => s.name === "SIGNED", chain: "hsk" },
  { key: "pay", title: "Payment on the payment chain", done: (s) => s.name === "SUBMITTED" || s.name === "SAFE", tx: "paymentTx", chain: "pay" },
  { key: "settle", title: "Settle the reservation (HSK)", done: (s) => s.name === "SETTLED", tx: "settleTx", chain: "hsk" },
  { key: "deliver", title: "Seller delivers (signed deliveryHash)", done: (s) => s.name === "delivered", chain: "hsk" },
  { key: "anchor", title: "Receipt anchored (HSK)", done: (s) => s.name === "anchored", tx: "anchorTx", chain: "hsk" },
];

function loadTurnstile(): Promise<{ render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id: string) => void }> {
  const w = window as unknown as { turnstile?: never };
  if (w.turnstile) return Promise.resolve(w.turnstile);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; // must be loaded from this exact URL
    s.async = true;
    s.onload = () => resolve((window as unknown as { turnstile: never }).turnstile);
    s.onerror = () => reject(new Error("could not load the captcha (challenges.cloudflare.com)"));
    document.head.appendChild(s);
  });
}

export function Timeline({ net, run }: { net: LedgerNetwork; run: Run }) {
  // ADR-019 a-L4: the signing step says what actually signs (only mpc is a co-signer)
  const signTitle = run.signer.startsWith("mpc") ? "Co-sign (MPC 2-of-2, only for the reservation)" : `Sign (${run.signer} — single signer, detection only)`;
  const all = new Map<string, string>();
  for (const e of run.events) for (const [k, v] of Object.entries(e.txs ?? {})) if (H32.test(v)) all.set(k, v);
  const payChain = net.paymentChains[0]?.chainId ?? 0;
  const failed = run.events.find((e) => e.name === "failed" || e.name === "refused");
  return (
    <ol className="relative mt-2" data-testid="try-timeline" aria-live="polite">
      {TIMELINE.map((t) => {
        const ev = run.events.find(t.done);
        const tx = t.tx ? all.get(t.tx) : undefined;
        const link = tx ? txUrl(net, t.chain === "hsk" ? net.hsk.chainId : payChain, tx) : null;
        return (
          <li key={t.key} data-testid={`try-step-${t.key}`} data-done={ev ? "yes" : "no"} className="group relative grid grid-cols-[2rem_1fr] gap-3 pb-4 last:pb-0">
            <span aria-hidden="true" className="absolute bottom-0 left-[0.95rem] top-8 w-px bg-rule group-last:hidden" />
            <span aria-hidden="true" className={`relative z-10 grid h-8 w-8 place-items-center rounded-full border text-sm font-bold ${ev ? "border-ok bg-ok-soft text-ok" : "border-rule-strong bg-white text-soft"}`}>{ev ? "✓" : TIMELINE.indexOf(t) + 1}</span>
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pt-1">
              <span className={`font-semibold ${ev ? "text-ink" : "text-soft"}`}>{t.key === "cosign" ? signTitle : t.title}{t.key === "pay" ? ` — ${run.label}` : ""}</span>
              {ev ? <span className="num text-xs text-soft">{new Date(ev.at).toLocaleTimeString()}</span> : null}
              {tx ? (link ? <a href={link} target="_blank" rel="noreferrer noopener" className="hash">{tx.slice(0, 10)}…{tx.slice(-6)} ↗</a> : <Hash value={tx} />) : null}
            </span>
          </li>
        );
      })}
      {failed ? <li className="mt-3 rounded-xl border border-[#e7b4b4] bg-bad-soft px-4 py-3 text-bad" data-testid="try-failed">Stopped: {failed.note ?? failed.name}. Nothing beyond the reservation was paid; a released reservation returns to the sandbox budget.</li> : null}
    </ol>
  );
}

export function TryPage({ net }: { net: LedgerNetwork }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [status, setStatus] = useState<Status>();
  const [err, setErr] = useState<string>();
  const [taskId, setTaskId] = useState("translate");
  const [input, setInput] = useState("");
  const [token, setToken] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState<Run>();
  const [recorded, setRecorded] = useState<Run>();
  const [recordedChecked, setRecordedChecked] = useState(false);
  const [refusal, setRefusal] = useState<{ code: string; detail?: string; retryAfterS?: number }>();
  const widget = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | undefined>(undefined);
  const t0 = useRef(0);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    void fetch(`./data/${net.name}/sandbox-recorded.json`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : undefined)).then((j) => j && setRecorded(j as Run)).catch(() => undefined).finally(() => setRecordedChecked(true));
    if (!SANDBOX_API) return;
    const load = () => Promise.all([fetch(`${SANDBOX_API}/v1/sandbox/status`).then((r) => r.json()), fetch(`${SANDBOX_API}/v1/sandbox/tasks`).then((r) => r.json())])
      .then(([s, t]) => {
        setStatus(s as Status);
        setTasks((t as { tasks: Task[] }).tasks);
      })
      .catch(() => setErr("The sandbox backend is not reachable right now. The recorded run below shows the same flow."));
    void load();
    const i = setInterval(() => void load(), 20_000);
    return () => clearInterval(i);
  }, [net.name]);

  useEffect(() => {
    const t = tasks.find((x) => x.id === taskId);
    if (t) setInput(t.defaultInput);
  }, [taskId, tasks]);

  useEffect(() => {
    if (!status?.captcha.siteKey || !widget.current || widgetId.current) return;
    loadTurnstile().then((ts) => {
      if (!widget.current || widgetId.current) return;
      widgetId.current = ts.render(widget.current, { sitekey: status.captcha.siteKey, theme: "auto", callback: (tok: string) => setToken(tok), "expired-callback": () => setToken(undefined), "error-callback": () => setToken(undefined) });
    }).catch((e: Error) => setErr(e.message));
  }, [status?.captcha.siteKey]);

  useEffect(() => {
    if (!busy) return;
    const i = setInterval(() => setElapsed(Math.round((Date.now() - t0.current) / 1000)), 500);
    return () => clearInterval(i);
  }, [busy]);

  async function hire() {
    setRefusal(undefined);
    setRun(undefined);
    setBusy(true);
    t0.current = Date.now();
    setElapsed(0);
    try {
      const r = await fetch(`${SANDBOX_API}/v1/sandbox/hire`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ taskId, input, captchaToken: token }) });
      const j = (await r.json()) as { checkoutHash?: string; label?: string; signer?: string; error?: string; detail?: string; retryAfterS?: number };
      if (r.status !== 202 || !j.checkoutHash || !H32.test(j.checkoutHash)) {
        setRefusal({ code: j.error ?? `http_${r.status}`, ...(j.detail ? { detail: j.detail } : {}), ...(j.retryAfterS ? { retryAfterS: j.retryAfterS } : {}) });
        setBusy(false);
        return;
      }
      const h = j.checkoutHash;
      const cur: Run = { checkoutHash: h, label: j.label ?? "HSP mock", signer: j.signer ?? "mpc", events: [] };
      setRun({ ...cur });
      const es = new EventSource(`${SANDBOX_API}/v1/sandbox/runs/${h}/events`);
      es.addEventListener("step", (m) => {
        cur.events = [...cur.events, JSON.parse((m as MessageEvent).data as string) as Step];
        setRun({ ...cur });
      });
      es.addEventListener("end", (m) => {
        const e = JSON.parse((m as MessageEvent).data as string) as { outcome?: string; receiptHash?: string; seconds?: number };
        Object.assign(cur, e);
        setRun({ ...cur });
        setBusy(false);
        es.close();
      });
      es.onerror = () => {
        if (es.readyState === EventSource.CLOSED) setBusy(false);
      };
    } catch {
      setRefusal({ code: "unreachable", detail: "The sandbox backend did not answer." });
      setBusy(false);
    } finally {
      if (widgetId.current) (window as unknown as { turnstile?: { reset: (id: string) => void } }).turnstile?.reset(widgetId.current);
      setToken(undefined);
    }
  }

  const left = status?.budget ? usd(status.budget.remaining) : "?";
  const paused = status?.paused;
  const rateLimited = refusal?.code.startsWith("rate_limited") || refusal?.code === "busy";
  return (
    <div>
      <PageHeader eyebrow={SANDBOX_API || recorded ? <span className="badge badge-brand">Live sandbox · no wallet · about 20 s</span> : undefined} title="Watch an agent hire an agent, live." description="Hire a real seller agent with a sandbox budget. Every step lands on chain and ends in a receipt you can verify.">
        {status || recorded ? <p className="mt-4 flex flex-wrap gap-2">
          <Badge tone="warn">{status?.label ?? recorded?.label ?? "HSP mock"}</Badge>
          <Badge tone="plain">signer: {status?.signer ?? "mpc"} {(status?.signer ?? "mpc").startsWith("mpc") ? "(Prevention mode)" : "(detection only)"}</Badge>
          <Badge tone="plain">{net.label}</Badge>
          {status?.captcha.testKeys ? <Badge tone="warn">Turnstile test keys</Badge> : null}
        </p> : null}
        {status?.note ? <p className="mt-2 max-w-[80ch] text-sm text-soft" data-testid="try-note">{status.note}</p> : null}
      </PageHeader>
      {SANDBOX_API || recorded ? <ol className="mb-6 flex flex-wrap items-center gap-2 text-sm font-semibold" aria-label="Steps">
        {[["1", "Pick a task", !run], ["2", "Live timeline", !!run && !run.receiptHash], ["3", "Verified receipt", !!run?.receiptHash]].map(([n, l, on], i) => (
          <li key={String(n)} className="flex items-center gap-2">
            {i ? <span aria-hidden="true" className="h-px w-6 bg-rule-strong" /> : null}
            <span className={`flex items-center gap-2 rounded-full px-3 py-1 ${on ? "bg-brand-soft text-brand" : "text-soft"}`}><span className={`grid h-5 w-5 place-items-center rounded-full text-xs ${on ? "bg-brand text-white" : "bg-neutral-soft"}`}>{n}</span>{l}</span>
          </li>
        ))}
      </ol> : null}

      {!SANDBOX_API ? (
        <div className="mb-6"><Banner tone="info" testid="try-no-backend">{!recordedChecked || recorded ? "The live sandbox needs its backend, and this build has none configured. Below is the latest recorded run: the same flow, with the same on-chain evidence." : <>The live sandbox is not running for {net.label} yet. Until it is, sign a mandate and hire through the SDK or MCP — every payment appears on <a href="#/proof">Proof</a> the moment it lands.</>}</Banner></div>
      ) : null}
      {!SANDBOX_API && recordedChecked && !recorded ? (
        <div className="grid gap-3 sm:grid-cols-3">
          {([["key", "Sign a mandate", "Set the budget your agent may spend.", "#/mandate"], ["code", "Hire from your agent", "MCP, SDK or A2A — copy-paste setup.", "#/developers"], ["shield", "Watch it on Proof", "Every receipt re-verified in your browser.", "#/proof"]] as const).map(([icon, t, d, h], i) => (
            <a key={h} href={h} className="panel group flex flex-col gap-2 p-5 text-ink no-underline! transition-colors hover:border-brand">
              <span className="flex items-center gap-2 text-xs font-bold text-soft"><span className="grid h-6 w-6 place-items-center rounded-full bg-brand text-white">{i + 1}</span>Step {i + 1}</span>
              <span className="flex items-center gap-2 font-bold"><Icon name={icon} />{t}</span>
              <span className="text-sm text-soft">{d}</span>
            </a>
          ))}
        </div>
      ) : null}
      {err ? <div className="mb-6"><Banner tone="warn">{err}</Banner></div> : null}

      {SANDBOX_API && status ? (
        <Section title="1 · Pick a task" id="try-form">
          {paused ? <div className="mb-4"><Banner tone="warn" testid="try-paused"><strong>The sandbox is paused by the operator.</strong> The recorded run below shows the flow.</Banner></div> : null}
          <p className="rounded-lg bg-paper px-3 py-2 text-sm" data-testid="try-budget">Sandbox budget left: <strong>{left}</strong> of {status.budget ? usd(status.budget.budget) : "?"} test-USDC (enforced on chain by the sandbox mandate) · hires left this hour: {status.limits.globalHourLeft}</p>
          <fieldset className="mt-4 grid gap-3 sm:grid-cols-3" disabled={busy || paused}>
            <legend className="sr-only">Task</legend>
            {tasks.map((t) => (
              <label key={t.id} className={`cursor-pointer rounded-xl border p-4 transition-colors ${taskId === t.id ? "border-brand bg-brand-soft shadow-[0_0_0_3px_rgba(31,95,230,.12)]" : "border-rule-strong bg-white hover:border-brand"}`}>
                <input type="radio" name="task" value={t.id} checked={taskId === t.id} onChange={() => setTaskId(t.id)} className="mr-2 accent-[#1f5fe6]" data-testid={`try-task-${t.id}`} />
                <span className="font-bold">{t.title}</span>
                <span className="mt-1 block text-sm text-soft">{t.description}</span>
                <span className="num mt-2 block text-sm font-semibold">{t.priceUsd ? `${t.priceUsd} USD` : ""}</span>
              </label>
            ))}
          </fieldset>
          <label className="field-label mt-5" htmlFor="try-input">{tasks.find((t) => t.id === taskId)?.inputLabel ?? "Input"}</label>
          <input id="try-input" data-testid="try-input" className="input mt-1.5 max-w-[60ch]" maxLength={200} value={input} onChange={(e) => setInput(e.target.value)} disabled={busy || paused} />
          <div className="mt-4" ref={widget} data-testid="try-captcha" />
          <button type="button" data-testid="try-hire" onClick={() => void hire()} disabled={busy || paused || !token} className="btn btn-cta btn-lg mt-4">
            <CtaArrow />{busy ? `Paying… ${elapsed} s` : "Hire"}
          </button>
          {!token && !busy && !paused ? <p className="mt-1 text-sm text-soft">Solve the captcha to enable Hire.</p> : null}
          {refusal ? (
            <p className={`mt-3 rounded-xl border px-4 py-3 ${rateLimited ? "border-[#ecd28f] bg-warn-soft text-warn" : "border-[#e7b4b4] bg-bad-soft text-bad"}`} data-testid={rateLimited ? "try-rate-limited" : "try-refused"}>
              {rateLimited ? `Rate-limited: too many sandbox hires right now. Try again in ${refusal.retryAfterS ?? 60} s.` : refusal.code === "budget_exhausted" ? "The sandbox budget is used up (the on-chain mandate refuses more). The recorded run below shows the flow." : refusal.code === "sandbox_paused" ? "The sandbox is paused." : `Refused: ${refusal.detail ?? refusal.code}`}
            </p>
          ) : null}
        </Section>
      ) : null}

      {run ? (
        <Section title="2 · Live timeline" id="try-live">
          <p className="mb-4 text-sm text-soft">checkout <Hash value={run.checkoutHash} /> · {run.label} · signer {run.signer}</p>
          <Timeline net={net} run={run} />
          {run.outcome === "delivered" && run.receiptHash ? (
            <div className="mt-6 border-t border-rule pt-6" data-testid="try-done">
              <div className="mb-5 flex flex-wrap items-center gap-3"><span className="badge badge-ok">Done in {run.seconds ?? elapsed} s</span><a className="btn btn-primary btn-sm" href={`#/proof/${run.receiptHash}`}>See this payment on /proof</a><a className="btn btn-secondary btn-sm" href={`#/proof/card/${run.receiptHash}`}>Open the Card</a></div>
              <CardPage net={net} receiptHash={run.receiptHash} />
            </div>
          ) : null}
        </Section>
      ) : null}

      {recorded && !run ? (
        <Section title={SANDBOX_API ? "Recorded run" : "Recorded run (no live backend)"} id="try-recorded">
          <p className="mb-4 text-sm text-soft" data-testid="try-recorded">Recorded {recorded.startedAt ? new Date(recorded.startedAt).toUTCString() : ""} · {recorded.label} · signer {recorded.signer}{recorded.seconds ? ` · ${recorded.seconds} s end to end` : ""}</p>
          <Timeline net={net} run={recorded} />
          {recorded.receiptHash && H32.test(recorded.receiptHash) ? <p className="mt-5 flex flex-wrap gap-2"><a className="btn btn-primary btn-sm" href={`#/proof/card/${recorded.receiptHash}`}><Icon name="receipt" size={15} />Open its Card</a><a className="btn btn-secondary btn-sm" href={`#/proof/${recorded.receiptHash}`}>its /proof row</a></p> : null}
        </Section>
      ) : null}
    </div>
  );
}
