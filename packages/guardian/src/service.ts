/** Wires a Guardian from config: chains (asserting chain ids), signer backend, store, HSP client factory, engine, API. */
import type { Address, Hex } from "viem";
import { HspClient, loadHspConfig, type HspToolName } from "@chainpe/hsp";
import { createLogger, SpendLedger, type Logger } from "@chainpe/node-kit";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { assertChainId, getAgentWallet, hskChain, paymentChain, readTokenDomain, type PaymentChain } from "./chain.js";
import { reputationOf } from "@chainpe/ledger";
import { HspSnapshotWriter } from "@chainpe/ledger/node";
import { Engine, type EngineConfig } from "./engine.js";
import { startApi, type RunningApi } from "./api.js";
import { SqliteStore } from "./store.js";
import { localSigner } from "./signers/local.js";
import { mpcSigner } from "./signers/mpc.js";
import { okxSigner, onchainosCli, recordedOkxCli } from "./signers/okx.js";
import { execFileSync } from "node:child_process";
import type { PayerSigner } from "./signers/types.js";
import type { GuardianConfig } from "./config.js";

export interface RunningGuardian {
  engine: Engine;
  api: RunningApi;
  signer: PayerSigner;
  store: SqliteStore;
  close(): Promise<void>;
}

export async function buildSigner(cfg: GuardianConfig, log: Logger): Promise<PayerSigner> {
  if (cfg.SIGNER_BACKEND === "local") return localSigner(cfg.PAYER_PRIVATE_KEY as Hex);
  if (cfg.SIGNER_BACKEND === "okx") {
    // ADR-020 D3: detection only; the real CLI or the labelled recorded-contract mock — chosen explicitly, never silently
    if (cfg.OKX_MODE === "cli" && cfg.OKX_CLI_VERSION) {
      const v = execFileSync(cfg.OKX_CLI_BIN, ["--version"], { timeout: 10_000, env: { PATH: process.env.PATH, HOME: process.env.HOME } }).toString().trim();
      if (!v.includes(cfg.OKX_CLI_VERSION)) throw new Error(`onchainos --version is "${v.slice(0, 60)}", pinned "${cfg.OKX_CLI_VERSION}" — refusing to start (fail closed)`);
    }
    const cli = cfg.OKX_MODE === "mock" ? recordedOkxCli({ testKey: cfg.OKX_MOCK_KEY as Hex }) : onchainosCli({ bin: cfg.OKX_CLI_BIN });
    const journalPath = cfg.OKX_JOURNAL_PATH ?? (cfg.dbPath === ":memory:" ? undefined : join(dirname(cfg.dbPath), "okx-sign-journal.jsonl"));
    const s = await okxSigner({ cli, ...(cfg.OKX_WALLET_ADDRESS ? { expectedAddress: cfg.OKX_WALLET_ADDRESS as Address } : {}), ...(journalPath ? { journalPath } : {}), log, chainAllowlist: cfg.OKX_CHAIN_IDS.split(",").map(Number) });
    log.warn("signer backend okx — DETECTION ONLY (not Prevention mode); the rogue alarm must watch this payer", { mode: s.label, payer: s.address });
    return s;
  }
  return mpcSigner({
    cosignerUrl: cfg.COSIGNER_URL!,
    tls: { cert: cfg.GUARDIAN_TLS_CERT!, key: cfg.GUARDIAN_TLS_KEY!, ca: cfg.GUARDIAN_TLS_CA!, ...(cfg.COSIGNER_CERT_SHA256 ? { serverFingerprint: cfg.COSIGNER_CERT_SHA256 } : {}) },
    sharePath: cfg.MPC_SHARE_A_PATH!,
    passphrase: () => cfg.MPC_SHARE_A_PASSPHRASE!,
    weakKdf: cfg.MPC_TEST_WEAK_KDF,
    log,
  });
}

