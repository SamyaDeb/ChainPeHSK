import { Component, useEffect, useState, type ReactNode } from "react";
import type { AttackEvidence, LedgerNetwork } from "@chainpe/ledger";
import { useRoute } from "./lib/router";
import { loadNetwork } from "./lib/net";
import { loadSnapshot } from "./lib/data";
import { Mark, PageHero, ThemeToggle } from "./components/ui";
import { Landing } from "./pages/Landing";
import { Proof } from "./pages/Proof";
import { AttacksPage } from "./pages/Attacks";
import { Mandate } from "./pages/Mandate";
import { Agents, AgentProfile } from "./pages/Agents";
import { CardPage } from "./pages/CardPage";
import { TryPage } from "./pages/Try";

class Boundary extends Component<{ children: ReactNode }, { err?: string }> {
  state: { err?: string } = {};
  static getDerivedStateFromError(e: Error) {
    return { err: e.message };
  }
  render() {
    return this.state.err ? <p className="border-2 border-bad p-4 text-bad">This page failed to render: {this.state.err}. Reload to try again.</p> : this.props.children;
  }
}

export function App() {
  const route = useRoute();
  const [net, setNet] = useState<LedgerNetwork>();
  const [err, setErr] = useState<string>();
  const [attacks, setAttacks] = useState<AttackEvidence[]>([]);
  useEffect(() => {
    loadNetwork().then(setNet).catch((e: Error) => setErr(e.message));
    void loadSnapshot().then((s) => setAttacks(s.attacks ?? []));
  }, []);
  const nav = [["#/try", "Try it"], ["#/proof", "Proof"], ["#/attacks", "Attacks"], ["#/agents", "Agents"], ["#/mandate", "Mandates"]] as const;
  const here = route.page === "card" ? "#/proof" : route.page === "agent" ? "#/agents" : `#/${route.page}`;
  return (
    <div className="shell">
      <nav className="flex flex-wrap items-center justify-between gap-4 px-5 py-5 sm:px-8" aria-label="Main">
        <a href="#/" className="flex items-center gap-3 text-[1.35rem] font-semibold text-ink no-underline hover:text-ink"><Mark size={44} />ChainPe</a>
        <div className="flex flex-wrap items-center gap-1 sm:gap-2">
          {nav.map(([h, l]) => <a key={h} href={h} aria-current={here.startsWith(h) ? "page" : undefined} className="nav-link">{l}</a>)}
          <ThemeToggle />
        </div>
      </nav>
      <main className="px-3 pb-16 sm:px-6">
        {err ? <p className="rounded-2xl border-2 border-bad p-4 text-bad">{err}</p> : !net ? <p className="px-3 text-soft">Loading the network configuration…</p> : (
          <Boundary>
            {route.page === "landing" ? <Landing net={net} /> : null}
            {route.page === "try" ? <TryPage net={net} /> : null}
            {route.page === "proof" ? <Proof net={net} {...(route.arg ? { focus: route.arg } : {})} /> : null}
            {route.page === "attacks" ? <AttacksPage net={net} attacks={attacks} /> : null}
            {route.page === "card" ? <><PageHero eyebrow={`Receipt · ${net.label}`} title="Accountability Card" lede="Who allowed this payment, who signed it, what was paid and delivered, and who is liable — rebuilt from chain and verified in this browser." /><div className="mt-8"><CardPage net={net} receiptHash={route.arg!} /></div></> : null}
            {route.page === "mandate" ? <Mandate net={net} {...(route.arg ? { mandateId: route.arg } : {})} /> : null}
            {route.page === "agents" ? <Agents net={net} /> : null}
            {route.page === "agent" ? <AgentProfile net={net} agentId={route.arg!} /> : null}
            {route.page === "notfound" ? <div data-testid="notfound" className="glass p-8"><h1 className="text-[2rem] font-bold">Not found</h1><p className="mt-2">{route.arg === "bad receipt hash" ? "That is not a receipt hash (0x followed by 64 hex characters)." : route.arg === "bad agent id" ? "That is not an agent id (digits only)." : route.arg === "bad mandate id" ? "That is not a mandate id (0x followed by 64 hex characters)." : "This page does not exist."} <a href="#/proof">Go to the proof</a>.</p></div> : null}
          </Boundary>
        )}
      </main>
      <footer className="border-t border-rule px-5 py-8 text-sm text-soft sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <span className="flex items-center gap-2"><Mark size={22} /><span><strong className="text-ink">ChainPe</strong> · know-your-agent settlement for HSP{net ? ` · ${net.label}` : ""}</span></span>
          <span className="flex flex-wrap gap-4"><a href="#/proof">Proof</a><a href="#/attacks">Attacks</a><a href="#/agents">Agents</a><a href="#/mandate">Mandates</a><a href="#/try">Try it</a><a href="https://github.com/SamyaDeb/ChainPeHSK/tree/main/docs/developers">Developer docs</a></span>
        </div>
        <p className="mt-3 max-w-[90ch]">Every figure on these pages is re-read from public RPCs in your browser. HSP payments settle test USDC through HSP's QA network; mock and rehearsal payments are labelled and never counted.</p>
      </footer>
    </div>
  );
}
