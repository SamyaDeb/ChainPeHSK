/**
 * The REAL hire path (ARCHITECTURE §2): the buyer SDK holding ONLY the sandbox agent key runs the normal flow —
 * discover (ERC-8004) → 402 → verify the seller-signed checkout → ClosedMandate under the SANDBOX mandate → Guardian
 * (reserve on HSK → co-signer → payment → settle) → delivery → receipt anchor. The sandbox never chooses a payee, an
 * amount or a network: the Guardian and the on-chain `reserve` enforce the sandbox mandate's budget and caps.
 */
import { BuyerSdk, type SellerListing } from "@chainpe/buyer";
import { MANDATE_REGISTRY_ABI } from "@chainpe/core";
import type { Address, Hex } from "viem";
import { publicDetail, type RunStore } from "./runs.js";
import type { TaskDef } from "./tasks.js";

export interface Budget {
  mandateId: Hex;
  budget: string;
  spent: string;
  reserved: string;
  remaining: string;
  revoked: boolean;
  validUntil: number;
  decimals: 6;
}

export interface Runner {
  budgetNow?(): Promise<Budget>;
  /** Resolves once the seller has quoted (the checkoutHash exists); the payment continues in the background. */
  start(task: TaskDef, body: string, onDone: () => void): Promise<{ checkoutHash: string; priceUsd: string }>;
  budget(): Promise<Budget>;
  /** price (USD string) of the task's seller route, from its registration file */
  priceOf(task: TaskDef): Promise<string>;
}

export interface BuyerRunnerConfig {
  hskRpcUrl: string;
  hskChainId: number;
  registries: { identity: Address; reputation: Address; receipts: Address; mandates: Address; fromBlock?: bigint; trustedGuardians: Address[] };
  agentKey: Hex;
  mandateId: Hex;
  guardianUrl: string;
  guardianToken: string;
  /** slug → {agentId, baseUrl}: the sellers the fixed tasks hire (baseUrl overrides the registration file's host) */
  sellers: Record<string, { agentId: string; baseUrl: string }>;
  local: boolean;
  signerLabel: string;
  runs: RunStore;
  waitMs?: number;
  /** the sandbox is configured for live HSP (HSP_MODE=live) — a quote alone never makes a run "HSP live" */
  hspLive?: boolean;
}

