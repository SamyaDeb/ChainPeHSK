import type { Metadata } from "next";
import { PAGES, REPO, docHref } from "@/lib/docs";
import { link } from "@/lib/links";
import DocsNav from "@/components/docs/DocsNav";
import "./docs.css";

export const metadata: Metadata = {
  title: { default: "Developer docs · ChainPe", template: "%s · ChainPe docs" },
  description: "Step-by-step guides for selling an API to AI agents, buying with the ChainPe SDK, Claude Desktop (MCP) and A2A on HashKey Chain.",
};

const GROUPS = ["Start", "Guides", "Look up"] as const;

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  const nav = GROUPS.map((g) => ({ group: g, items: PAGES.filter((p) => p.group === g).map((p) => ({ href: docHref(p.slug), label: p.nav })) }));
  return (
    <div className="docs">
      <header className="docs-top">
        <a href="/" className="docs-brand">
          <span className="docs-orb"><img src="/logo-mark.png" alt="" width={26} height={26} /></span>
          ChainPe <span className="docs-brand-sub">Docs</span>
        </a>
        <nav className="docs-toplinks" aria-label="Site">
          <a href={link.proof}>Proof</a>
          <a href={link.agents}>Agents</a>
          <a href={REPO} target="_blank" rel="noopener">GitHub</a>
          <a className="docs-launch" href={link.app}>Launch App</a>
        </nav>
      </header>
      <div className="docs-body">
        <DocsNav groups={nav} />
        {children}
      </div>
    </div>
  );
}
