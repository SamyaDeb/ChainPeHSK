/**
 * Builds the PUBLIC-SAFE `LedgerNetwork` (network.json) for the active profile — rehearsal or testnet — from the deployment
 * manifest and role ADDRESSES. Never includes a key, token or private RPC: the output ships with the static /proof build.
 * (stack.json holds the Guardian API token — it is NOT read here.)
 */
import { getAddress, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { LedgerNetwork } from "@chainpe/ledger";
import { BASE_SEPOLIA, ETH_SEPOLIA, HSK_TESTNET, MAINNET_FALLBACK_RPC, PUBLIC_USDC, ROLES, loadEnv, mainnet, readManifest, rehearsal, roleAddress } from "./profile.js";
import { defaultStackConfig, mpcAddress, paths, ports } from "./stack.js";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PUBLIC_RPC = /^https:\/\/[a-z0-9.-]+(\/[A-Za-z0-9._/-]*)?$/; // no query strings (API keys live there)

/** Throws if a URL could carry a secret (query string / credentials) — only plain public https RPCs on non-local networks. */
export function assertPublicRpc(u: string): void {
  const x = new URL(u);
  if (x.username || x.password || x.search) throw new Error(`RPC ${x.host} carries credentials or a query string — not allowed in the public build`);
  if (!PUBLIC_RPC.test(u.replace(/\/$/, ""))) throw new Error(`RPC ${u} is not a plain public https URL`);
}

/** The mainnet co-signer's public refusals feed (ops/vps/nginx/chainpe-root.conf → 100.64.221.19:8549). */
export const MAINNET_COSIGNER_FEED = "https://chainpe.tech/api/cosigner/v1/refusals";

export function buildLedgerNetwork(): LedgerNetwork {
  const m = readManifest();
  if (!m?.contracts.MandateRegistry || !m.contracts.ReceiptRegistry || !m.contracts.IdentityRegistry || !m.contracts.ReputationRegistry) throw new Error("no deployment manifest — deploy first");
  const env = loadEnv();
  const local = rehearsal();
  const role = (r: string) => {
    const d = ROLES.find((x) => x.role === r);
    return d ? roleAddress(env, d) : undefined;
  };
  const fromBlock = Math.min(...Object.values(m.contracts).map((c) => c?.block ?? Number.MAX_SAFE_INTEGER));
  const P = ports();
  const main = mainnet();
  const hskRpcs = local ? [`http://127.0.0.1:${process.env.REHEARSAL_HSK_PORT ?? 8645}`] : main ? ["https://mainnet.hsk.xyz", MAINNET_FALLBACK_RPC] : ["https://testnet.hsk.xyz"];
  const payRpcs = local ? [`http://127.0.0.1:${process.env.REHEARSAL_PAY_PORT ?? 8646}`] : ["https://sepolia.base.org", "https://base-sepolia-rpc.publicnode.com"];
  // Phase 7 A3: Eth Sepolia, the second HSP network (browser-readable public RPCs; the rehearsal's third node)
  const sepRpcs = local ? [`http://127.0.0.1:${process.env.REHEARSAL_SEPOLIA_PORT ?? 8647}`] : ["https://ethereum-sepolia-rpc.publicnode.com", "https://sepolia.gateway.tenderly.co"];
  if (!local) [...hskRpcs, ...payRpcs, ...sepRpcs].forEach(assertPublicRpc);
  const sc = defaultStackConfig();
  const payUsdc = local ? sc.paymentUsdc : PUBLIC_USDC[BASE_SEPOLIA]!;
  const sepUsdc = local ? sc.sepoliaUsdc : PUBLIC_USDC[ETH_SEPOLIA];
  const payers: LedgerNetwork["payers"] = [];
  const mpc = mpcAddress();
  if (mpc) payers.push({ address: getAddress(mpc), mode: "mpc" });
  const lp = role("localPayer");
  if (lp) payers.push({ address: lp, mode: "local" });
  // P1-1 (ADR-020 D3): the OKX Agentic Wallet payer — signer mode "okx" = DETECTION ONLY (the alarm watches it). Its address
  // comes from OKX_WALLET_ADDRESS (a real OKX login) or the recorded-contract mock's TEST wallet (labelled mock everywhere).
  const okxFile = join(paths().shared, "okx-mock.json");
  const okx = env.OKX_WALLET_ADDRESS && /^0x[0-9a-fA-F]{40}$/.test(env.OKX_WALLET_ADDRESS) ? env.OKX_WALLET_ADDRESS : existsSync(okxFile) ? (JSON.parse(readFileSync(okxFile, "utf8")) as { address?: string }).address : undefined;
  if (okx && /^0x[0-9a-fA-F]{40}$/.test(okx)) payers.push({ address: getAddress(okx), mode: "okx", label: env.OKX_WALLET_ADDRESS && env.OKX_MODE === "cli" ? "okx (detection only)" : "okx (mock — no API key) · detection only" });
  // ADR-013 L1: the hsp-mock relayer is known from its key OR its public address (a cron / VPS host without the relayer
  // key sets HSP_MOCK_RELAYER_ADDRESS) — without it a mock-settled row could only downgrade via the snapshot's own `mode`
  if (env.HSP_MOCK_RELAYER_ADDRESS && !/^0x[0-9a-fA-F]{40}$/.test(env.HSP_MOCK_RELAYER_ADDRESS)) throw new Error("HSP_MOCK_RELAYER_ADDRESS is set but is not an address — refusing (a mock-settled row could lose its HSP mock label)");
  const relayers = [
    ...(env.HSP_MOCK_RELAYER_KEY ? [privateKeyToAccount(env.HSP_MOCK_RELAYER_KEY as `0x${string}`).address] : []),
    ...(env.HSP_MOCK_RELAYER_ADDRESS && /^0x[0-9a-fA-F]{40}$/.test(env.HSP_MOCK_RELAYER_ADDRESS) ? [getAddress(env.HSP_MOCK_RELAYER_ADDRESS)] : []),
  ].filter((a, i, all) => all.indexOf(a) === i);
  const guardian = role("guardianHskWriter");
  const net: LedgerNetwork = {
    schema: 1, name: local ? "rehearsal" : main ? "mainnet" : "testnet", label: local ? "local rehearsal" : main ? "HSK mainnet" : "HSK testnet", generatedAt: new Date().toISOString(),
    hsk: {
      chainId: HSK_TESTNET, rpcs: hskRpcs, explorer: local ? null : main ? "https://hsk.blockscout.com" : "https://testnet-explorer.hskchain.net",
      identity: m.contracts.IdentityRegistry.address, reputation: m.contracts.ReputationRegistry.address, mandates: m.contracts.MandateRegistry.address, receipts: m.contracts.ReceiptRegistry.address,
      fromBlock: String(fromBlock === Number.MAX_SAFE_INTEGER ? 0 : fromBlock), ...(m.contracts.BridgedUSDC ? { directToken: m.contracts.BridgedUSDC.address } : {}),
    },
    paymentChains: [
      { chainId: BASE_SEPOLIA, name: local ? "Base Sepolia (local rehearsal)" : "Base Sepolia", rpcs: payRpcs, explorer: local ? null : "https://sepolia.basescan.org", token: getAddress(payUsdc as Address), maxRange: local ? 5000 : 200 },
      ...(sepUsdc ? [{ chainId: ETH_SEPOLIA, name: local ? "Eth Sepolia (local rehearsal)" : "Ethereum Sepolia", rpcs: sepRpcs, explorer: local ? null : "https://sepolia.etherscan.io", token: getAddress(sepUsdc), maxRange: local ? 5000 : 500 }] : []),
    ],
    guardians: guardian ? [guardian] : [],
    // ADR-012 D4: the principals we serve (the co-signer's COSIGNER_ALLOWED_PRINCIPALS on this profile)
    ...(role("principal") ? { principals: [role("principal")!] } : {}),
    payers,
    mockRelayers: relayers,
    ourSellerAgentIds: Object.values(m.sellers).map((s) => s.agentId),
    ourAddresses: [...new Set([...ROLES.map((r) => roleAddress(env, r)).filter((a): a is Address => !!a), ...(mpc ? [getAddress(mpc)] : [])])],
    // The co-signer's public read-only feed. Mainnet (ADR-028): the co-signer is on another host, so the snapshot writer
    // reads it through chainpe.tech (nginx → the co-signer's :8549 over Tailscale), which works from the VPS and from the
    // owner's Mac alike. Testnet / rehearsal: a local process on this machine. COSIGNER_FEED_URL overrides both.
    // network.json is pinned into the explorer by hash: changing this value needs the explorer rebuilt in the same deploy.
    cosignerRefusalsUrl: env.COSIGNER_FEED_URL || (main && !local ? MAINNET_COSIGNER_FEED : `http://127.0.0.1:${P.cosignerPublic}/v1/refusals`),
    // ADR-007 D7: on testnet / rehearsal the co-signer is a separate local process, not a separate host. ADR-035: on
    // mainnet it is topology (b) (ADR-028) — a separate host — and the Card says so (both services are still run by us)
    cosignerScope: main
      ? "co-signer on a separate host (topology b: share B in a VM on the owner's Mac, mTLS over Tailscale; share A with the Guardian on the VPS) — both run by the ChainPe team (ADR-028)"
      : "co-signer runs as a separate local process on this machine — not 2-of-2 security (testnet / rehearsal)",
  };
  return net;
}
