/**
 * `npm run e2e:okx` — the `okx` signer backend (P1-1; ADR-020 D3, OKX-PLAN, ADR-030). DETECTION ONLY, never Prevention mode:
 * OKX signs whatever the logged-in agent asks; only the rogue alarm catches abuse.
 *
 *   REHEARSAL (default of `npm run e2e:okx`; local chains, the RECORDED-CONTRACT MOCK, labelled "okx (mock — no API key)"):
 *     signer contract → a second Guardian with SIGNER_BACKEND=okx OKX_MODE=mock (the main Guardian is stopped meanwhile: the
 *     two share the HSK writer) → a mandate whose payer IS the OKX wallet → a hire → SETTLED + anchored → the OKX wallet
 *     signs a transfer with NO reservation → the rogue alarm raises VIOLATION. (Payment chain: the local 84532 imitation.)
 *
 *   --network testnet | CHAINPE_NETWORK=mainnet, with `OKX_MODE=cli` + `OKX_WALLET_ADDRESS` in .env (the owner ran
 *   `onchainos wallet login` on this Mac):
 *     (a) PROBE against the REAL `onchainos` CLI: the address list holds the wallet; an Eth Sepolia TransferWithAuthorization
 *         TO THE WALLET ITSELF signs and recovers; the journal returns the same signature for the same nonce; a different
 *         payload for that nonce and a Base Sepolia request are refused. The raw CLI output (redacted) is recorded in
 *         docs/reference/okx/live-cli-output.json. `--sign-only` stops here.
 *     (b) a `confirming` / `approval_code_sent` answer waits ≤ 4 min ("approve in your OKX e-mail now"), then fails closed
 *         as REFUSED OKX_CONFIRM_TIMEOUT (packages/guardian/src/signers/okx.ts).
 *     (c) THE REAL PAYMENT: K4 drain gate (the main Guardian has no non-final record and /try is paused) → a mandate with
 *         payer = the OKX wallet, chain 11155111, payee translate-en-kr (0.50), budget 1, cap 0.6 → a second Guardian
 *         (SIGNER_BACKEND=okx OKX_MODE=cli, own port + DB) → ONE live HSP hire on Eth Sepolia → settled + anchored → the
 *         payer is listed as signer mode okx (detection only) → the rogue proof: the OKX wallet signs a 0.01 USDC transfer
 *         with NO reservation, the payment writer submits it on Sepolia, the alarm shows VIOLATION. Every step is a row of
 *         its own evidence journal (okx-evidence.jsonl), never mixed into the MPC counters.
 *   Without OKX_MODE=cli off rehearsal: the signer-level checks run on the mock (labelled) and the probe + payment are
 *   printed as an owner task (G4 f). Nothing pretends to be OKX.
 */
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, encodeFunctionData, getAddress, http, parseSignature, type Address, type Hex, type PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { buildTransferWithAuthorization, MOCK_USDC_ABI, randomBytes32 } from "@chainpe/core";
import { okxSigner, onchainosCli, recordedOkxCli, type OkxCli, type OkxRawOutput } from "@chainpe/guardian";
import { AlarmWatcher, type AlarmEvent } from "@chainpe/ledger";
import { BuyerSdk } from "@chainpe/buyer";
import { TxSender } from "@chainpe/node-kit";
import { BASE_SEPOLIA, ETH_SEPOLIA, EXPLORER, HSK_TESTNET, loadEnv, mainnet, PUBLIC_USDC, rehearsal, ROOT, roleKey, rpcs } from "../scripts/lib/profile.js";
import { killOne, paths, ports, spawnDetached, startGuardian } from "../scripts/lib/stack.js";
import { buildLedgerNetwork } from "../scripts/lib/ledger-net.js";
import { drainGate, FINAL_STATES, hasGateLine, okxGuardianEnv, okxPath, redactCliOutput, type DrainInput } from "../scripts/lib/okx-run.js";
import { check, evidence, main, registerMandate, setup, short, step, summary, type Ctx } from "./lib/testnet.js";

const S = "e2e/okx.ts";
const MOCK_LABEL = "okx (mock — no API key)";
/** Owner decision 2026-12-02: the OKX mainnet unit is gated on ITS OWN cost (writer reserve+settle+anchor ≈ 0.49 HSK actual,
 * principal one mandate ≈ 0.17), not the remaining-batch floor (ADR-032). Mainnet only; the batch keeps its floors. */
