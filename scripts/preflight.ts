/**
 * Phase 3 preflight — READ-ONLY go/no-go table (writes only .data/<profile>/preflight.json):
 *  - every configured RPC: reachability, eth_chainId, latest block, latency
 *  - every role address: native + USDC balance vs the declared Phase 3 minimum
 *  - USDC name()/version()/DOMAIN_SEPARATOR on each payment chain (and our Bridged USDC mock on 133) vs expectations
 *  - the live-HSP allowlist gate (docs/MANUAL-TASKS.md line; egress IP checked ONLY if that line exists) + Cloudflare latch
 *  - co-signer /health, session spend so far
 *
 *   npm run preflight                 read-only
 *   npm run preflight -- --init       ALSO: generate missing role keys into .env / .env.cosigner (backup first, never
 *                                      overwrite) and run the testnet MPC keygen (two separate processes)
 *   CHAINPE_REHEARSAL=1 …             the same against the local rehearsal nodes
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, formatEther, formatUnits, hashDomain, http, type Address, type PublicClient } from "viem";
import { MOCK_USDC_ABI } from "@chainpe/core";
import {
  ROOT, ROLES, MPC_PAYER_ROLE, SEPOLIA_ROLES, SEPOLIA_MPC_PAYER, BASE_SEPOLIA, ETH_SEPOLIA, HSK_TESTNET, PUBLIC_USDC, EXPECTED_USDC_DOMAIN, EXPECTED_HSK_USDC_DOMAIN, EXPLORER,
  loadEnv, loadCosignerEnv, rpcs, roleAddress, readManifest, rehearsal, mainnet, type RoleDef,
} from "./lib/profile.js";
import { batchSessionStart, doneBudget, DIRECT_PENDING_LINE, floorLines, ledgerGasSince, manifestSetupDone, remainingFloorsApply, TESTNET_DIRECT_EVIDENCE, validatePlan, type FloorLine, type GasTable, type JournalRow, type Tier } from "./lib/evidence-plan.js";
import { defaultStackConfig, ensureKeys, mpcAddress, mpcKeygen, paths, ports, profileName } from "./lib/stack.js";
import { SpendLedger } from "@chainpe/node-kit";
import { familyFetch, parseEgressProxy, parseIpFamily, type EgressProxy } from "@chainpe/hsp";

const args = process.argv.slice(2);
const init = args.includes("--init");
const quiet = args.includes("--quiet");
const say = (s: string) => {
  if (!quiet) console.log(s);
};

export interface Preflight {
  at: string;
  profile: string;
  rpcs: { chainId: number; url: string; ok: boolean; reported?: number; block?: string; ms?: number; error?: string }[];
  roles: { role: string; address?: string; balances: Record<string, string>; needs: string[]; funded: boolean }[];
  tokens: { chainId: number; address: string; name?: string; version?: string; domainOk: boolean; expected: string; error?: string }[];
  gate: { allowlistLine: boolean; ips: string[]; egressIp?: string; ipMatch: boolean; cloudflareLatched: boolean; open: boolean; reason: string };
  cosigner: { url: string; ok: boolean; detail?: string };
  spend: ReturnType<SpendLedger["report"]>;
  ready: { deploy: boolean; register: boolean; hspE2e: boolean; direct: boolean; rogue: boolean; refusal: boolean; sepoliaE2e: boolean };
  /** Phase 7 A3: the Eth Sepolia rows (kept apart: they gate only `sepoliaE2e`) */
  sepolia: { role: string; address?: string; balances: Record<string, string>; needs: string[]; funded: boolean }[];
  /** Phase 7 A7: the direct-rail payer's Bridged USDC on the HSK chain (mainnet: the real 0x054e…8D0a) */
  directPayer?: { address: string; token: string; balance: string; need: string; ok: boolean };
  /** ADR-028 (G11): mainnet only — neither the Guardian nor the co-signer may read 177 from public RPCs alone */
  mainnetRpc: MainnetRpcCheck;
  fundingTasks: string[];
  /** ADR-032/033 (mainnet lean only): each HSK floor as `budget − done (planned)`, with the ACTUAL ledger spend of the batch
   *  session beside it (the number the tier cap trusts); wei strings */
  floors?: { tier: Tier; since?: string; sessionSpent: string; rows: { role: string; budget: string; done: string; need: string; actualSpent?: string }[] };
  /** ADR-033: the direct rail's honest status line when it cannot run on mainnet (no USDC.e) */
  directRail?: string;
}

// ------------------------------------------------------------------ ADR-028: keyed 177 RPC (pure, unit-tested)
export const OFFICIAL_HSK_MAINNET_RPC = "https://mainnet.hsk.xyz";

/**
 * Is this 177 RPC a shared public endpoint (no key)? `official` = mainnet.hsk.xyz (any path: rate-limits and banned our IP,
 * ADR-025 O7); `public` = the bare `https://hashkey.drpc.org` (the profile's default fallback, the same shared free tier — a
 * drpc URL WITH a key in its path or query counts as keyed); `invalid` = not a URL. Anything else is treated as keyed.
 */
