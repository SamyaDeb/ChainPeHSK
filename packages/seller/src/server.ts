/**
 * `chainpe start` — seller reverse proxy (P0-4, PAYMENT-LIFECYCLE §4, DATA-FORMATS §6). Adapted from the AVAX repo's
 * packages/chainpe/src/proxy/server.ts (route pricing, agentId headers, passthrough), x402 middleware replaced by:
 *
 *   request (no X-ChainPe-Payment) → hsp: get_chain_config (cached) → create_order(pay_to = own agentWallet)
 *                                     direct-hsk: quote on HSK Bridged USDC (no HSP)
 *                                  → sign Checkout (EIP-712) → 402 {checkout, checkoutSig, checkoutHash}
 *   retry (X-ChainPe-Payment)      → the quote must exist, match the request (requestHash) and be unserved
 *                                  → hsp: OWN query_payment = payment-safe + attribution_verified, AND
 *                                     OWN RPC check on the payment chain (Transfer to OUR wallet + AuthorizationUsed)
 *                                     direct-hsk: OWN RPC read of the Settled reservation for this checkout on HSK,
 *                                     then the same transfer check of its paymentTxHash
 *                                  → forward to the upstream, deliveryHash = keccak(body), sign Delivery
 *                                  → 200 + X-ChainPe-Delivery {deliveryHash, sellerSig}
 * One delivery per payment_request_id (persisted served set → 409 already_served). An expired unpaid quote → 410;
 * it is never re-ordered automatically. The seller never trusts the buyer's claim of payment.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { createPublicClient, getAddress, http, isAddressEqual, parseEventLogs, type Address, type Hex, type PublicClient, type Abi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  CHAINPE_TYPES, deliveryHash as computeDeliveryHash, hashCheckout, MANDATE_REGISTRY_ABI, mandateDomain, microsToUsd, MOCK_USDC_ABI, newCheckoutId,
  receiptDomain, requestHash as computeRequestHash, tokensFromChainConfig, usdToMicros, type Checkout, type HspChainConfig,
} from "@chainpe/core";
import { HspClient, HspUnavailableError, isSafeStatus, type HspConfig } from "@chainpe/hsp";
import { createLogger, JsonlFile, readBody, sendJson, jsonReplacer, type Logger, chainTiming, isLoopbackUrl, getEventsChunked, blockAtOrBefore } from "@chainpe/node-kit";
import { matchRoute, type SellerFile } from "./route-config.js";
import { registrationFile } from "./registration.js";
import { agentCard, routeRequest, rpcError, taskFromHttp, type RpcRequest } from "./a2a.js";

export interface SellerRuntime {
  file: SellerFile;
  sellerKey: Hex;
  dataDir: string;
  hsk: { rpcUrl: string; chainId: number; identityRegistry: Address; mandateRegistry: Address; receiptRegistry: Address; usdc?: Address };
  paymentRpcs: Map<number, string>;
  hsp: Partial<HspConfig> & { merchantName: string };
  /** Minimum share of the quoted price the transfer must carry (HSP converts USD → token at a live rate). */
  minPaidBps?: number;
  quoteTtlS?: number;
  pollMs?: number;
  /** How long a retry may wait for payment-safe before answering 402 (not yet paid). */
  retryWaitMs?: number;
  log?: Logger;
}

interface Quote {
  checkoutId: string;
  checkoutHash: Hex;
  settlement: "hsp" | "direct-hsk";
  flowId: string;
  requestHash: Hex;
  priceUsdMicros: string;
  paymentChainId: number;
  token: Address;
  expiresAt: number;
  createdAt: string;
}

export interface RunningSeller {
  url: string;
  agentWallet: Address;
  close(): Promise<void>;
}

const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "host", "content-length", "x-chainpe-payment", "authorization"]);

