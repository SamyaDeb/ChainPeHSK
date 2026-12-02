import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import logoMark from "./logo-mark.png";
import type { AttackEvidence, LedgerNetwork } from "@chainpe/ledger";
import { useRoute, type Route } from "./lib/router";
import { chainName, loadNetwork, safeHttpsUrl, short } from "./lib/net";
import { loadSnapshot } from "./lib/data";
import { useRpcStatus } from "./lib/status";
import { Icon, Skeleton } from "./components/ui";
import { Landing } from "./pages/Landing";
import { Proof } from "./pages/Proof";
import { AttacksPage } from "./pages/Attacks";
import { Agents, AgentProfile } from "./pages/Agents";
import { CardPage } from "./pages/CardPage";
import { TryPage } from "./pages/Try";

// wallet code and the static developer page load only when opened: /try and the Card stay lean (PLAN §3.6)
const Mandate = lazy(() => import("./pages/Mandate").then((m) => ({ default: m.Mandate })));
const Developers = lazy(() => import("./pages/Developers").then((m) => ({ default: m.Developers })));

const LANDING = safeHttpsUrl(import.meta.env.VITE_LANDING_URL as string | undefined);

class Boundary extends Component<{ children: ReactNode }, { err?: string }> {
  state: { err?: string } = {};
  static getDerivedStateFromError(e: Error) {
    return { err: e.message };
  }
  render() {
    return this.state.err ? <p className="rounded-xl border border-[#e7b4b4] bg-bad-soft p-4 text-bad">This page failed to render: {this.state.err}. Reload to try again.</p> : this.props.children;
  }
}

/** Sidebar: 6 items in 3 groups (PLAN §3.2). `match` decides the active item for sub-pages. */
const NAV: { group: string; items: { href: string; label: string; icon: string; match: Route["page"][] }[] }[] = [
  { group: "Explore", items: [
    { href: "#/", label: "Overview", icon: "home", match: ["landing"] },
    { href: "#/try", label: "Try it", icon: "play", match: ["try"] },
    { href: "#/proof", label: "Proof", icon: "shield", match: ["proof", "card", "attacks"] },
    { href: "#/agents", label: "Agents", icon: "users", match: ["agents", "agent"] },
  ] },
  { group: "Console", items: [{ href: "#/mandate", label: "Mandates", icon: "key", match: ["mandate"] }] },
  { group: "Build", items: [{ href: "#/developers", label: "Developers", icon: "code", match: ["developers"] }, { href: "/docs", label: "Docs", icon: "link", match: [] }] },
];

function crumbs(r: Route): string[] {
  switch (r.page) {
    case "landing": return ["Overview"];
    case "try": return ["Try it"];
    case "proof": return r.arg ? ["Proof", `Payment ${short(r.arg)}`] : ["Proof"];
    case "card": return ["Proof", `Receipt ${short(r.arg)}`];
    case "attacks": return ["Proof", "Attacks"];
    case "agents": return ["Agents"];
    case "agent": return ["Agents", `#${r.arg}`];
    case "mandate": return r.arg ? ["Mandates", short(r.arg)] : ["Mandates"];
    case "developers": return ["Developers"];
    default: return ["Not found"];
  }
}

function Logo() {
  return (
    <a href="#/" className="flex items-center gap-2.5 text-[1.15rem] font-bold tracking-tight text-ink no-underline!">
      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#05070C] shadow-[0_4px_10px_-4px_rgba(5,7,12,.5)]"><img src={logoMark} alt="" width="24" height="24" className="h-6 w-6" /></span>
      ChainPe
    </a>
  );
}