export function publicHskRpc(url: string): "official" | "public" | "invalid" | undefined {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return "invalid";
  }
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (host === "mainnet.hsk.xyz") return "official";
  if (host === "hashkey.drpc.org" && (u.pathname === "" || u.pathname === "/") && !u.search) return "public";
  return undefined;
}

export interface MainnetRpcSide {
  side: "guardian" | "cosigner";
  /** where the list came from (env names, never values) */
  source: string;
  /** hosts only — a keyed URL carries its key in the path/query, which is never printed */
  hosts: string[];
  applicable: boolean;
  ok: boolean;
  reason: string;
}
export interface MainnetRpcCheck {
  applicable: boolean;
  ok: boolean;
  sides: MainnetRpcSide[];
}

const hostOnly = (u: string): string => {
  try {
    // a provider may put the key in the leftmost label (<key>.rpc.example): mask long labels, never print a key
    return new URL(u.trim()).host.split(".").map((l, i) => (i === 0 && l.length > 20 ? `${l.slice(0, 4)}…` : l)).join(".");
  } catch {
    return "(invalid URL)";
  }
};

/**
 * ADR-028 — PURE. On `mainnet` each side's 177 RPC list (in priority order) must have a KEYED primary: NO-GO when the list
 * is empty or its first entry is a public endpoint (`publicHskRpc`), i.e. when it would read 177 from public RPCs only or
 * first. For the co-signer, GO also notes when `COSIGNER_HSK_RPC_URL_2` is not the official RPC (ADR-028: the second RPC
 * every read is cross-checked against). `cosigner: undefined` = no co-signer in use (CHAINPE_SIGNER=local, fallback (c)).
 * testnet / rehearsal: not applicable (always ok).
 */
export function checkMainnetRpcs(o: {
  network: "mainnet" | "testnet" | "rehearsal";
  guardian: string[];
  guardianSource: string;
  cosigner?: string[];
  cosignerSource: string;
}): MainnetRpcCheck {
  const applicable = o.network === "mainnet";
  const side = (name: MainnetRpcSide["side"], list: string[] | undefined, source: string, primaryEnv: string): MainnetRpcSide => {
    const urls = (list ?? []).map((x) => x.trim()).filter(Boolean);
    const hosts = urls.map(hostOnly);
    if (!applicable) return { side: name, source, hosts, applicable: false, ok: true, reason: `n/a (${o.network}: ADR-028 applies to HSK mainnet 177 only)` };
    if (list === undefined) return { side: name, source, hosts, applicable: false, ok: true, reason: "n/a (CHAINPE_SIGNER=local: no co-signer, detection only)" };
    if (!urls.length) return { side: name, source, hosts, applicable: true, ok: false, reason: `no 177 RPC configured — set ${primaryEnv}=<keyed 177 RPC> (ADR-028)` };
    const kinds = urls.map(publicHskRpc);
    if (kinds[0]) {
      const only = kinds.every(Boolean);
      return {
        side: name, source, hosts, applicable: true, ok: false,
        reason: `${only ? "only public 177 RPCs" : "the primary 177 RPC is public"} (${hosts[0]}${kinds[0] === "invalid" ? "" : `: ${kinds[0]}`}) — mainnet.hsk.xyz rate-limits and banned our IP under this load (ADR-025 O7); set ${primaryEnv}=<keyed 177 RPC> (ADR-028)`,
      };
    }
    const notes: string[] = [];
    if (name === "cosigner" && (urls.length < 2 || publicHskRpc(urls[1]!) !== "official")) notes.push(`set COSIGNER_HSK_RPC_URL_2=${OFFICIAL_HSK_MAINNET_RPC} as the cross-check RPC`);
    return { side: name, source, hosts, applicable: true, ok: true, reason: `keyed primary ${hosts[0]}${notes.length ? ` — note: ${notes.join("; ")}` : ""}` };
  };
  const sides = [
    side("guardian", o.guardian, o.guardianSource, "HSK_MAINNET_RPC_URL"),
    side("cosigner", o.cosigner, o.cosignerSource, "COSIGNER_HSK_RPC_URL"),
  ];
  return { applicable: sides.some((x) => x.applicable), ok: sides.every((x) => x.ok), sides };
}

/** a decimal ether string (as preflight prints balances) → wei */
const parseEtherSafe = (x: string): bigint => {
  const [i, d = ""] = x.split(".");
  return BigInt(i || "0") * 10n ** 18n + BigInt((d + "0".repeat(18)).slice(0, 18) || "0");
};

const hostOf = (u: string) => (rehearsal() ? u : new URL(u).host);