export const OKX_UNIT_FLOORS = { guardianHskWriter: 750_000_000_000_000_000n, principal: 300_000_000_000_000_000n } as const;
const signOnly = process.argv.includes("--sign-only");
const env0 = loadEnv();
const path = okxPath(env0, { rehearsal: rehearsal() });
const net0 = rehearsal() ? "rehearsal" : mainnet() ? "mainnet" : "testnet";
const LABEL = path.kind === "cli" ? "okx" : MOCK_LABEL;
const title = `E2E — OKX SIGNER BACKEND (${LABEL}, detection only) · ${net0}${signOnly ? " · --sign-only" : ""}`;
const ERC20_BALANCE = [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] }] as const;

/** The OKX mock wallet (a TEST key, stored with the profile; published as payer mode okx in network.json). */
export function okxMockWallet(): { key: Hex; address: `0x${string}` } {
  const f = join(paths().shared, "okx-mock.json");
  if (!existsSync(f)) {
    mkdirSync(paths().shared, { recursive: true });
    const key = generatePrivateKey();
    writeFileSync(f, JSON.stringify({ key, address: privateKeyToAccount(key).address, label: MOCK_LABEL, note: "TEST key for the recorded-contract OKX mock only" }, null, 2), { mode: 0o600 });
  }
  return JSON.parse(readFileSync(f, "utf8")) as { key: Hex; address: `0x${string}` };
}

/** OKX evidence rows: their own journal (never the batch / MPC counters), and a markdown page off rehearsal. */
function okxEvidence(chainId: number, tx: string | undefined, purpose: string, label: string): void {
  if (!tx || !/^0x[0-9a-fA-F]{64}$/.test(tx)) return;
  const f = join(paths().shared, "okx-evidence.jsonl");
  mkdirSync(paths().shared, { recursive: true });
  appendFileSync(f, JSON.stringify({ at: new Date().toISOString(), script: S, chainId, tx, purpose, label, signer: "okx", prevention: false, profile: net0 }) + "\n");
  console.log(`     ${String(chainId).padEnd(9)} ${label.padEnd(30)} ${purpose.padEnd(44)} ${EXPLORER[chainId]?.tx(tx) ?? tx}`);
  if (rehearsal()) return;
  const rows = readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { at: string; chainId: number; tx: string; purpose: string; label: string; profile: string });
  const md = [
    `# OKX Agentic Wallet evidence — ${net0} (generated by \`npm run e2e:okx\`; ADR-030)`,
    "",
    "Signer **okx = detection only** (OKX states that keys are generated, stored and used for signing inside a server-side TEE;",
    "OKX signs whatever the logged-in agent asks, so only the rogue alarm catches abuse). These rows are kept apart from the",
    "MPC (Prevention mode) counters.",
    "",
    "| At (UTC) | Chain | Label | What | Tx |",
    "|---|---|---|---|---|",
    ...rows.filter((r) => r.profile === net0).map((r) => `| ${r.at} | ${r.chainId} | ${r.label} | ${r.purpose} | [${r.tx.slice(0, 10)}…](${EXPLORER[r.chainId]?.tx(r.tx) ?? r.tx}) |`),
    "",
  ].join("\n");
  writeFileSync(join(ROOT, `docs/evidence/okx-${net0}.md`), md);
}

