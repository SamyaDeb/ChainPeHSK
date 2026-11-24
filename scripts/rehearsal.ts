/**
 * Testnet REHEARSAL (local only): Hardhat nodes that imitate HSK testnet (chain 133, :8645), Base Sepolia
 * (chain 84532, :8646) and — Phase 7 A3, the second HSP network — Eth Sepolia (chain 11155111, :8647), so the exact Phase 3 testnet scripts (deploy → verify-deployment → register → testnet:up →
 * e2e:testnet) run end to end without public funds. Role keys are SEPARATE throwaway keys in .data/rehearsal/env
 * (never the real .env), funded from Hardhat's public test mnemonic. A MockUSDC("USDC","2") stands in for Base Sepolia USDC.
 *
 *   npx tsx scripts/rehearsal.ts up      start nodes (+ keys, funding)      CHAINPE_REHEARSAL=1 is set by the npm scripts
 *   npx tsx scripts/rehearsal.ts down
 */
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, createWalletClient, getAddress, http, parseEther, type Abi, type Address, type Hex } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { MOCK_USDC_ABI } from "@chainpe/core";
import { ROOT, ROLES, SEPOLIA_ROLES, HSK_TESTNET, fork, loadEnv, roleAddress } from "./lib/profile.js";
import { ensureKeys, mpcAddress, mpcKeygen, defaultStackConfig } from "./lib/stack.js";

process.env.CHAINPE_REHEARSAL = "1";
const MNEMONIC = "test test test test test test test test test test test junk"; // Hardhat's PUBLIC test mnemonic
const DIR = join(ROOT, ".data/rehearsal");
// Phase 7 A3: a third node imitating Eth Sepolia (the second HSP network)
// A4: in the services-level fork rehearsal (CHAINPE_FORK=1) the HSK node is a LOCAL fork of 177 that
// `fork:mainnet -- --services` started (with its read-only upstream proxy); this script never starts it then
const NODES = [{ id: HSK_TESTNET, port: 8645 }, { id: 84532, port: 8646 }, { id: 11155111, port: 8647 }] as const;

async function chainIdAt(port: number): Promise<number | undefined> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }), signal: AbortSignal.timeout(1000) });
    return Number((await r.json() as { result: string }).result);
  } catch {
    return undefined;
  }
}

