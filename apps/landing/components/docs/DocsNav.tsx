"use client";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

type Group = { group: string; items: { href: string; label: string }[] };

/** Sidebar on wide screens; a collapsible "Menu" on phones. Also wires the copy buttons on code blocks. */
export default function DocsNav({ groups }: { groups: Group[] }) {
  const path = (usePathname() ?? "").replace(/\/$/, "").replace(/\.html$/, "") || "/docs";
  const [open, setOpen] = useState(false);
  const current = groups.flatMap((g) => g.items).find((i) => i.href === path);

  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    const onClick = async (e: MouseEvent) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-copy]");
      if (!b) return;
      const el = b.closest(".code")?.querySelector("code");
      try {
        await navigator.clipboard.writeText(el?.textContent ?? "");
        b.textContent = "Copied";
      } catch {
        // no clipboard access: select the code so the reader can copy it with the keyboard
        if (el) {
          const r = document.createRange();
          r.selectNodeContents(el);
          const s = getSelection();
          s?.removeAllRanges();
          s?.addRange(r);
        }
        b.textContent = "Selected";
      }
      setTimeout(() => (b.textContent = "Copy"), 1600);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  return (
    <aside className="docs-side">
      <button type="button" className="docs-menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span>{current?.label ?? "Menu"}</span>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 5l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      <nav className={`docs-sidenav${open ? " open" : ""}`} aria-label="Documentation">
        {groups.map((g) => (
          <div key={g.group} className="docs-group">
            <div className="docs-group-title">{g.group}</div>
            <ul>
              {g.items.map((i) => (
                <li key={i.href}>
                  <a href={i.href} aria-current={i.href === path ? "page" : undefined}>{i.label}</a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );
}