/** (a) the signer contract — against the recorded mock (rehearsal / owner task) or the REAL CLI (the probe). */
async function signerContract(o: { cli: OkxCli; wallet: Address; journal: string; payee: Address; transientRetry: boolean }): Promise<void> {
  const signer = await okxSigner({ cli: o.cli, expectedAddress: o.wallet, journalPath: o.journal, chainAllowlist: [ETH_SEPOLIA], confirm: { onPrompt: (m) => console.log(`  ⏳ ${m}`) } });
  check(signer.kind === "okx" && signer.prevention === false && signer.label === (o.cli.mode === "cli" ? "okx" : MOCK_LABEL), `kind okx · prevention false · labelled "${signer.label}"`);
  if (o.cli.mode === "cli") check((await o.cli.addresses()).some((a) => a.toLowerCase() === o.wallet.toLowerCase()), "the logged-in OKX account's address list contains OKX_WALLET_ADDRESS");
  const vb = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const tok = { address: PUBLIC_USDC[ETH_SEPOLIA]!, name: "USDC", version: "2", chainId: ETH_SEPOLIA };
  const nonce = randomBytes32();
  // harmless by construction: value to the wallet ITSELF, and it is never submitted
  const sep = buildTransferWithAuthorization({ token: tok, from: o.wallet, to: o.payee, value: 10_000n, validBefore: vb, nonce });
  const ctx = { reserveTxHash: `0x${"0".repeat(64)}` as Hex, reservationKey: `0x${"0".repeat(64)}` as Hex };
  const s1 = await signer.signTransfer(sep, ctx);
  const s2 = await signer.signTransfer(sep, ctx);
  check(s1 === s2, `Eth Sepolia TransferWithAuthorization${o.payee === o.wallet ? " to the wallet itself" : ""} signs, recovers to the OKX wallet; same nonce + digest → the journalled signature${o.transientRetry ? " (after one safe transport retry)" : ""}`);
  const other = buildTransferWithAuthorization({ token: tok, from: o.wallet, to: o.wallet, value: 999_999n, validBefore: vb, nonce });
  check(await signer.signTransfer(other, ctx).then(() => false, (e: Error) => /already used for a different/.test(e.message)), "same nonce + DIFFERENT payload → refused (never two payloads for one reservation)");
  const base = buildTransferWithAuthorization({ token: { ...tok, address: PUBLIC_USDC[BASE_SEPOLIA]!, chainId: BASE_SEPOLIA }, from: o.wallet, to: o.wallet, value: 1n, validBefore: vb, nonce: randomBytes32() });
  check(await signer.signTransfer(base, ctx).then(() => false, (e: Error) => /not allowed/.test(e.message)), "Base Sepolia → refused (the real backend signs Eth Sepolia only)");
  step("signer contract (Eth Sepolia typed data)", `65-byte signature recovers to the OKX wallet · journal one-per-nonce · chain allowlist — ${signer.label}, detection only`);
}

await main(title, async () => {
  // ---------------------------------------------------------------- G4 (f): no OKX login → mock checks + an owner task
  if (path.kind === "owner-task") {
    const w = okxMockWallet();
    console.log(`${title}\n  ${MOCK_LABEL}: ${path.reason}.\n`);
    await signerContract({ cli: recordedOkxCli({ testKey: w.key, failTimes: 1 }), wallet: w.address, journal: join(paths().shared, "okx-e2e-journal.jsonl"), payee: w.address, transientRetry: true });
    step(
      "OWNER TASK (OKX-PLAN step 1)",
      `no real OKX probe or payment: ${path.reason}. Do: \`npx -y @okxweb3/onchainos-installer install\` → \`onchainos --version\` → \`onchainos wallet login\` → .env: OKX_MODE=cli, OKX_WALLET_ADDRESS=<addr>, OKX_CLI_VERSION=<exact>, OKX_CHAIN_IDS=11155111 → 1.5 Sepolia USDC to <addr> → \`npm run e2e:okx -- --network testnet --sign-only\``,
    );
    summary(title);
    return;
  }

  // ---------------------------------------------------------------- (a) the probe: the REAL CLI (or the rehearsal mock)
  if (path.kind === "cli") {
    if (mainnet() && !hasGateLine(readFileSync(join(ROOT, "docs/MANUAL-TASKS.md"), "utf8"), "MAINNET_DEPLOY: APPROVED") && !signOnly) {
      console.error("REFUSING: CHAINPE_NETWORK=mainnet writes to HSK 177 — the line `MAINNET_DEPLOY: APPROVED` is not in docs/MANUAL-TASKS.md (the --sign-only probe writes nothing and may run)");
      process.exit(3);
    }
    const raw: OkxRawOutput[] = [];
    const cli = onchainosCli({ bin: path.bin, onOutput: (r) => raw.push(r) });
    const version = await cli.version!();
    if (path.cliVersion) check(version.includes(path.cliVersion), `onchainos --version "${version.slice(0, 40)}" matches the pinned OKX_CLI_VERSION`);
    console.log(`${title}\n  OKX wallet ${path.wallet} — the REAL onchainos CLI (${version.slice(0, 40)}). OKX states its keys are generated, stored and used inside a server-side TEE; for ChainPe this backend is DETECTION ONLY.\n`);
    try {
      await signerContract({ cli, wallet: path.wallet, journal: join(paths().shared, "okx-probe-journal.jsonl"), payee: path.wallet, transientRetry: false });
    } finally {
      const out = { recordedAt: new Date().toISOString(), by: "npm run e2e:okx -- --sign-only (scripts/lib/okx-run.ts redactCliOutput)", network: net0, cliVersion: version, note: "Raw onchainos output SHAPES, redacted (signatures, addresses, tokens, e-mails, session material removed). Resolves the OKX-ASSUMPTION markers in packages/guardian/src/signers/okx.ts or shows what to change.", outputs: raw.map((r) => redactCliOutput(r, path.wallet)) };
      writeFileSync(join(ROOT, "docs/reference/okx/live-cli-output.json"), JSON.stringify(out, null, 2) + "\n");
      console.log(`  recorded ${raw.length} raw CLI answers (redacted) → docs/reference/okx/live-cli-output.json`);
    }
    if (signOnly) {
      summary(title);
      return;
    }
    await realPayment(path.wallet, path);
    summary(title);
    return;
  }

  // ---------------------------------------------------------------- REHEARSAL: the config-only switch, end to end (mock)
  const c = await setup(["hspE2e"]);
  const w = okxMockWallet();
  console.log(`${title}\n  OKX wallet ${w.address} — ${MOCK_LABEL}. For ChainPe this backend is DETECTION ONLY.\n`);
  await signerContract({ cli: recordedOkxCli({ testKey: w.key, failTimes: 1 }), wallet: w.address, journal: join(paths().shared, "okx-e2e-journal.jsonl"), payee: getAddress(c.manifest.sellers["translate-en-kr"]!.agentWallet), transientRetry: true });
  if (signOnly) {
    summary(title);
    return;
  }
  await rehearsalPayment(c, w);
  summary(title);
});

