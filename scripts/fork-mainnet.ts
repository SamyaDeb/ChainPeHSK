/**
 * `npm run fork:mainnet` — the Phase 7 DRESS REHEARSAL on a LOCAL Hardhat fork of HSK mainnet 177 (Part C2; ADR-020 D7).
 * Nothing is broadcast to the real 177: every sender passes the fork guard (CHAINPE_MAINNET_FORK=1 + loopback RPC + a
 * hardhat_metadata fork of 177 — tested in packages/node-kit/test/fork-guard.test.ts). The real mainnet RPC is only READ
 * (by the fork itself, and once for the latest block number). Fresh fork-only keys are generated: no key from .env is in
 * this process's environment (checked).
 *
 * Pipeline (the exact Phase 7 order):
 *   deploy (contracts/scripts/deploy.ts, HSK_NETWORK=mainnet: real Bridged USDC 0x054e…8D0a, FROZEN bytecode only)
 *   → verify:deployment (wiring, Bridged USDC domain, frozen runtime vs eth_getCode) → register the 3 sellers
 *   → register-external replay (a chain-177 RegisterRequest, re-signed: the documented re-sign step) → sandbox mandate
 *   → one purchase per rail through the Guardian's own chain calls (HSP rail: payment on a local 84532 node; direct rail:
 *     forked Bridged USDC from an impersonated holder, or — none found — a fork-only balance-slot write) → anchor both → verify both receipts (5 steps) + an
 *     audit export (the cron's path) → the gas table at the measured 177 base fee (500 gwei) → the mainnet HSK budget.
 * Output: .data/mainnet-fork/gas.json and docs/evidence/mainnet-fork-rehearsal.md.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, createWalletClient, encodeFunctionData, fallback, formatEther, getAddress, http, keccak256, parseEventLogs, stringToBytes, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { generatePrivateKey, mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import {
  buildTransferWithAuthorization, CHAINPE_TYPES, hashOpenMandate, idHash, IDENTITY_REGISTRY_ABI, mandateDomain, MANDATE_REGISTRY_ABI, MOCK_USDC_ABI, randomBytes32, receiptDomain, RECEIPT_REGISTRY_ABI, ZERO_HASH, type ClosedMandate, type OpenMandate, type Receipt,
} from "@chainpe/core";
import { assertMainnetForkRpc, TxSender } from "@chainpe/node-kit";
import { anchorTx, hskChain, reserveTx, settleTx, sigParts } from "@chainpe/guardian";
import { registerAgent, registrationFile, dataUri, signBind, signRegisterRequest, verifyRegisterRequest } from "@chainpe/seller";
import { auditExport, collectMandateExport, emptyHskIndex, indexHsk, RpcPool, toReceipt, verifyReceipt, type LedgerNetwork } from "@chainpe/ledger";
import { ENV_FILE, MAINNET_FALLBACK_RPC, ROOT } from "./lib/profile.js";
import { parseEnvFile } from "./lib/envfile.js";
import { playwrightArgs } from "./lib/playwright-specs.js";

const MAINNET_RPC = process.env.HSK_MAINNET_RPC_URL_READONLY || "https://mainnet.hsk.xyz";
const FORK_PORT = 8755;
const PAY_PORT = 8756;
const FORK = `http://127.0.0.1:${FORK_PORT}`;
const PAY = `http://127.0.0.1:${PAY_PORT}`;
const BASE_FEE_GWEI = 500n; // measured HSK mainnet base fee (docs/runbooks/deploy.md §0)
const BRIDGED_USDC: Address = "0x054ed45810DbBAb8B27668922D110669c9D88D0a";
const DIR = join(ROOT, ".data/mainnet-fork");
const MANIFEST = join(DIR, "hsk-mainnet.json");

const steps: { step: string; txs: number; gas: bigint; note?: string }[] = [];
/** A4: what the read-only upstream proxy saw from the public 177 RPC */
const upstreamStats = { total: 0, r429: 0 };
const procs: ChildProcess[] = [];
const say = (m: string) => console.log(`  ${m}`);

/** The fork's UPSTREAM (read-only): a local proxy in front of the public mainnet RPC that queues requests, retries
 *  HTTP 429 with backoff — the public RPC rate-limits a fork's many state fetches. */
function readProxy(port: number, upstream: string): Promise<void> {
  // the fork reads at its PINNED block, so these answers never change: cache them (keyed by method + params, id rewritten)
  const CACHEABLE = new Set(["eth_chainId", "net_version", "eth_getCode", "eth_getBalance", "eth_getTransactionCount", "eth_getStorageAt", "eth_getBlockByNumber", "eth_getBlockByHash", "eth_getLogs", "eth_getTransactionByHash", "eth_getTransactionReceipt"]);
  const cache = new Map<string, unknown>();
  let active = 0;
  const queue: (() => void)[] = [];
  const slot = () => new Promise<void>((r) => (active < 3 ? (active++, r()) : queue.push(() => (active++, r()))));
  const done = () => {
    active--;
    queue.shift()?.();
  };
  const answer = (res: import("node:http").ServerResponse, status: number, body: string) => {
    res.statusCode = status;
    res.setHeader("content-type", "application/json");
    res.end(body);
  };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      let j: { id?: unknown; method?: string; params?: unknown } | undefined;
      let methods: string[] = [];
      try {
        const parsed = JSON.parse(body) as unknown;
        if (!Array.isArray(parsed)) j = parsed as typeof j;
        methods = (Array.isArray(parsed) ? parsed : [parsed]).map((x) => String((x as { method?: unknown }).method));
      } catch {
        return answer(res, 400, "");
      }
      // ADR-019 c-L1: the upstream is the REAL 177 — only read methods ever reach it (never a send)
      if (!methods.every((m) => /^(eth_(chainId|blockNumber|getBalance|getCode|getStorageAt|getTransactionCount|getBlockByNumber|getBlockByHash|getLogs|getTransactionByHash|getTransactionReceipt|call|estimateGas|gasPrice|feeHistory|maxPriorityFeePerGas)|net_version|web3_clientVersion)$/.test(m))) return answer(res, 403, JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32601, message: "read-only proxy" } }));
      const key = j?.method && CACHEABLE.has(j.method) && !JSON.stringify(j.params ?? []).includes('"latest"') && !JSON.stringify(j.params ?? []).includes('"pending"') ? `${j.method}:${JSON.stringify(j.params ?? [])}` : undefined;
      if (key && cache.has(key)) return answer(res, 200, JSON.stringify({ jsonrpc: "2.0", id: j!.id, result: cache.get(key) }));
      await slot();
      try {
        for (let i = 0; ; i++) {
          const r = await fetch(upstream, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(30_000) }).catch(() => undefined);
          if (process.env.FORK_PROXY_LOG) appendFileSync(process.env.FORK_PROXY_LOG, `${new Date().toISOString()} ${r?.status ?? "ERR"} try${i} ${body.slice(0, 90)}\n`);
          upstreamStats.total++;
          if (r?.status === 429) upstreamStats.r429++;
          if (r && r.status !== 429 && r.status < 500) {
            const text = await r.text();
            if (key) {
              try {
                const o = JSON.parse(text) as { result?: unknown; error?: unknown };
                if (o.error === undefined && o.result !== undefined) cache.set(key, o.result);
              } catch {
                /* not cacheable */
              }
            }
            return answer(res, 200, text);
          }
          if (i >= 14) return answer(res, 502, "");
          await new Promise((x) => setTimeout(x, 1000 * (i + 1)));
        }
      } finally {
        done();
      }
    });
  });
  return new Promise((r) => server.listen(port, "127.0.0.1", () => r()));
}

