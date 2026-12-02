/**
 * Discovery (ARB packages/chainpe-sdk identity.ts/discovery.ts, adapted): ERC-8004 `Registered` events → tokenURI →
 * registration file (data:, https; http only for loopback in local mode — ADR-005 D7) → `io.chainpe` block +
 * getAgentWallet → payment-backed reputation (raw vs backed counts, DATA-FORMATS §9).
 */
import { getAddress, type Address, type Hex, type PublicClient, type Abi } from "viem";
import { getEventsChunked } from "@chainpe/node-kit";
import { IDENTITY_REGISTRY_ABI } from "@chainpe/core";
import { reputationOf, type ReputationSummary } from "@chainpe/ledger";
export { reputationOf };

export interface RegistrationFile {
  type: string;
  name: string;
  description?: string;
  services?: { name: string; endpoint: string; version?: string }[];
  active?: boolean;
  registrations?: { agentId: number; agentRegistry: string }[];
  "io.chainpe"?: { settlement: "hsp" | "direct-hsk"; merchantName: string; priceUsd: string; paymentNetworks: string[]; routes?: { method: string; path: string; priceUsd: string }[]; tag?: string };
}

export interface SellerCandidate {
  agentId: bigint;
  name: string;
  endpoint: string;
  baseUrl: string;
  agentWallet: Address;
  agentURI: string;
  settlement: "hsp" | "direct-hsk";
  priceUsd: string;
  tag?: string;
  routes: { method: string; path: string; priceUsd: string }[];
  reputation: ReputationSummary;
}

const MAX_FILE = 64 * 1024;
/** on-chain data: URIs are capped tighter (ADR-007 D5) */
const MAX_DATA_FILE = 8 * 1024;

export async function loadRegistration(uri: string, opts: { allowLoopbackHttp: boolean; timeoutMs?: number }): Promise<RegistrationFile> {
  let text: string;
  if (uri.startsWith("data:")) {
    const m = /^data:application\/json(;charset=utf-8)?(;base64)?,(.*)$/s.exec(uri);
    if (!m) throw new Error("unsupported data: URI");
    text = m[2] ? Buffer.from(m[3]!, "base64").toString("utf8") : decodeURIComponent(m[3]!);
  } else {
    const u = new URL(uri);
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
    if (u.protocol === "http:" && !(loopback && opts.allowLoopbackHttp)) throw new Error(`refusing ${uri}: http only for loopback in local mode`);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`refusing scheme ${u.protocol}`);
    if (u.protocol === "https:" && loopback && !opts.allowLoopbackHttp) throw new Error("refusing loopback URI outside local mode");
    const r = await fetch(u, { signal: AbortSignal.timeout(opts.timeoutMs ?? 5000), redirect: "error" });
    if (!r.ok) throw new Error(`registration file HTTP ${r.status}`);
    text = await r.text();
  }
  if (text.length > MAX_FILE) throw new Error("registration file too large");
  if (uri.startsWith("data:") && text.length > MAX_DATA_FILE) throw new Error("data: registration file too large (ADR-007 D5 cap 8 KiB)");
  const j = JSON.parse(text) as RegistrationFile;
  if (!j || typeof j.name !== "string" || !String(j.type).includes("eip-8004")) throw new Error("not an ERC-8004 registration file");
  return j;
}

/** Feedback file (DATA-FORMATS §9) as posted by the buyer SDK. */
export interface FeedbackFile {
  agentRegistry: string;
  agentId: number;
  clientAddress: string;
  createdAt: string;
  value: number;
  valueDecimals: number;
  tag1: string;
  tag2: string;
  endpoint: string;
  proofOfPayment: { fromAddress: string; toAddress: string; chainId: string; txHash: string };
  "io.chainpe": { receiptHash: Hex; paymentRequestId: string; mandateId: Hex };
}

export type { Registries } from "@chainpe/ledger";
import type { Registries } from "@chainpe/ledger";

/** A seller as its ERC-8004 registration states it, without the (log-scan heavy) reputation summary. */
export type SellerListing = Omit<SellerCandidate, "reputation">;

