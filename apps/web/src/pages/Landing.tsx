/** #/ Overview (docs/internal-pages/PLAN.md §6.1): the app's home. Numbers come from the ledger's published snapshot and are
 *  labelled so; #/proof re-verifies every row in this browser. Keeps the strings the suites need: the h1, "Honest scope"
 *  (aria-label), the "Public roadmap" heading with 9 items, and `cta-try`. */
import { useEffect, useState } from "react";
import type { HskIndex, LedgerNetwork, PaymentRow } from "@chainpe/ledger";
import { chainName, safeHttpsUrl, short, usd } from "../lib/net";
import { indexFromChain, loadSnapshot, rowsFrom, type SnapshotData } from "../lib/data";
import { Badge, CtaArrow, Empty, Icon, More, Skeleton, StatTile } from "../components/ui";

const QUESTIONS: [string, string, string][] = [
  ["key", "Who allowed it?", "A mandate the principal signed on HSK."],
  ["users", "Did the seller deserve it?", "Payment-backed ERC-8004 reputation."],
  ["receipt", "What was delivered?", "A seller-signed delivery hash, anchored."],
  ["shield", "Who is liable?", "The full signature chain, principal to seller."],
];

const UNIQUE: [string, string, string][] = [
  ["key", "Prevention, not detection", "A 2-of-2 MPC key signs only payments already reserved on chain."],
  ["check", "Verifiable by anyone", "Every receipt re-checks in 5 steps, in your browser."],
  ["bolt", "Built on HSP", "HSP settles the money; mandates and receipts live on HSK."],
  ["code", "Open to builders", "Any seller can register; any agent can hire via SDK, MCP or A2A."],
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

const tone = (r: PaymentRow) => (r.countsAs === "hsp-live" ? "ok" : r.countsAs === "direct" ? "plain" : "warn");

export function Landing({ net }: { net: LedgerNetwork }) {
  const [snap, setSnap] = useState<SnapshotData>();
  // no published snapshot (e.g. a fresh network such as mainnet): read the numbers straight from HSK instead
  const [chain, setChain] = useState<{ ix: HskIndex; rpc: string } | { err: string }>();
  useEffect(() => {
    let live = true;
    void loadSnapshot().then((s) => {
      if (!live) return;
      setSnap(s);
      if (!s.counters) indexFromChain(net).then((r) => live && setChain(r)).catch((e: Error) => live && setChain({ err: e.message.split("\n")[0]! }));
    });
    return () => {
      live = false;
    };
  }, [net]);
  const c = snap?.counters;
  const ix = chain && "ix" in chain ? chain.ix : undefined;
  const liveRows = ix && snap ? rowsFrom(net, ix, snap, new Map()) : [];
  const latest = (c ? snap?.payments ?? [] : liveRows).filter((r) => r.receiptHash).sort((a, b) => (b.time ?? 0) - (a.time ?? 0)).slice(0, 5);
  const featured = latest.find((r) => r.countsAs === "hsp-live") ?? latest[0];

  return (
    <div>
      <section className="panel relative overflow-hidden p-7 sm:p-9">
        <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-32 h-80 w-80 rounded-full bg-[radial-gradient(circle,#cfe0fb_0%,rgba(207,224,251,0)_70%)]" />
        <div className="relative max-w-[640px]">
          <span className="badge badge-brand">Know-Your-Agent settlement for HSP</span>
          <h1 className="mt-4 text-[2.4rem] font-bold leading-[1.1] tracking-[-0.02em] sm:text-[2.8rem]">HSP moves the money. ChainPe proves it.</h1>
          <p className="mt-3 text-[1.05rem] text-soft">Every agent payment is reserved against a signed mandate and verifiable by anyone, right in your browser.</p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <a href="#/try" data-testid="cta-try" className="btn btn-cta btn-lg"><CtaArrow />Try it yourself</a>
            <a href="#/proof" className="btn btn-secondary btn-lg">See the proof</a>
          </div>
        </div>
      </section>

      <div className="mt-6 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="shrink-0 text-[1.15rem] font-bold">At a glance</h2>
        <p className="text-xs text-soft">{c ? <>Latest published snapshot · <a href="#/proof">re-verified on Proof</a></> : ix ? <>Live from {chainName(net, net.hsk.chainId)} · block <span className="num">{String(ix.next - 1n)}</span> via {"rpc" in chain! ? chain.rpc : ""}</> : chain && "err" in chain ? <span className="text-warn">UNVERIFIED · no public RPC answered</span> : "Reading…"}</p>
      </div>
      {!c && snap ? (
        <dl className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile icon={<Icon name="receipt" />} label="Receipts anchored" value={ix ? ix.anchors.size : "—"} detail="read live from chain" />
          <StatTile icon={<Icon name="key" />} label="Mandates signed" value={ix ? ix.mandates.size : "—"} detail={ix ? `${[...ix.mandates.values()].filter((m) => m.revoked).length} revoked` : "—"} />
          <StatTile icon={<Icon name="bolt" />} label="Payments reserved" value={ix ? ix.reservations.size : "—"} detail="before any signature" />
          <StatTile icon={<Icon name="shield" />} label="Contracts" value="4" detail={<a href="#/developers">verified on Blockscout</a>} />
        </dl>
      ) : (
      <dl className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile icon={<Icon name="receipt" />} label="Receipts anchored" value={c ? c.rows : "—"} detail={`on ${chainName(net, net.hsk.chainId)}`} />
        <StatTile icon={<Icon name="bolt" />} label="Live HSP payments" value={c ? c.hspPayments : "—"} detail={c && Object.keys(c.hspPaymentsByNetwork).length ? Object.entries(c.hspPaymentsByNetwork).map(([k, v]) => `${k}: ${v}`).join(" · ") : "HSP mock runs never count"} />
        <StatTile icon={<Icon name="shield" />} label="Attacks refused" value={c ? c.attacksRefused : "—"} detail="A1–A5 and rogue checks" />
        <StatTile icon={<Icon name="alert" />} label="Violations" value={c ? c.violations : "—"} tone={c?.violations ? "bad" : "ok"} detail="payments with no reservation" />
      </dl>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <section className="panel">
          <div className="flex items-center justify-between border-b border-rule px-5 py-4">
            <h2 className="text-[1.15rem] font-bold">Latest receipts</h2>
            <a href="#/proof" className="text-sm font-semibold">All proof →</a>
          </div>
          {!snap || (!c && !chain) ? <div className="p-5"><Skeleton rows={4} /></div> : !latest.length ? <div className="p-5"><Empty action={<a className="btn btn-primary btn-sm" href="#/mandate">Sign the first mandate</a>}>No receipts on {net.label} yet.</Empty></div> : (
            <ul className="divide-rows">
              {latest.map((r) => (
                <li key={r.reservationKey}>
                  <a href={`#/proof/card/${r.receiptHash}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-ink no-underline! hover:bg-brand-soft">
                    <span className="num w-24 font-semibold">{usd(r.amount)} USDC</span>
                    <Badge tone={tone(r)}>{r.label}</Badge>
                    <span className="min-w-0 flex-1 truncate text-sm text-soft">#{r.sellerAgentId}{r.sellerName ? ` · ${r.sellerName}` : ""} · {chainName(net, r.paymentChainId)}</span>
                    <span className="hash text-soft">{short(r.receiptHash)}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="frame-g">
          <div className="fin h-full p-5">
            <div className="flex items-center gap-3">
              <span className="orb h-10 w-10"><Icon name="receipt" size={18} /></span>
              <div><p className="text-xs font-semibold text-soft">Featured receipt</p><p className="font-bold">{featured ? `${chainName(net, featured.paymentChainId)} → anchored on HSK` : "—"}</p></div>
            </div>
            {featured ? (
              <>
                <p className="num mt-5 text-[2rem] font-bold leading-none">{usd(featured.amount)} <span className="text-base font-semibold text-soft">USDC</span></p>
                <p className="mt-3 flex flex-wrap gap-2"><Badge tone={tone(featured)}>{featured.label}</Badge><Badge tone="plain">signer {featured.signerMode ?? "unknown"}</Badge></p>
                <p className="mt-4 text-sm text-soft">Seller #{featured.sellerAgentId}{featured.sellerName ? ` · ${featured.sellerName}` : ""}</p>
                <a href={`#/proof/card/${featured.receiptHash}`} className="btn btn-primary mt-5 w-full">Open the Accountability Card</a>
              </>
            ) : <p className="mt-5 text-sm text-soft">The first {net.label} receipt will appear here.</p>}
          </div>
        </section>
      </div>

      <h2 className="mt-10 text-[1.15rem] font-bold">Four questions every payment answers</h2>
      <dl className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {QUESTIONS.map(([icon, q, a]) => (
          <div key={q} className="panel p-4">
            <dt className="flex items-center gap-2.5 font-bold"><span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-soft text-brand"><Icon name={icon} /></span>{q}</dt>
            <dd className="mt-2 text-sm text-soft">{a}</dd>
          </div>
        ))}
      </dl>

      <h2 className="mt-10 text-[1.15rem] font-bold">What is different</h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {UNIQUE.map(([icon, t, d]) => (
          <li key={t} className="panel flex gap-3 p-4">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand"><Icon name={icon} /></span>
            <div><p className="font-bold">{t}</p><p className="mt-0.5 text-sm text-soft">{d}</p></div>
          </li>
        ))}
      </ul>

      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        <aside className="panel self-start border-l-4 border-l-warn p-5" aria-label="Honest scope">
          <h2 className="flex items-center gap-2 text-[1.15rem] font-bold"><Icon name="info" />Honest scope</h2>
          <p className="mt-2 text-sm text-soft">What runs where today, what is ours, and what every label means.</p>
          <More label="Read the 7 notes" className="mt-3">
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-soft marker:text-rule-strong">
            <li>HSP payments settle on Base Sepolia / Ethereum Sepolia through HSP's QA environment. Contracts, identity, reservations, receipts and a direct rail live on HSK.</li>
            <li>The Guardian and the Reservation Co-signer are both run by us today: separate services, separate key shares. The roadmap is a TEE or an independent operator for the co-signer.</li>
            <li>Signer modes are shown on every payment: <strong className="text-ink">mpc</strong> = Prevention mode; <strong className="text-ink">local</strong> and <strong className="text-ink">okx</strong> = detection only (the rogue alarm). OKX states its keys live in a TEE; that still is not Prevention for us.</li>
            <li>AP2-aligned (EIP-712 profile), not SD-JWT-conformant. A2A v0.3.0 Agent Cards; the payment extension is ChainPe's own (not x402).</li>
            <li>Reputation is payment-backed, not Sybil-proof. Disputes affect reputation; there is no escrow or refund. Outside sellers are labelled "identity not vetted".</li>
            <li>ERC-8004 v2.0.0 deployed at our own addresses on HSK.</li>
            {net.name !== "mainnet" ? <li>This build shows {net.label}. Payments made through the HSP mock — including every /try sandbox run — are labelled “HSP mock” and never counted as HSP payments.</li> : null}
          </ul>
          </More>
        </aside>

        <section className="panel p-5" aria-labelledby="roadmap">
          <h2 id="roadmap" className="text-[1.15rem] font-bold">Public roadmap</h2>
          <ol className="mt-3 divide-rows" data-testid="roadmap">
            {ROADMAP.map((r) => (
              <li key={r.phase} className="flex items-center gap-3 py-2 text-sm">
                <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${r.status === "done" ? "bg-ok-soft text-ok" : r.status === "now" ? "bg-warn-soft text-warn" : "bg-neutral-soft text-neutral"}`}>{r.phase}</span>
                <span className="flex-1">{r.title}</span>
                <span className={`text-xs font-semibold ${r.status === "done" ? "text-ok" : r.status === "now" ? "text-warn" : "text-soft"}`}>{r.status === "done" ? "✓ done" : r.status === "now" ? "● in progress" : "○ next"}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      {REPO ? <p className="mt-8 flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold"><a href={REPO} rel="noreferrer noopener">Source code</a><a href={`${REPO.replace(/\/$/, "")}/tree/main/docs`} rel="noreferrer noopener">Docs</a></p> : null}
    </div>
  );
}
