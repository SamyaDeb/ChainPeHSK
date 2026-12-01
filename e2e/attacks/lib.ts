/**
 * Attack harness (Phase 4 §3.4): each attack runs against the stack `testnet:up` started (public testnet, or the local
 * rehearsal chains with CHAINPE_REHEARSAL=1), asserts the defence, and appends an evidence record to
 * .data/<profile>/attacks.jsonl — `ledger:cron` publishes it and /proof's attack panel shows it.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { getAddress, type Hex } from "viem";
import type { AttackEvidence } from "@chainpe/ledger";
import { mainnet, rehearsal } from "../../scripts/lib/profile.js";
import { paths } from "../../scripts/lib/stack.js";
import type { Ctx } from "../lib/testnet.js";

export { check, main, setup, short, step, summary, evidence, registerMandate, writeEvidenceMarkdown } from "../lib/testnet.js";

export function recordAttack(c: Ctx, ev: Omit<AttackEvidence, "at" | "network" | "mock">): AttackEvidence {
  const rec: AttackEvidence = { ...ev, at: new Date().toISOString(), network: rehearsal() ? "rehearsal" : mainnet() ? "mainnet" : "testnet", mock: c.stack.hspMode !== "live" };
  mkdirSync(paths().shared, { recursive: true });
  appendFileSync(join(paths().shared, "attacks.jsonl"), JSON.stringify(rec) + "\n");
  return rec;
}

export function sellerCandidate(c: Ctx, slug: string) {
  const s = c.stack.sellers.find((x) => x.slug === slug);
  if (!s) throw new Error(`seller ${slug} not in the running stack`);
  return s;
}

/** A discovered candidate for `slug`, pointed at the local seller URL (as testnet-hsp does). */
export async function candidate(c: Ctx, slug: string) {
  const s = sellerCandidate(c, slug);
  const { sellers } = await c.buyer.discover();
  const cand = sellers.find((x) => x.agentId.toString() === s.agentId && x.settlement === s.settlement);
  if (!cand) throw new Error(`seller ${slug} (#${s.agentId}) not discovered`);
  return { ...cand, baseUrl: s.url, endpoint: s.url };
}

export const REQUESTS: Record<string, { path: string; body: string }> = {
  "kr-market-data": { path: "/brief", body: JSON.stringify({ markets: ["KRW-BTC"] }) },
  "translate-en-kr": { path: "/translate", body: JSON.stringify({ text: "Your order shipped." }) },
  "sanctions-screen": { path: "/screen", body: JSON.stringify({ address: "0x0000000000000000000000000000000000000001" }) },
};

/** Guardian GET (authenticated) — the attack scripts read the Guardian's record of what happened. */
export async function guardianGet<T>(c: Ctx, path: string): Promise<{ status: number; json: T }> {
  const r = await fetch(new URL(path, c.stack.guardian.url), { headers: { authorization: `Bearer ${c.stack.guardian.apiToken}` } });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as T };
}
export async function guardianPost<T>(c: Ctx, path: string, body: unknown): Promise<{ status: number; json: T }> {
  const r = await fetch(new URL(path, c.stack.guardian.url), { method: "POST", headers: { authorization: `Bearer ${c.stack.guardian.apiToken}`, "content-type": "application/json" }, body: JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as T };
}

/** true if MandateRegistry has ANY reservation for this checkout (a Reserved event naming it). */
export async function reservedFor(c: Ctx, checkoutHash: Hex, fromBlock: bigint): Promise<boolean> {
  const { getEventsChunked, MANDATE_REGISTRY_ABI } = await import("@chainpe/core");
  const logs = await getEventsChunked(c.hsk, { address: getAddress(c.manifest.contracts.MandateRegistry!.address), abi: MANDATE_REGISTRY_ABI as never, eventName: "Reserved", args: { checkoutHash }, fromBlock });
  return logs.length > 0;
}
