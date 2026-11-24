/**
 * `npm run testnet:up` — starts the Phase 3 testnet runtime as SEPARATE local processes against the public testnets
 * (CHAINPE_REHEARSAL=1: against the rehearsal nodes):
 *   co-signer  (own env file + data dir + share B; local process — ADR-007 D7 deviation, labelled "not 2-of-2 security")
 *   hsp-mock   Base Sepolia CHAIN settlement (HSP mock, labelled) — unless the live-HSP gate is open (then no mock)
 *   Guardian   (GUARDIAN_ALLOW_PUBLIC=yes; testnet only)
 *   3 sellers  (`chainpe start` + example backend each) + one direct-rail instance of the translate seller
 * Writes .data/<profile>/stack.json (URLs, agentIds, labels — no secrets).   --fresh: new Guardian DB + seller state.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, BASE_SEPOLIA, ETH_SEPOLIA, HSK_TESTNET, loadEnv, rpcs, readManifest, rehearsal } from "./lib/profile.js";
import { readSandboxMandate } from "./sandbox-mandate.js";
import { SELLERS, SEPOLIA_SUFFIX, sepoliaPort, sandboxEnvFile, defaultStackConfig, mpcAddress, paths, ports, profileName, resetRunState, sellerEnvFile, spawnDetached, startCosigner, startGuardian, stopAll, writeServiceEnvs, principalAddress } from "./lib/stack.js";
import { gateState } from "./preflight.js";

export const DIRECT_SELLER = { slug: "translate-en-kr-direct", base: "translate-en-kr", env: "SELLER_TRANSLATE_KEY" } as const;
/** Phase 7 (D2 verdict, ADR-023): direct-rail instances of the other two sellers (same agentIds and agentWallets), so the
 *  direct rail alone carries payments + reviews for all 3 sellers when HSP is still mock on mainnet */
export const EXTRA_DIRECT_SELLERS = [
  { slug: "kr-market-data-direct", base: "kr-market-data", env: "SELLER_KR_DATA_KEY" },
  { slug: "sanctions-screen-direct", base: "sanctions-screen", env: "SELLER_SANCTIONS_KEY" },
] as const;

export interface StackInfo {
  profile: string;
  hspMode: "mock" | "live";
  label: string;
  guardian: { url: string; apiToken: string };
  cosigner: { publicUrl: string; placement: string };
  hspMockUrl?: string;
  /** /try sandbox (Phase 6), when a sandbox mandate exists for this profile */
  sandbox?: { url: string; mandateId: string; label: string };
  sellers: { slug: string; agentId: string; url: string; settlement: "hsp" | "direct-hsk" }[];
  /** Phase 7 A3: the same HSP sellers quoting on Eth Sepolia (11155111) — separate instances, same agentIds */
  sepoliaSellers?: { slug: string; base: string; agentId: string; url: string; settlement: "hsp"; paymentChainId: 11155111 }[];
  /** Phase 7 A3: Eth Sepolia USDC (the second HSP network), when the stack serves it */
  sepoliaUsdc?: string;
  mpcPayer: string;
  principal: string;
  paymentUsdc: string;
  startedAt: string;
}