async function rpcCheck(chainId: number, url: string): Promise<Preflight["rpcs"][number]> {
  const t0 = Date.now();
  try {
    const pub = createPublicClient({ transport: http(url, { timeout: 8000, retryCount: 0 }) });
    const [id, block] = await Promise.all([pub.getChainId(), pub.getBlockNumber()]);
    return { chainId, url: hostOf(url), ok: id === chainId, reported: id, block: block.toString(), ms: Date.now() - t0, ...(id !== chainId ? { error: `reports ${id}` } : {}) };
  } catch (e) {
    return { chainId, url: hostOf(url), ok: false, ms: Date.now() - t0, error: (e as Error).message.split("\n")[0]!.slice(0, 100) };
  }
}

async function tokenCheck(pub: PublicClient | undefined, chainId: number, token: Address, exp: { name: string; version: string }): Promise<Preflight["tokens"][number]> {
  const expected = `"${exp.name}"/"${exp.version}"`;
  if (!pub) return { chainId, address: token, domainOk: false, expected, error: "no RPC" };
  try {
    const [name, version, sep] = await Promise.all([
      pub.readContract({ address: token, abi: MOCK_USDC_ABI, functionName: "name" }) as Promise<string>,
      pub.readContract({ address: token, abi: MOCK_USDC_ABI, functionName: "version" }) as Promise<string>,
      pub.readContract({ address: token, abi: MOCK_USDC_ABI, functionName: "DOMAIN_SEPARATOR" }) as Promise<string>,
    ]);
    const mine = hashDomain({ domain: { name: exp.name, version: exp.version, chainId: BigInt(chainId), verifyingContract: token }, types: { EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }] } });
    return { chainId, address: token, name, version, expected, domainOk: name === exp.name && version === exp.version && mine.toLowerCase() === sep.toLowerCase() };
  } catch (e) {
    return { chainId, address: token, domainOk: false, expected, error: (e as Error).message.split("\n")[0]!.slice(0, 100) };
  }
}

/** The exact gate line (must start a line): `ALLOWLIST: CONFIRMED <ip1>, <ip2>; merchant_name=<name>`. */
export function parseAllowlist(text: string): { ips: string[]; merchantName: string } | undefined {
  const m = /^ALLOWLIST: CONFIRMED (.+?);\s*merchant_name=(.+)$/m.exec(text);
  if (!m) return undefined;
  const ips = m[1]!.split(",").map((x) => x.trim()).filter(Boolean);
  return ips.length ? { ips, merchantName: m[2]!.trim() } : undefined;
}

export interface Egress {
  v4?: string;
  v6?: string;
}

/**
 * ADR-010 B18 — PURE gate decision. HSP sees whichever family the process leaves over, so:
 * - pinned (`HSP_IP_FAMILY=4|6`): that family's egress must be known and on the line (HSP calls use only it);
 * - unpinned: BOTH families must be probed and listed (ADR-010 review #3: a failed probe is not proof that the OS
 *   cannot use that family) — a single-stack machine pins its family with HSP_IP_FAMILY instead.
 */
export function decideGate(ips: string[], egress: Egress, pinned?: 4 | 6): { ipMatch: boolean; reason: string } {
  const norm = (x: string) => x.trim().toLowerCase();
  const on = new Set(ips.map(norm));
  if (pinned) {
    const e = pinned === 4 ? egress.v4 : egress.v6;
    if (!e) return { ipMatch: false, reason: `HSP_IP_FAMILY=${pinned} but this machine has no IPv${pinned} egress` };
    return on.has(norm(e)) ? { ipMatch: true, reason: `IPv${pinned} egress ${e} on the line (HSP calls pinned to IPv${pinned})` } : { ipMatch: false, reason: `IPv${pinned} egress ${e} is not on the allowlist line` };
  }
  const seen = (["v4", "v6"] as const).filter((f) => egress[f]).map((f) => [f, egress[f]!] as const);
  if (!seen.length) return { ipMatch: false, reason: "egress IP unknown (no family reachable)" };
  if (seen.length < 2) return { ipMatch: false, reason: `only ${seen.map(([f, ip]) => `${f} ${ip}`).join("")} could be probed — set HSP_IP_FAMILY=${seen[0]![0] === "v4" ? 4 : 6} in .env to pin every HSP call to it (an unprobed family may still carry traffic)` };
  const off = seen.filter(([, ip]) => !on.has(norm(ip)));
  if (off.length) return { ipMatch: false, reason: `egress ${off.map(([f, ip]) => `${f} ${ip}`).join(", ")} not on the allowlist line (add it, or pin HSP_IP_FAMILY to a listed family)` };
  return { ipMatch: true, reason: `egress ${seen.map(([f, ip]) => `${f} ${ip}`).join(", ")} on the line` };
}

/** One plain GET per family to api64.ipify.org (dual-stack) — nothing else is contacted. ADR-026: through the egress
 * proxy when one is set (the same path every live HSP call takes), so the IP checked is the IP HSP sees. */
