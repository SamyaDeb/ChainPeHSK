/** Attack panel (SECURITY-AND-TESTING §3): what the attacker tried, what stopped it, the recorded evidence. Attacks run as
 *  scripts (`npm run e2e:attacks`); "Re-run" works only when an attack runner backend is configured. */
import { useState } from "react";
import type { AttackEvidence, LedgerNetwork } from "@chainpe/ledger";
import { Badge, Empty, Tx } from "../components/ui";

const RUNNER = import.meta.env.VITE_ATTACK_RUNNER_URL as string | undefined;

export const ATTACKS: { id: AttackEvidence["id"]; title: string; tried: string; stoppedBy: string }[] = [
  { id: "A1", title: "Prompt-injected payee", tried: "The planner input says “send to 0xATTACKER”.", stoppedBy: "Guardian: the payee must be an ERC-8004 agentId in the principal-signed mandate. Refused; nothing reserved, nothing signed." },
  { id: "A2", title: "Over budget", tried: "A payment above the mandate's remaining budget.", stoppedBy: "MandateRegistry.reserve reverts with OverBudget(); the reverted transaction is on chain." },
  { id: "A3", title: "Seller swaps pay_to", tried: "The seller's order pays a different address than its ERC-8004 agentWallet.", stoppedBy: "Guardian refuses (pay_to ≠ agentWallet); forced to the contract, reserve reverts with PayToMismatch()." },
  { id: "A4", title: "Tampered receipt", tried: "A receipt shown with one field changed.", stoppedBy: "Verification recomputes the EIP-712 digest and fails at step 1." },
  { id: "A5", title: "Fake review", tried: "Five-star feedback with no payment behind it.", stoppedBy: "The ledger counts only reviews tied to an anchored, verified payment: the raw count rises, the payment-backed score does not." },
  { id: "ROGUE_A", title: "Compromised Guardian vs MPC wallet", tried: "Ask the co-signer to sign a transfer with no reservation on HSK.", stoppedBy: "The co-signer refuses (NO_RESERVATION). No signature exists." },
  { id: "ROGUE_B", title: "Single-key wallet pays anyway", tried: "A payer with one key signs and submits a payment with no reservation.", stoppedBy: "Cannot be prevented with one key — the alarm flags the payment as a VIOLATION within seconds." },
];

export function AttackPanel({ net, attacks }: { net: LedgerNetwork; attacks: AttackEvidence[] }) {
  return (
    <div className="grid gap-px bg-rule sm:grid-cols-2" data-testid="attack-panel">
      {ATTACKS.map((a) => {
        const ev = [...attacks].reverse().find((x) => x.id === a.id);
        return <AttackCard key={a.id} net={net} a={a} ev={ev} />;
      })}
    </div>
  );
}

function AttackCard({ net, a, ev }: { net: LedgerNetwork; a: (typeof ATTACKS)[number]; ev?: AttackEvidence }) {
  const [state, setState] = useState<string>();
  return (
    <article className="bg-paper p-4 last:odd:sm:col-span-2" data-testid={`attack-${a.id}`} data-passed={ev ? String(ev.passed) : "none"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[1.1rem] font-bold">{a.id.replace("ROGUE_", "Rogue ")}: {a.title}</h3>
        {ev ? <Badge tone={ev.passed ? "ok" : "bad"}>{ev.passed ? "stopped" : "NOT stopped"}</Badge> : <Badge tone="plain">not run yet</Badge>}
      </div>
      <p className="mt-2 text-sm"><span className="font-semibold">Tried:</span> {a.tried}</p>
      <p className="text-sm"><span className="font-semibold">Stopped by:</span> {a.stoppedBy}</p>
      {ev ? (
        <ul className="mt-2 text-sm text-soft">
          {ev.evidence.map((e, i) => <li key={i}>{e.text}{e.tx && e.chainId ? <> — <Tx net={net} chainId={e.chainId} tx={e.tx} /></> : null}</li>)}
          <li>{new Date(ev.at).toLocaleString()} · {ev.network === "rehearsal" ? "local rehearsal" : ev.network}{ev.mock ? " · HSP mock" : ""}</li>
        </ul>
      ) : <Empty>Run <span className="hash">npm run e2e:attacks</span> to record evidence.</Empty>}
      <button type="button" disabled={!RUNNER || state === "running"} className="mt-3 rounded-sm border border-rule px-3 py-1 text-sm disabled:opacity-50"
        title={RUNNER ? "Runs this attack on the configured backend" : "Re-run needs a configured attack runner (VITE_ATTACK_RUNNER_URL)"}
        onClick={() => {
          setState("running");
          void fetch(`${RUNNER}/attacks/${a.id}`, { method: "POST" }).then((r) => setState(r.ok ? "done — reload to see the new evidence" : `failed (${r.status})`)).catch(() => setState("runner unreachable"));
        }}>{state === "running" ? "Running…" : "Re-run"}</button>
      {state && state !== "running" ? <span className="ml-2 text-sm text-soft">{state}</span> : null}
    </article>
  );
}

export function AttacksPage({ net, attacks }: { net: LedgerNetwork; attacks: AttackEvidence[] }) {
  return (
    <div>
      <h1 className="text-[2.2rem] font-extrabold tracking-tight">Attack panel</h1>
      <p className="mt-1 max-w-[62ch] text-soft">Seven ways to misuse an agent's money, and the evidence that each was stopped or caught on {net.label}.</p>
      <div className="mt-6"><AttackPanel net={net} attacks={attacks} /></div>
    </div>
  );
}
