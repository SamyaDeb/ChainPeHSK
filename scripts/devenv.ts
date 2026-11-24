/**
 * Local multi-chain dev environment (ADR-005 D1). Used by `npm run dev:up` and by every Phase 2 e2e script.
 *
 *   identity / HSK chain  chainId 133   (registries, ERC-8004, Bridged USDC mock → direct rail)
 *   payment chain         chainId 84532 (USDC mock "USDC"/"2" → HSP rail via hsp-mock chain settlement)
 *
 * Steps: start both Hardhat nodes → idempotent deploy.ts on the HSK node → MockUSDC on the payment node → dev PKI
 * (CA dir, co-signer server cert, Guardian client cert — three separate dirs) → MPC keygen (two separate processes,
 * one-shot ceremony) → register sellers (ERC-8004 mint + setAgentWallet) → fund payers → write local-env.json.
 *
 * Share isolation: everything of the co-signer lives under packages/cosigner/.data/<env>/, everything of the Guardian
 * under packages/guardian/.data/<env>/; each has its own env file, share, TLS key, data dir and log. Only Hardhat's
 * PUBLIC test mnemonic is used for chain accounts (local chains only). Nothing here touches a public chain.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, createWriteStream, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient, createWalletClient, getAddress, http, type Abi, type Address, type Hex, type PublicClient, type WalletClient,
} from "viem";
import { mnemonicToAccount, type HDAccount } from "viem/accounts";
import { CHAINPE_TYPES, hashOpenMandate, mandateDomain, MANDATE_REGISTRY_ABI, MOCK_USDC_ABI, randomBytes32, type OpenMandate } from "@chainpe/core";
import { ensureDevPki } from "@chainpe/node-kit";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const MNEMONIC = "test test test test test test test test test test test junk"; // Hardhat's public test mnemonic
export const HSK_CHAIN_ID = 133;
export const PAY_CHAIN_ID = 84532;

/** Account roles on the public Hardhat mnemonic (never real keys). */
export const ROLE = { deployer: 0, guardianWriter: 1, paymentWriter: 4, mockRelayer: 3, sellerTranslate: 5, sellerDirect: 6, principal: 8, agent: 9, localPayer: 10, rogue: 11 } as const;
export const account = (i: number): HDAccount => mnemonicToAccount(MNEMONIC, { addressIndex: i });
export const keyOf = (i: number): Hex => `0x${Buffer.from(account(i).getHdKey().privateKey!).toString("hex")}`;

export interface DevPorts {
  hsk: number;
  pay: number;
  mock: number;
  cosigner: number;
  cosignerPublic: number;
  keygen: number;
  guardian: number;
  sellerHsp: number;
  sellerDirect: number;
  backend: number;
}
export const DEFAULT_PORTS: DevPorts = { hsk: 8545, pay: 8546, mock: 8787, cosigner: 8548, cosignerPublic: 8549, keygen: 8550, guardian: 8700, sellerHsp: 9101, sellerDirect: 9102, backend: 9001 };

export interface SellerInfo {
  slug: string;
  agentId: string;
  wallet: Address;
  settlement: "hsp" | "direct-hsk";
  port: number;
  config: string;
  dataDir: string;
  key: Hex;
}

export interface LocalEnv {
  name: string;
  hsk: { rpcUrl: string; chainId: number; contracts: Record<string, Address> };
  payment: { rpcUrl: string; chainId: number; usdc: Address };
  hspMock: { url: string };
  mpc: { address: Address };
  localPayer: Address;
  accounts: Record<keyof typeof ROLE, Address>;
  sellers: SellerInfo[];
  cosigner: { wssUrl: string; publicUrl: string; envFile: string; logFile: string };
  guardian: { url: string; envFile: string; logFile: string; apiToken: string; dbPath: string };
  ports: DevPorts;
  createdAt: string;
}

type Log = (m: string) => void;

export function chainOf(id: number, rpc: string) {
  return { id, name: `local-${id}`, nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } } as const;
}
export function clients(id: number, rpc: string, who: number = ROLE.deployer): { pub: PublicClient; wallet: WalletClient } {
  const chain = chainOf(id, rpc);
  return { pub: createPublicClient({ chain, transport: http(rpc) }) as PublicClient, wallet: createWalletClient({ account: account(who), chain, transport: http(rpc) }) };
}

async function rpcChainId(url: string): Promise<number | undefined> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }), signal: AbortSignal.timeout(1500) });
    return Number((await r.json() as { result: string }).result);
  } catch {
    return undefined;
  }
}