export function buyerRunner(cfg: BuyerRunnerConfig): Runner {
  const sdk = new BuyerSdk({ hskRpcUrl: cfg.hskRpcUrl, hskChainId: cfg.hskChainId, registries: cfg.registries, agentKey: cfg.agentKey, guardianUrl: cfg.guardianUrl, guardianToken: cfg.guardianToken, local: cfg.local });
  let cache: { at: number; sellers: SellerListing[] } | undefined;
  let inflight: Promise<SellerListing[]> | undefined; // ADR-019 a-L3: one lookup at a time
  // The fixed tasks hire fixed agent ids: read just those (tokenURI + getAgentWallet) — no Registered-log scan and no
  // reputation scans, which take many minutes on a 100-block getLogs RPC. hire() re-checks the seller-signed checkout
  // against getAgentWallet on chain, so the listing is only the starting point.
  const ids = [...new Set(Object.values(cfg.sellers).map((x) => BigInt(x.agentId)))];
  const refresh = () => (inflight ??= sdk.discoverIds(ids).then((d) => {
    if (d.sellers.length) cache = { at: Date.now(), sellers: d.sellers };
    return d.sellers;
  }).finally(() => (inflight = undefined)));
  void refresh().catch(() => undefined); // warm at start
  let budgetCache: { at: number; v: Promise<Budget> } | undefined;
  async function seller(task: TaskDef): Promise<SellerListing> {
    const want = cfg.sellers[task.seller];
    if (!want) throw new Error(`no seller configured for task ${task.id}`);
    if (!cache) await refresh();
    else if (Date.now() - cache.at > 120_000) void refresh().catch(() => undefined); // stale-while-revalidate
    const s = cache?.sellers.find((x) => x.agentId.toString() === want.agentId);
    if (!s) throw new Error(`seller #${want.agentId} not discoverable on chain`);
    return { ...s, baseUrl: want.baseUrl, endpoint: want.baseUrl };
  }

  async function relay(h: string): Promise<void> {
    // the Guardian's §7 SSE stream (authenticated, server-side only) → public-safe run events
    for (let attempt = 0; attempt < 20; attempt++) {
      const run = cfg.runs.get(h);
      if (!run || run.done) return;
      try {
        const r = await fetch(new URL(`/v1/payments/${h}/events`, cfg.guardianUrl), { headers: { authorization: `Bearer ${cfg.guardianToken}` } });
        if (!r.ok || !r.body) throw new Error(`events ${r.status}`);
        const reader = r.body.getReader();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += Buffer.from(value).toString("utf8");
          let i: number;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const ev = /^event: (\w+)$/m.exec(block)?.[1];
            const data = /^data: (.*)$/m.exec(block)?.[1];
            if (ev !== "state" || !data) continue;
            const j = JSON.parse(data) as { state?: unknown; at?: unknown; detail?: unknown };
            if (typeof j.state !== "string" || !/^[A-Z_]{2,32}$/.test(j.state)) continue;
            cfg.runs.push(h, { kind: "state", name: j.state, ...(typeof j.at === "string" ? { at: j.at } : {}), ...publicDetail(j.detail) });
          }
        }
        return;
      } catch {
        await new Promise((res) => setTimeout(res, 1000));
      }
    }
  }

  return {
    async priceOf(task) {
      const s = await seller(task);
      return s.routes.find((r) => r.path === task.path)?.priceUsd ?? s.priceUsd;
    },
    async budget() {
      if (budgetCache && Date.now() - budgetCache.at < 5000) return budgetCache.v;
      budgetCache = { at: Date.now(), v: this.budgetNow!() };
      return budgetCache.v.catch((e) => {
        budgetCache = undefined;
        throw e;
      });
    },
    async budgetNow() {
      const m = (await sdk.pub.readContract({ address: cfg.registries.mandates, abi: MANDATE_REGISTRY_ABI, functionName: "getMandate", args: [cfg.mandateId] })) as { budget: bigint; spent: bigint; reserved: bigint; revoked: boolean; validUntil: bigint };
      const left = m.budget - m.spent - m.reserved;
      return { mandateId: cfg.mandateId, budget: m.budget.toString(), spent: m.spent.toString(), reserved: m.reserved.toString(), remaining: (left > 0n ? left : 0n).toString(), revoked: m.revoked, validUntil: Number(m.validUntil), decimals: 6 };
    },
    async start(task, body, onDone) {
      const s = await seller(task);
      const t0 = Date.now();
      let resolveQuote!: (v: { checkoutHash: string; priceUsd: string }) => void;
      let rejectQuote!: (e: Error) => void;
      const quoted = new Promise<{ checkoutHash: string; priceUsd: string }>((res, rej) => {
        resolveQuote = res;
        rejectQuote = rej;
      });
      let h: string | undefined;
      const price = s.routes.find((r) => r.path === task.path)?.priceUsd ?? s.priceUsd;
      void sdk
        .hire({
          seller: s, mandateId: cfg.mandateId, path: task.path, body, waitMs: cfg.waitMs ?? 600_000, maxPriceUsdMicros: BigInt(Math.round(Number(price) * 1e6)),
          onEvent: (e, d) => {
            if (e === "quote") {
              const q = d as { checkoutHash: string; settlement: string; mock?: boolean };
              h = q.checkoutHash.toLowerCase();
              // ADR-019 a-L4: "HSP live" only if the sandbox is configured live AND the seller's quote says not-mock
              const label = q.settlement === "direct-hsk" ? "direct HSK rail (not HSP)" : q.mock === false && cfg.hspLive ? "HSP live" : "HSP mock";
              cfg.runs.create({ checkoutHash: h, taskId: task.id, sellerAgentId: s.agentId.toString(), label, signer: cfg.signerLabel, startedAt: new Date(t0).toISOString() });
              cfg.runs.push(h, { kind: "stage", name: "quoted", note: `seller #${s.agentId} quoted ${price} USD (seller-signed checkout, verified against ERC-8004)` });
              resolveQuote({ checkoutHash: h, priceUsd: price });
            }
            if (e === "guardian" && h) {
              cfg.runs.push(h, { kind: "stage", name: "paying", note: "closed mandate signed by the sandbox agent key → Guardian" });
              void relay(h);
            }
          },
        })
        .then((res) => {
          if (!h) return;
          if (res.status === "delivered" && res.receipt) {
            cfg.runs.push(h, { kind: "stage", name: "delivered", note: "seller delivered; deliveryHash signed by its agentWallet and checked" });
            cfg.runs.push(h, { kind: "stage", name: "anchored", receiptHash: res.receipt.receiptHash.toLowerCase(), txs: { anchorTx: res.receipt.anchorTx.toLowerCase() } });
            cfg.runs.finish(h, "delivered", { receiptHash: res.receipt.receiptHash.toLowerCase(), seconds: Math.round((Date.now() - t0) / 1000) });
          } else {
            cfg.runs.push(h, { kind: "stage", name: res.status === "refused" ? "refused" : "failed", note: res.status === "refused" ? `refused by the Guardian or the chain (state ${/^[A-Z_]+$/.test(String(res.payment.state)) ? String(res.payment.state) : "?"})` : "did not complete in time" });
            cfg.runs.finish(h, res.status === "refused" ? "refused" : "failed");
          }
        })
        .catch((e: Error) => {
          if (!h) return rejectQuote(e);
          cfg.runs.push(h, { kind: "stage", name: "failed", note: `stopped at the ${(e as { stage?: string }).stage ?? "unknown"} stage` });
          cfg.runs.finish(h, "failed");
        })
        .finally(onDone);
      return quoted;
    },
  };
}
