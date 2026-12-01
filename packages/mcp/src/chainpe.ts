/**
 * The REAL McpDeps: the buyer SDK holding ONLY the configured agent key, the public network config (network.json — the
 * same file /proof verifies against), and the ledger's index / 5-step verify / Card builder. Reads go to the network's
 * public RPCs; the only write is the Guardian /v1/pay call the buyer SDK makes (bearer token), which the Guardian checks
 * against the on-chain mandate.
 */
import { createPublicClient, http, type Address, type Hex, type PublicClient } from "viem";
import { BuyerSdk, type SellerCandidate } from "@chainpe/buyer";
import { MANDATE_REGISTRY_ABI, RECEIPT_REGISTRY_ABI } from "@chainpe/core";
import { collectCard, emptyHskIndex, indexHsk, RpcPool, toReceipt, verifyReceipt, type HskIndex, type LedgerNetwork, type VerifyContext } from "@chainpe/ledger";
import { address, bool, hex32, loadConfig, minSecret, z } from "@chainpe/node-kit";
import { readFileSync } from "node:fs";
import type { AgentSummary, McpDeps, MandateStatus, ReceiptSummary } from "./tools.js";

export const FORBIDDEN_IN_MCP = ["PAYER_PRIVATE_KEY", "MPC_SHARE_A_PATH", "MPC_SHARE_A_PASSPHRASE", "COSIGNER_MPC_SHARE_B_PATH", "COSIGNER_MPC_SHARE_B_PASSPHRASE", "COSIGNER_TLS_KEY", "GUARDIAN_HSK_WRITER_KEY", "GUARDIAN_PAYMENT_WRITER_KEY", "PRINCIPAL_KEY", "DEPLOYER_PRIVATE_KEY", "OKX_MOCK_KEY", "HSP_MOCK_RELAYER_KEY", "SANDBOX_AGENT_KEY", "MPC_SHARE_A_PASSPHRASE"] as const;

export const mcpSchema = z
  .object({
    CHAINPE_NETWORK_JSON: z.string().min(1),
    CHAINPE_AGENT_KEY: hex32,
    CHAINPE_MANDATE_ID: hex32,
    CHAINPE_GUARDIAN_URL: z.string().url(),
    CHAINPE_GUARDIAN_TOKEN: minSecret(32),
    /** optional JSON {"<agentId>": "<baseUrl>"} — sellers running on this machine (testnet / rehearsal); a baseUrl may carry a path prefix (https://host/translate-en-kr) */
    CHAINPE_SELLER_URLS: z.string().default("{}"),
    CHAINPE_LOCAL: bool.default(false),
    CHAINPE_WEB_URL: z.string().url().optional(),
    CHAINPE_TRUSTED_GUARDIAN: address.optional(),
    MAX_FEE_BPS: z.coerce.number().int().min(0).max(2000).default(300),
  })
  .passthrough()
  .superRefine((e, ctx) => {
    for (const k of FORBIDDEN_IN_MCP) if ((e as Record<string, unknown>)[k]) ctx.addIssue({ code: "custom", path: [k], message: "must never be in the MCP server's environment (it holds only an agent key)" });
  });

const usd6 = (raw: bigint): string => `${raw / 1_000_000n}.${(raw % 1_000_000n).toString().padStart(6, "0")}`;