async function egressOf(family: 4 | 6, proxy?: EgressProxy): Promise<string | undefined> {
  try {
    const r = await familyFetch(family, proxy)("https://api64.ipify.org", { signal: AbortSignal.timeout(proxy ? 10_000 : 5000) });
    const t = (await r.text()).trim();
    return /^[0-9a-f.:]+$/i.test(t) ? t : undefined;
  } catch {
    return undefined; // that family is not usable from here
  }
}

/** Live-HSP gate (Phase 3 §2): only with the exact ALLOWLIST line; the egress IPs are checked once, sending nothing else. */
export async function gateState(env: Record<string, string> = loadEnv()): Promise<Preflight["gate"]> {
  const mt = readFileSync(join(ROOT, "docs/MANUAL-TASKS.md"), "utf8");
  const m = parseAllowlist(mt);
  const latchFile = join(ROOT, ".data/hsp-cloudflare-latch.json");
  const latched = existsSync(latchFile);
  if (!m) return { allowlistLine: false, ips: [], ipMatch: false, cloudflareLatched: latched, open: false, reason: "no `ALLOWLIST: CONFIRMED` line in docs/MANUAL-TASKS.md — HSP_MODE=mock" };
  const ips = m.ips;
  // ADR-010 review #2: ONE source for the pin — the .env value, exactly what scripts/lib/stack.ts writes into every service
  // env (services are spawned with a minimal env, so a shell-only HSP_IP_FAMILY would never reach them)
  const pinned = parseIpFamily(env.HSP_IP_FAMILY);
  if (process.env.HSP_IP_FAMILY !== undefined && process.env.HSP_IP_FAMILY !== env.HSP_IP_FAMILY) {
    return { allowlistLine: true, ips, ipMatch: false, cloudflareLatched: latched, open: false, reason: "HSP_IP_FAMILY is set in the shell but differs from .env — put it in .env (the services read only .env)" };
  }
  if ((process.env.HSP_EGRESS_PROXY ?? "") !== "" && process.env.HSP_EGRESS_PROXY !== env.HSP_EGRESS_PROXY) {
    return { allowlistLine: true, ips, ipMatch: false, cloudflareLatched: latched, open: false, reason: "HSP_EGRESS_PROXY is set in the shell but differs from .env — put it in .env (the services read only .env)" };
  }
  const proxy = parseEgressProxy(env.HSP_EGRESS_PROXY);
  const egress: Egress = {};
  const [v4, v6] = await Promise.all([egressOf(4, proxy), egressOf(6, proxy)]);
  if (v4) egress.v4 = v4;
  if (v6) egress.v6 = v6;
  const d0 = decideGate(ips, egress, pinned);
  const d = proxy ? { ...d0, reason: `${d0.reason} — via egress proxy ${proxy.host}:${proxy.port}${!egress.v4 && !egress.v6 ? " (unreachable: start scripts/hsp-tunnel.sh)" : ""}` } : d0;
  const open = d.ipMatch && !latched;
  const egressIp = [egress.v4, egress.v6].filter(Boolean).join(", ");
  return { allowlistLine: true, ips, ...(egressIp ? { egressIp } : {}), ipMatch: d.ipMatch, cloudflareLatched: latched, open, reason: open ? `open — ${d.reason}` : !d.ipMatch ? d.reason : "Cloudflare latch tripped (.data/hsp-cloudflare-latch.json)" };
}

/**
 * ADR-032 + ADR-033: on HSK mainnet's LEAN tier the HSK floors are the tier's whole batch budget (ADR-027), so the first
 * unit's own gas turned every later script unit NO-GO. Each HSK floor becomes `budget − done`: lowered by the PLANNED cost
 * of the work the batch journal records as done (`doneBudget`) and, for the deployer, of the one-off setup the manifest
 * shows as done (deploy + sellers, Nov 30) — never by the actual spend, never raised. The minimum tier, testnet and
 * rehearsal: unchanged (`remainingFloorsApply`). `floors` carries the honest preflight line per role.
 */
export function mainnetRemainingFloors(defs: RoleDef[], journalFile = join(paths().shared, "evidence-batch.jsonl")): { defs: RoleDef[]; floors: FloorLine[]; tier: Tier } {
  const tier = (process.env.EVIDENCE_TIER === "lean" ? "lean" : "minimum") as Tier;
  const network = rehearsal() ? "rehearsal" : mainnet() ? "mainnet" : "testnet";
  if (!remainingFloorsApply(network, tier)) return { defs, floors: [], tier };
  const plan = validatePlan(JSON.parse(readFileSync(join(ROOT, "ops/phase7/evidence-plan.json"), "utf8")));
  const gas = JSON.parse(readFileSync(join(ROOT, "ops/phase7/gas-table.json"), "utf8")) as GasTable;
  const journal = existsSync(journalFile) ? readFileSync(journalFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as JournalRow) : [];
  const done = doneBudget({ plan, tier, journal, gas, profile: profileName(), setupDone: manifestSetupDone(readManifest(), plan.requirements.sellers) });
  const budgets: Record<string, bigint> = {};
  for (const d of defs) if (d.native?.[HSK_TESTNET] !== undefined) budgets[d.role] = d.native[HSK_TESTNET]!;
  const floors = floorLines(budgets, done);
  return {
    tier,
    floors,
    defs: defs.map((d) => {
      const f = floors.find((x) => x.role === d.role);
      return f && f.done > 0n ? { ...d, native: { ...d.native, [HSK_TESTNET]: f.need } } : d;
    }),
  };
}