function node(port: number, chainId: number, fork?: { url: string; block: bigint }, o: { realChain?: boolean } = {}): Promise<ChildProcess> {
  const args = ["hardhat", "node", "--hostname", "127.0.0.1", "--port", String(port), ...(fork ? ["--fork", fork.url, "--fork-block-number", fork.block.toString()] : [])];
  const p = spawn("npx", args, { cwd: join(ROOT, "contracts"), env: { PATH: process.env.PATH, HOME: process.env.HOME, HARDHAT_CHAIN_ID: String(chainId), CHAINPE_NO_DOTENV: "1", ...(o.realChain ? { HARDHAT_REAL_CHAIN_SEMANTICS: "1" } : {}) }, stdio: ["ignore", "pipe", "pipe"] });
  procs.push(p);
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`hardhat node ${port} not ready`)), 180_000);
    let err = "";
    p.stderr!.on("data", (d) => (err += String(d)));
    p.stdout!.on("data", (d: Buffer) => {
      if (/Started HTTP/.test(String(d))) {
        clearTimeout(t);
        res(p);
      }
    });
    p.on("exit", (c) => rej(new Error(`hardhat node ${port} exited ${c}: ${err.slice(-300)}`)));
  });
}

/** async child run (never spawnSync: the fork's read proxy lives in THIS process's event loop) */
function run(cmd: string, args: string[], o: { cwd: string; env?: NodeJS.ProcessEnv }): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: o.cwd, env: o.env ?? process.env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    p.stdout!.on("data", (d) => (stdout += String(d)));
    p.stderr!.on("data", (d) => (stderr += String(d)));
    p.on("close", (c) => resolve({ status: c ?? 1, stdout, stderr }));
  });
}

