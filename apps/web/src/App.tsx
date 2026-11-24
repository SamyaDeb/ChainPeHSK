import { Component, useEffect, useState, type ReactNode } from "react";
import type { AttackEvidence, LedgerNetwork } from "@chainpe/ledger";
import { useRoute } from "./lib/router";
import { loadNetwork } from "./lib/net";
import { loadSnapshot } from "./lib/data";
import { ThemeToggle } from "./components/ui";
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
  return (
    <div className="mx-auto max-w-[1280px] px-5 pb-20">
      <nav className="flex flex-wrap items-center justify-between gap-4 py-5" aria-label="Main">
        <a href="#/" className="text-[1.25rem] font-extrabold tracking-tight text-ink no-underline">ChainPe</a>
        <div className="flex flex-wrap items-center gap-5">
          {nav.map(([h, l]) => <a key={h} href={h} aria-current={location.hash.startsWith(h) ? "page" : undefined} className="font-semibold aria-[current=page]:underline">{l}</a>)}
          <ThemeToggle />
        </div>
      </nav>
      <main className="mt-6">
        {err ? <p className="border-2 border-bad p-4 text-bad">{err}</p> : !net ? <p className="text-soft">Loading the network configuration…</p> : (
          <Boundary>
            {route.page === "landing" ? <Landing net={net} /> : null}
            {route.page === "try" ? <TryPage net={net} /> : null}
            {route.page === "proof" ? <Proof net={net} {...(route.arg ? { focus: route.arg } : {})} /> : null}
            {route.page === "attacks" ? <AttacksPage net={net} attacks={attacks} /> : null}
            {route.page === "card" ? <CardPage net={net} receiptHash={route.arg!} /> : null}
            {route.page === "mandate" ? <Mandate net={net} {...(route.arg ? { mandateId: route.arg } : {})} /> : null}
            {route.page === "agents" ? <Agents net={net} /> : null}
            {route.page === "agent" ? <AgentProfile net={net} agentId={route.arg!} /> : null}
            {route.page === "notfound" ? <div data-testid="notfound"><h1 className="text-[2rem] font-bold">Not found</h1><p className="mt-2">{route.arg === "bad receipt hash" ? "That is not a receipt hash (0x followed by 64 hex characters)." : route.arg === "bad agent id" ? "That is not an agent id (digits only)." : route.arg === "bad mandate id" ? "That is not a mandate id (0x followed by 64 hex characters)." : "This page does not exist."} <a href="#/proof">Go to the proof</a>.</p></div> : null}
          </Boundary>
        )}
      </main>
    </div>
  );
}
