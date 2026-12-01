/** UI primitives. Every on-chain / registration / refusal string is rendered as React TEXT (never as HTML). */
import { useState, type ReactNode } from "react";
import type { LedgerNetwork } from "@chainpe/ledger";
import { short, txUrl } from "../lib/net";
import logoMark from "../logo-mark.png";

export function Badge({ tone, children, title }: { tone: "ok" | "bad" | "warn" | "plain"; children: ReactNode; title?: string }) {
  return <span title={title} className={`badge badge-${tone}`}>{children}</span>;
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
    <section id={id} className="mt-14 first:mt-0">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <h2 className="flex items-center gap-3 text-[1.6rem] font-bold leading-tight"><span aria-hidden="true" className="h-6 w-1.5 rounded-full bg-gradient-to-b from-[#3d86f5] to-[#1243cb]" />{title}</h2>
        {aside ? <div className="max-w-[60ch] text-sm text-soft">{aside}</div> : null}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-rule bg-sheet px-5 py-6 text-soft">{children}</p>;
}

export function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === "dark");
  return (
    <button type="button" className="btn btn-ghost" aria-label={dark ? "Switch to the light theme" : "Switch to the dark theme"} onClick={() => {
      const next = !dark;
      setDark(next);
      document.documentElement.dataset.theme = next ? "dark" : "light";
      localStorage.setItem("chainpe-theme", next ? "dark" : "light");
    }}>{dark ? "☀ Light" : "☾ Dark"}</button>
  );
}

/** The four-circle ChainPe mark (same as the landing). */
export function Mark({ size = 40 }: { size?: number }) {
  return (
    <span className="orb logo-orb" style={{ width: size, height: size }}>
      <img src={logoMark} width={Math.round(size * 0.72)} height={Math.round(size * 0.72)} alt="" aria-hidden="true" draggable={false} />
    </span>
  );
}

/** The blue gradient band that opens every page. */
export function PageHero({ eyebrow, title, lede, children, testid }: { eyebrow: string; title: ReactNode; lede?: ReactNode; children?: ReactNode; testid?: string }) {
  return (
    <header className="hero rise px-6 pt-10 pb-10 sm:px-10 sm:pt-14 sm:pb-12" data-testid={testid}>
      <span className="hero-chip"><Mark size={24} />{eyebrow}</span>
      <h1 className="mt-5 max-w-[22ch] text-[2.3rem] font-[650] leading-[1.12] sm:text-[3.1rem]">{title}</h1>
      {lede ? <p className="lede mt-4 max-w-[64ch] text-[1.1rem] leading-relaxed">{lede}</p> : null}
      {children ? <div className="mt-6">{children}</div> : null}
    </header>
  );
}
