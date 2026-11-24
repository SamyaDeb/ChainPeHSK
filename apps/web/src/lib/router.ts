/** Hash router (ADR-011 D1): ~6 routes, no server rewrites on any static host. */
import { useEffect, useState } from "react";

export type Route = { page: "landing" | "try" | "proof" | "card" | "attacks" | "mandate" | "agents" | "agent" | "notfound"; arg?: string };

const HEX32 = /^0x[0-9a-fA-F]{64}$/;

export function parseHash(h: string): Route {
  const p = h.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (!p.length) return { page: "landing" };
  const [a, b] = p;
  if (a === "proof" && b === "card") return p[2] && HEX32.test(p[2]) ? { page: "card", arg: p[2].toLowerCase() } : { page: "notfound", arg: "bad receipt hash" };
  if (a === "proof") return b ? (HEX32.test(b) ? { page: "proof", arg: b.toLowerCase() } : { page: "notfound", arg: "bad receipt hash" }) : { page: "proof" };
  if (a === "agents") return b ? (/^\d{1,20}$/.test(b) ? { page: "agent", arg: BigInt(b).toString() } : { page: "notfound", arg: "bad agent id" }) : { page: "agents" };
  if (a === "mandate") return b ? (HEX32.test(b) ? { page: "mandate", arg: b.toLowerCase() } : { page: "notfound", arg: "bad mandate id" }) : { page: "mandate" };
  if (a === "attacks") return { page: a, ...(b ? { arg: b } : {}) };
  if (a === "try") return { page: "try" };
  return { page: "notfound" };
}

export function useRoute(): Route {
  const [r, setR] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const f = () => setR(parseHash(location.hash));
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  return r;
}