export function chainpeDeps(env: Record<string, string | undefined> = process.env): McpDeps & { agentAddress: Address } {
  const c = loadConfig("chainpe-mcp", mcpSchema, env);
  const net = JSON.parse(readFileSync(c.CHAINPE_NETWORK_JSON, "utf8")) as LedgerNetwork;
  if (net.schema !== 1) throw new Error("CHAINPE_NETWORK_JSON is not a ChainPe network.json");
  const sellerUrls = JSON.parse(c.CHAINPE_SELLER_URLS) as Record<string, string>;
  for (const [k, v] of Object.entries(sellerUrls)) if (!/^\d+$/.test(k) || typeof v !== "string") throw new Error("CHAINPE_SELLER_URLS must map agentId → baseUrl");
  const guardians = net.guardians.length ? net.guardians : c.CHAINPE_TRUSTED_GUARDIAN ? [c.CHAINPE_TRUSTED_GUARDIAN as Address] : [];
  const registries = { identity: net.hsk.identity, reputation: net.hsk.reputation, receipts: net.hsk.receipts, mandates: net.hsk.mandates, fromBlock: BigInt(net.hsk.fromBlock), trustedGuardians: guardians };
  const sdk = new BuyerSdk({ hskRpcUrl: net.hsk.rpcs[0]!, hskChainId: net.hsk.chainId, registries, agentKey: c.CHAINPE_AGENT_KEY as Hex, guardianUrl: c.CHAINPE_GUARDIAN_URL, guardianToken: c.CHAINPE_GUARDIAN_TOKEN, local: c.CHAINPE_LOCAL, maxFeeBps: c.MAX_FEE_BPS });
  const pub = createPublicClient({ transport: http(net.hsk.rpcs[0]!, { timeout: 15_000 }) }) as PublicClient;
  const mandateId = c.CHAINPE_MANDATE_ID.toLowerCase() as Hex;
  const pools = new Map(net.paymentChains.map((p) => [p.chainId, new RpcPool(p.chainId, p.rpcs)]));
  const vctx: VerifyContext = {
    hskChainId: net.hsk.chainId, receiptRegistry: net.hsk.receipts, mandateRegistry: net.hsk.mandates, identityRegistry: net.hsk.identity, hsk: new RpcPool(net.hsk.chainId, net.hsk.rpcs), payment: (id) => pools.get(id),
    expect: { guardians: net.guardians, tokens: [...net.paymentChains.map((p) => p.token), ...(net.hsk.directToken ? [net.hsk.directToken] : [])] },
  };
  let ix: HskIndex = emptyHskIndex(BigInt(net.hsk.fromBlock));
  const refresh = async () => (ix = await indexHsk(pub, { mandates: net.hsk.mandates, receipts: net.hsk.receipts, index: ix }));

  let cache: { at: number; sellers: SellerCandidate[] } | undefined;
  const sellers = async () => {
    if (!cache || Date.now() - cache.at > 60_000) cache = { at: Date.now(), sellers: (await sdk.discover()).sellers };
    return cache.sellers;
  };
  const sellerById = async (id: string) => {
    const s = (await sellers()).find((x) => x.agentId.toString() === id);
    if (!s) return undefined;
    const base = sellerUrls[id];
    return base ? { ...s, baseUrl: base, endpoint: base } : s;
  };

  const verifyOne = async (receiptHash: Hex, anchorTx?: Hex) => {
    const [raw] = (await pub.readContract({ address: net.hsk.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [receiptHash] })) as unknown as readonly [Record<string, unknown>, boolean, boolean, bigint];
    return verifyReceipt(vctx, { receiptHash, receipt: toReceipt(raw), ...(anchorTx ? { anchorTx } : {}) });
  };

  return {
    network: net.label,
    agentAddress: sdk.agentAddress,
    maxFeeBps: c.MAX_FEE_BPS,
    async findAgents({ tag }) {
      const ours = new Set(net.ourSellerAgentIds);
      return (await sellers()).filter((s) => !tag || s.tag === tag).map((s): AgentSummary => ({
        agentId: s.agentId.toString(), name: s.name, settlement: s.settlement, priceUsd: s.priceUsd, routes: s.routes, endpointHost: new URL(s.endpoint).host,
        reputation: { raw: s.reputation.raw, backed: s.reputation.backed, score: s.reputation.score ?? null, disputes: s.reputation.disputes },
        outside: !ours.has(s.agentId.toString()),
      }));
    },
    async mandateStatus(): Promise<MandateStatus> {
      const m = (await pub.readContract({ address: net.hsk.mandates, abi: MANDATE_REGISTRY_ABI, functionName: "getMandate", args: [mandateId] })) as { budget: bigint; spent: bigint; reserved: bigint; maxPerPayment: bigint; revoked: boolean; validUntil: bigint };
      const left = m.budget - m.spent - m.reserved;
      return { mandateId, network: net.label, budget: usd6(m.budget), spent: usd6(m.spent), reserved: usd6(m.reserved), remaining: usd6(left > 0n ? left : 0n), maxPerPayment: usd6(m.maxPerPayment), revoked: m.revoked, validUntil: new Date(Number(m.validUntil) * 1000).toISOString(), unit: "USDC (6 decimals, shown as decimal strings)" };
    },
    async priceOf(agentId, path) {
      const s = await sellerById(agentId);
      if (!s) return undefined;
      const r = path ? s.routes.find((x) => x.path === path) : s.routes[0];
      return r ? { priceUsd: r.priceUsd, path: r.path } : undefined;
    },
    async hire({ agentId, path, body, maxPriceUsd }) {
      const s = await sellerById(agentId);
      if (!s) throw new Error("unknown seller");
      const [i, f = ""] = maxPriceUsd.split(".");
      const res = await sdk.hire({ seller: s, mandateId, path, body, waitMs: 600_000, maxPriceUsdMicros: BigInt(i!) * 1_000_000n + BigInt((f + "000000").slice(0, 6)) });
      const label = res.quote.settlement === "direct-hsk" ? "direct HSK rail (not HSP)" : res.quote.mock === false ? "HSP live" : "HSP mock";
      if (res.status !== "delivered" || !res.receipt) return { status: res.status, checkoutHash: res.checkoutHash, label, state: String(res.payment.state ?? "") };
      await refresh();
      const rh = res.receipt.receiptHash.toLowerCase() as Hex;
      const card = await collectCard({ client: pub, net, ix, hsp: new Map(), verify: async (row) => (row.receiptHash ? verifyOne(row.receiptHash, row.anchorTx) : undefined) }, rh).then((x) => x.card as unknown as Record<string, unknown>).catch(() => undefined);
      return {
        status: "delivered", checkoutHash: res.checkoutHash, label, receiptHash: rh, anchorTx: res.receipt.anchorTx, deliveryPreview: res.body ?? "",
        ...(card ? { card } : {}), ...(c.CHAINPE_WEB_URL ? { cardUrl: `${c.CHAINPE_WEB_URL.replace(/\/$/, "")}/#/proof/card/${rh}` } : {}),
      };
    },
    async listReceipts({ limit }) {
      await refresh();
      const mine = [...ix.anchors.values()].filter((a) => a.mandateId.toLowerCase() === mandateId).sort((a, b) => Number(b.anchorBlock - a.anchorBlock)).slice(0, limit);
      const out: ReceiptSummary[] = [];
      for (const a of mine) {
        const res = ix.reservations.get(a.reservationKey.toLowerCase());
        const v = await verifyOne(a.receiptHash, a.anchorTx).catch(() => undefined);
        out.push({
          receiptHash: a.receiptHash, sellerAgentId: res ? String(res.payeeAgentId) : "?", amount: res ? usd6(BigInt(res.amount)) : "?", paymentChainId: Number(ix.mandates.get(a.mandateId.toLowerCase())?.paymentChainId ?? 0),
          paymentTx: a.paymentTxHash, anchorTx: a.anchorTx, disputed: a.disputed,
          verify: v ? { ok: v.ok, ...(v.failedStep ? { failedStep: v.failedStep } : {}), steps: v.steps.map((x) => `${x.n}:${x.status}`).join(" ") } : { ok: false, steps: "verification could not run (RPC)" },
        });
      }
      return out;
    },
  };
}