export async function startSeller(rt: SellerRuntime): Promise<RunningSeller> {
  const log = rt.log ?? createLogger(`seller:${rt.file.slug}`);
  const f = rt.file;
  if (!f.agentId) throw new Error(`${f.slug}: no agentId — run \`chainpe register\` first`);
  const account = privateKeyToAccount(rt.sellerKey);
  const hskChain = { id: rt.hsk.chainId, name: "hsk", nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 }, rpcUrls: { default: { http: [rt.hsk.rpcUrl] } } } as const;
  const hskPub = createPublicClient({ chain: hskChain, transport: http(rt.hsk.rpcUrl) }) as PublicClient;
  if ((await hskPub.getChainId()) !== rt.hsk.chainId) throw new Error("seller: HSK RPC chainId mismatch");
  // pay_to must be our ERC-8004 agentWallet, and we must hold its key
  const onchainWallet = (await hskPub.readContract({ address: rt.hsk.identityRegistry, abi: (await import("@chainpe/core")).IDENTITY_REGISTRY_ABI, functionName: "getAgentWallet", args: [BigInt(f.agentId)] })) as Address;
  if (!isAddressEqual(onchainWallet, account.address)) throw new Error(`seller: agentWallet(${f.agentId}) = ${onchainWallet}, but SELLER key is ${account.address}`);
  const pubs = new Map<number, PublicClient>();
  const payPub = (id: number): PublicClient => {
    if (id === rt.hsk.chainId) return hskPub;
    let p = pubs.get(id);
    if (!p) {
      const url = rt.paymentRpcs.get(id);
      if (!url) throw new Error(`no RPC for payment chain ${id}`);
      p = createPublicClient({ transport: http(url) }) as PublicClient;
      pubs.set(id, p);
    }
    return p;
  };
  const mDomain = mandateDomain(rt.hsk.chainId, rt.hsk.mandateRegistry);
  const rDomain = receiptDomain(rt.hsk.chainId, rt.hsk.receiptRegistry);
  const quotesFile = new JsonlFile<Quote>(join(rt.dataDir, "quotes.jsonl"));
  const servedFile = new JsonlFile<{ paymentRequestId: string; checkoutHash: string; deliveryHash: string; at: string; paymentTx: string }>(join(rt.dataDir, "served.jsonl"));
  const quotes = new Map(quotesFile.readAll().map((q) => [q.checkoutId, q]));
  const served = new Set(servedFile.readAll().map((s) => s.paymentRequestId));
  // ADR-009 B5: one payment tx unlocks at most one delivery (a Guardian could settle several checkouts with one tx)
  const servedTxs = new Set(servedFile.readAll().map((s) => String(s.paymentTx).toLowerCase()));
  const inProgress = new Set<string>();
  const minPaidBps = rt.minPaidBps ?? 9_700;
  const quoteTtlS = rt.quoteTtlS ?? 15 * 60;
  let chainConfig: HspChainConfig | undefined;
  const hsp = (onMock?: (m: boolean) => void) => new HspClient({ ...rt.hsp, clientName: `chainpe-seller-${f.slug}`, onResult: (_t, _i, _o, _a, info) => onMock?.(info.mock) });
  const baseUrl = f.publicUrl ?? `http://${f.host}:${f.port}`;
  let selfUrl = `http://${f.host}:${f.port}`; // set to the bound address after listen (A2A self-calls)
  const reg = () => registrationFile({ file: f, agentId: f.agentId, identityRegistry: rt.hsk.identityRegistry, hskChainId: rt.hsk.chainId, merchantName: rt.hsp.merchantName, paymentChainId: f.paymentChainId, baseUrl });

  async function quote(method: string, path: string, body: Buffer, priceUsd: string, label: string | undefined): Promise<Record<string, unknown>> {
    const checkoutId = newCheckoutId();
    const priceUsdMicros = usdToMicros(priceUsd);
    const expiresAt = Math.floor(Date.now() / 1000) + quoteTtlS;
    const reqHash = computeRequestHash(method, path, body);
    let flowId = "";
    let paymentChainId: number;
    let token: Address;
    // §3.1 audit: configured mode first (downgrade-only), the mock marker only as a cross-check
    let mock = (rt.hsp.mode ?? "mock") !== "live";
    if (f.settlement === "hsp") {
      const c = hsp((m) => (mock ||= m));
      try {
        chainConfig ??= await c.getChainConfig(); // cached
        const tok = tokensFromChainConfig(chainConfig, { chainIds: [f.paymentChainId] })[0];
        if (!tok) throw new Error(`payment chain ${f.paymentChainId} has no enabled eip3009 token in get_chain_config`);
        paymentChainId = tok.chainId;
        token = tok.address;
        const usd = microsToUsd(priceUsdMicros);
        const order = await c.createOrder({
          pay_to: account.address,
          cart_mandate: {
            contents: {
              id: `order-${checkoutId}`,
              user_cart_confirmation_required: false,
              cart_expiry: new Date(expiresAt * 1000).toISOString().replace(/\.\d{3}Z$/, "Z"),
              merchant_name: rt.hsp.merchantName,
              payment_request: {
                method_data: [{ supported_methods: "https://www.x402.org/", data: { x402Version: 2, network: tok.network, chain_id: tok.chainId, contract_address: tok.address, pay_to: account.address, coin: tok.symbol } }],
                details: {
                  id: checkoutId,
                  display_items: [{ label: `${label ?? f.name} · seller agentId ${f.agentId}`, amount: { currency: "USD", value: usd } }],
                  total: { label: "Total", amount: { currency: "USD", value: usd } },
                },
              },
            },
          },
        });
        // MOCK-ASSUMPTION (M22, field notes [T]): the live server keeps our details.id as payment_request_id.
        if (order.payment_request_id !== checkoutId) throw new Error("HSP did not keep details.id as payment_request_id");
        flowId = order.flow_id;
      } finally {
        await c.close();
      }
    } else {
      if (!rt.hsk.usdc) throw new Error("direct-hsk settlement needs HSK_USDC");
      paymentChainId = rt.hsk.chainId;
      token = getAddress(rt.hsk.usdc);
    }
    const checkout: Checkout = {
      sellerAgentId: BigInt(f.agentId!), payTo: account.address, flowId, paymentRequestId: checkoutId, merchantName: rt.hsp.merchantName,
      priceUsdMicros, paymentChainId: BigInt(paymentChainId), token, requestHash: reqHash, expiresAt: BigInt(expiresAt),
    };
    const checkoutSig = await account.signTypedData({ domain: mDomain, types: { Checkout: CHAINPE_TYPES.Checkout }, primaryType: "Checkout", message: checkout });
    const checkoutHash = hashCheckout(mDomain, checkout);
    const q: Quote = { checkoutId, checkoutHash, settlement: f.settlement, flowId, requestHash: reqHash, priceUsdMicros: priceUsdMicros.toString(), paymentChainId, token, expiresAt, createdAt: new Date().toISOString() };
    quotesFile.append(q);
    quotes.set(checkoutId, q);
    log.info("quoted", { checkoutId, flowId: flowId || undefined, priceUsd, settlement: f.settlement, mock: f.settlement === "hsp" ? mock : undefined });
    return JSON.parse(JSON.stringify({ chainpe: 1, settlement: f.settlement, checkout, checkoutSig, checkoutHash, ...(f.settlement === "hsp" ? { mock } : { label: "direct HSK rail (not HSP)" }) }, jsonReplacer));
  }

  /** The paymentTxHash of a Settled reservation for this checkout on HSK (our own HSK read), if any. */
  async function settledOnHsk(q: Quote): Promise<{ paymentTx: Hex; authNonce: Hex } | undefined> {
    // bounded, chunked scan: a reservation for this checkout cannot predate our quote (−5 min clock margin)
    const since = BigInt(Math.floor(Date.parse(q.createdAt) / 1000)) - 300n;
    const logs = await getEventsChunked(hskPub, { address: rt.hsk.mandateRegistry, abi: MANDATE_REGISTRY_ABI as unknown as Abi, eventName: "Reserved", args: { checkoutHash: q.checkoutHash }, fromBlock: await blockAtOrBefore(hskPub, since) });
    for (const l of logs) {
      const key = (l.args as { reservationKey: Hex }).reservationKey;
      const r = (await hskPub.readContract({ address: rt.hsk.mandateRegistry, abi: MANDATE_REGISTRY_ABI, functionName: "getReservation", args: [key] })) as { status: number; paymentTxHash: Hex; authNonce: Hex };
      if (Number(r.status) === 2) return { paymentTx: r.paymentTxHash, authNonce: r.authNonce };
    }
    return undefined;
  }

  /** Own verification of the payment for a quote. Returns the payment tx or a reason it is not (yet) paid. */
  async function verifyPaid(q: Quote): Promise<{ ok: true; paymentTx: Hex; payer: Address; value: bigint } | { ok: false; reason: string; settled?: boolean }> {
    let paymentTx: Hex | undefined;
    let expectNonce: Hex | undefined;
    if (q.settlement === "hsp") {
      const c = hsp();
      try {
        let r;
        try {
          r = await c.queryPayment({ flow_id: q.flowId });
        } catch (e) {
          // HSP stops answering 15–40 min after payment (10003 after cart_expiry): fall back to our own HSK read of the
          // Settled reservation for this checkout — the RPC transfer check below still applies (never deliver on HSK alone)
          const st = await settledOnHsk(q);
          if (!st) return { ok: false, reason: `HSP query failed: ${(e as Error).message}` }; // fail closed
          paymentTx = st.paymentTx;
          expectNonce = st.authNonce;
        }
        if (r) {
          if (!isSafeStatus(r.status)) return { ok: false, reason: `HSP status ${r.status}` };
          if (r.attribution_verified !== true) return { ok: false, reason: "attribution not verified" };
          if (!r.payment?.tx_signature) return { ok: false, reason: "no tx in query_payment" };
          // MOCK-ASSUMPTION (M23): query_payment.payment.to_pay_address names the payee; tx_signature is the payment-chain tx hash.
          if (r.payment.to_pay_address && !isAddressEqual(r.payment.to_pay_address as Address, account.address)) return { ok: false, reason: "HSP pays a different address" };
          paymentTx = r.payment.tx_signature as Hex;
        }
      } finally {
        await c.close();
      }
    } else {
      // direct rail: our own HSK read — the Settled reservation for this checkout names the payment tx
      const st = await settledOnHsk(q);
      if (!st) return { ok: false, reason: "no Settled reservation for this checkout on HSK" };
      paymentTx = st.paymentTx;
      expectNonce = st.authNonce; // ADR-009 B5: the transfer must use THIS reservation's authorization
    }
    if (!paymentTx) return { ok: false, reason: "no payment tx" };
    // own RPC transfer check: tx to OUR wallet on the quoted chain + token, AuthorizationUsed, enough value
    const pub = payPub(q.paymentChainId);
    const rc = await pub.getTransactionReceipt({ hash: paymentTx }).catch(() => undefined);
    if (!rc || rc.status !== "success") return { ok: false, reason: "payment tx not found or reverted on our RPC" };
    // ADR-007 D2: deliver only at the shared confirmation depth, on a still-canonical block (same RPC)
    const depth = chainTiming(q.paymentChainId, { local: isLoopbackUrl(q.paymentChainId === rt.hsk.chainId ? rt.hsk.rpcUrl : rt.paymentRpcs.get(q.paymentChainId) ?? "") }).confirmations;
    if (depth > 1) {
      const [head, canon] = await Promise.all([pub.getBlockNumber(), pub.getBlock({ blockNumber: rc.blockNumber })]);
      if (head - rc.blockNumber + 1n < BigInt(depth)) return { ok: false, reason: `payment tx has ${head - rc.blockNumber + 1n}/${depth} confirmations` };
      if (canon.hash !== rc.blockHash) return { ok: false, reason: "payment tx block reorged" };
    }
    const logs = parseEventLogs({ abi: MOCK_USDC_ABI, logs: rc.logs.filter((l) => isAddressEqual(l.address, q.token)) }) as unknown as { eventName: string; args: Record<string, unknown> }[];
    const transfers = logs.filter((l) => l.eventName === "Transfer" && isAddressEqual(l.args.to as Address, account.address));
    if (transfers.length !== 1) return { ok: false, reason: `expected one Transfer to our wallet, found ${transfers.length}` };
    const t = transfers[0]!.args;
    const value = BigInt(t.value as bigint);
    if (value * 10_000n < BigInt(q.priceUsdMicros) * BigInt(minPaidBps)) return { ok: false, reason: `paid ${value} < quoted ${q.priceUsdMicros}` };
    if (!logs.some((l) => l.eventName === "AuthorizationUsed" && isAddressEqual(l.args.authorizer as Address, t.from as Address) && (!expectNonce || String(l.args.nonce).toLowerCase() === expectNonce.toLowerCase()))) {
      return { ok: false, reason: expectNonce ? "the payment tx does not use this reservation's authorization" : "no AuthorizationUsed in the payment tx" };
    }
    return { ok: true, paymentTx, payer: getAddress(t.from as Address), value };
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = req.url ?? "/";
    const path = url.split("?")[0]!;
    if (req.method === "GET" && path === "/.well-known/agent-registration.json") return sendJson(res, 200, reg(), { "access-control-allow-origin": "*" });
    if (req.method === "GET" && path === "/health") return sendJson(res, 200, { status: "ok", agentId: f.agentId, settlement: f.settlement });
    // P1-4 (ADR-020 D6): A2A v0.3.0 — the Agent Card + JSON-RPC message/send mapped onto the SAME paid route (self-call)
    if (req.method === "GET" && path === "/.well-known/agent-card.json") {
      return sendJson(res, 200, agentCard({ file: f, baseUrl, agentId: f.agentId!, identityRegistry: rt.hsk.identityRegistry, hskChainId: rt.hsk.chainId, merchantName: rt.hsp.merchantName, paymentNetwork: `eip155:${f.settlement === "hsp" ? f.paymentChainId : rt.hsk.chainId}` }), { "access-control-allow-origin": "*" });
    }
    if (req.method === "POST" && path === "/a2a") {
      let rpc: RpcRequest;
      try {
        rpc = JSON.parse((await readBody(req, 128 * 1024)).toString("utf8")) as RpcRequest;
      } catch {
        return sendJson(res, 200, rpcError(null, -32700, "parse error"));
      }
      const rr = routeRequest(f, rpc);
      if (!rr.ok) return sendJson(res, 200, rpcError(rpc?.id, rr.code, rr.message));
      const inner = await fetch(`${selfUrl}${rr.path}`, { method: "POST", headers: { "content-type": "application/json", ...(rr.payment ? { "x-chainpe-payment": rr.payment } : {}) }, body: rr.body });
      const raw = Buffer.from(await inner.arrayBuffer()); // ADR-019 b-4: the EXACT bytes the seller hashed and signed
      const text = raw.toString("utf8");
      let json: Record<string, unknown> | undefined;
      if (inner.status !== 200) {
        try {
          json = JSON.parse(text) as Record<string, unknown>;
        } catch {
          json = { error: `http_${inner.status}` };
        }
      }
      const delivery = inner.status === 200 ? (JSON.parse(Buffer.from(inner.headers.get("x-chainpe-delivery") ?? "", "base64").toString("utf8") || "{}") as { deliveryHash?: string; sellerSig?: string }) : undefined;
      const task = taskFromHttp({ status: inner.status, ...(json ? { json } : {}), bodyText: text, bodyBytes: raw, contentType: inner.headers.get("content-type") ?? "", ...(delivery ? { delivery } : {}), contextId: rr.contextId, ...(json?.checkoutHash ? { checkoutHash: String(json.checkoutHash) } : {}) });
      return sendJson(res, 200, { jsonrpc: "2.0", id: typeof rpc.id === "string" || typeof rpc.id === "number" ? rpc.id : null, result: task });
    }
    const route = matchRoute(f, req.method ?? "GET", path);
    if (!route) return sendJson(res, 404, { error: "not_found" });
    const body = await readBody(req, 1024 * 1024);
    const header = req.headers["x-chainpe-payment"];
    const agentHeaders = { "x-chainpe-agent-id": f.agentId!, "x-chainpe-agent-wallet": account.address };
    if (!header) return sendJson(res, 402, await quote(req.method ?? "POST", url, body, route.priceUsd, route.label), agentHeaders);

    let claim: { checkoutHash?: string; flowId?: string; paymentRequestId?: string };
    try {
      claim = JSON.parse(Buffer.from(String(header), "base64").toString("utf8"));
    } catch {
      return sendJson(res, 400, { error: "bad_payment_header" });
    }
    const q = claim.paymentRequestId ? quotes.get(claim.paymentRequestId) : undefined;
    if (!q || q.checkoutHash.toLowerCase() !== String(claim.checkoutHash).toLowerCase() || (q.flowId && q.flowId !== claim.flowId)) return sendJson(res, 404, { error: "unknown_checkout" });
    if (q.requestHash !== computeRequestHash(req.method ?? "POST", url, body)) return sendJson(res, 400, { error: "request_mismatch", detail: "the retry must repeat the quoted request exactly" });
    if (served.has(q.checkoutId)) return sendJson(res, 409, { error: "already_served" });
    if (inProgress.has(q.checkoutId)) return sendJson(res, 409, { error: "in_progress" });
    inProgress.add(q.checkoutId);
    try {
      const deadline = Date.now() + (rt.retryWaitMs ?? 0);
      let v = await verifyPaid(q);
      while (!v.ok && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, rt.pollMs ?? 1000));
        v = await verifyPaid(q);
      }
      if (!v.ok) {
        if (Date.now() / 1000 > q.expiresAt) return sendJson(res, 410, { error: "expired", detail: "quote expired unpaid; send a new request (never re-ordered automatically)" });
        log.info("not delivering", { checkoutId: q.checkoutId, reason: v.reason });
        return sendJson(res, 402, { error: "not_paid", detail: v.reason });
      }
      if (servedTxs.has(v.paymentTx.toLowerCase())) return sendJson(res, 409, { error: "payment_already_used", detail: "this payment tx already unlocked another delivery" });
      const headers: Record<string, string> = {};
      for (const [k, val] of Object.entries(req.headers)) if (!HOP.has(k.toLowerCase()) && typeof val === "string") headers[k] = val;
      const up = await fetch(new URL(url, f.upstream), { method: req.method ?? "POST", headers, ...(body.length && req.method !== "GET" ? { body } : {}) });
      const out = Buffer.from(await up.arrayBuffer());
      if (!up.ok) return sendJson(res, 502, { error: "upstream_failed", status: up.status }); // not served → buyer may retry
      const dHash = computeDeliveryHash(out);
      const sellerSig = await account.signTypedData({ domain: rDomain, types: { Delivery: CHAINPE_TYPES.Delivery }, primaryType: "Delivery", message: { checkoutHash: q.checkoutHash, deliveryHash: dHash } });
      servedFile.append({ paymentRequestId: q.checkoutId, checkoutHash: q.checkoutHash, deliveryHash: dHash, at: new Date().toISOString(), paymentTx: v.paymentTx });
      served.add(q.checkoutId);
      servedTxs.add(v.paymentTx.toLowerCase());
      log.info("delivered", { checkoutId: q.checkoutId, paymentTx: v.paymentTx, deliveryHash: dHash });
      res.writeHead(200, {
        ...agentHeaders,
        "content-type": up.headers.get("content-type") ?? "application/octet-stream",
        "x-chainpe-delivery": Buffer.from(JSON.stringify({ deliveryHash: dHash, sellerSig })).toString("base64"),
      });
      res.end(out);
    } finally {
      inProgress.delete(q.checkoutId);
    }
  }

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      if (e instanceof HspUnavailableError) {
        // HSP's backend is down (transient, not a block): say so plainly; the buyer may retry later. No auto-retry
        // of create_order here (not idempotent).
        log.warn("hsp unavailable", { error: e.message, tool: e.tool, status: e.status });
        if (!res.headersSent) res.setHeader("retry-after", "30");
        sendJson(res, 503, { error: "hsp_unavailable", detail: e.message });
        return;
      }
      log.error("seller error", { error: (e as Error).message });
      sendJson(res, 500, { error: "internal", detail: (e as Error).message });
    });
  });
  await new Promise<void>((r) => server.listen(f.port, f.host, r));
  const url = `http://${f.host}:${(server.address() as AddressInfo).port}`;
  selfUrl = url;
  log.info("seller listening", { url, agentId: f.agentId, agentWallet: account.address, settlement: f.settlement, upstream: f.upstream });
  return {
    url,
    agentWallet: account.address,
    close: async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}
