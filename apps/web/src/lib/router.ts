/** Hash router (ADR-011 D1): a few routes, no server rewrites on any static host. Aliases (docs/internal-pages/PLAN.md §5)
 *  resolve to their canonical hash and are rewritten with location.replace, so they add no history entry. */
import { useEffect, useState } from "react";

export type Route = { page: "landing" | "try" | "proof" | "card" | "attacks" | "mandate" | "agents" | "agent" | "developers" | "notfound"; arg?: string };

const HEX32 = /^0x[0-9a-fA-F]{64}$/;

/** The canonical hash for an alias, or null when `h` is already canonical. */
export function canonicalHash(h: string): string | null {
  const p = h.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [a, b] = p;
  if (a === "card" && b) return `#/proof/card/${b}`; // frontend.md wording
  if (a === "agent" && b) return `#/agents/${b}`;
  if (a === "app") return "#/mandate"; // the earlier console plan's URLs (#/app, #/app/*) → the one console page
  return null;
}

export function parseHash(h: string): Route {
  const c = canonicalHash(h);
  if (c) return parseHash(c);
  const p = h.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (!p.length) return { page: "landing" };
  const [a, b] = p;
  if (a === "proof" && b === "card") return p[2] && HEX32.test(p[2]) ? { page: "card", arg: p[2].toLowerCase() } : { page: "notfound", arg: "bad receipt hash" };
  if (a === "proof") return b ? (HEX32.test(b) ? { page: "proof", arg: b.toLowerCase() } : { page: "notfound", arg: "bad receipt hash" }) : { page: "proof" };
  if (a === "agents") return b ? (/^\d{1,20}$/.test(b) ? { page: "agent", arg: BigInt(b).toString() } : { page: "notfound", arg: "bad agent id" }) : { page: "agents" };
  if (a === "mandate") return b ? (HEX32.test(b) ? { page: "mandate", arg: b.toLowerCase() } : { page: "notfound", arg: "bad mandate id" }) : { page: "mandate" };
  if (a === "attacks") return { page: a, ...(b ? { arg: b } : {}) };
  if (a === "try") return { page: "try" };
  if (a === "developers" && !b) return { page: "developers" };
  return { page: "notfound" };
}

/** Where pasted text should go: a receipt hash → its Card, digits → an agent, otherwise null. A 32-byte value can be a
 *  receipt or a mandate; the caller says which. */
export function pasteTarget(text: string, kind: "receipt" | "mandate" = "receipt"): string | null {
  const t = text.trim();
  if (HEX32.test(t)) return kind === "mandate" ? `#/mandate/${t.toLowerCase()}` : `#/proof/card/${t.toLowerCase()}`;
  if (/^#?\d{1,20}$/.test(t)) return `#/agents/${BigInt(t.replace("#", "")).toString()}`;
  return null;
}

export function useRoute(): Route {
  const [r, setR] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const f = () => {
      const c = canonicalHash(location.hash);
      if (c) location.replace(c);
      setR(parseHash(location.hash));
      scrollTo({ top: 0 });
    };
    const c = canonicalHash(location.hash);
    if (c) location.replace(c);
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  return r;
}