function NetworkPill({ net, generation }: { net?: LedgerNetwork; generation?: string }) {
  const rpc = useRpcStatus();
  if (!net) return null;
  const name = net.name === "rehearsal" ? "HSK local rehearsal" : `${chainName(net, net.hsk.chainId)} ${net.hsk.chainId}`;
  return (
    <details className="relative">
      <summary className="flex h-9 cursor-pointer list-none items-center gap-2 rounded-full border border-rule-strong bg-white px-3 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden" aria-label={`Network: ${name}${rpc.state === "down" ? ", unverified" : ""}`}>
        <span className={`live-dot ${rpc.state === "down" ? "off" : "on"}`} aria-hidden="true" />
        <span className="hidden sm:inline">{name}</span>
        {rpc.state === "down" ? <span className="text-warn">UNVERIFIED</span> : null}
      </summary>
      <div className="absolute right-0 z-30 mt-2 w-72 rounded-xl border border-rule bg-white p-4 text-sm shadow-[0_16px_40px_-16px_rgba(16,27,61,.25)]">
        <p className="font-semibold">{net.label}</p>
        <p className="mt-1 text-soft">This build is pinned to one network. Every row is re-read from public RPCs in your browser.</p>
        <dl className="mt-3 grid grid-cols-[6rem_1fr] gap-y-1">
          <dt className="text-soft">Chain id</dt><dd className="num">{net.hsk.chainId}</dd>
          <dt className="text-soft">Last read</dt><dd>{rpc.state === "ok" ? `OK via ${rpc.host}` : rpc.state === "down" ? "no public RPC answered" : "not yet"}</dd>
          {generation ? <><dt className="text-soft">Snapshot</dt><dd className="hash">{generation}</dd></> : null}
        </dl>
      </div>
    </details>
  );
}

