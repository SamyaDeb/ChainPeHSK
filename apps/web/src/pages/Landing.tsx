import type { LedgerNetwork } from "@chainpe/ledger";
import { safeHttpsUrl } from "../lib/net";
import { PageHero } from "../components/ui";

const QUESTIONS: [string, string][] = [
  ["Who allowed it?", "A principal-signed mandate on HSK: budget, allowed seller agents, expiry, approval threshold."],
  ["Did the seller deserve it?", "Seller agents are ERC-8004 identities ranked by payment-backed reputation, not raw review counts."],
  ["What was delivered?", "The seller signs a hash of the delivery; the receipt anchors it on HSK."],
  ["Who is liable?", "Every payment carries its chain of signatures, from the principal to the seller that delivered."],
];

const UNIQUE: [string, string][] = [
  ["Prevention, not just detection", "The payer key is split 2-of-2 (MPC). The co-signer signs only for a payment already reserved against the mandate on chain — an agent with a stolen key cannot pay anyone else."],
  ["Verifiable by anyone", "Every receipt re-verifies in your browser in 5 steps from public RPCs: digest, anchor, reservation, the payment-chain transfer, settlement. No server to trust."],
  ["Built on HSP", "Payments settle through HSP's checkout on Base Sepolia; identity, mandates, reservations and receipts live on HSK. A direct HSK rail is labelled separately."],
  ["Open to other builders", "Any seller can register through the open registry (we pay the testnet gas), and any agent can hire through the SDK, Claude Desktop (MCP) or A2A."],
];

/** Public roadmap (ROADMAP §1). Status as of this build. */
const ROADMAP: { phase: string; title: string; status: "done" | "now" | "next" }[] = [
  { phase: "0", title: "MPC 2-of-2 spike (DKLs23)", status: "done" },
  { phase: "1", title: "Contracts + HSP mock", status: "done" },
  { phase: "2", title: "Core payment flow (reserve → co-sign → pay → receipt)", status: "done" },
  { phase: "3", title: "HSK testnet + live HSP (first payment-safe payment Nov 25)", status: "done" },
  { phase: "4", title: "Accountability layer: /proof, rogue alarm, attacks A1–A5", status: "done" },
  { phase: "5", title: "Accountability Card, audit export, disputes, profiles", status: "done" },
  { phase: "6", title: "Judge sandbox /try, open registry, OKX, Claude MCP, A2A; contract freeze", status: "done" },
  { phase: "7", title: "HSK mainnet deploy + final evidence batch (Dec 1)", status: "now" },
  { phase: "8", title: "Submission (Dec 2)", status: "next" },
];

const REPO = safeHttpsUrl(import.meta.env.VITE_REPO_URL as string | undefined);

export function Landing({ net }: { net: LedgerNetwork }) {
  return (
    <div>
      <PageHero eyebrow={`Know-Your-Agent for HSP · ${net.label}`} title="HSP moves the money. ChainPe proves it." lede="Know-your-agent settlement for HSP: every payment an AI agent makes is reserved against a signed mandate, co-signed only when the reservation exists, and verifiable by anyone.">
        <p className="flex flex-wrap items-center gap-4">
          <a href="#/try" data-testid="cta-try" className="btn btn-dark btn-lg"><span className="btn-ico" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="#fff"><path d="M5 3l15 7.5-6.5 2-2.5 7z" /></svg></span>Try it yourself →</a>
          <a href="#/proof" className="btn btn-ghost btn-lg !px-6">See the proof</a>
        </p>
      </PageHero>

      <h2 className="mt-14 text-[1.9rem] font-bold">Four questions every payment <span className="gtext">answers</span></h2>
      <dl className="mt-5 grid gap-4 sm:grid-cols-2">
        {QUESTIONS.map(([q, a]) => (
          <div key={q} className="glass p-6">
            <dt className="text-[1.2rem] font-bold">{q}</dt>
            <dd className="mt-1 text-soft">{a}</dd>
          </div>
        ))}
      </dl>

      <h2 className="mt-14 text-[1.9rem] font-bold">What is <span className="gtext">different</span></h2>
      <ul className="mt-5 grid gap-4 sm:grid-cols-2">
        {UNIQUE.map(([t, d]) => (
          <li key={t} className="glass p-6">
            <p className="text-[1.15rem] font-bold">{t}</p>
            <p className="mt-1 text-soft">{d}</p>
          </li>
        ))}
      </ul>

      <aside className="glass mt-14 border-l-4 !border-l-warn p-6" aria-label="Honest scope">
        <h2 className="text-[1.3rem] font-bold">Honest scope</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>HSP payments settle on Base Sepolia / Ethereum Sepolia through HSP's QA environment. Contracts, identity, reservations, receipts and a direct rail live on HSK.</li>
          <li>The Guardian and the Reservation Co-signer are both run by us today: separate services, separate key shares. The roadmap is a TEE or an independent operator for the co-signer.</li>
          <li>Signer modes are shown on every payment: <strong>mpc</strong> = Prevention mode; <strong>local</strong> and <strong>okx</strong> = detection only (the rogue alarm). OKX states its keys live in a TEE; that still is not Prevention for us.</li>
          <li>AP2-aligned (EIP-712 profile), not SD-JWT-conformant. A2A v0.3.0 Agent Cards; the payment extension is ChainPe's own (not x402).</li>
          <li>Reputation is payment-backed, not Sybil-proof. Disputes affect reputation; there is no escrow or refund. Outside sellers are labelled "identity not vetted".</li>
          <li>ERC-8004 v2.0.0 deployed at our own addresses on HSK.</li>
          {net.name !== "mainnet" ? <li>This build shows {net.label}. Payments made through the HSP mock — including every /try sandbox run — are labelled “HSP mock” and never counted as HSP payments.</li> : null}
        </ul>
      </aside>

      <section className="mt-12" aria-labelledby="roadmap">
        <h2 id="roadmap" className="text-[1.9rem] font-bold">Public roadmap</h2>
        <ol className="list-card mt-5" data-testid="roadmap">
          {ROADMAP.map((r) => (
            <li key={r.phase} className="flex flex-wrap items-baseline gap-4 py-3">
              <span className="w-[5.5rem] font-bold">Phase {r.phase}</span>
              <span className="flex-1">{r.title}</span>
              <span className={`font-semibold ${r.status === "done" ? "text-ok" : r.status === "now" ? "text-warn" : "text-soft"}`}>{r.status === "done" ? "✓ done" : r.status === "now" ? "● in progress" : "○ next"}</span>
            </li>
          ))}
        </ol>
      </section>

      <p className="mt-10 flex flex-wrap gap-5 text-[1.1rem] font-semibold">
        <a href="#/try">Try it yourself</a><a href="#/proof">See the proof</a><a href="#/attacks">See the attack panel</a><a href="#/mandate">Sign a mandate</a><a href="#/agents">Browse seller agents</a>
        {REPO ? <><a href={REPO} rel="noreferrer noopener">Source code</a><a href={`${REPO.replace(/\/$/, "")}/tree/main/docs`} rel="noreferrer noopener">Docs</a></> : null}
      </p>
    </div>
  );
}