async function up(): Promise<void> {
  mkdirSync(join(DIR, "logs"), { recursive: true, mode: 0o700 });
  const pids: Record<string, number> = existsSync(join(DIR, "nodes.json")) ? JSON.parse(readFileSync(join(DIR, "nodes.json"), "utf8")) : {};
  let fresh = false;
  for (const n of NODES) {
    const got = await chainIdAt(n.port);
    if (got === n.id) continue;
    if (got !== undefined) throw new Error(`port ${n.port} serves chain ${got}`);
    if (fork() && n.port === 8645) throw new Error("fork rehearsal: the 177 fork is not running on :8645 — start it with npm run fork:mainnet -- --services");
    const fd = openSync(join(DIR, "logs", `node-${n.id}.log`), "a", 0o600);
    const c = spawn("npx", ["hardhat", "node", "--hostname", "127.0.0.1", "--port", String(n.port)], { cwd: join(ROOT, "contracts"), env: { ...process.env, HARDHAT_CHAIN_ID: String(n.id), HARDHAT_REAL_CHAIN_SEMANTICS: "1" }, stdio: ["ignore", fd, fd], detached: true });
    closeSync(fd);
    c.unref();
    pids[`node-${n.id}`] = c.pid!;
    fresh = true;
    for (let i = 0; i < 120 && (await chainIdAt(n.port)) !== n.id; i++) await new Promise((r) => setTimeout(r, 500));
    console.log(`  rehearsal node chain ${n.id} on :${n.port}`);
  }
  writeFileSync(join(DIR, "nodes.json"), JSON.stringify(pids, null, 2));
  if (fresh) {
    // Phase 7: a fresh chain makes the evidence-batch journal stale (its mandates / receipts are gone) — ARCHIVE it (it
    // holds the measured gas), never resume from it
    for (const f of ["evidence-batch.jsonl", "evidence-batch-report.json", "alarms.jsonl", "attacks.jsonl"]) if (existsSync(join(DIR, f))) renameSync(join(DIR, f), join(DIR, `${f}.${new Date().toISOString().replace(/[:.]/g, "-")}.bak`));
    // fresh chains ⇒ fresh run state (manifest, payment-chain mock, co-signer journal, Guardian DB, seller state). Keys + shares are kept.
    for (const p of [join(DIR, "hsk-testnet.json"), join(DIR, "payment-chain.json"), join(DIR, "session-spend.jsonl"), join(DIR, "sellers"), join(DIR, "evidence.jsonl"), join(DIR, "sandbox-mandate.json"), join(DIR, "sandbox"), join(DIR, "external-registrations.jsonl"), join(DIR, "okx-e2e-journal.jsonl"), join(ROOT, "packages/guardian/.data/rehearsal/okx"), join(ROOT, "packages/cosigner/.data/rehearsal/state"), join(ROOT, "packages/guardian/.data/rehearsal/db"), join(ROOT, "packages/guardian/.data/rehearsal/pending")]) rmSync(p, { recursive: true, force: true });
  }
  const k = ensureKeys();
  if (k.env.length) console.log(`  rehearsal keys generated (.data/rehearsal/env): ${k.env.length} entries`);
  const env = loadEnv();
  const funder = mnemonicToAccount(MNEMONIC, { addressIndex: 0 });
  const mk = (id: number, port: number) => {
    const chain = { id, name: `rehearsal-${id}`, nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [`http://127.0.0.1:${port}`] } } } as const;
    return { pub: createPublicClient({ chain, transport: http() }), wallet: createWalletClient({ account: funder, chain, transport: http() }) };
  };
  const hsk = mk(HSK_TESTNET, 8645);
  const pay = mk(84532, 8646);
  const sep = mk(11155111, 8647);
  // Base Sepolia USDC stand-in ("USDC"/"2", like the real one)
  const prev = existsSync(join(DIR, "payment-chain.json")) ? (JSON.parse(readFileSync(join(DIR, "payment-chain.json"), "utf8")) as { usdc?: Address; sepoliaUsdc?: Address }) : {};
  const art = JSON.parse(readFileSync(join(ROOT, "contracts/artifacts/contracts/mocks/MockUSDC.sol/MockUSDC.json"), "utf8")) as { abi: Abi; bytecode: Hex };
  const ensureUsdc = async (c: typeof pay, have?: Address): Promise<Address> => {
    if (have && (await c.pub.getCode({ address: have }))) return have;
    const h = await c.wallet.deployContract({ abi: art.abi, bytecode: art.bytecode, args: ["USDC", "2", "USDC"] });
    return getAddress((await c.pub.waitForTransactionReceipt({ hash: h })).contractAddress!);
  };
  const usdc = await ensureUsdc(pay, prev.usdc);
  const sepoliaUsdc = await ensureUsdc(sep, prev.sepoliaUsdc);
  writeFileSync(join(DIR, "payment-chain.json"), JSON.stringify({ usdc, sepoliaUsdc }, null, 2));
  console.log(`  rehearsal USDC stand-ins: Base Sepolia ${usdc} · Eth Sepolia ${sepoliaUsdc}`);
  // native gas for every role that needs it (same minimums as the real preflight, ×4)
  for (const r of [...ROLES, ...SEPOLIA_ROLES]) {
    const a = roleAddress(env, r);
    if (!a) continue;
    for (const [cid, min] of Object.entries(r.native ?? {})) {
      const c = Number(cid) === HSK_TESTNET ? hsk : Number(cid) === 11155111 ? sep : pay;
      if (fork() && c === hsk) {
        // the fork runs at the real 177 base fee (~500 gwei): a fork-only balance write, never a real transfer
        await hsk.pub.request({ method: "hardhat_setBalance" as never, params: [a, `0x${(1000n * 10n ** 18n).toString(16)}`] as never });
        continue;
      }
      if ((await c.pub.getBalance({ address: a })) < (min as bigint)) await c.pub.waitForTransactionReceipt({ hash: await c.wallet.sendTransaction({ to: a, value: (min as bigint) * 4n }) });
    }
  }
  // MPC keygen (rehearsal shares) + USDC for the payers
  const mpc = mpcAddress() ?? (await mpcKeygen(defaultStackConfig()));
  const local = roleAddress(env, ROLES.find((r) => r.role === "localPayer")!)!;
  for (const [c, t] of [[pay, usdc], [sep, sepoliaUsdc]] as const) {
    for (const who of [mpc, local]) {
      const bal = (await c.pub.readContract({ address: t, abi: MOCK_USDC_ABI, functionName: "balanceOf", args: [who] })) as bigint;
      if (bal < 10_000_000n) await c.pub.waitForTransactionReceipt({ hash: await c.wallet.writeContract({ address: t, abi: MOCK_USDC_ABI, functionName: "mint", args: [who, 20_000_000n] }) });
    }
  }
  void parseEther;
  console.log(`  rehearsal funded: roles (native), MPC payer ${mpc} + local payer ${local} (20 USDC stand-in)`);
}

function down(): void {
  const f = join(DIR, "nodes.json");
  if (!existsSync(f)) return;
  const pids = JSON.parse(readFileSync(f, "utf8")) as Record<string, number>;
  for (const [n, pid] of Object.entries(pids)) {
    try {
      process.kill(pid, "SIGTERM");
      console.log(`  stopped ${n}`);
    } catch {
      /* gone */
    }
  }
  rmSync(f, { force: true });
}

const cmd = process.argv[2];
if (cmd === "up") await up();
else if (cmd === "down") down();
else {
  console.error("usage: rehearsal.ts up|down");
  process.exit(2);
}