export function spawnLogged(cmd: string, args: string[], o: { cwd?: string; env?: Record<string, string | undefined>; logFile: string; ready?: RegExp; timeoutMs?: number; detached?: boolean }): Promise<ChildProcess> {
  mkdirSync(resolve(o.logFile, ".."), { recursive: true, mode: 0o700 });
  const fullEnv = { ...process.env, ...(o.env ?? {}) } as NodeJS.ProcessEnv;
  if (o.detached) {
    // a detached process writes straight to its log file (a pipe through this process would break when it exits)
    const start = existsSync(o.logFile) ? readFileSync(o.logFile).length : 0;
    const fd = openSync(o.logFile, "a", 0o600);
    const child = spawn(cmd, args, { cwd: o.cwd ?? ROOT, env: fullEnv, stdio: ["ignore", fd, fd], detached: true });
    closeSync(fd);
    if (!o.ready) return Promise.resolve(child);
    return new Promise((res, rej) => {
      const deadline = Date.now() + (o.timeoutMs ?? 60_000);
      const poll = () => {
        const text = readFileSync(o.logFile).subarray(start).toString();
        if (o.ready!.test(text)) return res(child);
        if (child.exitCode !== null) return rej(new Error(`${cmd} exited (${child.exitCode}) before ready — see ${o.logFile}`));
        if (Date.now() > deadline) return rej(new Error(`${cmd}: not ready in time (log ${o.logFile})`));
        setTimeout(poll, 200);
      };
      poll();
    });
  }
  const out = createWriteStream(o.logFile, { flags: "a", mode: 0o600 });
  const child = spawn(cmd, args, { cwd: o.cwd ?? ROOT, env: fullEnv, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout!.pipe(out);
  child.stderr!.pipe(out);
  if (!o.ready) return Promise.resolve(child);
  return new Promise((res, rej) => {
    let buf = "";
    const t = setTimeout(() => rej(new Error(`${cmd} ${args.join(" ")}: not ready within ${o.timeoutMs ?? 60_000} ms (log ${o.logFile})`)), o.timeoutMs ?? 60_000);
    const on = (d: Buffer) => {
      buf += d.toString();
      if (o.ready!.test(buf)) {
        clearTimeout(t);
        child.stdout!.off("data", on);
        child.stderr!.off("data", on);
        res(child);
      }
      if (buf.length > 100_000) buf = buf.slice(-20_000);
    };
    child.stdout!.on("data", on);
    child.stderr!.on("data", on);
    child.once("exit", (c) => {
      clearTimeout(t);
      rej(new Error(`${cmd} exited (${c}) before ready — see ${o.logFile}`));
    });
  });
}

export function runToEnd(cmd: string, args: string[], o: { cwd?: string; env?: Record<string, string | undefined>; logFile: string; timeoutMs?: number }): Promise<void> {
  return spawnLogged(cmd, args, o).then(
    (child) =>
      new Promise<void>((res, rej) => {
        const t = setTimeout(() => {
          child.kill("SIGKILL");
          rej(new Error(`${cmd} ${args.join(" ")} timed out (log ${o.logFile})`));
        }, o.timeoutMs ?? 180_000);
        child.once("exit", (c) => {
          clearTimeout(t);
          if (c === 0) res();
          else rej(new Error(`${cmd} ${args.join(" ")} exited ${c} — see ${o.logFile}`));
        });
      }),
  );
}

function artifact(rel: string): { abi: Abi; bytecode: Hex } {
  return JSON.parse(readFileSync(join(ROOT, "contracts/artifacts/contracts", rel), "utf8"));
}

function writeEnvFile(path: string, vars: Record<string, string | number | undefined>): void {
  mkdirSync(resolve(path, ".."), { recursive: true, mode: 0o700 });
  const lines = Object.entries(vars).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${String(v)}`);
  writeFileSync(path, `# GENERATED by scripts/devenv.ts — local dev only, git-ignored. Do not copy to another host.\n${lines.join("\n")}\n`, { mode: 0o600 });
}

function readEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(path)) return out;
  for (const l of readFileSync(path, "utf8").split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(l);
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

export interface DevUpOptions {
  name: string;
  ports?: Partial<DevPorts>;
  log?: Log;
  /** Keep Hardhat nodes running after this process exits (dev:up). */
  detached?: boolean;
  /** Skip the MPC keygen ceremony (unit tests that use the `local` signer). */
  mpc?: boolean;
}

export interface DevHandles {
  env: LocalEnv;
  nodes: ChildProcess[];
}

export async function devUp(o: DevUpOptions): Promise<DevHandles> {
  const log = o.log ?? ((m: string) => console.log(`[dev] ${m}`));
  const ports: DevPorts = { ...DEFAULT_PORTS, ...(o.ports ?? {}) };
  const shared = join(ROOT, ".data", o.name); // chain/dev bookkeeping only — never a share, key or passphrase of either party
  const gDir = join(ROOT, "packages/guardian/.data", o.name);
  const cDir = join(ROOT, "packages/cosigner/.data", o.name);
  const hskRpc = `http://127.0.0.1:${ports.hsk}`;
  const payRpc = `http://127.0.0.1:${ports.pay}`;
  const nodes: ChildProcess[] = [];

  // ---------------------------------------------------------------- 1. nodes
  for (const [rpc, id, port] of [[hskRpc, HSK_CHAIN_ID, ports.hsk], [payRpc, PAY_CHAIN_ID, ports.pay]] as const) {
    const got = await rpcChainId(rpc);
    if (got !== undefined && got !== id) throw new Error(`port ${port} already serves chainId ${got}, expected ${id}`);
    if (got === id && o.detached) {
      log(`node chainId ${id} already running on ${rpc} (reused)`);
      continue;
    }
    if (got === id) throw new Error(`port ${port} is busy (chainId ${id}); run npm run dev:down or pick other ports`);
    nodes.push(await spawnLogged("npx", ["hardhat", "node", "--hostname", "127.0.0.1", "--port", String(port)], {
      cwd: join(ROOT, "contracts"), env: { HARDHAT_CHAIN_ID: String(id), HARDHAT_REAL_CHAIN_SEMANTICS: "1" }, logFile: join(shared, "logs", `node-${id}.log`), ready: /Started HTTP/, detached: !!o.detached,
    }));
    log(`hardhat node chainId ${id} on ${rpc}`);
  }

  // ---------------------------------------------------------------- 2. deploy (idempotent) on the HSK node
  const depFile = join(shared, "deployments-hsk.json");
  await runToEnd("npx", ["hardhat", "run", "scripts/deploy.ts", "--network", "localhost"], {
    cwd: join(ROOT, "contracts"), env: { LOCAL_RPC_URL: hskRpc, HARDHAT_CHAIN_ID: String(HSK_CHAIN_ID), HSK_NETWORK: "local", CHAINPE_DEPLOYMENTS_FILE: depFile, CONFIRM_PUBLIC_DEPLOY: "" }, logFile: join(shared, "logs", "deploy.log"),
  });
  const dep = JSON.parse(readFileSync(depFile, "utf8")) as { contracts: Record<string, { address: Address }> };
  const contracts: Record<string, Address> = {};
  for (const [k, v] of Object.entries(dep.contracts)) contracts[k] = getAddress(v.address);
  log(`deployed on 133: MandateRegistry ${contracts.MandateRegistry}, ReceiptRegistry ${contracts.ReceiptRegistry}, Bridged USDC ${contracts.BridgedUSDC}`);

  // ---------------------------------------------------------------- 3. payment-chain USDC ("USDC"/"2" like Base Sepolia)
  const pay = clients(PAY_CHAIN_ID, payRpc);
  const payState = join(shared, "payment-chain.json");
  let usdc: Address | undefined = existsSync(payState) ? JSON.parse(readFileSync(payState, "utf8")).usdc : undefined;
  if (!usdc || (await pay.pub.getCode({ address: usdc })) === undefined) {
    const a = artifact("mocks/MockUSDC.sol/MockUSDC.json");
    const tx = await pay.wallet.deployContract({ abi: a.abi, bytecode: a.bytecode, args: ["USDC", "2", "USDC"], account: account(ROLE.deployer), chain: chainOf(PAY_CHAIN_ID, payRpc) });
    usdc = getAddress((await pay.pub.waitForTransactionReceipt({ hash: tx })).contractAddress!);
    writeFileSync(payState, JSON.stringify({ usdc }, null, 2));
  }
  log(`payment chain 84532: MockUSDC("USDC","2") ${usdc}`);

  // ---------------------------------------------------------------- 4. PKI (three directories)
  const pki = ensureDevPki({ caDir: join(shared, "pki-ca"), serverDir: join(cDir, "tls"), clientDir: join(gDir, "tls") });
  log(`dev PKI: co-signer server cert + Guardian client cert (pinned ${pki.clientFingerprint.slice(0, 16)}…)`);

  // ---------------------------------------------------------------- 5. env files (separate, 0600)
  const cEnvFile = join(cDir, "env", "cosigner.env");
  const gEnvFile = join(gDir, "env", "guardian.env");
  const cPrev = readEnvFile(cEnvFile);
  const gPrev = readEnvFile(gEnvFile);
  const cShare = join(cDir, "share", "share-b.enc.json");
  const gShare = join(gDir, "share", "share-a.enc.json");
  const passB = cPrev.COSIGNER_MPC_SHARE_B_PASSPHRASE ?? randomBytes(24).toString("base64url");
  const passA = gPrev.MPC_SHARE_A_PASSPHRASE ?? randomBytes(24).toString("base64url");
  const apiToken = gPrev.GUARDIAN_API_TOKEN ?? randomBytes(32).toString("hex");
  writeEnvFile(cEnvFile, {
    COSIGNER_DATA_DIR: join(cDir, "state"), COSIGNER_MPC_SHARE_B_PATH: cShare, COSIGNER_MPC_SHARE_B_PASSPHRASE: passB,
    COSIGNER_HSK_RPC_URL: hskRpc, COSIGNER_HSK_CHAIN_ID: HSK_CHAIN_ID, COSIGNER_PAYMENT_RPC_URLS: `${PAY_CHAIN_ID}=${payRpc}`, COSIGNER_MANDATE_REGISTRY: contracts.MandateRegistry, COSIGNER_ALLOWED_PRINCIPALS: account(ROLE.principal).address, COSIGNER_ALLOW_FRESH_JOURNAL: "yes", COSIGNER_PORT: ports.cosigner, COSIGNER_PUBLIC_PORT: ports.cosignerPublic,
    COSIGNER_TLS_CERT: pki.server.cert, COSIGNER_TLS_KEY: pki.server.key, COSIGNER_TLS_CA: pki.server.ca, COSIGNER_GUARDIAN_CERT_SHA256: pki.clientFingerprint,
  });
  const gVars = {
    GUARDIAN_PORT: ports.guardian, GUARDIAN_API_TOKEN: apiToken, GUARDIAN_DB_PATH: join(gDir, "db", "guardian.db"),
    HSK_RPC_URL: hskRpc, HSK_CHAIN_ID: HSK_CHAIN_ID, MANDATE_REGISTRY: contracts.MandateRegistry, RECEIPT_REGISTRY: contracts.ReceiptRegistry, IDENTITY_REGISTRY: contracts.IdentityRegistry, REPUTATION_REGISTRY: contracts.ReputationRegistry,
    GUARDIAN_HSK_WRITER_KEY: keyOf(ROLE.guardianWriter), PAYMENT_RPC_URLS: `${PAY_CHAIN_ID}=${payRpc}`, GUARDIAN_PAYMENT_WRITER_KEY: keyOf(ROLE.paymentWriter), HSK_USDC: contracts.BridgedUSDC,
    SIGNER_BACKEND: "mpc", PAYER_PRIVATE_KEY: keyOf(ROLE.localPayer), MPC_SHARE_A_PATH: gShare, MPC_SHARE_A_PASSPHRASE: passA,
    COSIGNER_URL: `wss://127.0.0.1:${ports.cosigner}`, GUARDIAN_TLS_CERT: pki.client.cert, GUARDIAN_TLS_KEY: pki.client.key, GUARDIAN_TLS_CA: pki.client.ca, COSIGNER_CERT_SHA256: pki.serverFingerprint,
    HSP_MODE: "mock", HSP_MOCK_URL: `http://127.0.0.1:${ports.mock}/`, HSP_MERCHANT_NAME: "ChainPe", GUARDIAN_POLL_MS: 250, QUOTE_MARGIN_S: 30,
  };
  writeEnvFile(gEnvFile, gVars);

  // ---------------------------------------------------------------- 6. MPC keygen (one-shot, two processes)
  const wantMpc = o.mpc !== false;
  const haveA = existsSync(gShare);
  const haveB = existsSync(cShare);
  if (haveA !== haveB) throw new Error(`only one MPC share exists (A: ${haveA}, B: ${haveB}); delete both ${gDir}/share and ${cDir}/share to re-key`);
  if (wantMpc && !haveA) {
    const ceremony = await spawnLogged("node", [join(ROOT, "packages/cosigner/dist/cli.js"), "keygen", "--env", cEnvFile, "--port", String(ports.keygen)], {
      logFile: join(cDir, "logs", "keygen.log"), ready: /keygen ceremony waiting/,
    });
    const done = new Promise<void>((res, rej) => ceremony.once("exit", (c) => (c === 0 ? res() : rej(new Error(`co-signer keygen exited ${c}`)))));
    await runToEnd("node", [join(ROOT, "packages/guardian/dist/cli.js"), "keygen", "--env", gEnvFile, "--cosigner", `wss://127.0.0.1:${ports.keygen}`], { logFile: join(gDir, "logs", "keygen.log") });
    await done;
    log("MPC 2-of-2 keygen done (share A → Guardian dir, share B → co-signer dir; encrypted, separate processes)");
  }
  let mpcAddress = account(ROLE.rogue).address; // placeholder when MPC is skipped (never used as an MPC payer)
  if (wantMpc) {
    mpcAddress = getAddress((JSON.parse(readFileSync(gShare, "utf8")) as { meta: { address: string } }).meta.address);
    const metaB = getAddress((JSON.parse(readFileSync(cShare, "utf8")) as { meta: { address: string } }).meta.address);
    if (mpcAddress !== metaB) throw new Error("share A and share B disagree on the MPC address");
    log(`MPC payer address ${mpcAddress}`);
  }

  // ---------------------------------------------------------------- 7. sellers (ERC-8004 mint + setAgentWallet)
  const { registerAgent, registrationFile } = await import("@chainpe/seller");
  const example = JSON.parse(readFileSync(join(ROOT, "examples/sellers/translate-en-kr/chainpe.config.json"), "utf8"));
  const sellers: SellerInfo[] = [];
  for (const s of [
    { slug: "translate-en-kr", settlement: "hsp" as const, port: ports.sellerHsp, role: ROLE.sellerTranslate, name: example.name },
    { slug: "translate-en-kr-direct", settlement: "direct-hsk" as const, port: ports.sellerDirect, role: ROLE.sellerDirect, name: `${example.name} (direct HSK rail, not HSP)` },
  ]) {
    const dir = join(shared, "sellers", s.slug);
    const config = join(dir, "chainpe.config.json");
    mkdirSync(dir, { recursive: true });
    const prev = existsSync(config) ? JSON.parse(readFileSync(config, "utf8")) : {};
    const file = { ...example, ...prev, name: s.name, slug: s.slug, port: s.port, upstream: `http://127.0.0.1:${ports.backend}`, settlement: s.settlement, paymentChainId: PAY_CHAIN_ID };
    const baseUrl = `http://127.0.0.1:${s.port}`;
    const agentURI = `${baseUrl}/.well-known/agent-registration.json`;
    void registrationFile;
    const r = await registerAgent({ rpcUrl: hskRpc, chainId: HSK_CHAIN_ID, identityRegistry: contracts.IdentityRegistry!, ownerKey: keyOf(ROLE.deployer), walletKey: keyOf(s.role), agentURI, ...(file.agentId ? { agentId: file.agentId } : {}) });
    writeFileSync(config, JSON.stringify({ ...file, agentId: r.agentId }, null, 2) + "\n");
    sellers.push({ slug: s.slug, agentId: r.agentId, wallet: r.agentWallet, settlement: s.settlement, port: s.port, config, dataDir: join(dir, "state"), key: keyOf(s.role) });
    log(`seller ${s.slug}: agentId ${r.agentId}, agentWallet ${r.agentWallet}, ${s.settlement}, agentURI ${agentURI}`);
  }

  // ---------------------------------------------------------------- 8. fund payers
  const hsk = clients(HSK_CHAIN_ID, hskRpc);
  for (const [c, token, chainId, rpc] of [[pay, usdc, PAY_CHAIN_ID, payRpc], [hsk, contracts.BridgedUSDC!, HSK_CHAIN_ID, hskRpc]] as const) {
    for (const who of [mpcAddress, account(ROLE.localPayer).address, account(ROLE.rogue).address]) {
      const bal = (await c.pub.readContract({ address: token, abi: MOCK_USDC_ABI, functionName: "balanceOf", args: [who] })) as bigint;
      if (bal < 20_000_000n) {
        const h = await c.wallet.writeContract({ address: token, abi: MOCK_USDC_ABI, functionName: "mint", args: [who, 100_000_000n], account: account(ROLE.deployer), chain: chainOf(chainId, rpc) });
        await c.pub.waitForTransactionReceipt({ hash: h });
      }
    }
  }
  log("funded payers with 100 test USDC on both chains (local mocks)");

  const accounts = Object.fromEntries(Object.entries(ROLE).map(([k, i]) => [k, account(i).address])) as Record<keyof typeof ROLE, Address>;
  const env: LocalEnv = {
    name: o.name,
    hsk: { rpcUrl: hskRpc, chainId: HSK_CHAIN_ID, contracts },
    payment: { rpcUrl: payRpc, chainId: PAY_CHAIN_ID, usdc },
    hspMock: { url: `http://127.0.0.1:${ports.mock}/` },
    mpc: { address: mpcAddress },
    localPayer: account(ROLE.localPayer).address,
    accounts,
    sellers,
    cosigner: { wssUrl: `wss://127.0.0.1:${ports.cosigner}`, publicUrl: `http://127.0.0.1:${ports.cosignerPublic}`, envFile: cEnvFile, logFile: join(cDir, "logs", "cosigner.log") },
    guardian: { url: `http://127.0.0.1:${ports.guardian}`, envFile: gEnvFile, logFile: join(gDir, "logs", "guardian.log"), apiToken, dbPath: gVars.GUARDIAN_DB_PATH },
    ports,
    createdAt: new Date().toISOString(),
  };
  // local-env.json holds addresses, ports and file paths. The API token is the only secret-ish value (local dev token).
  writeFileSync(join(shared, "local-env.json"), JSON.stringify(env, null, 2), { mode: 0o600 });
  return { env, nodes };
}

// ---------------------------------------------------------------- service processes
export function startCosignerProcess(env: LocalEnv): Promise<ChildProcess> {
  return spawnLogged("node", [join(ROOT, "packages/cosigner/dist/cli.js"), "serve", "--env", env.cosigner.envFile], { logFile: env.cosigner.logFile, ready: /co-signer listening/ });
}

export function startGuardianProcess(env: LocalEnv, extra: Record<string, string> = {}): Promise<ChildProcess> {
  return spawnLogged("node", [join(ROOT, "packages/guardian/dist/cli.js"), "serve", "--env", env.guardian.envFile], { logFile: env.guardian.logFile, ready: /guardian API listening/, env: extra });
}

export async function stopProcess(p: ChildProcess | undefined, signal: NodeJS.Signals = "SIGTERM"): Promise<void> {
  if (!p || p.exitCode !== null || p.signalCode !== null) return;
  await new Promise<void>((res) => {
    const t = setTimeout(() => {
      p.kill("SIGKILL");
      res();
    }, 5000);
    p.once("exit", () => {
      clearTimeout(t);
      res();
    });
    p.kill(signal);
  });
}

// ---------------------------------------------------------------- mandates
/** Principal (MetaMask stand-in: Hardhat account) signs an OpenMandate; anyone submits register(). */
export async function registerMandate(env: LocalEnv, p: Partial<OpenMandate> & { payer: Address; paymentChainId: bigint; token: Address; allowedPayeeAgentIds: bigint[] }): Promise<{ mandateId: Hex; txHash: Hex; mandate: OpenMandate }> {
  const { pub, wallet } = clients(HSK_CHAIN_ID, env.hsk.rpcUrl, ROLE.principal);
  const now = (await pub.getBlock({ blockTag: "latest" })).timestamp;
  const m: OpenMandate = {
    principal: account(ROLE.principal).address, agentKey: account(ROLE.agent).address, guardian: account(ROLE.guardianWriter).address,
    budget: 5_000_000n, maxPerPayment: 1_000_000n, approvalThreshold: 1_000_000n, minReputation: 0, validAfter: now - 60n, validUntil: now + 86_400n * 7n, maxPayments: 0, salt: randomBytes32(),
    ...p,
  };
  const dom = mandateDomain(HSK_CHAIN_ID, env.hsk.contracts.MandateRegistry!);
  const sig = await account(ROLE.principal).signTypedData({ domain: dom, types: { OpenMandate: CHAINPE_TYPES.OpenMandate }, primaryType: "OpenMandate", message: m });
  const txHash = await wallet.writeContract({ address: env.hsk.contracts.MandateRegistry!, abi: MANDATE_REGISTRY_ABI, functionName: "register", args: [m, sig], account: account(ROLE.principal), chain: chainOf(HSK_CHAIN_ID, env.hsk.rpcUrl) });
  const rc = await pub.waitForTransactionReceipt({ hash: txHash });
  if (rc.status !== "success") throw new Error("mandate register reverted");
  return { mandateId: hashOpenMandate(dom, m), txHash, mandate: m };
}
