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
  loadEnv, rpcs, roleAddress, readManifest, rehearsal, mainnet, type RoleDef,
} from "./lib/profile.js";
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
  fundingTasks: string[];
}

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

export async function runPreflight(): Promise<Preflight> {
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
  const roleDefs = [...ROLES, MPC_PAYER_ROLE];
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
  const rpcOk = (id: number) => rpcRows.some((x) => x.chainId === id && x.ok);
  const deployed = !!manifest?.contracts.MandateRegistry?.address;
  const ready = {
    deploy: rpcOk(HSK_TESTNET) && f("deployer"),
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
  const fundingTasks = roles.filter((x) => !x.funded && x.address).map((x) => `${x.role} ${x.address}: ${x.needs.join(", ")}`);
  return { at: new Date().toISOString(), profile: profileName(), rpcs: rpcRows, roles, tokens, gate, cosigner, spend, ready, fundingTasks, sepolia, ...(directPayer ? { directPayer } : {}) };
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
  if (p.directPayer) say(`Direct-rail payer: ${p.directPayer.ok ? "✓" : "✗"} ${p.directPayer.address} holds ${p.directPayer.balance} of ${p.directPayer.token} (needs ≥ ${p.directPayer.need})`);
  say("Token domains:");
  for (const t of p.tokens) say(`  ${t.domainOk ? "✓" : "✗"} ${String(t.chainId).padEnd(9)} ${t.address} "${t.name ?? "?"}"/"${t.version ?? "?"}" expected ${t.expected}${t.error ? ` (${t.error})` : ""}`);
  say(`Live HSP gate: ${p.gate.open ? "OPEN" : "CLOSED"} — ${p.gate.reason}`);
  say(`Co-signer: ${p.cosigner.ok ? "✓" : "✗"} ${p.cosigner.url} ${p.cosigner.detail ?? ""}`);
  say(`Session spend: ${formatUnits(BigInt(p.spend.usdcRaw), 6)} / ${formatUnits(BigInt(p.spend.caps.usdcTotal), 6)} test-USDC · gas ${Object.entries(p.spend.gasWei).map(([k, v]) => `${k}: ${formatEther(BigInt(v))}`).join(", ") || "0"}`);
  say("Go / no-go:");
  for (const [k, v] of Object.entries(p.ready)) say(`  ${mark(v)} ${k}`);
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