/** REHEARSAL (unchanged flow): mock OKX Guardian → hire on the local 84532 imitation → rogue VIOLATION. */
async function rehearsalPayment(c: Ctx, w: { key: Hex; address: Address }): Promise<void> {
  const P = ports();
  const okxDir = join(paths().g, "okx");
  mkdirSync(okxDir, { recursive: true, mode: 0o700 });
  chmodSync(okxDir, 0o700);
  const okxEnvFile = join(okxDir, "guardian-okx.env");
  writeFileSync(okxEnvFile, okxGuardianEnv(readFileSync(paths().gEnv, "utf8"), { port: P.guardian + 1, dbPath: join(okxDir, "guardian-okx.db"), snapshotFile: join(okxDir, "hsp-snapshots.jsonl"), mode: "mock", mockKey: w.key, wallet: w.address, chainIds: [BASE_SEPOLIA] }), { mode: 0o600 });
  chmodSync(okxEnvFile, 0o600);
  const usdc = getAddress(c.stack.paymentUsdc);
  const minter = new TxSender({ key: roleKey(c.env, "GUARDIAN_PAYMENT_WRITER_KEY"), chainId: BASE_SEPOLIA, rpcUrls: rpcs(c.env).base, spend: c.spend, name: "okx-e2e-mint", confirmations: 1 });
  const bal = (await c.base.readContract({ address: usdc, abi: MOCK_USDC_ABI, functionName: "balanceOf", args: [w.address] })) as bigint;
  if (bal < 1_000_000n) await minter.send({ to: usdc, label: "MockUSDC.mint (rehearsal OKX wallet)", data: encodeFunctionData({ abi: MOCK_USDC_ABI, functionName: "mint", args: [w.address, 2_000_000n] }) });
  const seller = c.stack.sellers.find((s) => s.slug === "kr-market-data")!; // 0.20 per brief
  const { mandateId, txHash } = await registerMandate(c, { payer: w.address, paymentChainId: BigInt(BASE_SEPOLIA), token: usdc, allowedPayeeAgentIds: [BigInt(seller.agentId)], budget: 500_000n, maxPerPayment: 300_000n, approvalThreshold: 300_000n });
  evidence(S, HSK_TESTNET, txHash, "MandateRegistry.register (payer = OKX wallet)", "HSK testnet (no payment)");
  const net = buildLedgerNetwork();
  const events: AlarmEvent[] = [];
  const alarm = new AlarmWatcher({ net, intervalMs: 2000, lookbackBlocks: { [BASE_SEPOLIA]: 100 }, onEvent: (e) => void events.push({ ...e, at: String(Date.now()) }) });
  let g: Awaited<ReturnType<typeof spawnDetached>> | undefined;
  try {
    killOne("guardian", "SIGTERM"); // the two Guardians share the HSK writer key: never run them at the same time
    await new Promise((r) => setTimeout(r, 1500));
    g = await spawnDetached("guardian-okx", "node", [join(ROOT, "packages/guardian/dist/cli.js"), "serve", "--env", okxEnvFile], {}, /guardian API listening/, 120_000);
    check(net.payers.some((p) => p.mode === "okx" && p.address.toLowerCase() === w.address.toLowerCase()), "network.json lists the OKX wallet with signer mode okx");
    const res = await hireVia(c, net, `http://127.0.0.1:${P.guardian + 1}`, { slug: seller.slug, agentId: seller.agentId, url: seller.url }, mandateId, "/brief", JSON.stringify({ markets: ["KRW-BTC"] }));
    check(res.status === "delivered" && res.receipt, `Guardian with SIGNER_BACKEND=okx (${MOCK_LABEL}) paid + anchored: ${res.status}`);
    evidence(S, BASE_SEPOLIA, String(res.payment.paymentTx ?? ""), `EIP-3009 transferWithAuthorization signed by ${MOCK_LABEL} (HSP mock)`, "HSP mock");
    evidence(S, HSK_TESTNET, res.receipt!.anchorTx, "ReceiptRegistry.anchor (okx payer)", "HSP mock");
    step("config-only switch", `SIGNER_BACKEND=okx → reserve → OKX-signed EIP-3009 → settle → receipt ${short(res.receipt!.receiptHash)} (no co-signer: detection only)`);
    const rs = await okxSigner({ cli: recordedOkxCli({ testKey: w.key }), expectedAddress: w.address, chainAllowlist: [BASE_SEPOLIA] });
    const hit = await rogue({ c, alarm, events, signer: rs, wallet: w.address, chainId: BASE_SEPOLIA, usdc, to: getAddress(c.manifest.sellers["sanctions-screen"]!.agentWallet), sender: minter, timeoutMs: 30_000 });
    evidence(S, BASE_SEPOLIA, hit.txHash, "OKX-signed transferWithAuthorization, NO reserve (rogue, okx mock)", "rogue demo (single-key, no reservation)");
  } finally {
    alarm.stop();
    g?.kill("SIGTERM");
    killOne("guardian-okx", "SIGTERM");
    await new Promise((x) => setTimeout(x, 1000));
    await startGuardian(); // the main (mpc) Guardian back
  }
}