export async function testnetUp(o: { fresh?: boolean; forceMock?: boolean } = {}): Promise<StackInfo> {
  const m = readManifest();
  if (!m?.contracts.MandateRegistry || Object.keys(m.sellers).length < 3) throw new Error("deploy + register first (npm run deploy:testnet && npm run register:testnet)");
  const mpc = mpcAddress();
  if (!mpc) throw new Error("no MPC shares — run npm run preflight -- --init");
  stopAll(); // idempotent restart
  if (o.fresh) resetRunState();
  const gate = rehearsal() ? { open: false, reason: "rehearsal" } : await gateState();
  const hspMode: "mock" | "live" = gate.open && !o.forceMock ? "live" : "mock"; // ADR-009 B3: a dry run can never go live
  // ADR-012 C4: never switch mock ↔ live with payments in flight — they would resume against the other HSP (mock flow ids
  // sent to the live server, or a live payment polled on the mock and later labelled mock). Drain them, or --fresh.
  const prevFile = join(paths().shared, "stack.json");
  const prevMode = existsSync(prevFile) ? (JSON.parse(readFileSync(prevFile, "utf8")) as { hspMode?: string }).hspMode : undefined;
  if (!o.fresh && prevMode && prevMode !== hspMode && existsSync(paths().gDb)) {
    const { SqliteStore, TERMINAL } = await import("@chainpe/guardian");
    const st = new SqliteStore(paths().gDb);
    const open = st.nonTerminal(TERMINAL).filter((r) => !["SETTLED"].includes(r.state));
    st.close();
    if (open.length) throw new Error(`HSP mode would switch ${prevMode} → ${hspMode} with ${open.length} payment(s) in flight (${open.slice(0, 3).map((r) => `${r.checkoutHash.slice(0, 10)}…:${r.state}`).join(", ")}) — let them finish under ${prevMode} first, or start clean with --fresh`);
  }
  // ADR-012 C11: in live mode the merchant name must equal the allowlist line's (go-live checked it; testnet:up too)
  if (hspMode === "live") {
    const { parseAllowlist } = await import("./preflight.js");
    const line = parseAllowlist(readFileSync(join(ROOT, "docs/MANUAL-TASKS.md"), "utf8"));
    const ours = loadEnv().HSP_MERCHANT_NAME || "ChainPe";
    if (!line || line.merchantName !== ours) throw new Error(`HSP_MERCHANT_NAME "${ours}" ≠ merchant_name "${line?.merchantName ?? "?"}" on the allowlist line — refusing to start live`);
  }
  const s = defaultStackConfig({ hspMode });
  writeServiceEnvs(s);
  const env = loadEnv();
  const r = rpcs(env);
  const P = ports();
  const p = paths();
  console.log(`testnet:up (${profileName()}) · HSK 133 + Base Sepolia · HSP ${hspMode === "live" ? "LIVE" : "MOCK (gate closed: " + gate.reason + ")"}`);

  if (loadEnv().COSIGNER_REMOTE_URL || s.signer === "local") console.log(`  · co-signer NOT started here (${s.signer === "local" ? "SIGNER_BACKEND=local — DETECTION ONLY, labelled" : `remote: ${new URL(loadEnv().COSIGNER_REMOTE_URL!.replace(/^wss?:/, "https:")).host}`})`);
  else await startCosigner();
  if (!loadEnv().COSIGNER_REMOTE_URL && s.signer !== "local") console.log(`  + co-signer (local separate process; testnet: both shares on one machine, NOT 2-of-2 security — ADR-007 D7) http://127.0.0.1:${P.cosignerPublic}/health`);

  // Phase 7 A3: Eth Sepolia is served when the profile has a Sepolia RPC and a Sepolia USDC (CHAINPE_SEPOLIA=off: not)
  const sepolia = !!(r.sepolia[0] && s.sepoliaUsdc) && (process.env.CHAINPE_SEPOLIA ?? env.CHAINPE_SEPOLIA) !== "off";
  if (hspMode === "mock") {
    const local = rehearsal();
    // Phase 7 A3: one mock, two payment chains (Base Sepolia + Eth Sepolia), routed by the accepted network. The Base
    // Sepolia pending file keeps its old name (a restart resumes in-flight relayer txs)
    const chains = [`${BASE_SEPOLIA}=${r.base[0]!}${local ? `@${s.paymentUsdc}` : ""}`, ...(sepolia ? [`${ETH_SEPOLIA}=${r.sepolia[0]!}${local && s.sepoliaUsdc ? `@${s.sepoliaUsdc}` : ""}`] : [])];
    await spawnDetached("hsp-mock", "node", [join(ROOT, "packages/hsp-mock/dist/cli.js")], {
      HSP_MOCK_PORT: String(P.mock), HSP_MOCK_STEP_MS: "2000", HSP_MOCK_SETTLEMENT: "chain",
      ...(sepolia ? { HSP_MOCK_CHAINS: chains.join(",") } : { HSP_MOCK_RPC_URL: r.base[0]!, HSP_MOCK_CHAIN_ID: String(BASE_SEPOLIA), ...(local ? { HSP_MOCK_TOKEN: s.paymentUsdc } : {}) }),
      HSP_MOCK_RELAYER_KEY: env.HSP_MOCK_RELAYER_KEY!, SESSION_SPEND_FILE: p.spendFile, HSP_MOCK_PENDING_FILE: join(p.shared, "pending-hsp-mock-relayer.json"),
      ...(local ? {} : { HSP_MOCK_ALLOW_REMOTE_RPC: "yes" }),
    }, /HSP MOCK .* listening/);
    console.log(`  + hsp-mock (HSP mock — chain settlement by the relayer key on Base Sepolia${sepolia ? " + Eth Sepolia" : ""}) http://127.0.0.1:${P.mock}/`);
  }

  await startGuardian();
  console.log(`  + Guardian http://127.0.0.1:${P.guardian} (SIGNER_BACKEND=mpc, GUARDIAN_ALLOW_PUBLIC=yes, spend ledger ${p.spendFile})`);

  const sellers: StackInfo["sellers"] = [];
  const sepoliaSellers: NonNullable<StackInfo["sepoliaSellers"]> = [];
  const startSeller = async (slug: string, example: string, envName: string, settlement: "hsp" | "direct-hsk", payChain?: number) => {
    const onSepolia = payChain === ETH_SEPOLIA;
    const rec = m.sellers[onSepolia || settlement === "direct-hsk" ? example : slug]!;
    const port = onSepolia ? sepoliaPort(example) : P.seller[slug as keyof typeof P.seller];
    const backendPort = P.backend[example as keyof typeof P.backend];
    const dir = join(p.sellers, slug);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const cfg = JSON.parse(readFileSync(join(ROOT, "examples/sellers", example, "chainpe.config.json"), "utf8"));
    const file = { ...cfg, slug, port, upstream: `http://127.0.0.1:${backendPort}`, settlement, paymentChainId: settlement === "hsp" ? payChain ?? BASE_SEPOLIA : HSK_TESTNET, agentId: rec.agentId, ...(settlement === "direct-hsk" ? { name: `${cfg.name} (direct HSK rail, not HSP)` } : {}) };
    writeFileSync(join(dir, "chainpe.config.json"), JSON.stringify(file, null, 2) + "\n");
    const envFile = sellerEnvFile(slug, envName, s);
    await spawnDetached(`seller-${slug}`, "node", [join(ROOT, "packages/seller/dist/cli.js"), "start", "--config", join(dir, "chainpe.config.json"), "--env", envFile, "--data-dir", join(dir, "state")], {}, /seller listening/);
    if (onSepolia) sepoliaSellers.push({ slug, base: example, agentId: rec.agentId, url: `http://127.0.0.1:${port}`, settlement: "hsp", paymentChainId: ETH_SEPOLIA });
    else sellers.push({ slug, agentId: rec.agentId, url: `http://127.0.0.1:${port}`, settlement });
    console.log(`  + seller ${slug.padEnd(22)} agentId ${rec.agentId} ${settlement === "hsp" ? `HSP ${hspMode === "mock" ? "mock" : "live"}${onSepolia ? " · Eth Sepolia" : ""}` : "direct HSK rail (not HSP)"} http://127.0.0.1:${port}`);
  };
  for (const sel of SELLERS) {
    const backendPort = P.backend[sel.example];
    await spawnDetached(`backend-${sel.example}`, "node", [join(ROOT, "examples/sellers", sel.example, "server.mjs"), String(backendPort)], {
      // deterministic snapshot data by default (ADR-007 D4); MARKET_SOURCE/SDN_SOURCE=live for the deployed seller
      ...(process.env.SELLER_DATA_LIVE === "yes" ? { MARKET_SOURCE: "live", SDN_SOURCE: "live" } : {}), TRANSLATE_ENGINE: process.env.TRANSLATE_ENGINE ?? "glossary",
    }, /backend on http/);
    await startSeller(sel.slug, sel.example, sel.env, "hsp");
  }
  await startSeller(DIRECT_SELLER.slug, DIRECT_SELLER.base, DIRECT_SELLER.env, "direct-hsk");
  if (process.env.CHAINPE_EXTRA_DIRECT !== "off") for (const d of EXTRA_DIRECT_SELLERS) await startSeller(d.slug, d.base, d.env, "direct-hsk");
  if (sepolia) for (const sel of SELLERS) await startSeller(`${sel.slug}${SEPOLIA_SUFFIX}`, sel.example, sel.env, "hsp", ETH_SEPOLIA);

  // Phase 6 /try sandbox: a separate process holding ONLY the sandbox agent key (ADR-020 D1)
  let sandbox: StackInfo["sandbox"];
  const sm = readSandboxMandate();
  if (sm && sm.hskChainId === HSK_TESTNET && sm.profile === profileName()) {
    const map = Object.fromEntries(sellers.filter((x) => x.settlement === "hsp").map((x) => [x.slug, { agentId: x.agentId, baseUrl: x.url }]));
    const envFile = sandboxEnvFile(s, { mandateId: sm.mandateId, sellers: map });
    await spawnDetached("sandbox", "node", [join(ROOT, "packages/sandbox/dist/cli.js"), "serve", "--env", envFile], {}, /sandbox listening/);
    sandbox = { url: `http://127.0.0.1:${P.sandbox}`, mandateId: sm.mandateId, label: hspMode === "live" ? "HSP live" : "HSP mock" };
    console.log(`  + sandbox (/try) ${sandbox.url} · sandbox mandate ${sm.mandateId.slice(0, 10)}… · ${sandbox.label}`);
  } else console.log("  · no sandbox mandate for this profile (npm run sandbox:mandate -- register) — /try backend not started");

  const info: StackInfo = {
    profile: profileName(), hspMode, label: hspMode === "live" ? "HSP live" : "HSP mock",
    guardian: { url: `http://127.0.0.1:${P.guardian}`, apiToken: env.GUARDIAN_API_TOKEN! },
    cosigner: { publicUrl: `http://127.0.0.1:${P.cosignerPublic}`, placement: "local separate process (testnet only; not 2-of-2 security)" },
    ...(hspMode === "mock" ? { hspMockUrl: `http://127.0.0.1:${P.mock}/` } : {}),
    ...(sandbox ? { sandbox } : {}), sellers, ...(sepoliaSellers.length ? { sepoliaSellers, sepoliaUsdc: s.sepoliaUsdc! } : {}), mpcPayer: mpc, principal: principalAddress(), paymentUsdc: s.paymentUsdc, startedAt: new Date().toISOString(),
  };
  writeFileSync(join(p.shared, "stack.json"), JSON.stringify(info, null, 2), { mode: 0o600 });
  console.log(`  stack.json → ${join(p.shared, "stack.json")} · logs ${p.logs}`);
  return info;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  testnetUp({ fresh: process.argv.includes("--fresh") }).catch((e) => {
    console.error(`testnet:up failed: ${(e as Error).message}`);
    stopAll();
    process.exit(1);
  });
}