/**
 * `unitFloors` (owner decision 2026-12-02, OKX mainnet unit only): for ONE named unit, the listed roles must hold the
 * unit's own cost (+ headroom) instead of the remaining-batch floor. Never used by the batch; callers print it loudly.
 */
export async function runPreflight(opts: { unitFloors?: Partial<Record<string, bigint>> } = {}): Promise<Preflight> {
  const env = loadEnv();
  const r = rpcs(env);
  const manifest = readManifest();
  const rpcRows = await Promise.all([
    ...r.hsk.map((u) => rpcCheck(HSK_TESTNET, u)),
    ...r.base.map((u) => rpcCheck(BASE_SEPOLIA, u)),
    ...r.sepolia.map((u) => rpcCheck(ETH_SEPOLIA, u)),
    rpcCheck(BASE_SEPOLIA, r.cosignerBase),
    ...(r.sepolia[0] && r.cosignerSepolia ? [rpcCheck(ETH_SEPOLIA, r.cosignerSepolia)] : []),
  ]);
  const firstOk = (id: number, list: string[]) => {
    const u = list.find((x) => rpcRows.find((row) => row.chainId === id && row.url === hostOf(x))?.ok);
    return u ? (createPublicClient({ transport: http(u, { timeout: 10_000 }) }) as PublicClient) : undefined;
  };
  const pub: Record<number, PublicClient | undefined> = { [HSK_TESTNET]: firstOk(HSK_TESTNET, r.hsk), [BASE_SEPOLIA]: firstOk(BASE_SEPOLIA, r.base), [ETH_SEPOLIA]: firstOk(ETH_SEPOLIA, r.sepolia) };
  const usdc: Record<number, Address | undefined> = {
    [BASE_SEPOLIA]: rehearsal() ? defaultStackConfig().paymentUsdc : PUBLIC_USDC[BASE_SEPOLIA],
    [ETH_SEPOLIA]: rehearsal() ? defaultStackConfig().sepoliaUsdc : PUBLIC_USDC[ETH_SEPOLIA],
    [HSK_TESTNET]: manifest?.contracts.BridgedUSDC?.address,
  };

  const mpc = mpcAddress();
  const rem = mainnetRemainingFloors(ROLES);
  const uf = opts.unitFloors ?? {};
  const unitDefs = rem.defs.map((d) => (uf[d.role] !== undefined && d.native?.[HSK_TESTNET] !== undefined ? { ...d, native: { ...d.native, [HSK_TESTNET]: uf[d.role]! } } : d));
  const roleDefs = [...unitDefs, MPC_PAYER_ROLE];
  const check = async (defs: RoleDef[], out: Preflight["roles"]) => {
  for (const d of defs) {
    const address = d.role === "mpcPayer" ? mpc : roleAddress(env, d);
    const balances: Record<string, string> = {};
    const needs: string[] = [];
    if (address) {
      for (const [cid, min] of Object.entries(d.native ?? {})) {
        const id = Number(cid);
        const b = pub[id] ? await pub[id]!.getBalance({ address }).catch(() => undefined) : undefined;
        balances[`native@${id}`] = b === undefined ? "?" : formatEther(b);
        if (b === undefined || b < (min as bigint)) needs.push(`${formatEther(min as bigint)} native on ${id}`);
      }
      for (const [cid, min] of Object.entries(d.usdc ?? {})) {
        const id = Number(cid);
        const t = usdc[id];
        const b = t && pub[id] ? ((await pub[id]!.readContract({ address: t, abi: MOCK_USDC_ABI, functionName: "balanceOf", args: [address] }).catch(() => undefined)) as bigint | undefined) : undefined;
        balances[`usdc@${id}`] = b === undefined ? "?" : formatUnits(b, 6);
        if (b === undefined || b < (min as bigint)) needs.push(`${formatUnits(min as bigint, 6)} USDC on ${id}`);
      }
    } else needs.push(d.role === "mpcPayer" ? "MPC keygen (npm run preflight -- --init)" : `${d.env} missing (npm run preflight -- --init)`);
    out.push({ role: d.role, ...(address ? { address } : {}), balances, needs, funded: needs.length === 0 });
  }
  };
  const roles: Preflight["roles"] = [];
  await check(roleDefs, roles);
  const sepolia: Preflight["sepolia"] = [];
  if (r.sepolia[0]) await check([...SEPOLIA_ROLES, SEPOLIA_MPC_PAYER], sepolia);
  // Phase 7 A7: the direct rail's payer (the MPC payer) needs Bridged USDC on the HSK chain. Mainnet: ≥ 5 (≥ 10 direct
  // payments at ≤ 0.5 each, EVIDENCE_DIRECT_USDC overrides); testnet: the deployer-minted stand-in, ≥ 1 payment
  let directPayer: Preflight["directPayer"];
  // the direct-rail payer is the address the Guardian signs for: the MPC payer, or the local payer under CHAINPE_SIGNER=local
  const local = env.CHAINPE_SIGNER === "local" || process.env.CHAINPE_SIGNER === "local";
  const dp = local ? roleAddress(env, ROLES.find((x) => x.role === "localPayer")!) : mpc;
  if (dp && usdc[HSK_TESTNET] && pub[HSK_TESTNET]) {
    const need = mainnet() ? BigInt(Math.round(Number(env.EVIDENCE_DIRECT_USDC || "5") * 1e6)) : 1_000_000n;
    const b = (await pub[HSK_TESTNET]!.readContract({ address: usdc[HSK_TESTNET]!, abi: MOCK_USDC_ABI, functionName: "balanceOf", args: [dp] }).catch(() => undefined)) as bigint | undefined;
    directPayer = { address: dp, token: usdc[HSK_TESTNET]!, balance: b === undefined ? "?" : formatUnits(b, 6), need: formatUnits(need, 6), ok: b !== undefined && b >= need };
  }

  const tokens = await Promise.all([
    usdc[BASE_SEPOLIA] ? tokenCheck(pub[BASE_SEPOLIA], BASE_SEPOLIA, usdc[BASE_SEPOLIA]!, EXPECTED_USDC_DOMAIN) : undefined,
    usdc[ETH_SEPOLIA] ? tokenCheck(pub[ETH_SEPOLIA], ETH_SEPOLIA, usdc[ETH_SEPOLIA]!, EXPECTED_USDC_DOMAIN) : undefined,
    usdc[HSK_TESTNET] ? tokenCheck(pub[HSK_TESTNET], HSK_TESTNET, usdc[HSK_TESTNET]!, EXPECTED_HSK_USDC_DOMAIN) : undefined,
  ]).then((xs) => xs.filter((x): x is NonNullable<typeof x> => !!x));

  const gate = await gateState();
  // ADR-028: the mainnet co-signer runs on another host — its read-only health URL comes from COSIGNER_HEALTH_URL
  const cosUrl = env.COSIGNER_HEALTH_URL?.trim() || `http://127.0.0.1:${ports().cosignerPublic}/health`;
  let cosigner: Preflight["cosigner"] = { url: cosUrl, ok: false, detail: "not running (npm run testnet:up starts it)" };
  try {
    const h = await fetch(cosUrl, { signal: AbortSignal.timeout(2000) });
    cosigner = { url: cosUrl, ok: h.ok, detail: (await h.text()).slice(0, 200) };
  } catch {
    /* not running */
  }
  const spend = new SpendLedger(paths().spendFile).report();
  const f = (role: string) => roles.find((x) => x.role === role)?.funded ?? false;
  // ADR-033: a (re)deploy needs the deployer's WHOLE frozen floor — `budget − done` never makes `deploy` GO
  const deployerRow = roles.find((x) => x.role === "deployer");
  const deployerFrozen = ROLES.find((x) => x.role === "deployer")?.native?.[HSK_TESTNET];
  const deployerBal = deployerRow?.balances[`native@${HSK_TESTNET}`];
  const deployFunded = deployerFrozen !== undefined && deployerBal !== undefined && deployerBal !== "?" ? parseEtherSafe(deployerBal) >= deployerFrozen : f("deployer");
  const rpcOk = (id: number) => rpcRows.some((x) => x.chainId === id && x.ok);
  const deployed = !!manifest?.contracts.MandateRegistry?.address;
  const ready = {
    deploy: rpcOk(HSK_TESTNET) && deployFunded,
    register: deployed && f("deployer"),
    hspE2e: deployed && rpcOk(BASE_SEPOLIA) && f("guardianHskWriter") && f("principal") && f("agent") && f("mpcPayer") && (gate.open || f("hspMockRelayer")) && (tokens.find((t) => t.chainId === BASE_SEPOLIA)?.domainOk ?? false),
    direct: deployed && f("guardianHskWriter") && f("principal") && !!mpc,
    rogue: deployed && rpcOk(BASE_SEPOLIA) && f("localPayer") && f("guardianPaymentWriter"),
    refusal: deployed && !!mpc,
    // Phase 7 A3: Eth Sepolia carries HSP(-mock) payments — its own RPC, token domain and funded Sepolia rows
    sepoliaE2e: deployed && rpcOk(ETH_SEPOLIA) && sepolia.length > 0 && sepolia.every((x) => x.funded) && f("guardianHskWriter") && f("principal") && f("agent") && (tokens.find((t) => t.chainId === ETH_SEPOLIA)?.domainOk ?? false),
  };
  // ADR-019 c-M1 / Phase 7: on mainnet the direct rail also needs the payer's Bridged USDC (else HSP rail only, labelled)
  if (mainnet() && directPayer && !directPayer.ok) ready.direct = false;
  // ADR-033: say WHY, and where the rail is proven (the batch skips the direct units before any spend: pending, never counted)
  const directRail = mainnet() && !ready.direct ? `${DIRECT_PENDING_LINE} (${TESTNET_DIRECT_EVIDENCE.dir}; /proof testnet tab) — the batch skips the direct units before any spend: pending, never counted` : undefined;
  // ADR-032/033: the floors' honest line — budget − done (planned), the actual ledger spend beside it
  let floors: Preflight["floors"];
  if (rem.floors.length) {
    const jf = join(paths().shared, "evidence-batch.jsonl");
    const journal = existsSync(jf) ? readFileSync(jf, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as JournalRow) : [];
    const since = batchSessionStart(journal, rem.tier, profileName());
    const led = since !== undefined && existsSync(paths().spendFile) ? ledgerGasSince(readFileSync(paths().spendFile, "utf8").split("\n"), since, HSK_TESTNET) : { total: 0n, bySender: new Map<string, bigint>() };
    floors = {
      tier: rem.tier, ...(since !== undefined ? { since: new Date(since).toISOString() } : {}), sessionSpent: led.total.toString(),
      rows: rem.floors.map((x) => {
        const a = roles.find((r) => r.role === x.role)?.address?.toLowerCase();
        return { role: x.role, budget: x.budget.toString(), done: x.done.toString(), need: x.need.toString(), ...(a ? { actualSpent: (led.bySender.get(a) ?? 0n).toString() } : {}) };
      }),
    };
  }
  const fundingTasks = roles.filter((x) => !x.funded && x.address).map((x) => `${x.role} ${x.address}: ${x.needs.join(", ")}`);
  // ADR-028 (G11): the co-signer's 177 RPCs as its env file sets them (.env.cosigner mirrors the co-signer host's
  // cosigner.env); without COSIGNER_HSK_RPC_URL there, the profile's list (what scripts/lib/stack.ts writes for a local one)
  const cenv = loadCosignerEnv();
  const cosHsk = cenv.COSIGNER_HSK_RPC_URL ? [cenv.COSIGNER_HSK_RPC_URL, cenv.COSIGNER_HSK_RPC_URL_2 ?? ""] : r.cosignerHsk;
  const mainnetRpc = checkMainnetRpcs({
    network: rehearsal() ? "rehearsal" : mainnet() ? "mainnet" : "testnet",
    guardian: r.hsk,
    guardianSource: "HSK_MAINNET_RPC_URL + HSK_MAINNET_RPC_FALLBACK_URL (.env)",
    ...(local ? {} : { cosigner: cosHsk }),
    cosignerSource: cenv.COSIGNER_HSK_RPC_URL ? "COSIGNER_HSK_RPC_URL + _2 (.env.cosigner)" : "COSIGNER_HSK_MAINNET_RPC_URL (.env; no COSIGNER_HSK_RPC_URL in .env.cosigner)",
  });
  return { at: new Date().toISOString(), profile: profileName(), rpcs: rpcRows, roles, tokens, gate, cosigner, spend, ready, mainnetRpc, fundingTasks, sepolia, ...(directPayer ? { directPayer } : {}), ...(floors ? { floors } : {}), ...(directRail ? { directRail } : {}) };
}

