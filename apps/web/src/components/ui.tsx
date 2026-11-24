/** UI primitives. Every on-chain / registration / refusal string is rendered as React TEXT (never as HTML). */
import { useState, type ReactNode } from "react";
import type { LedgerNetwork } from "@chainpe/ledger";
import { short, txUrl } from "../lib/net";

export function Badge({ tone, children, title }: { tone: "ok" | "bad" | "warn" | "plain"; children: ReactNode; title?: string }) {
  const c = { ok: "text-ok border-ok", bad: "text-bad border-bad", warn: "text-warn border-warn", plain: "text-soft border-rule" }[tone];
  return <span title={title} className={`inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[0.8rem] font-semibold leading-none whitespace-nowrap ${c}`}>{children}</span>;
}

export function Hash({ value, full }: { value?: string; full?: boolean }) {
  const [copied, setCopied] = useState(false);
  if (!value) return <span className="text-soft">—</span>;
  return (
    <button type="button" className="hash cursor-copy text-left hover:underline" title={`${value} (copy)`} onClick={() => void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); })}>
      {full ? value : short(value)}{copied ? " ✓" : ""}
    </button>
  );
}

/** A tx link: explorer when the network has one, otherwise "local" (rehearsal chains have no explorer). */
export function Tx({ net, chainId, tx, label }: { net: LedgerNetwork; chainId: number; tx?: string; label?: string }) {
  if (!tx) return <span className="text-soft">—</span>;
  const u = txUrl(net, chainId, tx);
  const text = label ?? short(tx);
  return u ? <a href={u} target="_blank" rel="noopener noreferrer" className="hash">{text}</a> : <span className="hash" title={`${tx} (local chain, no explorer)`}>{text} <span className="text-soft">(local)</span></span>;
}

export function Section({ title, id, aside, children }: { title: string; id?: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="mt-12 first:mt-0">
      <div className="flex flex-wrap items-baseline justify-between gap-3 border-b-2 border-ink pb-2">
        <h2 className="text-[1.35rem] font-bold tracking-tight">{title}</h2>
        {aside ? <div className="text-sm text-soft">{aside}</div> : null}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="border border-dashed border-rule px-4 py-5 text-soft">{children}</p>;
}

export function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === "dark");
  return (
    <button type="button" className="rounded-sm border border-rule px-2.5 py-1 text-sm" onClick={() => {
      const next = !dark;
      setDark(next);
      document.documentElement.dataset.theme = next ? "dark" : "light";
      localStorage.setItem("chainpe-theme", next ? "dark" : "light");
    }}>{dark ? "Light theme" : "Dark theme"}</button>
  );
}
