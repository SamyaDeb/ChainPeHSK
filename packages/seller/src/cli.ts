#!/usr/bin/env node
/**
 * chainpe — seller CLI (structure from the AVAX repo's packages/chainpe/src/cli.ts).
 *   chainpe init     --name "EN→KR Translation" --slug translate-en-kr --port 9101 --upstream http://127.0.0.1:9001 [--price 0.50] [--path /translate] [--settlement hsp]
 *   chainpe register [--config chainpe.config.json] [--data-uri]        ERC-8004 mint + setAgentWallet + registration file
 *   chainpe register --open [--registry <url>] [--data-uri] [--out req.json]   OPEN REGISTRY (no gas): sign a RegisterRequest
 *                    with the agentWallet key; with --registry it also signs the bind and finishes in seconds; without, it
 *                    prints the signed request file to send to the registrar
 *   chainpe register --open --bind <bind.json> [--out signed-bind.json]  sign the registrar's bind (within 5 minutes)
 *   chainpe start    [--config chainpe.config.json] [--settlement hsp|direct-hsk] [--price 0.50]
 * Env (or --env file): SELLER_KEY (= agentWallet key), SELLER_OWNER_KEY (optional; defaults to SELLER_KEY), HSK_RPC_URL,
 * HSK_CHAIN_ID, IDENTITY_REGISTRY, MANDATE_REGISTRY, RECEIPT_REGISTRY, HSK_USDC, PAYMENT_RPC_URLS, HSP_MODE, HSP_MOCK_URL,
 * HSP_MCP_URL, HSP_MERCHANT_NAME. `--local-env .data/local-env.json` fills the chain fields from `npm run dev:up`.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Address, Hex } from "viem";
import { loadHspConfig } from "@chainpe/hsp";
import { address, createLogger, hex32, loadConfig, posInt, spendLedgerFromEnv, z } from "@chainpe/node-kit";
import { loadSellerFile, sellerFileSchema, template } from "./route-config.js";
import { dataUri, registerAgent, registrationFile } from "./registration.js";
import { signBind, signRegisterRequest, type BindRequest } from "./open-registry.js";
import { startSeller } from "./server.js";

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (n: string) => args.includes(`--${n}`);
if (opt("env") && existsSync(opt("env")!)) process.loadEnvFile(opt("env")!);
const log = createLogger("chainpe");

const envSchema = z.object({
  SELLER_KEY: hex32,
  SELLER_OWNER_KEY: hex32.optional(),
  HSK_RPC_URL: z.string().url(),
  HSK_CHAIN_ID: posInt,
  IDENTITY_REGISTRY: address,
  MANDATE_REGISTRY: address,
  RECEIPT_REGISTRY: address,
  HSK_USDC: address.optional(),
  PAYMENT_RPC_URLS: z.string().default(""),
  HSP_MERCHANT_NAME: z.string().default("ChainPe"),
});

function env() {
  const e: Record<string, string | undefined> = { ...process.env };
  const le = opt("local-env");
  if (le) {
    const j = JSON.parse(readFileSync(le, "utf8"));
    e.HSK_RPC_URL ??= j.hsk.rpcUrl;
    e.HSK_CHAIN_ID ??= String(j.hsk.chainId);
    e.IDENTITY_REGISTRY ??= j.hsk.contracts.IdentityRegistry;
    e.MANDATE_REGISTRY ??= j.hsk.contracts.MandateRegistry;
    e.RECEIPT_REGISTRY ??= j.hsk.contracts.ReceiptRegistry;
    e.HSK_USDC ??= j.hsk.contracts.BridgedUSDC;
    e.PAYMENT_RPC_URLS ??= `${j.payment.chainId}=${j.payment.rpcUrl}`;
    e.HSP_MOCK_URL ??= j.hspMock?.url;
  }
  const c = loadConfig("chainpe", envSchema, e);
  const paymentRpcs = new Map<number, string>();
  for (const p of c.PAYMENT_RPC_URLS.split(",").filter(Boolean)) {
    const [id, url] = p.split("=");
    paymentRpcs.set(Number(id), url!);
  }
  return { c, paymentRpcs, hsp: loadHspConfig(e) };
}

async function main(): Promise<void> {
  const cfgPath = resolve(opt("config") ?? "chainpe.config.json");
  if (cmd === "init") {
    if (existsSync(cfgPath) && !flag("force")) throw new Error(`${cfgPath} exists (use --force to overwrite)`);
    const t = template({
      name: opt("name") ?? "My ChainPe seller", slug: opt("slug") ?? "my-seller", port: Number(opt("port") ?? 9101), upstream: opt("upstream") ?? "http://127.0.0.1:9001",
      priceUsd: opt("price") ?? "0.50", settlement: (opt("settlement") as "hsp" | "direct-hsk") ?? "hsp", path: opt("path") ?? "/",
    });
    sellerFileSchema.parse(t);
    writeFileSync(cfgPath, JSON.stringify(t, null, 2) + "\n");
    log.info("wrote seller config", { path: cfgPath });
    return;
  }
  const file = loadSellerFile(cfgPath);
  const { c, paymentRpcs, hsp } = env();
  if (cmd === "register" && flag("open")) {
    // P1-2 open registry (ADR-020 D4): the seller pays no gas and needs only its agentWallet key
    const baseUrl = file.publicUrl ?? `http://${file.host}:${file.port}`;
    if (opt("bind")) {
      const bind = JSON.parse(readFileSync(opt("bind")!, "utf8")) as BindRequest;
      const signature = await signBind({ walletKey: c.SELLER_KEY as Hex, bind, expect: { chainId: c.HSK_CHAIN_ID, identityRegistry: c.IDENTITY_REGISTRY as Address } });
      const out = opt("out") ?? opt("bind")!.replace(/\.json$/, ".signed.json");
      writeFileSync(out, JSON.stringify({ agentId: bind.agentId, deadline: bind.deadline, signature }, null, 2) + "\n");
      writeFileSync(cfgPath, JSON.stringify({ ...JSON.parse(readFileSync(cfgPath, "utf8")), agentId: bind.agentId }, null, 2) + "\n");
      log.info("signed the bind — send it to the registrar now (it expires at the deadline)", { out, agentId: bind.agentId, deadline: bind.deadline });
      return;
    }
    const doc = registrationFile({ file, identityRegistry: c.IDENTITY_REGISTRY as Address, hskChainId: c.HSK_CHAIN_ID, merchantName: c.HSP_MERCHANT_NAME, paymentChainId: file.paymentChainId, baseUrl });
    const agentURI = flag("data-uri") ? dataUri(doc) : `${baseUrl}/.well-known/agent-registration.json`;
    const signed = await signRegisterRequest({ walletKey: c.SELLER_KEY as Hex, chainId: c.HSK_CHAIN_ID, agentURI });
    const registry = opt("registry");
    if (!registry) {
      const out = opt("out") ?? "register-request.json";
      writeFileSync(out, JSON.stringify(signed, null, 2) + "\n");
      log.info("signed RegisterRequest written — send it to the ChainPe registrar (valid 24 h, this chain only)", { out, agentWallet: signed.request.agentWallet, chainId: signed.chainId, expiresAt: new Date(Number(signed.request.expiresAt) * 1000).toISOString() });
      return;
    }
    const post = async (path: string, body: unknown) => {
      const r = await fetch(new URL(path, registry), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
      const j = (await r.json()) as Record<string, unknown>;
      if (r.status !== 200) throw new Error(`registrar ${path}: ${String(j.detail ?? j.error ?? r.status)}`);
      return j;
    };
    const minted = (await post("/v1/registry/request", signed)) as { agentId: string; registerTx: string; bind: BindRequest };
    const signature = await signBind({ walletKey: c.SELLER_KEY as Hex, bind: minted.bind, expect: { chainId: c.HSK_CHAIN_ID, identityRegistry: c.IDENTITY_REGISTRY as Address } });
    const bound = (await post("/v1/registry/bind", { agentId: minted.agentId, deadline: minted.bind.deadline, signature })) as { bindTx: string };
    writeFileSync(cfgPath, JSON.stringify({ ...JSON.parse(readFileSync(cfgPath, "utf8")), agentId: minted.agentId }, null, 2) + "\n");
    log.info("registered through the open registry (the registrar paid the gas)", { agentId: minted.agentId, agentWallet: signed.request.agentWallet, registerTx: minted.registerTx, bindTx: bound.bindTx });
    return;
  }
  if (cmd === "register") {
    const baseUrl = file.publicUrl ?? `http://${file.host}:${file.port}`;
    const regDoc = (agentId?: string) => registrationFile({ file, ...(agentId ? { agentId } : {}), identityRegistry: c.IDENTITY_REGISTRY as Address, hskChainId: c.HSK_CHAIN_ID, merchantName: c.HSP_MERCHANT_NAME, paymentChainId: file.paymentChainId, baseUrl });
    // --data-uri: the on-chain file names its own agentId (register → setAgentURI; ADR-007 D5)
    const agentURI = flag("data-uri") ? (id: string) => dataUri(regDoc(id)) : `${baseUrl}/.well-known/agent-registration.json`;
    const r = await registerAgent({
      rpcUrl: c.HSK_RPC_URL, chainId: c.HSK_CHAIN_ID, identityRegistry: c.IDENTITY_REGISTRY as Address, ownerKey: (c.SELLER_OWNER_KEY ?? c.SELLER_KEY) as Hex, walletKey: c.SELLER_KEY as Hex,
      agentURI, ...(file.agentId ? { agentId: file.agentId } : {}), ...(spendLedgerFromEnv() ? { spend: spendLedgerFromEnv()! } : {}),
    });
    writeFileSync(cfgPath, JSON.stringify({ ...JSON.parse(readFileSync(cfgPath, "utf8")), agentId: r.agentId }, null, 2) + "\n");
    log.info("registered", { agentId: r.agentId, agentWallet: r.agentWallet, agentURI: r.agentURI.slice(0, 120), txs: r.txs });
    return;
  }
  if (cmd === "start") {
    const settlement = (opt("settlement") as "hsp" | "direct-hsk" | undefined) ?? file.settlement;
    const price = opt("price");
    const f = { ...file, settlement, routes: price ? file.routes.map((r) => ({ ...r, priceUsd: price })) : file.routes };
    const s = await startSeller({
      file: f, sellerKey: c.SELLER_KEY as Hex, dataDir: resolve(opt("data-dir") ?? `.data/sellers/${file.slug}`),
      hsk: { rpcUrl: c.HSK_RPC_URL, chainId: c.HSK_CHAIN_ID, identityRegistry: c.IDENTITY_REGISTRY as Address, mandateRegistry: c.MANDATE_REGISTRY as Address, receiptRegistry: c.RECEIPT_REGISTRY as Address, ...(c.HSK_USDC ? { usdc: c.HSK_USDC as Address } : {}) },
      paymentRpcs, hsp: { ...hsp, merchantName: c.HSP_MERCHANT_NAME }, retryWaitMs: Number(process.env.SELLER_RETRY_WAIT_MS ?? 30_000), pollMs: 1000, log,
    });
    const stop = () => void s.close().then(() => process.exit(0));
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    return;
  }
  console.error("usage: chainpe init|register|start [--config chainpe.config.json] [--settlement hsp|direct-hsk] [--price 0.50]");
  process.exit(2);
}

main().catch((e) => {
  log.error("fatal", { error: (e as Error).message });
  process.exit(1);
});