function print(p: Preflight): void {
  const mark = (b: boolean) => (b ? "GO   " : "NO-GO");
  say(`\n=== Preflight (${p.profile}) ${p.at} ===`);
  say("RPCs:");
  for (const x of p.rpcs) say(`  ${x.ok ? "✓" : "✗"} ${String(x.chainId).padEnd(9)} ${x.url.padEnd(38)} ${x.ok ? `block ${x.block} · ${x.ms} ms` : x.error}`);
  say("Roles (address · balances · needs):");
  for (const x of p.roles) say(`  ${x.funded ? "✓" : "✗"} ${x.role.padEnd(22)} ${x.address ?? "—".padEnd(42)} ${Object.entries(x.balances).map(([k, v]) => `${k}=${v}`).join(" ")}${x.needs.length ? `  NEEDS ${x.needs.join("; ")}` : ""}`);
  if (p.sepolia.length) {
    say("Eth Sepolia (Phase 7 A3 — gates only sepoliaE2e; fund with: npm run fund:roles -- --send --sepolia):");
    for (const x of p.sepolia) say(`  ${x.funded ? "✓" : "✗"} ${x.role.padEnd(22)} ${x.address ?? "—".padEnd(42)} ${Object.entries(x.balances).map(([k, v]) => `${k}=${v}`).join(" ")}${x.needs.length ? `  NEEDS ${x.needs.join("; ")}` : ""}`);
  }
  if (p.floors) {
    const h = (w: string) => Number(formatEther(BigInt(w))).toFixed(4);
    say(`HSK floors (ADR-032/033, mainnet ${p.floors.tier}): need = budget − done (PLANNED cost of finished work; never the actual spend, never raised)`);
    for (const x of p.floors.rows) say(`  ${x.role.padEnd(20)} budget ${h(x.budget)} − done ${h(x.done)} = need ${h(x.need)}${x.actualSpent !== undefined ? `   (actual spent this batch session: ${h(x.actualSpent)})` : ""}`);
    say(`  batch session${p.floors.since ? ` since ${p.floors.since}` : " (not started)"}: ${h(p.floors.sessionSpent)} HSK spent on the session ledger — the tier cap (totalWithHeadroom) is checked against this, unchanged`);
    say(`  deploy readiness keeps the deployer's whole frozen floor (a redeploy is not budget − done)`);
  }
  if (p.directPayer) say(`Direct-rail payer: ${p.directPayer.ok ? "✓" : "✗"} ${p.directPayer.address} holds ${p.directPayer.balance} of ${p.directPayer.token} (needs ≥ ${p.directPayer.need})`);
  say("Token domains:");
  for (const t of p.tokens) say(`  ${t.domainOk ? "✓" : "✗"} ${String(t.chainId).padEnd(9)} ${t.address} "${t.name ?? "?"}"/"${t.version ?? "?"}" expected ${t.expected}${t.error ? ` (${t.error})` : ""}`);
  say(`Live HSP gate: ${p.gate.open ? "OPEN" : "CLOSED"} — ${p.gate.reason}`);
  say(`Co-signer: ${p.cosigner.ok ? "✓" : "✗"} ${p.cosigner.url} ${p.cosigner.detail ?? ""}`);
  say(`Session spend: ${formatUnits(BigInt(p.spend.usdcRaw), 6)} / ${formatUnits(BigInt(p.spend.caps.usdcTotal), 6)} test-USDC · gas ${Object.entries(p.spend.gasWei).map(([k, v]) => `${k}: ${formatEther(BigInt(v))}`).join(", ") || "0"}`);
  if (p.mainnetRpc.applicable) {
    say("Mainnet 177 RPCs (ADR-028: a keyed primary, never public RPCs only):");
    for (const x of p.mainnetRpc.sides) say(`  ${x.ok ? "✓" : "✗"} ${x.side.padEnd(9)} ${(x.hosts.join(", ") || "—").padEnd(38)} ${x.reason} [${x.source}]`);
  }
  say("Go / no-go:");
  for (const [k, v] of Object.entries(p.ready)) say(`  ${mark(v)} ${k}${k === "direct" && !v && p.directRail ? ` — ${p.directRail}` : ""}`);
  if (p.mainnetRpc.applicable) say(`  ${mark(p.mainnetRpc.ok)} mainnetRpc${p.mainnetRpc.ok ? "" : ` — ${p.mainnetRpc.sides.filter((x) => !x.ok).map((x) => x.side).join(" + ")} on public 177 RPCs (ADR-025 O7 / ADR-028)`}`);
  if (p.fundingTasks.length) {
    say("Funding needed (manual task; faucets: HSK https://faucet.hsk.xyz · USDC https://faucet.circle.com · Base Sepolia ETH https://docs.base.org/base-chain/tools/network-faucets):");
    for (const t of p.fundingTasks) say(`  - ${t}`);
  }
  for (const [id] of [[HSK_TESTNET], [BASE_SEPOLIA]] as const) void EXPLORER[id];
}

async function main(): Promise<void> {
  if (init) {
    const k = ensureKeys();
    say(`keys: ${k.env.length ? `generated into ${rehearsal() ? ".data/rehearsal/env" : ".env"}: ${k.env.join(", ")}` : ".env complete (nothing overwritten)"}; ${k.cosigner.length ? `.env.cosigner: ${k.cosigner.join(", ")}` : ".env.cosigner complete"}`);
    const a = await mpcKeygen(defaultStackConfig());
    say(`MPC payer (testnet key; share A → packages/guardian/.data/${profileName()}/share, share B → packages/cosigner/.data/${profileName()}/share): ${a}`);
  }
  const p = await runPreflight();
  mkdirSync(paths().shared, { recursive: true, mode: 0o700 });
  writeFileSync(paths().preflightFile, JSON.stringify(p, null, 2));
  print(p);
  say(`\nwrote ${paths().preflightFile}`);
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(`preflight failed: ${(e as Error).message}`);
    process.exit(1);
  });
}