/** (c) THE REAL PAYMENT (OKX_MODE=cli, testnet or mainnet anchor): drain gate → mandate → OKX Guardian → live HSP on Eth Sepolia → rogue. */
async function realPayment(wallet: Address, p: { chainIds: number[]; cliVersion?: string; bin: string }): Promise<void> {
  if (mainnet()) console.log(`  ⚠ floor bypass (owner OK 2026-12-02): this OKX unit needs writer ≥ 0.75 and principal ≥ 0.30 HSK on 177, NOT the remaining-batch floor`);
  const c = await setup(["hspE2e"], mainnet() ? { unitFloors: OKX_UNIT_FLOORS } : {});
  if (c.stack.hspMode !== "live") {
    console.error("REFUSING: the running stack is HSP mock — the OKX payment must be LIVE HSP (start `npm run hsp:tunnel`, check the ALLOWLIST line, then `npm run testnet:up`). A mock payment is never labelled okx-live.");
    process.exit(3);
  }
  const seller = c.stack.sepoliaSellers?.find((s) => s.base === "translate-en-kr");
  if (!seller) {
    console.error("REFUSING: the stack serves no Eth Sepolia translate-en-kr instance (stack.json sepoliaSellers) — SEPOLIA_RPC_URL set? `npm run testnet:up`");
    process.exit(3);
  }
  const r = rpcs(c.env);
  const sep = createPublicClient({ transport: http(r.sepolia[0]!, { timeout: 15_000 }) }) as PublicClient;
  const usdc = PUBLIC_USDC[ETH_SEPOLIA]!;
  const writer = privateKeyToAccount(roleKey(c.env, "GUARDIAN_PAYMENT_WRITER_KEY")).address;
  const okxUsdc = (await sep.readContract({ address: usdc, abi: ERC20_BALANCE, functionName: "balanceOf", args: [wallet] })) as bigint;
  const writerEth = await sep.getBalance({ address: writer });
  check(okxUsdc >= 520_000n, `OKX wallet holds ${Number(okxUsdc) / 1e6} Sepolia USDC (≥ 0.52: the 0.50 hire + network fee headroom + the 0.01 rogue)`);
  check(writerEth >= 500_000_000_000_000n, `payment writer ${short(writer)} holds ${Number(writerEth) / 1e18} Sepolia ETH (≥ 0.0005, submits the rogue transfer)`);

  // K4 — the drain gate: the main Guardian (local or the VPS) and /try
  const P = ports();
  const mainUrl = process.env.OKX_MAIN_GUARDIAN_URL || c.stack.guardian.url;
  const sandboxUrl = process.env.OKX_MAIN_SANDBOX_URL || c.stack.sandbox?.url;
  const remote = !!process.env.OKX_MAIN_GUARDIAN_URL;
  const LIMIT = 500;
  const payments: DrainInput["payments"] = await fetch(`${mainUrl}/v1/public/payments?limit=${LIMIT}`, { signal: AbortSignal.timeout(10_000) })
    .then(async (x) => (x.ok ? (((await x.json()) as { payments: { checkoutHash?: string; state: string }[] }).payments) : "unreachable"))
    .catch(() => "unreachable" as const);
  const sandbox: DrainInput["sandbox"] = !sandboxUrl ? "none" : await fetch(`${sandboxUrl}/v1/sandbox/status`, { signal: AbortSignal.timeout(10_000) }).then(async (x) => (x.ok ? (((await x.json()) as { paused?: boolean }).paused ? "paused" : "running") : "unreachable")).catch(() => "unreachable" as const);
  const hskWriter = privateKeyToAccount(roleKey(c.env, "GUARDIAN_HSK_WRITER_KEY")).address;
  const writerNonce = { latest: await c.hsk.getTransactionCount({ address: hskWriter, blockTag: "latest" }), pending: await c.hsk.getTransactionCount({ address: hskWriter, blockTag: "pending" }) };
  const gate = drainGate({ payments, limit: LIMIT, sandbox, remote, writerNonce });
  if (!gate.ok) {
    console.error(`REFUSING (K4 drain gate: the OKX Guardian shares the HSK writer key with the main Guardian at ${mainUrl}):\n${gate.reasons.map((x) => `  - ${x}`).join("\n")}`);
    process.exit(3);
  }
  step("K4 drain gate", `main Guardian ${mainUrl}: every record final · /try ${sandbox === "none" ? "not running" : "paused"} · HSK writer nonce ${writerNonce.latest} (nothing pending)`);

  const { mandateId, txHash } = await registerMandate(c, { payer: wallet, paymentChainId: BigInt(ETH_SEPOLIA), token: usdc, allowedPayeeAgentIds: [BigInt(seller.agentId)], budget: 1_000_000n, maxPerPayment: 600_000n, approvalThreshold: 600_000n });
  okxEvidence(HSK_TESTNET, txHash, "MandateRegistry.register (payer = OKX wallet, Eth Sepolia, budget 1, cap 0.6)", "okx · no payment");

  const okxDir = join(paths().g, "okx");
  mkdirSync(okxDir, { recursive: true, mode: 0o700 });
  chmodSync(okxDir, 0o700);
  const okxEnvFile = join(okxDir, "guardian-okx-cli.env");
  writeFileSync(okxEnvFile, okxGuardianEnv(readFileSync(paths().gEnv, "utf8"), { port: P.guardian + 1, dbPath: join(okxDir, "guardian-okx-cli.db"), snapshotFile: join(okxDir, "hsp-snapshots-cli.jsonl"), mode: "cli", wallet, chainIds: p.chainIds, ...(p.cliVersion ? { cliVersion: p.cliVersion } : {}), bin: p.bin, journalPath: join(okxDir, "okx-sign-journal-cli.jsonl") }), { mode: 0o600 });
  chmodSync(okxEnvFile, 0o600);
  // K4: the main Guardian is STOPPED for the whole window (a drain alone does not stop new intake or its sweeper)
  const up = () => fetch(`${mainUrl}/health`, { signal: AbortSignal.timeout(5_000) }).then((x) => x.ok, () => false);
  const local = !remote;
  if (local) killOne("guardian", "SIGTERM");
  else console.log(`  ⏸  stop the VPS Guardian now (it shares the HSK writer key): ssh root@189.72.154.215 systemctl stop chainpe-guardian — waiting ≤ 5 min for ${mainUrl}/health to go away`);
  for (const until = Date.now() + (local ? 15_000 : 300_000); (await up()) && Date.now() < until; ) await new Promise((x) => setTimeout(x, 2000));
  if (await up()) {
    console.error(`REFUSING: the main Guardian at ${mainUrl} still answers /health — it must be stopped while the OKX Guardian sends with the same key`);
    process.exit(3);
  }
  step("main Guardian stopped", `${mainUrl}/health no longer answers — the OKX Guardian is the only sender on the HSK writer key`);
  const okxUrl = `http://127.0.0.1:${P.guardian + 1}`;
  const net = buildLedgerNetwork();
  const events: AlarmEvent[] = [];
  const alarm = new AlarmWatcher({ net, intervalMs: 5000, lookbackBlocks: { [ETH_SEPOLIA]: 20 }, onEvent: (e) => void events.push({ ...e, at: String(Date.now()) }) });
  let g: Awaited<ReturnType<typeof spawnDetached>> | undefined;
  try {
    g = await spawnDetached("guardian-okx", "node", [join(ROOT, "packages/guardian/dist/cli.js"), "serve", "--env", okxEnvFile], {}, /guardian API listening/, 120_000);
    check(net.payers.some((x) => x.mode === "okx" && x.address.toLowerCase() === wallet.toLowerCase() && !/mock/.test(x.label ?? "")), "network.json lists the OKX wallet as signer mode okx (detection only, no mock)");
    console.log("  ⏳ if OKX asks for an e-mail approval, approve it now (the Guardian waits ≤ 4 min, then REFUSED OKX_CONFIRM_TIMEOUT)");
    const res = await hireVia(c, net, okxUrl, { slug: seller.slug, agentId: seller.agentId, url: seller.url }, mandateId, "/translate", JSON.stringify({ text: "thank you" }));
    check(res.status === "delivered" && res.receipt, `live HSP on Eth Sepolia, signed by the OKX Agentic Wallet, settled + anchored: ${res.status}`);
    okxEvidence(ETH_SEPOLIA, String(res.payment.paymentTx ?? ""), "EIP-3009 payment signed by the OKX Agentic Wallet (live HSP)", "HSP live · okx (detection only)");
    okxEvidence(HSK_TESTNET, res.receipt!.anchorTx, "ReceiptRegistry.anchor (okx payer)", "HSP live · okx (detection only)");
    step("live OKX payment", `receipt ${short(res.receipt!.receiptHash)} · Card signer okx = detection only · anchored on HSK ${HSK_TESTNET}`);
    const sender = new TxSender({ key: roleKey(c.env, "GUARDIAN_PAYMENT_WRITER_KEY"), chainId: ETH_SEPOLIA, rpcUrls: r.sepolia, spend: c.spend, name: "okx-rogue", confirmations: 1 });
    const rs = await okxSigner({ cli: onchainosCli({ bin: p.bin }), expectedAddress: wallet, journalPath: join(okxDir, "okx-rogue-journal.jsonl"), chainAllowlist: [ETH_SEPOLIA], confirm: { onPrompt: (m) => console.log(`  ⏳ ${m}`) } });
    const hit = await rogue({ c, alarm, events, signer: rs, wallet, chainId: ETH_SEPOLIA, usdc, to: getAddress(c.manifest.sellers["sanctions-screen"]!.agentWallet), sender, timeoutMs: 180_000 });
    okxEvidence(ETH_SEPOLIA, hit.txHash, "OKX-signed 0.01 USDC transfer, NO reservation (rogue proof)", "okx · rogue (no reservation)");
  } finally {
    alarm.stop();
    // M3: never leave an OKX reservation behind silently — let the OKX Guardian drive its records to a final state first
    if (g) {
      let open: { checkoutHash?: string; state: string }[] = [];
      for (const until = Date.now() + 300_000; Date.now() < until; ) {
        open = await fetch(`${okxUrl}/v1/public/payments?limit=50`).then(async (x) => ((await x.json()) as { payments: { checkoutHash?: string; state: string }[] }).payments.filter((r) => !FINAL_STATES.includes(r.state)), () => []);
        if (!open.length) break;
        await new Promise((x) => setTimeout(x, 5000));
      }
      if (open.length) console.error(`\n!!! OWNER: the OKX Guardian still has ${open.length} non-final record(s) (${open.map((r) => `${(r.checkoutHash ?? "?").slice(0, 10)}…:${r.state}`).join(", ")}).\n!!! Restart it with \`node packages/guardian/dist/cli.js serve --env ${okxEnvFile}\` (the main Guardian stopped) until they are final — its reservation stays open otherwise.\n`);
      g.kill("SIGTERM");
    }
    killOne("guardian-okx", "SIGTERM");
    await new Promise((x) => setTimeout(x, 1000));
    if (local) await startGuardian();
    else console.log("  ▶  restart the VPS Guardian now: ssh root@189.72.154.215 systemctl start chainpe-guardian — then unpause /try");
  }
}

