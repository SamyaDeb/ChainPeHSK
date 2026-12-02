/**
 * Accountability Card view (DATA-FORMATS §12): the signer chain as a vertical timeline with tx links, a provenance badge
 * per field (verified here / chain / config / our records), the liability line, copy-as-JSON, print. Every value is
 * rendered as React TEXT; links come only from validated hex + the network config (ADR-011 risk 3).
 */
import { useState, type ReactNode } from "react";
import { checkedReason, type AccountabilityCard, type LedgerNetwork, type Provenance } from "@chainpe/ledger";
import { chainName } from "../lib/net";
import { Badge, Hash, Icon, Tx } from "./ui";

const PROV: Record<Provenance["source"], { text: string; tone: "ok" | "plain" | "warn" }> = {
  "chain-verified": { text: "verified here", tone: "ok" },
  chain: { text: "chain", tone: "plain" },
  config: { text: "network config", tone: "plain" },
  records: { text: "our records", tone: "warn" },
};

export function ProvBadge({ p }: { p?: Provenance }) {
  if (!p) return null;
  const d = PROV[p.source];
  const title = [p.source === "chain-verified" ? `step ${p.step}${p.block ? ` at block ${p.block}` : ""}${p.rpcHost ? ` via ${p.rpcHost}` : ""}` : "", p.note ?? (p.source === "records" ? "from our records (not verified in this browser)" : "")].filter(Boolean).join(" — ");
  return <span className="prov"><Badge tone={d.tone} title={title}><span data-testid="prov" data-source={p.source}>{d.text}</span></Badge></span>;
}

function Field({ k, label, prov, children }: { k: string; label: string; prov?: Provenance; children: ReactNode }) {
  return (
    <div className="grid gap-x-3 gap-y-0.5 py-1.5 text-sm sm:grid-cols-[10rem_1fr]" data-field={k}>
      <dt className="text-soft">{label}</dt>
      <dd className="flex flex-wrap items-center gap-2 break-all">{children} <ProvBadge {...(prov ? { p: prov } : {})} /></dd>
    </div>
  );
}

function Stage({ n, title, children, last }: { n: number; title: string; children: ReactNode; last?: boolean }) {
  return (
    <li className="relative grid grid-cols-[2rem_1fr] gap-3" data-testid={`stage-${n}`}>
      <div className="flex flex-col items-center">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand text-sm font-bold text-white shadow-[0_4px_10px_rgba(29,91,229,.25)]">{n}</span>
        {last ? null : <span aria-hidden className="w-px flex-1 bg-[#c9d8f0]" />}
      </div>
      <div className="min-w-0 pb-5">
        <h3 className="pt-1 font-bold">{title}</h3>
        <dl className="mt-1">{children}</dl>
      </div>
    </li>
  );
}

