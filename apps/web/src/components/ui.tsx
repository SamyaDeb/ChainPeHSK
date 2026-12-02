/** UI primitives (docs/internal-pages/PLAN.md §4). Every on-chain / registration / refusal string is rendered as React TEXT
 *  (never as HTML). Icons are inline SVG — no <img> inside <main> (phase5.spec). */
import { useState, type ReactNode } from "react";
import type { LedgerNetwork } from "@chainpe/ledger";
import { short, txUrl } from "../lib/net";

/** Five status tones; the CSS adds the icon, so the text content stays exactly what callers pass. */
export function Badge({ tone, children, title }: { tone: "ok" | "bad" | "warn" | "plain" | "refused" | "brand"; children: ReactNode; title?: string }) {
  return <span title={title} className={`badge badge-${tone}`}>{children}</span>;
}

export function Hash({ value, full }: { value?: string; full?: boolean }) {
  const [copied, setCopied] = useState(false);
  if (!value) return <span className="text-soft">—</span>;
  return (
    <button type="button" className="hash cursor-copy rounded-md px-0.5 text-left text-ink hover:bg-brand-soft hover:text-brand" title={`${value} (copy)`} onClick={() => void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); })}>
      {full ? value : short(value)}{copied ? " ✓" : ""}
    </button>
  );
}

/** A tx link: explorer when the network has one, otherwise "local" (rehearsal chains have no explorer). */
export function Tx({ net, chainId, tx, label }: { net: LedgerNetwork; chainId: number; tx?: string; label?: string }) {
  if (!tx) return <span className="text-soft">—</span>;
  const u = txUrl(net, chainId, tx);
  const text = label ?? short(tx);
  return u ? <a href={u} target="_blank" rel="noopener noreferrer" className="hash">{text} <span aria-hidden="true">↗</span></a> : <span className="hash" title={`${tx} (local chain, no explorer)`}>{text} <span className="text-soft">(local)</span></span>;
}

/** A titled panel: 20px title, optional one-line aside, white surface. */
export function Section({ title, id, aside, actions, children, flush }: { title: string; id?: string; aside?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section id={id} className="panel mt-6 scroll-mt-24 first:mt-0">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-rule px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-[1.15rem] font-bold tracking-tight">{title}</h2>
          {aside ? <div className="mt-0.5 text-sm text-soft">{aside}</div> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      <div className={flush ? "" : "p-5"}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, description, actions, eyebrow, children }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-6">
      {eyebrow ? <div className="mb-2 text-sm font-semibold text-soft">{eyebrow}</div> : null}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 max-w-[72ch]">
          <h1 className="text-[1.75rem] font-bold leading-tight tracking-[-0.015em]">{title}</h1>
          {description ? <p className="mt-1.5 text-[0.97rem] text-soft">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </header>
  );
}

export function StatTile({ label, value, detail, tone, testid, icon }: { label: string; value: ReactNode; detail?: ReactNode; tone?: "ok" | "bad"; testid?: string; icon?: ReactNode }) {
  return (
    <div className="panel flex flex-col gap-1 p-4">
      <dt className="flex items-center gap-2 text-[0.8rem] font-semibold text-soft">{icon ? <span className="text-brand">{icon}</span> : null}{label}</dt>
      <dd className={`num text-[1.75rem] font-bold leading-tight tracking-tight ${tone === "bad" ? "text-bad" : ""}`} {...(testid ? { "data-testid": testid } : {})}>{value}</dd>
      {detail ? <dd className="text-xs text-soft">{detail}</dd> : null}
    </div>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-rule-strong bg-paper px-5 py-6 text-center text-soft">
      <p>{children}</p>
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export function Banner({ tone, children, testid, role }: { tone: "warn" | "bad" | "info"; children: ReactNode; testid?: string; role?: "alert" | "status" }) {
  const c = { warn: "border-[#ecd28f] bg-warn-soft text-warn", bad: "border-[#e7b4b4] bg-bad-soft text-bad", info: "border-[#c9d8f6] bg-brand-soft text-ink" }[tone];
  return <div className={`flex items-start gap-3 rounded-xl border px-4 py-3 ${c}`} {...(testid ? { "data-testid": testid } : {})} {...(role ? { role } : {})}><Icon name={tone === "info" ? "info" : "alert"} className="mt-0.5 shrink-0" /><div className="min-w-0 flex-1">{children}</div></div>;
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return <div aria-hidden="true" className="space-y-3">{Array.from({ length: rows }, (_, i) => <div key={i} className="h-10 rounded-lg bg-neutral-soft" style={{ opacity: 1 - i * 0.18 }} />)}</div>;
}

/** The dark pill CTA — only for "Try it" (the landing hand-off). */
export function CtaArrow() {
  return <span className="cta-dot" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg></span>;
}

const PATHS: Record<string, ReactNode> = {
  home: <><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V21h14V9.5" /><path d="M10 21v-6h4v6" /></>,
  play: <><circle cx="12" cy="12" r="9" /><path d="m10 8.5 5.5 3.5-5.5 3.5z" /></>,
  shield: <><path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6z" /><path d="m8.8 12.2 2.3 2.3 4.3-4.6" /></>,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.6-3.5 3.2-5.5 6.5-5.5s5.9 2 6.5 5.5" /><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c2 .7 3.2 2.5 3.5 5.2" /></>,
  key: <><circle cx="8" cy="15" r="4.5" /><path d="m11.2 11.8 8.3-8.3M16.5 6.5l2.5 2.5M14 9l2 2" /></>,
  code: <><path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4l-3 16" /></>,
  bolt: <path d="M13 2 4 14h7l-1 8 9-12h-7z" />,
  alert: <><path d="M12 3.5 2.5 20h19z" /><path d="M12 10v4.5M12 17.2v.3" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.8v.3" /></>,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  arrowLeft: <path d="M19 12H5M11 6l-6 6 6 6" />,
  external: <><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></>,
  receipt: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  wallet: <><rect x="3" y="6" width="18" height="14" rx="3" /><path d="M3 10h18M16 14.5h2" /></>,
  link: <><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" /><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
};

export function Icon({ name, size = 16, className }: { name: keyof typeof PATHS | string; size?: number; className?: string }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>{PATHS[name]}</svg>;
}

/** Long explanations stay in the page (and in the DOM) but collapsed: one short line visible, the detail on demand. */
export function More({ label = "Learn more", children, testid, className }: { label?: string; children: ReactNode; testid?: string; className?: string }) {
  return (
    <details className={`group text-sm ${className ?? ""}`} {...(testid ? { "data-testid": testid } : {})}>
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-semibold text-brand [&::-webkit-details-marker]:hidden">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true" className="transition-transform group-open:rotate-90"><path d="m9 6 6 6-6 6" /></svg>
        {label}
      </summary>
      <div className="mt-2 text-soft">{children}</div>
    </details>
  );
}