export function App() {
  const route = useRoute();
  const [net, setNet] = useState<LedgerNetwork>();
  const [err, setErr] = useState<string>();
  const [attacks, setAttacks] = useState<AttackEvidence[]>([]);
  const [generation, setGeneration] = useState<string>();
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    loadNetwork().then(setNet).catch((e: Error) => setErr(e.message));
    void loadSnapshot().then((s) => {
      setAttacks(s.attacks ?? []);
      setGeneration(s.latest?.generationId);
    });
  }, []);
  useEffect(() => setDrawer(false), [route.page, route.arg]);
  useEffect(() => {
    const c = crumbs(route);
    document.title = `${c.at(-1)} · ChainPe`;
  }, [route]);

  // focus mode (PLAN §3.4): the deep links judges and strangers land on render without the sidebar
  const focus = route.page === "try" || route.page === "card";
  const c = crumbs(route);

  const page = err ? <p className="rounded-xl border border-[#e7b4b4] bg-bad-soft p-4 text-bad">{err}</p> : !net ? <div className="space-y-4"><p className="text-soft">Loading the network configuration…</p><Skeleton rows={4} /></div> : (
    // keyed by page: a lazy page's loading must not keep the previous page mounted (hidden) behind the fallback
    <Boundary key={route.page}>
      <Suspense fallback={<Skeleton rows={4} />}>
        {route.page === "landing" ? <Landing net={net} /> : null}
        {route.page === "try" ? <TryPage net={net} /> : null}
        {route.page === "proof" ? <Proof net={net} {...(route.arg ? { focus: route.arg } : {})} /> : null}
        {route.page === "attacks" ? <AttacksPage net={net} attacks={attacks} /> : null}
        {route.page === "card" ? <CardPage net={net} receiptHash={route.arg!} /> : null}
        {route.page === "mandate" ? <Mandate net={net} {...(route.arg ? { mandateId: route.arg } : {})} /> : null}
        {route.page === "agents" ? <Agents net={net} /> : null}
        {route.page === "agent" ? <AgentProfile net={net} agentId={route.arg!} /> : null}
        {route.page === "developers" ? <Developers net={net} /> : null}
        {route.page === "notfound" ? (
          <div data-testid="notfound" className="panel mx-auto mt-10 max-w-xl p-8 text-center">
            <h1 className="text-[1.6rem] font-bold">Not found</h1>
            <p className="mt-2 text-soft">{route.arg === "bad receipt hash" ? "That is not a receipt hash (0x followed by 64 hex characters)." : route.arg === "bad agent id" ? "That is not an agent id (digits only)." : route.arg === "bad mandate id" ? "That is not a mandate id (0x followed by 64 hex characters)." : "This page does not exist."} <a href="#/proof">Go to the proof</a>.</p>
          </div>
        ) : null}
      </Suspense>
    </Boundary>
  );

  if (focus) {
    return (
      <div className="min-h-screen">
        <header data-shell className="sticky top-0 z-20 border-b border-rule bg-white/90 backdrop-blur">
          <div className="mx-auto flex h-16 max-w-[1100px] items-center justify-between gap-3 px-4 sm:px-6">
            <Logo />
            <div className="flex items-center gap-2">
              <NetworkPill net={net} generation={generation} />
              <a href="#/proof" className="btn btn-secondary btn-sm"><Icon name="shield" size={15} />All proof</a>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-[1100px] px-4 py-8 sm:px-6">{page}</main>
      </div>
    );
  }

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[248px_1fr]">
      {drawer ? <button type="button" aria-label="Close menu" className="fixed inset-0 z-30 bg-[#101b3d]/30 lg:hidden" onClick={() => setDrawer(false)} /> : null}
      <aside className={`fixed inset-y-0 left-0 z-40 flex w-[248px] flex-col border-r border-rule bg-white px-4 pb-4 pt-5 transition-transform duration-150 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${drawer ? "translate-x-0" : "-translate-x-full max-lg:invisible"}`}>
        <div className="flex items-center justify-between px-1"><Logo /><button type="button" className="btn btn-ghost btn-sm lg:hidden" aria-label="Close menu" onClick={() => setDrawer(false)}><Icon name="close" /></button></div>
        <nav aria-label="Main" className="mt-4 flex-1 overflow-y-auto">
          {NAV.map((g) => (
            <div key={g.group}>
              <p className="nav-group">{g.group}</p>
              <ul className="space-y-0.5">
                {g.items.map((i) => (
                  <li key={i.href}><a href={i.href} className="nav-item" aria-current={i.match.includes(route.page) ? "page" : undefined}><Icon name={i.icon} />{i.label}</a></li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="space-y-2 border-t border-rule px-1 pt-3 text-xs text-soft">
          {LANDING ? <a href={LANDING} className="flex items-center gap-1.5 font-semibold text-soft"><Icon name="arrowLeft" size={13} />ChainPe home</a> : null}
          {generation ? <p>Snapshot <span className="hash">{generation}</span></p> : null}
          <a href="#/try" className="btn btn-cta mt-1 w-full"><span className="cta-dot" aria-hidden="true"><Icon name="play" size={13} /></span>Try it live</a>
        </div>
      </aside>

      <div className="min-w-0">
        <header data-shell className="sticky top-0 z-20 border-b border-rule bg-white/90 backdrop-blur">
          <div className="flex h-16 items-center justify-between gap-3 px-4 sm:px-8">
            <div className="flex min-w-0 items-center gap-2">
              <button type="button" className="btn btn-ghost btn-sm lg:hidden" aria-label="Open menu" aria-expanded={drawer} onClick={() => setDrawer(true)}><Icon name="menu" size={18} /></button>
              <ol className="flex min-w-0 items-center gap-1.5 text-sm" aria-label="Breadcrumb">
                {c.map((x, i) => (
                  <li key={i} className={`flex min-w-0 items-center gap-1.5 ${i === c.length - 1 ? "truncate font-semibold text-ink" : "text-soft"}`}>
                    {i ? <span aria-hidden="true" className="text-rule-strong">/</span> : null}
                    {i === 0 && c.length > 1 ? <a href={NAV.flatMap((g) => g.items).find((n) => n.label === x)?.href ?? "#/"} className="text-soft">{x}</a> : x}
                  </li>
                ))}
              </ol>
            </div>
            <NetworkPill net={net} generation={generation} />
          </div>
        </header>
        <main className="mx-auto max-w-[1200px] px-4 py-8 sm:px-8">{page}</main>
      </div>
    </div>
  );
}