/** One agent → its listing: tokenURI → registration file → `io.chainpe` block + getAgentWallet. Throws on a bad agent. */
export async function listingOf(pub: PublicClient, reg: Registries, agentId: bigint, opts: { allowLoopbackHttp: boolean; tag?: string }): Promise<SellerListing> {
  const uri = (await pub.readContract({ address: reg.identity, abi: IDENTITY_REGISTRY_ABI, functionName: "tokenURI", args: [agentId] })) as string;
  const file = await loadRegistration(uri, { allowLoopbackHttp: opts.allowLoopbackHttp });
  const cp = file["io.chainpe"];
  if (!cp || file.active === false) throw new Error("no io.chainpe block / inactive");
  if (opts.tag && cp.tag !== opts.tag) throw new Error(`tag ${cp.tag} ≠ ${opts.tag}`);
  const wallet = getAddress((await pub.readContract({ address: reg.identity, abi: IDENTITY_REGISTRY_ABI, functionName: "getAgentWallet", args: [agentId] })) as Address);
  if (wallet === "0x0000000000000000000000000000000000000000") throw new Error("agentWallet unset");
  const endpoint = file.services?.find((s) => s.name === "web")?.endpoint;
  if (!endpoint) throw new Error("no web endpoint");
  const u = new URL(endpoint);
  // ADR-019 b-5: route paths from the (untrusted) registration file must be plain paths on the seller's host
  const plain = (x: unknown) => typeof x === "string" && /^\/(?!\/)[A-Za-z0-9/_.~-]{0,80}$/.test(x);
  const routes = (cp.routes ?? [{ method: "POST", path: u.pathname, priceUsd: cp.priceUsd }]).filter((r) => plain(r.path) && /^(GET|POST|PUT)$/.test(String(r.method)) && /^\d{1,4}(\.\d{1,6})?$/.test(String(r.priceUsd)));
  if (!routes.length) throw new Error("no valid route in the registration file");
  return { agentId, name: file.name, endpoint, baseUrl: sellerBaseOf(u, cp.routes ? routes : []), agentWallet: wallet, agentURI: uri, settlement: cp.settlement, priceUsd: cp.priceUsd, ...(cp.tag ? { tag: cp.tag } : {}), routes };
}

/**
 * The seller's base URL, path prefix included. A seller behind a reverse proxy (e.g. nginx `/translate-en-kr/` →
 * 127.0.0.1:8812/) publishes `web` = `<publicUrl><route0.path>`, so the base is the `web` endpoint minus the route
 * path it ends with. Routes are tried in order (the seller writes route 0); with no explicit route list — or no
 * route that is a suffix of the endpoint — the base is the bare origin and the route is the endpoint's own path.
 */
export function sellerBaseOf(endpoint: URL | string, routes: { path: string }[]): string {
  const u = typeof endpoint === "string" ? new URL(endpoint) : endpoint;
  const origin = `${u.protocol}//${u.host}`;
  for (const r of routes) {
    if (r.path.length > 1 && u.pathname.endsWith(r.path)) {
      const prefix = u.pathname.slice(0, -r.path.length).replace(/\/+$/, "");
      if (prefix === "" || /^(\/[A-Za-z0-9_.~-]+)+$/.test(prefix)) return `${origin}${prefix}`;
    }
  }
  return origin;
}

/** `base` (an origin, optionally with a path prefix) + a plain route path. Unlike `new URL(path, base)`, the
 *  base's path prefix is kept: (`https://h/translate-en-kr`, `/translate`) → `https://h/translate-en-kr/translate`. */
export function sellerUrl(base: string, path: string): URL {
  const b = new URL(base);
  return new URL(`${b.protocol}//${b.host}${b.pathname.replace(/\/+$/, "")}${path}`);
}

/** Listings for KNOWN agent ids — no `Registered` log scan, no reputation (callers that do not rank sellers). */
export async function discoverIds(pub: PublicClient, reg: Registries, ids: bigint[], opts: { allowLoopbackHttp: boolean }): Promise<{ sellers: SellerListing[]; skipped: { agentId: bigint; reason: string }[] }> {
  const sellers: SellerListing[] = [];
  const skipped: { agentId: bigint; reason: string }[] = [];
  for (const agentId of [...new Set(ids)]) {
    try {
      sellers.push(await listingOf(pub, reg, agentId, opts));
    } catch (e) {
      skipped.push({ agentId, reason: (e as Error).message });
    }
  }
  return { sellers, skipped };
}

export async function discover(pub: PublicClient, reg: Registries, opts: { allowLoopbackHttp: boolean; tag?: string }): Promise<{ sellers: SellerCandidate[]; skipped: { agentId: bigint; reason: string }[] }> {
  const logs = await getEventsChunked(pub, { address: reg.identity, abi: IDENTITY_REGISTRY_ABI as unknown as Abi, eventName: "Registered", fromBlock: reg.fromBlock ?? 0n });
  const ids = [...new Set(logs.map((l) => (l.args as { agentId: bigint }).agentId))];
  const sellers: SellerCandidate[] = [];
  const skipped: { agentId: bigint; reason: string }[] = [];
  for (const agentId of ids) {
    try {
      const l = await listingOf(pub, reg, agentId, opts);
      sellers.push({ ...l, reputation: await reputationOf(pub, reg, agentId, l.agentWallet) });
    } catch (e) {
      skipped.push({ agentId, reason: (e as Error).message });
    }
  }
  return { sellers, skipped };
}