export async function startGuardian(cfg: GuardianConfig, opts: { log?: Logger; engine?: Partial<EngineConfig>; hspEnv?: Record<string, string | undefined>; recover?: boolean } = {}): Promise<RunningGuardian> {
  const log = opts.log ?? createLogger("guardian");
  const spend = cfg.SESSION_SPEND_FILE ? new SpendLedger(cfg.SESSION_SPEND_FILE) : undefined;
  const pendingDir = join(dirname(cfg.dbPath === ":memory:" ? join(tmpdir(), "x") : cfg.dbPath), "pending");
  const w = (name: string) => ({ ...(spend ? { spend } : {}), ...(cfg.dbPath !== ":memory:" ? { pendingFile: join(pendingDir, `${name}.json`) } : {}), log });
  const hsk = hskChain({ rpc: cfg.HSK_RPC_URL, chainId: cfg.HSK_CHAIN_ID, writerKey: cfg.GUARDIAN_HSK_WRITER_KEY as Hex, mandateRegistry: cfg.MANDATE_REGISTRY as Address, receiptRegistry: cfg.RECEIPT_REGISTRY as Address, identityRegistry: cfg.IDENTITY_REGISTRY as Address, ...(cfg.HSK_RPC_FALLBACK_URL ? { rpcFallback: cfg.HSK_RPC_FALLBACK_URL } : {}), ...w(`hsk-${cfg.HSK_CHAIN_ID}`) });
  await assertChainId(hsk.pub, cfg.HSK_CHAIN_ID, "HSK_RPC_URL");
  const paymentChains = new Map<number, PaymentChain>();
  for (const [id, rpc] of cfg.paymentRpcs) {
    const pc = paymentChain({ rpc, chainId: id, ...(cfg.GUARDIAN_PAYMENT_WRITER_KEY ? { writerKey: cfg.GUARDIAN_PAYMENT_WRITER_KEY as Hex } : {}), ...w(`payment-${id}`) });
    await assertChainId(pc.pub, id, `PAYMENT_RPC_URLS[${id}]`);
    paymentChains.set(id, pc);
  }
  const directToken = cfg.HSK_USDC ? await readTokenDomain(hsk.pub, cfg.HSK_USDC as Address) : undefined; // DOMAIN_SEPARATOR read at boot
  const signer = await buildSigner(cfg, log);
  const store = new SqliteStore(cfg.dbPath);
  const hspCfg = loadHspConfig(opts.hspEnv ?? process.env);
  // TEST ONLY (e2e/restart-recovery.ts): exit abruptly right after a state is persisted, to exercise restart recovery.
  const crashAfter = process.env.GUARDIAN_TEST_CRASH_AFTER;
  if (crashAfter) log.warn("TEST MODE: GUARDIAN_TEST_CRASH_AFTER is set — the process exits after that state", { state: crashAfter });
  const snapPath = cfg.HSP_SNAPSHOT_FILE !== undefined ? cfg.HSP_SNAPSHOT_FILE : cfg.dbPath === ":memory:" ? "" : join(dirname(cfg.dbPath), "hsp-snapshots.jsonl");
  // the store's `mode` is the CONFIGURED mode (live clients refuse the mock marker; the marker is a cross-check only)
  const snapshots = snapPath ? new HspSnapshotWriter(snapPath, hspCfg.mode) : undefined;
  const engine = new Engine({
    hspMode: hspCfg.mode,
    ...(snapshots ? { onHspResult: (r: { checkoutHash: string; tool: string; input: unknown; output: unknown; ok: boolean; mockMarker: boolean }) => void snapshots.append(r) } : {}),
    store, hsk, paymentChains, signer, ...(directToken ? { directToken } : {}), ...(spend ? { spend } : {}), log,
    // step 7(e): payment-backed score from chain (minimal Phase 2 scorer); no registry configured ⇒ fail closed in checks
    ...(cfg.REPUTATION_REGISTRY ? {
      reputation: async (agentId: bigint) => {
        const wallet = await getAgentWallet(hsk, agentId);
        const s = await reputationOf(hsk.pub, { identity: hsk.identityRegistry, reputation: cfg.REPUTATION_REGISTRY as Address, receipts: hsk.receiptRegistry, mandates: hsk.mandateRegistry, trustedGuardians: [hsk.writer.address], ...(cfg.HSK_FROM_BLOCK !== undefined ? { fromBlock: BigInt(cfg.HSK_FROM_BLOCK) } : {}) }, agentId, wallet);
        return s.score ?? 0;
      },
    } : {}),
    ...(crashAfter ? { afterTransition: (row: { state: string; checkoutHash: string }) => {
      if (row.state === crashAfter) {
        log.warn("TEST CRASH", { state: row.state, checkoutHash: row.checkoutHash });
        process.exit(137);
      }
    } } : {}),
    hsp: (onResult) =>
      new HspClient({ ...hspCfg, merchantName: cfg.HSP_MERCHANT_NAME, clientName: "chainpe-guardian", onResult: (tool: HspToolName, input, output, _at, info) => onResult(tool, input, output, info.ok, info.mock) }),
    config: {
      merchantName: cfg.HSP_MERCHANT_NAME, maxFeeBps: cfg.MAX_FEE_BPS, quoteMarginS: cfg.QUOTE_MARGIN_S, pollMs: cfg.GUARDIAN_POLL_MS, safeTimeoutMs: cfg.SAFE_TIMEOUT_MS,
      receiptAckTimeoutMs: cfg.RECEIPT_ACK_TIMEOUT_MS, reserveEvidenceOnRevert: cfg.RESERVE_REVERT_EVIDENCE, ...(opts.engine ?? {}),
    },
  });
  log.info("guardian ready", { signer: signer.kind, prevention: signer.prevention, payer: signer.address, writer: hsk.writer.address, hskChainId: cfg.HSK_CHAIN_ID, hspMode: hspCfg.mode, directToken: directToken?.address });
  if (opts.recover !== false) {
    const resumed = await engine.recover();
    if (resumed.length) log.info("restart recovery", { resumed });
  }
  engine.startSweeper(cfg.GUARDIAN_SWEEP_MS);
  const api = await startApi(engine, { host: cfg.GUARDIAN_HOST, port: cfg.GUARDIAN_PORT, token: cfg.GUARDIAN_API_TOKEN, log, hskChainId: cfg.HSK_CHAIN_ID, mandateRegistry: cfg.MANDATE_REGISTRY as Address, ...(cfg.GUARDIAN_WEB_ORIGIN ? { webOrigin: cfg.GUARDIAN_WEB_ORIGIN } : {}) });
  return {
    engine, api, signer, store,
    close: async () => {
      engine.stop();
      await api.close();
      await signer.close();
      store.close();
    },
  };
}