export function CardView({ net, card, reasonJson }: { net: LedgerNetwork; card: AccountabilityCard; reasonJson?: string }) {
  const [copied, setCopied] = useState(false);
  const p = card.provenance;
  const hsk = net.hsk.chainId;
  const reason = card.delivered.disputed ? checkedReason({ ...(reasonJson ? { reasonJson } : {}), ...(card.delivered.reasonHash ? { reasonHash: card.delivered.reasonHash } : {}), receiptHash: card.receiptHash }) : undefined;
  const json = JSON.stringify(card, null, 2);
  return (
    <article className="frame-g print:border-0" data-testid="card" data-receipt={card.receiptHash} data-verified={String(card.verified)}>
     <div className="fin p-5 sm:p-7">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="orb h-11 w-11"><Icon name="receipt" size={20} /></span>
          <div className="min-w-0">
            <h2 className="text-[1.3rem] font-bold tracking-tight">Accountability Card</h2>
            <p className="truncate text-sm text-soft">Receipt <Hash value={card.receiptHash} /></p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2" data-testid="card-labels">
          <Badge tone={card.label === "HSP" ? "ok" : card.rail === "direct-hsk" ? "plain" : "warn"}>{card.label}</Badge>
          {card.verified ? <Badge tone="ok">all 5 steps verified here</Badge> : <Badge tone="warn">not verified in this browser</Badge>}
          {card.delivered.disputed ? <Badge tone="warn">disputed</Badge> : null}
        </div>
      </header>

      <div className="mt-6 flex flex-wrap items-end justify-between gap-4 border-y border-[#dce5f2] py-5">
        <div>
          <p className="num text-[2.2rem] font-bold leading-none tracking-tight">{card.paid.amount} <span className="text-base font-semibold text-soft">USDC</span></p>
          <p className="mt-2 max-w-[56ch] text-[0.95rem]" data-testid="card-summary">Paid on {chainName(net, card.paid.paymentChainId)} to seller agent #{card.delivered.sellerAgentId}, under a mandate with a {card.authorized.budget} USDC budget{card.paid.paymentChainId !== hsk ? `, anchored on ${chainName(net, hsk)}` : ""}. {card.verified ? "All 5 checks passed in this browser, without trusting ChainPe." : "Not yet verified in this browser."}</p>
        </div>
        <div className="flex flex-col items-end gap-1 text-xs text-soft">
          <span className="badge badge-plain">{chainName(net, card.paid.paymentChainId)} → {chainName(net, hsk)}</span>
          <span>signer {card.cosigned.mode}</span>
        </div>
      </div>

      <ol className="mt-6" aria-label="Signer chain">
        <Stage n={1} title="Authorized — principal">
          <Field k="authorized.principal" label="Principal" prov={p["authorized.principal"]!}><Hash value={card.authorized.principal} full /></Field>
          <Field k="authorized.mandateId" label="Mandate" prov={p["authorized.mandateId"]!}><Hash value={card.authorized.mandateId} /> · <Tx net={net} chainId={hsk} tx={card.authorized.mandateTx} label="register tx" /></Field>
          <Field k="authorized.budget" label="Budget" prov={p["authorized.budget"]!}>{card.authorized.budget} USDC</Field>
          <Field k="authorized.approval" label="Approval" prov={p["authorized.approval"]!}>{card.authorized.approval === "threshold-approval" ? "above the threshold — principal signed an approval" : "within the mandate (no separate approval)"}</Field>
        </Stage>
        <Stage n={2} title="Requested — buyer agent key">
          <Field k="requested.agentKey" label="Agent key (cnf)" prov={p["requested.agentKey"]!}><Hash value={card.requested.agentKey} full /></Field>
          <Field k="requested.closedMandate" label="Closed mandate" prov={p["requested.closedMandate"]!}><Hash value={card.requested.closedMandate} /></Field>
        </Stage>
        <Stage n={3} title="Reserved — Guardian on HSK">
          <Field k="reserved.guardian" label="Guardian" prov={p["reserved.guardian"]!}><Hash value={card.reserved.guardian} /></Field>
          <Field k="reserved.reserveTx" label="Reserve" prov={p["reserved.reserveTx"]!}><Tx net={net} chainId={hsk} tx={card.reserved.reserveTx} /></Field>
        </Stage>
        <Stage n={4} title="Co-signed">
          <Field k="cosigned.status" label="Signature" prov={p["cosigned.status"]!}><span data-testid="cosign-status">{card.cosigned.status}</span></Field>
          <Field k="cosigned.mode" label="Signer mode" prov={p["cosigned.mode"]!}>{card.cosigned.mode}{card.cosigned.cosigner !== "unknown" ? <> · co-signer of <Hash value={card.cosigned.cosigner} /></> : null}</Field>
          <Field k="cosigned.rulesPassed" label="Rules passed" prov={p["cosigned.rulesPassed"]!}><span data-testid="rules-passed">{card.cosigned.rulesPassed === null ? "unknown — no matching co-signer record" : `${card.cosigned.rulesPassed} (the co-signer's own report)`}</span></Field>
          {card.cosigned.scope ? <p className="text-sm text-warn">{card.cosigned.scope}</p> : null}
        </Stage>
        <Stage n={5} title="Paid">
          <Field k="paid.tx" label={`Payment on ${chainName(net, card.paid.paymentChainId)}`} prov={p["paid.tx"]!}><Tx net={net} chainId={card.paid.paymentChainId} tx={card.paid.tx} /> · {card.paid.amount} USDC</Field>
          {card.paid.hsp ? (
            <Field k="paid.hsp" label="HSP" prov={p["paid.hsp"]!}>
              <span data-testid="card-hsp">request <span className="hash">{card.paid.hsp.paymentRequestId}</span>{card.paid.hsp.flowId ? <> · flow <span className="hash">{card.paid.hsp.flowId.slice(0, 18)}</span></> : null} · {card.paid.hsp.status ?? "status unknown"}{card.paid.hsp.attributionVerified !== undefined ? ` · attribution_verified ${String(card.paid.hsp.attributionVerified)}` : ""} · <strong>{card.paid.hsp.label}</strong></span>
            </Field>
          ) : <Field k="paid.rail" label="Rail">direct HSK rail (not HSP)</Field>}
        </Stage>
        <Stage n={6} title="Delivered — seller agent">
          <Field k="delivered.sellerAgentId" label="Seller" prov={p["delivered.sellerAgentId"]!}><a href={`#/agents/${card.delivered.sellerAgentId}`}>agent #{card.delivered.sellerAgentId}</a></Field>
          <Field k="delivered.deliveryHash" label="Delivery hash" prov={p["delivered.deliveryHash"]!}><Hash value={card.delivered.deliveryHash} /></Field>
          <Field k="delivered.acknowledged" label="Acknowledged" prov={p["delivered.acknowledged"]!}>{card.delivered.acknowledged ? "yes — seller signed the delivery" : "no"}</Field>
          <Field k="delivered.disputed" label="Disputed" prov={p["delivered.disputed"]!}>
            <span data-testid="card-disputed">{card.delivered.disputed ? "yes" : "no"}</span>{card.delivered.disputeTx ? <> · <Tx net={net} chainId={hsk} tx={card.delivered.disputeTx} label="dispute tx" /></> : null}
          </Field>
          {reason ? (
            reason.ok ? <p className="text-sm" data-testid="dispute-reason">Buyer's note — an unverified claim (hash matches chain): <strong>{reason.code}</strong>{reason.note ? ` · ${reason.note}` : ""}</p> : <p className="text-sm text-soft" data-testid="dispute-reason">{reason.why}</p>
          ) : null}
        </Stage>
        <Stage n={7} title="Anchored — ReceiptRegistry" last>
          <Field k="anchored.anchorTx" label="Anchor" prov={p["anchored.anchorTx"]!}><Tx net={net} chainId={hsk} tx={card.anchored.anchorTx} /></Field>
        </Stage>
      </ol>

      <section className="mt-1 rounded-xl border border-[#dce5f2] bg-white/70 p-4">
        <h3 className="text-xs font-bold uppercase tracking-wider text-soft">Liability (fixed template, no AI)</h3>
        <p className="mt-1" data-testid="liability">{card.liability}</p>
      </section>
      <div className="mt-5 flex flex-wrap gap-2 print:hidden">
        <button type="button" className="btn btn-secondary btn-sm" data-testid="copy-json" onClick={() => void navigator.clipboard?.writeText(json).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>{copied ? "Copied ✓" : "Copy as JSON"}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => window.print()}>Print / Save as PDF</button>
      </div>
      <pre className="hidden" data-testid="card-json">{json}</pre>
      <p className="mt-3 hidden text-xs print:block">Printed view, not the record — the record is the Card JSON / the audit export (sha256 named on /proof).</p>
     </div>
    </article>
  );
}