async function hireVia(c: Ctx, net: ReturnType<typeof buildLedgerNetwork>, guardianUrl: string, s: { slug: string; agentId: string; url: string }, mandateId: Hex, pathName: string, body: string) {
  const sdk = new BuyerSdk({ hskRpcUrl: rpcs(c.env).hsk[0]!, hskChainId: HSK_TESTNET, agentKey: roleKey(c.env, "AGENT_KEY"), guardianUrl, guardianToken: c.stack.guardian.apiToken, local: rehearsal(), registries: { identity: net.hsk.identity, reputation: net.hsk.reputation, receipts: net.hsk.receipts, mandates: net.hsk.mandates, fromBlock: BigInt(net.hsk.fromBlock), trustedGuardians: net.guardians } });
  const { sellers } = await sdk.discover();
  const found = sellers.find((x) => x.agentId.toString() === s.agentId);
  if (!found) throw new Error(`seller ${s.slug} (agent ${s.agentId}) not discoverable on HSK ${HSK_TESTNET}`);
  return sdk.hire({ seller: { ...found, baseUrl: s.url, endpoint: s.url }, mandateId, path: pathName, body, waitMs: 600_000 });
}

/** The rogue proof: the OKX wallet signs a transfer with NO reservation, the payment writer submits it, the alarm must say VIOLATION. */
async function rogue(o: { c: Ctx; alarm: AlarmWatcher; events: AlarmEvent[]; signer: Awaited<ReturnType<typeof okxSigner>>; wallet: Address; chainId: number; usdc: Address; to: Address; sender: TxSender; timeoutMs: number }): Promise<{ txHash: Hex }> {
  await o.alarm.tick();
  const baseline = o.events.length;
  o.alarm.start();
  const nonce = randomBytes32();
  const t = buildTransferWithAuthorization({ token: { address: o.usdc, name: "USDC", version: "2", chainId: o.chainId }, from: o.wallet, to: o.to, value: 10_000n, validBefore: BigInt(Math.floor(Date.now() / 1000) + 3600), nonce });
  const ctx = { reserveTxHash: `0x${"0".repeat(64)}` as Hex, reservationKey: `0x${"0".repeat(64)}` as Hex };
  const sig = parseSignature(await o.signer.signTransfer(t, ctx));
  o.c.spend.holdUsdc(nonce, o.chainId, 10_000n, `rogue demo (${o.signer.label} wallet, no reservation)`);
  const m = t.message;
  const r = await o.sender.send({ to: o.usdc, label: `rogue transferWithAuthorization (${o.signer.label} wallet, no reserve)`, data: encodeFunctionData({ abi: MOCK_USDC_ABI, functionName: "transferWithAuthorization", args: [m.from, m.to, m.value, m.validAfter, m.validBefore, m.nonce, Number(sig.v ?? 27n + BigInt(sig.yParity ?? 0)), sig.r, sig.s] }) });
  const landed = Date.now();
  let hit: AlarmEvent | undefined;
  while (!hit && Date.now() < landed + o.timeoutMs) {
    hit = o.events.slice(baseline).find((e) => e.finding.kind === "VIOLATION" && e.finding.txHash?.toLowerCase() === r.txHash.toLowerCase());
    if (!hit) await new Promise((x) => setTimeout(x, 250));
  }
  check(hit, `the rogue alarm raised VIOLATION for the unreserved ${o.signer.label}-signed transfer`);
  step(`rogue alarm (${o.signer.label} payer)`, `VIOLATION ${Number(hit!.at) - landed} ms after the receipt — the okx backend is detection only`);
  return { txHash: r.txHash as Hex };
}