const rpc = async (url: string, method: string, params: unknown[] = []) => {
  const r = (await (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()) as { result?: unknown; error?: { message: string } };
  if (r.error) throw new Error(`${method}: ${r.error.message}`);
  return r.result;
};

/** gas of every tx mined on the fork between two block numbers (the fork only mines our txs) */
async function gasBetween(pub: PublicClient, from: bigint, to: bigint): Promise<{ txs: number; gas: bigint }> {
  let gas = 0n;
  let txs = 0;
  for (let b = from + 1n; b <= to; b++) {
    const blk = await pub.getBlock({ blockNumber: b, includeTransactions: true });
    for (const tx of blk.transactions) {
      const rc = await pub.getTransactionReceipt({ hash: (tx as { hash: Hex }).hash });
      gas += rc.gasUsed;
      txs++;
    }
  }
  return { txs, gas };
}

async function measure<T>(pub: PublicClient, step: string, fn: () => Promise<T>, note?: string): Promise<T> {
  const a = await pub.getBlockNumber();
  const out = await fn();
  const b = await pub.getBlockNumber();
  const g = await gasBetween(pub, a, b);
  steps.push({ step, ...g, ...(note ? { note } : {}) });
  say(`✓ ${step.padEnd(44)} ${String(g.txs).padStart(2)} tx · ${g.gas.toString().padStart(9)} gas · ${formatEther(g.gas * BASE_FEE_GWEI * 10n ** 9n)} HSK @ 500 gwei`);
  return out;
}

async function main(): Promise<void> {
  console.log("fork:mainnet — Phase 7 dress rehearsal on a LOCAL Hardhat fork of HSK mainnet 177 (nothing is broadcast to 177)\n");
  process.env.CHAINPE_MAINNET_FORK = "1";
  rmSync(DIR, { recursive: true, force: true });
  mkdirSync(DIR, { recursive: true, mode: 0o700 });

  // ---------------------------------------------------------------- fresh fork-only keys; no .env key in this environment
  const real = Object.values(parseEnvFile(ENV_FILE)).filter((v) => /^0x[0-9a-fA-F]{64}$/.test(v)).map((v) => v.toLowerCase());
  const leak = Object.entries(process.env).filter(([, v]) => v && real.includes(v.toLowerCase())).map(([k]) => k);
  if (leak.length) throw new Error(`REFUSING: real keys from .env are in this process's environment (${leak.join(", ")}) — run without them`);
  const roles = ["deployer", "guardianWriter", "principal", "agent", "sandboxAgent", "sellerKr", "sellerTranslate", "sellerSanctions", "directPayer", "hspPayer", "outsideSeller", "payWriter"] as const;
  const keys = Object.fromEntries(roles.map((r) => [r, generatePrivateKey()])) as Record<(typeof roles)[number], Hex>;
  if (Object.values(keys).some((k) => real.includes(k.toLowerCase()))) throw new Error("generated key collides with .env");
  writeFileSync(join(DIR, "keys.json"), JSON.stringify(keys, null, 2), { mode: 0o600 });
  const A = Object.fromEntries(roles.map((r) => [r, privateKeyToAccount(keys[r]).address])) as Record<(typeof roles)[number], Address>;

  // ---------------------------------------------------------------- the fork (pinned block) + a local payment chain
  const mainnet = createPublicClient({ transport: http(MAINNET_RPC, { timeout: 20_000 }) }) as PublicClient;
  if ((await mainnet.getChainId()) !== 177) throw new Error(`${MAINNET_RPC} is not chain 177`);
  const forkBlock = (await mainnet.getBlockNumber()) - 32n; // a recent, settled block
  const realBase = (await mainnet.getBlock({ blockNumber: forkBlock })).baseFeePerGas ?? 0n;
  say(`fork source ${new URL(MAINNET_RPC).host} (read-only) · pinned block ${forkBlock} · its base fee ${realBase / 10n ** 9n} gwei`);
  await readProxy(FORK_PORT + 2, MAINNET_RPC);
  await node(FORK_PORT, 177, { url: `http://127.0.0.1:${FORK_PORT + 2}`, block: forkBlock });
  await node(PAY_PORT, 84532);
  const guard = await assertMainnetForkRpc(FORK);
  say(`fork guard OK: ${FORK} is a loopback Hardhat fork of 177 at block ${guard.forkBlockNumber}`);
  const fork = createPublicClient({ cacheTime: 0, transport: http(FORK, { timeout: 300_000 }) }) as PublicClient;
  const pay = createPublicClient({ transport: http(PAY) }) as PublicClient;
  for (const a of Object.values(A)) await rpc(FORK, "hardhat_setBalance", [a, "0x" + (100n * 10n ** 18n).toString(16)]);
  await rpc(FORK, "hardhat_setNextBlockBaseFeePerGas", ["0x" + (BASE_FEE_GWEI * 10n ** 9n).toString(16)]);
  const hh = mnemonicToAccount("test test test test test test test test test test test junk");
  const payWallet = createWalletClient({ account: hh, transport: http(PAY), chain: { id: 84532, name: "pay", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [PAY] } } } });
  for (const a of [A.payWriter]) await pay.waitForTransactionReceipt({ hash: await payWallet.sendTransaction({ to: a, value: 10n ** 18n }) });

  // ---------------------------------------------------------------- 1 deploy (the real Phase 7 deploy script)
  await measure(fork, "1 deploy (deploy.ts, HSK_NETWORK=mainnet, frozen)", async () => {
    const r = await run("npx", ["hardhat", "run", "scripts/deploy.ts", "--network", "hsk"], {
      cwd: join(ROOT, "contracts"),
      env: { PATH: process.env.PATH, HOME: process.env.HOME, CHAINPE_NO_DOTENV: "1", CHAINPE_MAINNET_FORK: "1", HSK_NETWORK: "mainnet", HSK_MAINNET_RPC_URL: FORK, DEPLOYER_PRIVATE_KEY: keys.deployer, CONFIRM_PUBLIC_DEPLOY: "yes", CHAINPE_DEPLOYMENTS_FILE: MANIFEST, SESSION_SPEND_FILE: join(DIR, "spend-hardhat.jsonl") },
    });
    if (r.status !== 0) throw new Error(`deploy.ts failed:\n${(r.stdout + r.stderr).slice(-2500)}`);
    for (const l of r.stdout.split("\n").filter((x) => /^\s+\+|Done|Deploying/.test(x))) say(`    ${l.trim().slice(0, 150)}`);
  });
  const m = JSON.parse(readFileSync(MANIFEST, "utf8")) as { contracts: Record<string, { address: Address; implementation?: Address; block?: number }> };
  const C = { identity: m.contracts.IdentityRegistry!.address, reputation: m.contracts.ReputationRegistry!.address, mandates: m.contracts.MandateRegistry!.address, receipts: m.contracts.ReceiptRegistry!.address, usdc: m.contracts.BridgedUSDC!.address };
  if (getAddress(C.usdc) !== getAddress(BRIDGED_USDC)) throw new Error("the mainnet manifest must use the REAL Bridged USDC");

  // ---------------------------------------------------------------- 2 verify:deployment (read-only)
  const wiringOk = getAddress((await fork.readContract({ address: C.mandates, abi: MANDATE_REGISTRY_ABI, functionName: "identity" })) as Address) === getAddress(C.identity)
    && getAddress((await fork.readContract({ address: C.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "mandates" })) as Address) === getAddress(C.mandates);
  const [uname, uver] = await Promise.all([fork.readContract({ address: C.usdc, abi: MOCK_USDC_ABI, functionName: "name" }), fork.readContract({ address: C.usdc, abi: MOCK_USDC_ABI, functionName: "version" })]);
  const frozen = await run(join(ROOT, "node_modules/.bin/tsx"), ["scripts/freeze.ts", "check"], { cwd: ROOT });
  if (!wiringOk || uname !== "Bridged USDC" || uver !== "2" || frozen.status !== 0) throw new Error(`verify:deployment failed (wiring ${wiringOk}, USDC ${String(uname)}/${String(uver)}, freeze ${frozen.status})`);
  say(`✓ 2 verify:deployment                             wiring ✓ · Bridged USDC "${String(uname)}"/"${String(uver)}" ✓ · deployed runtime = FROZEN (checked by the deploy guard) ✓`);

  // ---------------------------------------------------------------- 3 register the 3 sellers (data: URIs, owner = deployer)
  const sellerAgentIds: Record<string, string> = {};
  await measure(fork, "3 register 3 sellers (ERC-8004)", async () => {
    for (const [slug, key, price, path] of [["kr-market-data", keys.sellerKr, "0.20", "/brief"], ["translate-en-kr", keys.sellerTranslate, "0.50", "/translate"], ["sanctions-screen", keys.sellerSanctions, "0.30", "/screen"]] as const) {
      const file = { name: slug, slug, description: "", port: 1, host: "127.0.0.1", upstream: "http://127.0.0.1:1", settlement: "hsp" as const, paymentChainId: 84532, tag: slug, routes: [{ method: "POST" as const, path, priceUsd: price }] };
      const r = await registerAgent({ rpcUrl: FORK, chainId: 177, identityRegistry: C.identity, ownerKey: keys.deployer, walletKey: key, agentURI: (id) => dataUri(registrationFile({ file, agentId: id, identityRegistry: C.identity, hskChainId: 177, merchantName: "ChainPe", paymentChainId: 84532, baseUrl: `https://sellers.example/${slug}` })) });
      sellerAgentIds[slug] = r.agentId;
    }
  });

  // ---------------------------------------------------------------- 4 open-registry replay (re-signed for 177)
  const reg = new TxSender({ key: keys.deployer, chainId: 177, rpcUrls: [FORK], name: "fork-registrar", confirmations: 1 });
  await measure(fork, "4 register-external replay (re-signed, 177)", async () => {
    const regFile = JSON.stringify({ type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1", name: "Outside seller (fork)", services: [{ name: "web", endpoint: "https://outside.example/run" }], "io.chainpe": { settlement: "hsp", priceUsd: "0.25" } });
    const uri = `data:application/json;base64,${Buffer.from(regFile).toString("base64")}`;
    const signed = await signRegisterRequest({ walletKey: keys.outsideSeller, chainId: 177, agentURI: uri }); // Phase 7: the seller re-signs for 177
    const v = await verifyRegisterRequest(signed, { chainId: 177 });
    const r1 = await reg.send({ to: C.identity, data: encodeFunctionData({ abi: IDENTITY_REGISTRY_ABI, functionName: "register", args: [v.agentURI] }), label: "register (open registry)" });
    const ev = parseEventLogs({ abi: IDENTITY_REGISTRY_ABI, logs: (await fork.getTransactionReceipt({ hash: r1.txHash })).logs, eventName: "Registered" })[0] as unknown as { args: { agentId: bigint } };
    await reg.send({ to: C.identity, data: encodeFunctionData({ abi: IDENTITY_REGISTRY_ABI, functionName: "unsetAgentWallet", args: [ev.args.agentId] }), label: "unsetAgentWallet" });
    const now = (await fork.getBlock()).timestamp;
    const bind = { agentId: ev.args.agentId.toString(), chainId: 177, identityRegistry: C.identity, owner: A.deployer, newWallet: A.outsideSeller, deadline: (now + 240n).toString() };
    const sig = await signBind({ walletKey: keys.outsideSeller, bind, expect: { chainId: 177, identityRegistry: C.identity }, now: Number(now) });
    await reg.send({ to: C.identity, data: encodeFunctionData({ abi: IDENTITY_REGISTRY_ABI, functionName: "setAgentWallet", args: [ev.args.agentId, A.outsideSeller, BigInt(bind.deadline), sig] }), label: "setAgentWallet" });
    if (getAddress((await fork.readContract({ address: C.identity, abi: IDENTITY_REGISTRY_ABI, functionName: "getAgentWallet", args: [ev.args.agentId] })) as Address) !== A.outsideSeller) throw new Error("outside seller not bound");
  }, "per outside seller (mint + unset + bind)");

  // ---------------------------------------------------------------- mandates (principal) incl. the sandbox mandate
  const principal = privateKeyToAccount(keys.principal);
  const ps = new TxSender({ key: keys.principal, chainId: 177, rpcUrls: [FORK], name: "fork-principal", confirmations: 1 });
  const mdom = mandateDomain(177, C.mandates);
  const register = async (o: Partial<OpenMandate> & { payer: Address; paymentChainId: bigint; token: Address; allowedPayeeAgentIds: bigint[]; agentKey: Address }) => {
    const now = (await fork.getBlock()).timestamp;
    const om: OpenMandate = { principal: principal.address, guardian: A.guardianWriter, budget: 1_000_000n, maxPerPayment: 520_000n, approvalThreshold: 520_000n, minReputation: 0, validAfter: now - 60n, validUntil: now + 86_400n * 14n, maxPayments: 0, salt: randomBytes32(), ...o };
    const sig = await principal.signTypedData({ domain: mdom, types: { OpenMandate: CHAINPE_TYPES.OpenMandate }, primaryType: "OpenMandate", message: om });
    await ps.send({ to: C.mandates, data: encodeFunctionData({ abi: MANDATE_REGISTRY_ABI, functionName: "register", args: [om, sig] }), label: "MandateRegistry.register" });
    return hashOpenMandate(mdom, om);
  };
  const allSellers = Object.values(sellerAgentIds).map(BigInt);
  // the HSP-rail payment token on the local 84532 (a USDC "USDC"/"2" stand-in, as in rehearsal)
  const usdcArt = JSON.parse(readFileSync(join(ROOT, "contracts/artifacts/contracts/mocks/MockUSDC.sol/MockUSDC.json"), "utf8")) as { abi: Abi; bytecode: Hex };
  const payUsdc = (await pay.waitForTransactionReceipt({ hash: await payWallet.deployContract({ abi: usdcArt.abi, bytecode: usdcArt.bytecode, args: ["USDC", "2", "USDC"] }) })).contractAddress!;
  await pay.waitForTransactionReceipt({ hash: await payWallet.writeContract({ address: payUsdc, abi: MOCK_USDC_ABI, functionName: "mint", args: [A.hspPayer, 5_000_000n], chain: undefined }) });
  await measure(fork, "5 sandbox mandate (register:sandbox)", async () => {
    await register({ agentKey: A.sandboxAgent, payer: A.hspPayer, paymentChainId: 84532n, token: payUsdc, allowedPayeeAgentIds: allSellers });
  }, "one MandateRegistry.register");
  const hspMandate = await register({ agentKey: A.agent, payer: A.hspPayer, paymentChainId: 84532n, token: payUsdc, allowedPayeeAgentIds: allSellers });
  const directMandate = await register({ agentKey: A.agent, payer: A.directPayer, paymentChainId: 177n, token: C.usdc, allowedPayeeAgentIds: allSellers });

  // ---------------------------------------------------------------- the Guardian's own chain calls (the writer key)
  const h = hskChain({ rpc: FORK, chainId: 177, writerKey: keys.guardianWriter, mandateRegistry: C.mandates, receiptRegistry: C.receipts, identityRegistry: C.identity });
  const agent = privateKeyToAccount(keys.agent);
  const rdom = receiptDomain(177, C.receipts);
  const seller = privateKeyToAccount(keys.sellerKr);
  const kr = BigInt(sellerAgentIds["kr-market-data"]!);
  async function purchase(rail: "hsp" | "direct"): Promise<{ receiptHash: Hex; anchorTx: Hex; mandateId: Hex }> {
    const mandateId = rail === "hsp" ? hspMandate : directMandate;
    const now = (await fork.getBlock()).timestamp;
    const checkoutHash = randomBytes32();
    const closed: ClosedMandate = { mandateId, checkoutHash, payeeAgentId: kr, maxAmount: 206_000n, expiresAt: now + 900n, nonce: randomBytes32() };
    const agentSig = await agent.signTypedData({ domain: mdom, types: { ClosedMandate: CHAINPE_TYPES.ClosedMandate }, primaryType: "ClosedMandate", message: closed });
    const authNonce = randomBytes32();
    const validBefore = now + 3600n;
    const cartHash = rail === "hsp" ? randomBytes32() : ZERO_HASH;
    const amount = 200_000n;
    const rr = await reserveTx(h, { mandateId, closed, agentSig, amount, payTo: seller.address, authNonce, validBefore, cartHash, approvalSig: "0x" }, false);
    if (rr.status !== "success") throw new Error(`${rail}: reserve reverted`);
    const resKey = (await fork.readContract({ address: C.mandates, abi: MANDATE_REGISTRY_ABI, functionName: "reservationKeyOf", args: [mandateId, checkoutHash, authNonce] })) as Hex;
    let paymentTx: Hex;
    if (rail === "hsp") {
      const payer = privateKeyToAccount(keys.hspPayer);
      const t = buildTransferWithAuthorization({ token: { address: payUsdc, name: "USDC", version: "2", chainId: 84532 }, from: payer.address, to: seller.address, value: amount, validBefore, nonce: authNonce });
      const s = sigParts(await payer.signTypedData(t as never));
      const pw = new TxSender({ key: keys.payWriter, chainId: 84532, rpcUrls: [PAY], name: "fork-hsp-relayer", confirmations: 1 });
      paymentTx = (await pw.send({ to: payUsdc, label: "HSP relayer transferWithAuthorization (local 84532)", data: encodeFunctionData({ abi: MOCK_USDC_ABI, functionName: "transferWithAuthorization", args: [t.message.from, t.message.to, t.message.value, t.message.validAfter, t.message.validBefore, t.message.nonce, s.v, s.r, s.s] }) })).txHash;
    } else {
      const payer = privateKeyToAccount(keys.directPayer);
      const t = buildTransferWithAuthorization({ token: { address: C.usdc, name: "Bridged USDC", version: "2", chainId: 177 }, from: payer.address, to: seller.address, value: amount, validBefore, nonce: authNonce });
      const s = sigParts(await payer.signTypedData(t as never));
      const w = new TxSender({ key: keys.guardianWriter, chainId: 177, rpcUrls: [FORK], name: "fork-direct", confirmations: 1 });
      paymentTx = (await w.send({ to: C.usdc, label: "direct rail transferWithAuthorization (forked Bridged USDC)", data: encodeFunctionData({ abi: MOCK_USDC_ABI, functionName: "transferWithAuthorization", args: [t.message.from, t.message.to, t.message.value, t.message.validAfter, t.message.validBefore, t.message.nonce, s.v, s.r, s.s] }) })).txHash;
    }
    if ((await settleTx(h, resKey, paymentTx)).status !== "success") throw new Error(`${rail}: settle reverted`);
    const deliveryHash = keccak256(stringToBytes(`fork delivery ${rail}`));
    const sellerSig = await seller.signTypedData({ domain: rdom, types: { Delivery: CHAINPE_TYPES.Delivery }, primaryType: "Delivery", message: { checkoutHash, deliveryHash } });
    const r: Receipt = {
      rail: rail === "hsp" ? 0 : 1, reservationKey: resKey, mandateId, checkoutHash, paymentRequestIdHash: idHash(`fork-${rail}-${checkoutHash.slice(2, 10)}`), flowIdHash: rail === "hsp" ? idHash(`flow-${checkoutHash.slice(2, 10)}`) : ZERO_HASH,
      cartHash, paymentHash: rail === "hsp" ? randomBytes32() : ZERO_HASH, paymentChainId: rail === "hsp" ? 84532n : 177n, paymentTxHash: paymentTx, payer: rail === "hsp" ? A.hspPayer : A.directPayer, payTo: seller.address, amount,
      deliveryHash, hspStatus: rail === "hsp" ? 6 : 0, issuedAt: (await fork.getBlock()).timestamp,
    };
    const an = await anchorTx(h, r, sellerSig);
    if (an.status !== "success") throw new Error(`${rail}: anchor reverted`);
    const ev = parseEventLogs({ abi: RECEIPT_REGISTRY_ABI as unknown as Abi, logs: (await fork.getTransactionReceipt({ hash: an.txHash })).logs, eventName: "ReceiptAnchored" } as never)[0] as unknown as { args: { receiptHash: Hex } };
    return { receiptHash: ev.args.receiptHash, anchorTx: an.txHash, mandateId };
  }

  // direct-rail funds: Bridged USDC from an IMPERSONATED holder (on the fork only)
  const transferEvent = { type: "event", name: "Transfer", inputs: [{ name: "from", type: "address", indexed: true }, { name: "to", type: "address", indexed: true }, { name: "value", type: "uint256", indexed: false }] } as const;
  let holder: Address | undefined;
  let best = 0n;
  const seen = new Set<string>();
  for (let hi = forkBlock; hi > forkBlock - 60_000n && best < 500_000n; hi -= 5000n) {
    const logs = await fork.getLogs({ address: C.usdc, event: transferEvent, fromBlock: hi - 4999n, toBlock: hi });
    for (const to of [...new Set(logs.map((l) => (l.args as { to: Address }).to))]) {
      if (seen.has(to) || seen.size > 300) continue;
      seen.add(to);
      const b = (await fork.readContract({ address: C.usdc, abi: MOCK_USDC_ABI, functionName: "balanceOf", args: [to] })) as bigint;
      if (b > best) {
        best = b;
        holder = to; // an EOA or a contract: Hardhat can impersonate either (fork only)
      }
    }
  }
  if (holder && best >= 500_000n) {
    await rpc(FORK, "hardhat_impersonateAccount", [holder]);
    await rpc(FORK, "hardhat_setBalance", [holder, "0x" + (10n ** 18n).toString(16)]);
    await rpc(FORK, "eth_sendTransaction", [{ from: holder, to: C.usdc, data: encodeFunctionData({ abi: MOCK_USDC_ABI, functionName: "transfer", args: [A.directPayer, 400_000n] }) }]);
    await rpc(FORK, "hardhat_stopImpersonatingAccount", [holder]);
    say(`  (fork only) impersonated Bridged USDC holder ${holder} → 0.40 to the direct-rail payer`);
  } else {
    // no holder in the scanned logs: find the token's balance-mapping slot on the FORK (Circle FiatToken v2.2 keeps
    // balance + blacklist bit in `balanceAndBlacklistStates` at slot 9) and write the payer's balance — fork state only
    let slotFound: number | undefined;
    for (const slot of [9, 0, 1, 2, 3, 51, 52, 101]) {
      const key = keccak256(`0x${A.directPayer.slice(2).toLowerCase().padStart(64, "0")}${slot.toString(16).padStart(64, "0")}` as Hex);
      await rpc(FORK, "hardhat_setStorageAt", [C.usdc, key, `0x${(400_000n).toString(16).padStart(64, "0")}`]);
      if (((await fork.readContract({ address: C.usdc, abi: MOCK_USDC_ABI, functionName: "balanceOf", args: [A.directPayer] })) as bigint) === 400_000n) {
        slotFound = slot;
        break;
      }
      await rpc(FORK, "hardhat_setStorageAt", [C.usdc, key, `0x${"0".repeat(64)}`]);
    }
    if (slotFound === undefined) throw new Error("could not fund the direct-rail payer with Bridged USDC on the fork");
    say(`  (fork only) no holder found in the scanned logs → wrote 0.40 Bridged USDC to the payer at balance slot ${slotFound} (fork state)`);
  }

  const hspR = await measure(fork, "6 purchase, HSP rail (reserve + settle + anchor)", () => purchase("hsp"), "payment tx is on 84532 (HSP)");
  const dirR = await measure(fork, "7 purchase, direct rail (reserve + transfer + settle + anchor)", () => purchase("direct"));

  // ---------------------------------------------------------------- 8 verify both receipts (5 steps) + an export (the cron's path)
  const net: LedgerNetwork = {
    schema: 1, name: "mainnet", label: "HSK mainnet FORK (local rehearsal)", generatedAt: new Date().toISOString(),
    hsk: { chainId: 177, rpcs: [FORK], explorer: null, identity: C.identity, reputation: C.reputation, mandates: C.mandates, receipts: C.receipts, fromBlock: String(m.contracts.IdentityRegistry!.block ?? 0), directToken: C.usdc },
    paymentChains: [{ chainId: 84532, name: "Base Sepolia (local)", rpcs: [PAY], explorer: null, token: payUsdc, maxRange: 5000 }],
    guardians: [A.guardianWriter], principals: [principal.address], payers: [{ address: A.hspPayer, mode: "mpc" }, { address: A.directPayer, mode: "local" }], mockRelayers: [A.payWriter], ourSellerAgentIds: Object.values(sellerAgentIds),
  };
  const pools = new Map([[84532, new RpcPool(84532, [PAY])]]);
  const vctx = { hskChainId: 177, receiptRegistry: C.receipts, mandateRegistry: C.mandates, identityRegistry: C.identity, hsk: new RpcPool(177, [FORK]), payment: (id: number) => pools.get(id), expect: { guardians: net.guardians, tokens: [payUsdc, C.usdc] } };
  for (const [name, r] of [["HSP rail", hspR], ["direct rail", dirR]] as const) {
    const [raw] = (await fork.readContract({ address: C.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [r.receiptHash] })) as unknown as readonly [Record<string, unknown>];
    const v = await verifyReceipt(vctx, { receiptHash: r.receiptHash, receipt: toReceipt(raw), anchorTx: r.anchorTx });
    if (!v.ok) throw new Error(`${name} receipt failed verification at step ${v.failedStep}: ${v.steps.map((s) => `${s.n}:${s.status} ${s.detail}`).join(" | ")}`);
    say(`✓ 8 verify ${name.padEnd(12)} ${v.steps.map((s) => `${s.n}:${s.status}`).join(" ")}`);
  }
  const ix = await indexHsk(fork, { mandates: C.mandates, receipts: C.receipts, index: emptyHskIndex(BigInt(net.hsk.fromBlock)) });
  const head = await fork.getBlockNumber();
  const exp = auditExport(await collectMandateExport({ client: fork, net, ix, hsp: new Map(), verify: async (row) => (row.receiptHash ? verifyReceipt(vctx, { receiptHash: row.receiptHash, receipt: toReceipt(((await fork.readContract({ address: C.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [row.receiptHash] })) as unknown as [Record<string, unknown>])[0]), ...(row.anchorTx ? { anchorTx: row.anchorTx } : {}) }) : undefined) }, { mandateId: dirR.mandateId, asOf: { hskBlock: head, paymentBlocks: { "84532": String(await pay.getBlockNumber()) } } }));
  say(`✓ 8 audit export (cron path)                     ${exp.fileBase} · ${exp.json.length} bytes JSON · sha256 ${exp.jsonSha256.slice(0, 12)}…`);

  // ---------------------------------------------------------------- gas table + the mainnet budget (≥ 2× headroom)
  const at500 = (g: bigint) => g * BASE_FEE_GWEI * 10n ** 9n;
  const per = Object.fromEntries(steps.map((s) => [s.step, s.gas]));
  const g = (prefix: string) => steps.find((s) => s.step.startsWith(prefix))!.gas;
  // Phase 7 plan (docs/runbooks/mainnet-day.md): deploy once, 3 sellers, ≤ 5 outside sellers, 1 sandbox mandate + 3 more
  // mandates, the evidence batch (6 HSP-rail + 4 direct-rail payments) and ≤ 20 /try sandbox runs (HSP rail)
  const plan = [
    { item: "deploy (once)", gas: g("1 "), n: 1n, who: "deployer" },
    { item: "register 3 sellers", gas: g("3 "), n: 1n, who: "deployer" },
    { item: "open-registry outside sellers", gas: g("4 "), n: 5n, who: "deployer (registrar)" },
    { item: "mandates (sandbox + 3)", gas: g("5 "), n: 4n, who: "principal" },
    { item: "HSP-rail payments (evidence 6 + /try 20)", gas: g("6 "), n: 26n, who: "Guardian writer" },
    { item: "direct-rail payments (evidence)", gas: g("7 "), n: 4n, who: "Guardian writer" },
  ];
  const sum = (who: string) => plan.filter((p) => p.who.startsWith(who)).reduce((a, p) => a + at500(p.gas) * p.n, 0n);
  const budget = { deployer: sum("deployer"), principal: sum("principal"), guardianWriter: sum("Guardian writer") };
  const fund = Object.fromEntries(Object.entries(budget).map(([k, v]) => [k, Math.ceil(Number(formatEther(v * 2n)) * 10) / 10])) as Record<string, number>;
  const out = { at: new Date().toISOString(), forkSource: new URL(MAINNET_RPC).host, forkBlock: forkBlock.toString(), realBaseFeeGwei: Number(realBase / 10n ** 9n), pricedAtGwei: Number(BASE_FEE_GWEI), steps: steps.map((s) => ({ ...s, gas: s.gas.toString(), hskAt500: formatEther(at500(s.gas)) })), plan: plan.map((p) => ({ ...p, gas: p.gas.toString(), n: p.n.toString(), hsk: formatEther(at500(p.gas) * p.n) })), budgetHsk: Object.fromEntries(Object.entries(budget).map(([k, v]) => [k, formatEther(v)])), fundWith2xHeadroom: fund, perStepGas: Object.fromEntries(Object.entries(per).map(([k, v]) => [k, v.toString()])) };
  writeFileSync(join(DIR, "gas.json"), JSON.stringify(out, null, 2) + "\n");
  const md = [
    "# Mainnet-fork rehearsal (Phase 7 dress rehearsal, local only)", "",
    `Generated by \`npm run fork:mainnet\` at ${out.at}. A **local Hardhat fork** of HSK mainnet 177 (source ${out.forkSource}, read-only) at pinned block **${out.forkBlock}**; that block's base fee: **${out.realBaseFeeGwei} gwei**. Nothing was broadcast to 177 (fork guard, tested). Fresh fork-only keys; the direct rail used the REAL Bridged USDC contract with funds from an impersonated holder (fork only). The HSP-rail payment tx ran on a local 84532 node.`, "",
    "| Step | Txs | Gas | HSK @ 500 gwei |", "|---|---|---|---|",
    ...steps.map((s) => `| ${s.step}${s.note ? ` (${s.note})` : ""} | ${s.txs} | ${s.gas} | ${formatEther(at500(s.gas))} |`), "",
    "## Phase 7 budget (the plan in docs/runbooks/mainnet-day.md)", "",
    "| Item | Gas each | × | HSK | Paid by |", "|---|---|---|---|---|",
    ...plan.map((p) => `| ${p.item} | ${p.gas} | ${p.n} | ${formatEther(at500(p.gas) * p.n)} | ${p.who} |`), "",
    `**Fund (≥ 2× headroom):** deployer **${fund.deployer} HSK** · Guardian writer **${fund.guardianWriter} HSK** · principal **${fund.principal} HSK**. Plus the agent key ≈ 0.1 HSK (feedback / one dispute) and the smoke key 0.2 HSK.`, "",
  ];
  writeFileSync(join(ROOT, "docs/evidence/mainnet-fork-rehearsal.md"), md.join("\n"));
  console.log(`\nfork:mainnet — ALL STEPS PASSED · budget (2×): deployer ${fund.deployer} · Guardian writer ${fund.guardianWriter} · principal ${fund.principal} HSK → docs/evidence/mainnet-fork-rehearsal.md`);
}

// ================================================================== A4: the SERVICE-LEVEL dress rehearsal (--services)
/**
 * `npm run fork:mainnet -- --services [--scale 0.25] [--keep]` — Phase 7 A4. The REAL service processes against a LOCAL fork
 * of 177: the rehearsal profile (throwaway keys, .data/rehearsal) with CHAINPE_FORK=1, so HSK_TESTNET = 177 everywhere.
 *   - fork node :8655 (upstream: the read-only, 429-retrying, caching proxy :8757 → the public 177 RPC) behind a COUNTING
 *     proxy on :8645 (what every service calls) — it measures the services' real read load on the HSK chain;
 *   - local 84532 + 11155111 nodes (rehearsal.ts), funded roles (fork-only balance writes);
 *   - deploy (frozen bytecode, real Bridged USDC) → verify:deployment → sellers → the MPC payer's REAL Bridged USDC balance
 *     written on the fork only → sandbox mandate → testnet:up with the co-signer on a NON-loopback address over mTLS (the
 *     Guardian's ADR-007 D7 gate is then checked for real: a loopback co-signer on 177 is refused) → evidence:batch
 *     (minimum tier, scaled, --hsp-mock smoke — the Dec 1 shape) → ledger:cron → verify-export --latest → web build
 *     (fork data, /try → the sandbox) → Playwright fork.spec (/try → Card verified in the browser + /proof) → the 429 re-check (the measured read rate
 *     replayed, READ-ONLY, against the public 177 RPC) → the guard proof (no role address has a nonce on the real 177).
 * Output: docs/evidence/mainnet-fork-services.md (+ .data/mainnet-fork-services/report.json).
 */
async function services(): Promise<void> {
  const OUT = join(ROOT, ".data/mainnet-fork-services");
  mkdirSync(OUT, { recursive: true, mode: 0o700 });
  const arg = (k: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined);
  const scale = arg("--scale") ?? "0.25";
  console.log(`fork:mainnet --services — Phase 7 A4: the real services against a LOCAL fork of 177 (nothing is broadcast to 177)\n`);
  const real = Object.values(parseEnvFile(ENV_FILE)).filter((v) => /^0x[0-9a-fA-F]{64}$/.test(v)).map((v) => v.toLowerCase());
  const leak = Object.entries(process.env).filter(([, v]) => v && real.includes(v.toLowerCase())).map(([k]) => k);
  if (leak.length) throw new Error(`REFUSING: real keys from .env are in this process's environment (${leak.join(", ")})`);
  Object.assign(process.env, { CHAINPE_REHEARSAL: "1", CHAINPE_FORK: "1", CHAINPE_MAINNET_FORK: "1", VITE_SANDBOX_API_URL: "http://127.0.0.1:8990" });
  const tsx = join(ROOT, "node_modules/.bin/tsx");
  const log: { step: string; ok: boolean; s: number; note?: string }[] = [];
  const step = async (name: string, cmd: string, args: string[], o: { cwd?: string; allowFail?: boolean } = {}) => {
    const t = Date.now();
    console.log(`\n━━ ${name}`);
    const r = await new Promise<number>((res) => {
      const p = spawn(cmd, args, { cwd: o.cwd ?? ROOT, env: process.env, stdio: "inherit" });
      p.on("close", (c) => res(c ?? 1));
    });
    log.push({ step: name, ok: r === 0, s: Math.round((Date.now() - t) / 1000) });
    if (r !== 0 && !o.allowFail) throw new Error(`${name} failed (exit ${r})`);
    return r === 0;
  };

  // ---------------------------------------------------------------- clean slate (rehearsal processes and nodes)
  await step("stop any rehearsal stack + nodes", tsx, ["scripts/testnet-down.ts"], { allowFail: true });
  await step("", tsx, ["scripts/rehearsal.ts", "down"], { allowFail: true });
  log.splice(-2);

  // ---------------------------------------------------------------- the fork + the counting proxy
  // ADR-025 O7: the 429 re-check below can get THIS IP rate-limited by mainnet.hsk.xyz (Cloudflare 1015); the read-only
  // checks (chain id, fork block, the final guard proof) fail over to the second 177 RPC instead of failing the run
  const mainnetPub = createPublicClient({ transport: fallback([http(MAINNET_RPC, { timeout: 20_000 }), http(process.env.HSK_MAINNET_RPC_FALLBACK_URL || MAINNET_FALLBACK_RPC, { timeout: 20_000 })]) }) as PublicClient;
  if ((await mainnetPub.getChainId()) !== 177) throw new Error(`${MAINNET_RPC} is not chain 177`);
  const forkBlock = (await mainnetPub.getBlockNumber()) - 32n;
  const upstream = upstreamStats;
  await readProxy(8757, MAINNET_RPC);
  // the services send real txs (A2's deliberately reverting reserve): mine reverts like a real chain, as the rehearsal
  // nodes do (HARDHAT_REAL_CHAIN_SEMANTICS) — otherwise eth_sendRawTransaction throws and the Guardian retries (ADR-025 O5)
  await node(8655, 177, { url: "http://127.0.0.1:8757", block: forkBlock }, { realChain: true });
  const reads = await countingProxy(8645, "http://127.0.0.1:8655");
  const guard = await assertMainnetForkRpc("http://127.0.0.1:8645");
  say(`fork of 177 at block ${forkBlock} (via the counting proxy :8645 → fork :8655 → read-only upstream proxy) · fork guard OK (${guard.forkBlockNumber})`);

  // ---------------------------------------------------------------- the Phase 7 order, real processes
  await step("rehearsal nodes 84532 + 11155111, keys, fork-only funding", tsx, ["scripts/rehearsal.ts", "up"]);
  await step("deploy (frozen bytecode, HSK_NETWORK=mainnet: the REAL Bridged USDC) + verify:deployment", "npm", ["run", "deploy:testnet", "--silent"]);
  await step("register the 3 sellers (ERC-8004 on the 177 fork)", "npm", ["run", "register:testnet", "--silent"]);
  // the direct-rail payer's REAL Bridged USDC (FiatToken v2.2: balanceAndBlacklistStates at slot 9) — fork state only
  const fpub = createPublicClient({ transport: http("http://127.0.0.1:8645", { timeout: 300_000 }) }) as PublicClient;
  const mf = JSON.parse(readFileSync(join(ROOT, ".data/rehearsal/hsk-testnet.json"), "utf8")) as { contracts: { BridgedUSDC: { address: Address } } };
  if (getAddress(mf.contracts.BridgedUSDC.address) !== getAddress(BRIDGED_USDC)) throw new Error("the fork manifest must record the REAL Bridged USDC");
  const shareA = JSON.parse(readFileSync(join(ROOT, "packages/guardian/.data/rehearsal/share/share-a.enc.json"), "utf8")) as { meta: { address: Address } };
  const payer = getAddress(shareA.meta.address);
  const want = 5_000_000n;
  const key = keccak256(`0x${payer.slice(2).toLowerCase().padStart(64, "0")}${(9).toString(16).padStart(64, "0")}` as Hex);
  await rpc("http://127.0.0.1:8645", "hardhat_setStorageAt", [BRIDGED_USDC, key, `0x${want.toString(16).padStart(64, "0")}`]);
  const bal = (await fpub.readContract({ address: BRIDGED_USDC, abi: MOCK_USDC_ABI, functionName: "balanceOf", args: [payer] })) as bigint;
  if (bal !== want) throw new Error(`fork-only Bridged USDC write did not take (balance ${bal})`);
  say(`✓ MPC payer ${payer} holds 5 REAL Bridged USDC on the fork (storage write, fork only)`);
  await step("sandbox mandate (≤ 1 USDC, sandbox agent key) on 177", tsx, ["scripts/sandbox-mandate.ts", "register"]);
  await step("stack up: co-signer on a NON-loopback address (mTLS), Guardian, sellers, sandbox", "npm", ["run", "testnet:up", "--silent"]);

  // ---------------------------------------------------------------- ADR-007 D7 for real
  const genv = parseEnvFile(join(ROOT, "packages/guardian/.data/rehearsal/env/guardian.env"));
  const cosHost = new URL(genv.COSIGNER_URL!.replace(/^wss:/, "https:")).hostname;
  const { loadGuardianConfig, isLoopbackHost } = await import("@chainpe/guardian");
  if (isLoopbackHost(cosHost) || genv.HSK_CHAIN_ID !== "177") throw new Error(`the Guardian is not a 177 Guardian with a non-loopback co-signer (${genv.HSK_CHAIN_ID}, ${cosHost})`);
  let refused = false;
  try {
    loadGuardianConfig({ ...genv, COSIGNER_URL: genv.COSIGNER_URL!.replace(cosHost, "127.0.0.1") });
  } catch (e) {
    refused = /separate host/.test((e as Error).message);
  }
  if (!refused) throw new Error("the 177 Guardian config ACCEPTED a loopback co-signer");
  say(`✓ ADR-007 D7: the Guardian (HSK_CHAIN_ID 177) signs through the co-signer at ${cosHost} (mTLS, non-loopback); the same config with a loopback co-signer is REFUSED`);

  await step(`evidence:batch --tier minimum --scale ${scale} --hsp-mock smoke (the Dec 1 shape)`, tsx, ["scripts/evidence-batch.ts", "--tier", "minimum", "--scale", scale, "--hsp-mock", "smoke"]);
  await step("ledger:cron (cards, exports, snapshots)", tsx, ["scripts/ledger-cron.ts"]);
  await step("verify-export --latest (every published row, 5 steps)", tsx, ["scripts/verify-export.ts", "--latest", "--network", "rehearsal"]);
  await step("web build (the fork's network.json, /try → the sandbox) + secret scan", tsx, ["scripts/web-build.ts", "--network", "rehearsal"]);
  await step("Playwright fork.spec (/try from a clean context → Card verified in the browser, /proof row)", "npx", playwrightArgs("fork"), { cwd: join(ROOT, "apps/web"), allowFail: true });

  // ---------------------------------------------------------------- the 429 re-check: the services' measured read rate, replayed READ-ONLY
  const window = (Date.now() - reads.since) / 1000;
  const avgRps = reads.total / window;
  const peakRps = Math.max(...reads.perMinute.values(), 0) / 60;
  const rate = Math.max(1, Math.ceil(peakRps));
  say(`services' HSK-chain reads: ${reads.total} in ${Math.round(window)} s (avg ${avgRps.toFixed(1)}/s, peak minute ${peakRps.toFixed(1)}/s) · top methods ${[...reads.methods].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([m, n]) => `${m} ${n}`).join(", ")}`);
  const probe = { sent: 0, ok: 0, r429: 0, other: 0 };
  const probeEnd = Date.now() + 60_000;
  const mix = ["eth_blockNumber", "eth_getBlockByNumber", "eth_chainId", "eth_getBalance"];
  while (Date.now() < probeEnd) {
    const t = Date.now();
    await Promise.all(Array.from({ length: rate }, async (_, i) => {
      const m = mix[(probe.sent + i) % mix.length]!;
      const params = m === "eth_getBlockByNumber" ? ["latest", false] : m === "eth_getBalance" ? [BRIDGED_USDC, "latest"] : [];
      const r = await fetch(MAINNET_RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: m, params }), signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
      if (r?.status === 429) probe.r429++;
      else if (r?.ok) probe.ok++;
      else probe.other++;
    }));
    probe.sent += rate;
    await new Promise((res) => setTimeout(res, Math.max(0, 1000 - (Date.now() - t))));
  }
  say(`429 re-check: ${probe.sent} read-only calls at ${rate}/s for 60 s to ${new URL(MAINNET_RPC).host} → ok ${probe.ok} · 429 ${probe.r429} · other ${probe.other} · fork-upstream 429s seen by the read proxy: ${upstream.r429}/${upstream.total}`);

  // ---------------------------------------------------------------- the guard proof: nothing reached the real 177
  const renv = parseEnvFile(join(ROOT, ".data/rehearsal/env"));
  const addrs = [...new Set([...Object.values(renv).filter((v) => /^0x[0-9a-fA-F]{64}$/.test(v)).map((k) => privateKeyToAccount(k as Hex).address), payer])];
  const nonces = await Promise.all(addrs.map((a) => mainnetPub.getTransactionCount({ address: a })));
  const touched = addrs.filter((_, i) => nonces[i]! > 0);
  if (touched.length) throw new Error(`GUARD FAILURE: ${touched.join(", ")} have a nonce on the REAL 177`);
  say(`✓ guard proof: ${addrs.length} rehearsal role addresses (incl. the MPC payer) have nonce 0 on the REAL 177`);

  const report = JSON.parse(readFileSync(join(ROOT, ".data/rehearsal/evidence-batch-report.json"), "utf8")) as Record<string, unknown>;
  const out = { at: new Date().toISOString(), forkBlock: forkBlock.toString(), cosignerHost: cosHost, d7Refused: refused, steps: log, reads: { total: reads.total, windowS: Math.round(window), avgRps, peakRps, methods: Object.fromEntries(reads.methods) }, probe: { ...probe, rate }, upstream, guard: { addresses: addrs.length, touched: touched.length }, batch: report };
  writeFileSync(join(OUT, "report.json"), JSON.stringify(out, null, 2) + "\n");
  copyFileSync(join(ROOT, ".data/rehearsal/evidence-batch.jsonl"), join(OUT, "evidence-batch.jsonl"));
  writeFileSync(join(ROOT, "docs/evidence/mainnet-fork-services.md"), [
    "# Mainnet-fork SERVICE-LEVEL dress rehearsal (Phase 7 A4, local only)", "",
    `Generated by \`npm run fork:mainnet -- --services\` at ${out.at}. The real Guardian, co-signer, sellers, sandbox, HSP mock and cron ran against a **local Hardhat fork of HSK mainnet 177** (block ${out.forkBlock}, read-only upstream), plus local 84532 / 11155111 nodes. Nothing was broadcast to 177: every sender passed the fork guard, and every rehearsal role address has nonce 0 on the real 177 (checked at the end).`, "",
    `- **Co-signer:** a separate process on the **non-loopback** address \`${cosHost}\` over mTLS (ADR-007 D7 exercised: the same 177 Guardian config with a loopback co-signer is refused: ${refused ? "yes" : "NO"}).`,
    `- **Read load on the HSK chain:** ${reads.total} reads in ${Math.round(window)} s (avg ${avgRps.toFixed(1)}/s, peak minute ${peakRps.toFixed(1)}/s).`,
    `- **429 re-check (read-only, the measured peak rate against ${new URL(MAINNET_RPC).host} for 60 s):** ${probe.sent} calls → ${probe.ok} ok · **${probe.r429} × 429** · ${probe.other} other.`,
    `- **Evidence batch (minimum tier × ${scale}, --hsp-mock smoke):** ${JSON.stringify((report as { counters?: unknown }).counters)}`, "",
    "| Step | Result | Time |", "|---|---|---|",
    ...log.map((l) => `| ${l.step} | ${l.ok ? "PASS" : "FAIL"} | ${l.s} s |`), "",
  ].join("\n"));
  console.log(`\nfork:mainnet --services — ${log.every((l) => l.ok) ? "ALL STEPS PASSED" : `FAILED: ${log.filter((l) => !l.ok).map((l) => l.step).join("; ")}`} → docs/evidence/mainnet-fork-services.md`);
  if (!process.argv.includes("--keep")) {
    await step("stack down", tsx, ["scripts/testnet-down.ts"], { allowFail: true });
    await step("rehearsal nodes down", tsx, ["scripts/rehearsal.ts", "down"], { allowFail: true });
  }
  if (!log.every((l) => l.ok)) throw new Error("a services step failed");
}

/** A4: a loopback proxy in front of the fork that COUNTS the services' HSK-chain calls (all methods; local only). */
function countingProxy(port: number, target: string): Promise<{ total: number; since: number; perMinute: Map<number, number>; methods: Map<string, number> }> {
  const st = { total: 0, since: Date.now(), perMinute: new Map<number, number>(), methods: new Map<string, number>() };
  const server = createServer((req, res) => {
    // the /try + /proof page (vite preview :4174) reads the chain from the BROWSER through this proxy: answer the CORS
    // preflight and allow the origin, as the Hardhat node behind it does. Without this every browser read fails and the
    // Card says "no public RPC reachable" (ADR-025). Loopback-only listener in front of a local fork: `*` exposes nothing.
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "content-type");
    res.setHeader("access-control-allow-methods", "POST, OPTIONS");
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      try {
        const parsed = JSON.parse(body) as unknown;
        for (const x of Array.isArray(parsed) ? parsed : [parsed]) {
          const m = String((x as { method?: unknown }).method);
          if (/^(eth_send|hardhat_|evm_)/.test(m)) continue; // writes / test-only calls are not read load
          st.total++;
          const minute = Math.floor((Date.now() - st.since) / 60_000);
          st.perMinute.set(minute, (st.perMinute.get(minute) ?? 0) + 1);
          st.methods.set(m, (st.methods.get(m) ?? 0) + 1);
        }
      } catch {
        /* forwarded as is */
      }
      const r = await fetch(target, { method: "POST", headers: { "content-type": "application/json" }, body }).catch(() => undefined);
      res.statusCode = r?.status ?? 502;
      res.setHeader("content-type", "application/json");
      res.end(r ? await r.text() : "");
    });
  });
  return new Promise((r) => server.listen(port, "127.0.0.1", () => r(st)));
}

(process.argv.includes("--services") ? services() : main())
  .then(() => {
    for (const p of procs) p.kill("SIGTERM");
    process.exit(0);
  })
  .catch((e) => {
    console.error(`fork:mainnet FAILED: ${(e as Error).message}`);
    for (const p of procs) p.kill("SIGTERM");
    process.exit(1);
  });
