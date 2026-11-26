/**
 * Phase 5 e2e — disputes v1 end to end (PAYMENT-LIFECYCLE 17b, DATA-FORMATS §5 / §9, SECURITY T22):
 *   1. a happy HSP-rail purchase (HSP MOCK)          2. positive feedback by the agent key
 *   3. T22 griefing refused by the contract: a stranger's signature (BadDisputeSignature), an unknown receipt (NoReceipt),
 *      [local only] after the window (DisputeWindowClosed, via evm_snapshot + time travel + evm_revert)
 *   4. the dispute: agent key signs Dispute{receiptHash, reasonHash}; [local only] sent at EXACTLY anchoredAt + 24 h
 *      (the window is inclusive); the exact reason bytes are stored next to the buyer's records
 *   5. a second dispute refused (AlreadyDisputed); the SDK refuses it before sending
 *   6. the backed score drops by exactly the §9 amount; the Guardian record reaches DISPUTED; the ledger row, the
 *      Accountability Card and the audit export row all say disputed (export disputed=true)
 *
 *   npm run e2e:dispute                         isolated local stack (part of e2e:all)
 *   npm run e2e:dispute -- --network testnet    the running testnet stack (or the rehearsal stack with CHAINPE_REHEARSAL=1)
 * Everything is HSP MOCK; on testnet the purchase settles a real EIP-3009 transfer on Base Sepolia (labelled HSP mock).
 */
import { join } from "node:path";
import { createPublicClient, getAddress, http, keccak256, stringToBytes, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CHAINPE_TYPES, MANDATE_REGISTRY_ABI, RECEIPT_REGISTRY_ABI, receiptDomain } from "@chainpe/core";
import { buildDisputeReason, offlinePlanner, planCheapestEligible, saveDisputeReason, type BuyerSdk, type SellerCandidate } from "@chainpe/buyer";
import {
  auditExport, parseExportCsv, collectCard, collectMandateExport, emptyHskIndex, indexHsk, paymentBackedScore, reputationInputs, RpcPool, summarizeHsp, toReceipt, verifyReceiptRetrying,
  type LedgerNetwork, type PaymentRow,
} from "@chainpe/ledger";

const testnet = process.argv.includes("--network") && process.argv[process.argv.indexOf("--network") + 1] === "testnet";
const title = `PHASE 5 E2E — DISPUTE (${testnet ? "testnet profile" : "isolated local stack"}, HSP MOCK)`;

interface Io {
  buyer: BuyerSdk;
  hsk: PublicClient;
  net: LedgerNetwork;
  hskRpc: string;
  agentKey: Hex;
  strangerKey: Hex;
  disputeDir: string;
  local: boolean;
  /** register a mandate for the HSP seller(s) and return it */
  mandate(sellerIds: bigint[]): Promise<Hex>;
  hspSellers(): { agentId: string; url?: string }[];
  guardianState(checkoutHash: string): Promise<Record<string, unknown>>;
  waitState(checkoutHash: string, states: string[]): Promise<Record<string, unknown>>;
  evidence?(chainId: number, tx: string, what: string): void;
  step(n: string, d: string): void;
  check(c: unknown, m: string): asserts c;
}

const hskChainOf = (rpc: string) => ({ id: 133, name: "hsk", nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } }) as const;

async function flow(io: Io): Promise<void> {
  const { buyer, hsk, net, step } = io;
  const check: (c: unknown, m: string) => asserts c = io.check;
  const short = (h?: string) => (h ? `${h.slice(0, 10)}…${h.slice(-4)}` : "—");
  const sellerIds = io.hspSellers().map((s) => BigInt(s.agentId));
  const mandateId = await io.mandate(sellerIds);
  step("0 mandate registered", `mandateId ${short(mandateId)}`);

  // 1 — happy purchase
  const { sellers } = await buyer.discover();
  const plan = planCheapestEligible(sellers.filter((s) => sellerIds.includes(s.agentId)), { minReputation: 0, settlements: ["hsp"] });
  const chosen0 = await offlinePlanner.choose("dispute e2e", plan);
  check(chosen0, "an eligible HSP seller");
  const url = io.hspSellers().find((s) => s.agentId === chosen0.agentId.toString())?.url;
  const chosen: SellerCandidate = url ? { ...chosen0, baseUrl: url, endpoint: url } : chosen0;
  const route = chosen.routes[0]!;
  const body = route.path === "/brief" ? JSON.stringify({ markets: ["KRW-BTC"] }) : route.path === "/screen" ? JSON.stringify({ addresses: ["0x098B716B8Aaf21512996dC57EB0615e2383E2f96"] }) : JSON.stringify({ text: "hello" });
  const res = await buyer.hire({ seller: chosen, mandateId, path: route.path, body, waitMs: 900_000 });
  check(res.status === "delivered" && res.receipt, `hire delivered (got ${res.status})`);
  const p = await io.waitState(res.checkoutHash, ["RECEIPTED"]);
  const receiptHash = res.receipt.receiptHash;
  step("1 purchase (HSP mock)", `receipt ${short(receiptHash)} amount ${String(p.amount)} raw · anchor ${short(res.receipt.anchorTx)}`);
  io.evidence?.(133, res.receipt.anchorTx, "ReceiptRegistry.anchor (dispute e2e purchase)");

  // 2 — positive feedback
  const fb = await buyer.feedback({ agentId: chosen.agentId, receiptHash, value: 100, paymentRequestId: String(p.paymentRequestId), tag2: chosen.tag ?? "chainpe", endpoint: chosen.endpoint });
  step("2 feedback 100 (agent key)", `tx ${short(fb.txHash)}`);
  io.evidence?.(133, fb.txHash, "ReputationRegistry.giveFeedback (dispute e2e)");
  const wallet = chosen.agentWallet;
  const reg = { identity: net.hsk.identity, reputation: net.hsk.reputation, receipts: net.hsk.receipts, mandates: net.hsk.mandates, fromBlock: BigInt(net.hsk.fromBlock), trustedGuardians: net.guardians, ...(net.principals?.length ? { trustedPrincipals: net.principals } : {}) };
  const inp0 = await reputationInputs(hsk, reg, chosen.agentId, wallet);
  const before = paymentBackedScore({ ...inp0, sellerWallets: [wallet] });
  step("  score before", `raw ${before.raw} · backed ${before.backed} · disputes ${before.disputes} · score ${before.score} (${before.label})`);

  // 3 — T22: the contract refuses griefing (simulated: no gas spent, nothing changes)
  const dom = receiptDomain(net.hsk.chainId, net.hsk.receipts);
  const { reason, reasonHash } = buildDisputeReason({ receiptHash, code: "wrong_content", note: "dispute e2e: the deliverable did not match the request <b>(test)</b>" });
  const sign = (key: Hex, rh: Hex) => privateKeyToAccount(key).signTypedData({ domain: dom, types: { Dispute: CHAINPE_TYPES.Dispute }, primaryType: "Dispute", message: { receiptHash: rh, reasonHash } });
  const simulate = async (rh: Hex, sig: Hex): Promise<string> => {
    try {
      await hsk.simulateContract({ address: net.hsk.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "dispute", args: [rh, reasonHash, sig], account: privateKeyToAccount(io.strangerKey).address });
      return "ok";
    } catch (e) {
      const m = (e as Error).message;
      return ["BadDisputeSignature", "NoReceipt", "AlreadyDisputed", "DisputeWindowClosed"].find((x) => m.includes(x)) ?? `reverted (${m.split("\n")[0]})`;
    }
  };
  check((await simulate(receiptHash, await sign(io.strangerKey, receiptHash))) === "BadDisputeSignature", "T22: a stranger's signature → BadDisputeSignature");
  const unknown = keccak256(stringToBytes("no such receipt")) as Hex;
  check((await simulate(unknown, await sign(io.agentKey, unknown))) === "NoReceipt", "T22: an unknown receipt → NoReceipt");
  const [, , , anchoredAt] = (await hsk.readContract({ address: net.hsk.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [receiptHash] })) as readonly [unknown, boolean, boolean, bigint];
  if (io.local) {
    const snap = (await hsk.request({ method: "evm_snapshot" as never, params: [] as never })) as string;
    await hsk.request({ method: "evm_setNextBlockTimestamp" as never, params: [Number(anchoredAt) + 86_401] as never });
    await hsk.request({ method: "evm_mine" as never, params: [] as never });
    const closed = await simulate(receiptHash, await sign(io.agentKey, receiptHash));
    await hsk.request({ method: "evm_revert" as never, params: [snap] as never });
    check(closed === "DisputeWindowClosed", `T22: anchoredAt + 24 h + 1 s → DisputeWindowClosed (got ${closed})`);
    // the window is inclusive: the real dispute lands at exactly anchoredAt + 24 h
    await hsk.request({ method: "evm_setNextBlockTimestamp" as never, params: [Number(anchoredAt) + 86_400] as never });
  }
  step("3 griefing refused (T22)", `stranger → BadDisputeSignature · unknown receipt → NoReceipt${io.local ? " · after 24 h → DisputeWindowClosed" : " (window edges: local run)"}`);

  // 4 — the dispute (agent key); the exact reason bytes next to the buyer's records
  const d = await buyer.dispute({ receiptHash, code: "wrong_content", note: "dispute e2e: the deliverable did not match the request <b>(test)</b>", ...(io.local ? { atWindowEdge: true } : {}) });
  check(d.reasonHash === reasonHash && d.reason === reason, "the SDK's reason bytes are the ones hashed on chain");
  const saved = saveDisputeReason(io.disputeDir, { receiptHash, reasonHash: d.reasonHash, reasonJson: d.reason, disputeTx: d.txHash });
  const [, , disputed, anchoredAt2] = (await hsk.readContract({ address: net.hsk.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [receiptHash] })) as readonly [unknown, boolean, boolean, bigint];
  check(disputed, "ReceiptRegistry says disputed");
  const drc = await hsk.getTransactionReceipt({ hash: d.txHash });
  const blk = await hsk.getBlock({ blockNumber: drc.blockNumber });
  if (io.local) check(blk.timestamp === anchoredAt2 + 86_400n, `dispute mined at exactly anchoredAt + 24 h (inclusive window): ${blk.timestamp - anchoredAt2} s`);
  step("4 dispute (agent key)", `tx ${short(d.txHash)} reasonHash ${short(d.reasonHash)} · ${blk.timestamp - anchoredAt2} s after anchoring · reason stored ${saved}`);
  io.evidence?.(133, d.txHash, "ReceiptRegistry.dispute (agent key)");

  // 5 — once per receipt
  check((await simulate(receiptHash, await sign(io.agentKey, receiptHash))) === "AlreadyDisputed", "a second dispute → AlreadyDisputed");
  const again = await buyer.dispute({ receiptHash, code: "other", note: "again" }).then(() => "sent", (e: Error) => e.message);
  check(/already disputed/.test(again), "the SDK refuses a second dispute before sending");
  step("5 second dispute refused", "AlreadyDisputed (contract) · SDK refuses before sending");

  // 6 — consequences
  const inp1 = await reputationInputs(hsk, reg, chosen.agentId, wallet);
  const after = paymentBackedScore({ ...inp1, sellerWallets: [wallet] });
  // expected per §9, computed here independently of the library: the disputed receipt's review (v = 100, weight w) leaves
  // Σw·v and Σw; the dispute adds v = 0 with the same w → Σw unchanged, Σw·v − 100·w
  const w = Math.min(Number(BigInt(String(p.amount))) / 1e6, 5);
  const s0 = sums(inp0);
  const exp = Math.round(((s0.wv - 100 * w) / s0.w) * 100) / 100;
  check(after.disputes === before.disputes + 1, `disputes ${before.disputes} → ${after.disputes}`);
  check(after.backed === before.backed - 1, `backed ${before.backed} → ${after.backed}`);
  check(before.score === Math.round((s0.wv / s0.w) * 100) / 100, `score before ${before.score} = Σw·v / Σw`);
  check(after.score === exp, `score ${before.score} → ${after.score} (expected exactly ${exp} by §9)`);
  step("6a score after (§9)", `backed ${before.backed} → ${after.backed} · disputes ${before.disputes} → ${after.disputes} · score ${before.score} → ${after.score}`);

  const g = await io.waitState(res.checkoutHash, ["DISPUTED"]);
  check(g.state === "DISPUTED" && g.disputeTx === d.txHash, "Guardian record DISPUTED with the dispute tx");
  step("6b Guardian", `state ${String(g.state)} · disputeTx ${short(String(g.disputeTx))}`);

  // ledger: row, Card, export — computed from chain exactly as /proof and ledger:cron do
  const ix = await indexHsk(hsk, { mandates: net.hsk.mandates, receipts: net.hsk.receipts, index: emptyHskIndex(BigInt(net.hsk.fromBlock)), confirmations: 1 });
  const pools = new Map(net.paymentChains.map((c) => [c.chainId, new RpcPool(c.chainId, c.rpcs)]));
  const vctx = { hskChainId: net.hsk.chainId, receiptRegistry: net.hsk.receipts, mandateRegistry: net.hsk.mandates, identityRegistry: net.hsk.identity, hsk: new RpcPool(net.hsk.chainId, net.hsk.rpcs), payment: (id: number) => pools.get(id), expect: { guardians: net.guardians, tokens: [...net.paymentChains.map((c) => c.token), ...(net.hsk.directToken ? [net.hsk.directToken] : [])] } };
  const verify = async (r: PaymentRow) => {
    if (!r.receiptHash || !r.anchorTx) return undefined;
    const [raw] = (await hsk.readContract({ address: net.hsk.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [r.receiptHash] })) as unknown as readonly [Record<string, unknown>];
    return verifyReceiptRetrying(vctx, { receiptHash: r.receiptHash, receipt: toReceipt(raw), anchorTx: r.anchorTx });
  };
  const ctx = { client: hsk, net, ix, hsp: summarizeHsp([]), verify };
  const { card, row } = await collectCard(ctx, receiptHash);
  check(row.disputed === true, "ledger row: disputed");
  check(card.delivered.disputed && card.delivered.disputeTx?.toLowerCase() === d.txHash.toLowerCase() && card.delivered.reasonHash === d.reasonHash, "Card: delivered.disputed + dispute tx + reasonHash");
  check(card.liability.includes("disputed this receipt") && card.verified, "Card liability names the dispute; the 5 steps pass (a dispute does not break verification)");
  check(/HSP mock/.test(card.paid.hsp?.label ?? "HSP mock") || card.label.includes("rehearsal"), "Card keeps the honest mock label");
  const head = await hsk.getBlockNumber();
  const ex = auditExport(await collectMandateExport(ctx, { mandateId, asOf: { hskBlock: head, paymentBlocks: {} } }));
  const exRow = parseExportCsv(ex.csv).find((r) => r.receiptHash === receiptHash.toLowerCase());
  check(exRow?.disputed === "true" && /HSP mock/.test(exRow.hspStatus ?? ""), "export row: disputed=true, hspStatus labelled HSP mock");
  const m = (await hsk.readContract({ address: net.hsk.mandates, abi: MANDATE_REGISTRY_ABI, functionName: "remaining", args: [mandateId], blockNumber: head })) as bigint;
  check(ex.header.remainingRaw === m.toString(), `export remaining ${String(ex.header.remaining)} = MandateRegistry.remaining at block ${head}`);
  step("6c ledger", `row disputed ✓ · Card disputed + liability ✓ · export ${ex.fileBase}.csv row disputed=true ✓ · remaining ${String(ex.header.remaining)} = contract ✓`);
}

/** Σw·v and Σw of the §9 score, recomputed from the raw inputs (one review per receipt, by its mandate's agent key). */
function sums(i: { feedback: { receiptHash?: Hex; value: number; clientAddress: Address }[]; receipts: { receiptHash: Hex; amount: bigint; disputed: boolean; mandateAgentKey: Address }[] }): { wv: number; w: number } {
  const byHash = new Map(i.receipts.map((r) => [r.receiptHash.toLowerCase(), r]));
  let wv = 0;
  let w = 0;
  const seen = new Set<string>();
  for (const f of i.feedback) {
    const r = f.receiptHash ? byHash.get(f.receiptHash.toLowerCase()) : undefined;
    if (!r || seen.has(r.receiptHash.toLowerCase()) || getAddress(f.clientAddress) !== getAddress(r.mandateAgentKey)) continue;
    seen.add(r.receiptHash.toLowerCase());
    if (r.disputed) continue;
    const x = Math.min(Number(r.amount) / 1e6, 5);
    wv += x * Math.max(0, Math.min(100, f.value));
    w += x;
  }
  for (const r of i.receipts) if (r.disputed) w += Math.min(Number(r.amount) / 1e6, 5);
  return { wv, w };
}

if (testnet) {
  const t = await import("./lib/testnet.js");
  const { paths } = await import("../scripts/lib/stack.js");
  const { buildLedgerNetwork } = await import("../scripts/lib/ledger-net.js");
  const { rehearsal, roleKey, BASE_SEPOLIA } = await import("../scripts/lib/profile.js");
  await t.main(title, async () => {
    const c = await t.setup(["hspE2e"]);
    const net = buildLedgerNetwork();
    await flow({
      buyer: c.buyer, hsk: c.hsk, net, hskRpc: net.hsk.rpcs[0]!, agentKey: roleKey(c.env, "AGENT_KEY"), strangerKey: roleKey(c.env, "PAYER_PRIVATE_KEY"), disputeDir: join(paths().shared, "disputes"), local: false,
      mandate: async (ids) => (await t.registerMandate(c, { payer: getAddress(c.stack.mpcPayer), paymentChainId: BigInt(BASE_SEPOLIA), token: getAddress(c.stack.paymentUsdc), allowedPayeeAgentIds: ids, budget: 2_000_000n, maxPerPayment: 1_000_000n, approvalThreshold: 1_000_000n })).mandateId,
      hspSellers: () => c.stack.sellers.filter((s) => s.settlement === "hsp").map((s) => ({ agentId: s.agentId, url: s.url })),
      guardianState: (h) => t.guardianPayment(c, h), waitState: (h, s) => t.waitPayment(c, h, s),
      evidence: (cid, tx, what) => t.evidence("e2e/dispute.ts", cid, tx, what, rehearsal() ? "HSP mock" : "HSP mock"),
      step: t.step, check: t.check,
    });
    console.log(`\nevidence → ${t.writeEvidenceMarkdown()}`);
    t.summary(title);
  });
} else {
  const h0 = await import("./lib/harness.js");
  await h0.main(title, async () => {
    console.log(`${title}\nLocal Hardhat chains, HSP mock (mock: true). Nothing public.\n`);
    const h = await h0.startHarness({ name: "e2e-dispute", portBase: 19500, sellers: ["hsp"] });
    try {
      const env = h.env;
      const net: LedgerNetwork = {
        schema: 1, name: "rehearsal", label: "local e2e chains", generatedAt: new Date().toISOString(),
        hsk: { chainId: env.hsk.chainId, rpcs: [env.hsk.rpcUrl], explorer: null, identity: env.hsk.contracts.IdentityRegistry!, reputation: env.hsk.contracts.ReputationRegistry!, mandates: env.hsk.contracts.MandateRegistry!, receipts: env.hsk.contracts.ReceiptRegistry!, fromBlock: "0" },
        paymentChains: [{ chainId: env.payment.chainId, name: "payment (local)", rpcs: [env.payment.rpcUrl], explorer: null, token: env.payment.usdc, maxRange: 5000 }],
        guardians: [env.accounts.guardianWriter], principals: [env.accounts.principal], payers: [{ address: env.mpc.address, mode: "mpc" }], mockRelayers: [env.accounts.mockRelayer], ourSellerAgentIds: env.sellers.map((s) => s.agentId),
      };
      const hsk = createPublicClient({ chain: hskChainOf(env.hsk.rpcUrl), transport: http(env.hsk.rpcUrl) }) as PublicClient;
      await flow({
        buyer: h.buyer, hsk, net, hskRpc: env.hsk.rpcUrl, agentKey: h0.keyOf(h0.ROLE.agent), strangerKey: h0.keyOf(h0.ROLE.localPayer), disputeDir: join(process.cwd(), ".data", "e2e-dispute", "buyer-disputes"), local: true,
        mandate: async (ids) => (await h0.registerMandate(env, { payer: env.mpc.address, paymentChainId: BigInt(h0.PAY_CHAIN_ID), token: env.payment.usdc, allowedPayeeAgentIds: ids, budget: 5_000_000n, maxPerPayment: 1_000_000n, approvalThreshold: 1_000_000n })).mandateId,
        hspSellers: () => env.sellers.filter((s) => s.settlement === "hsp").map((s) => ({ agentId: s.agentId })),
        guardianState: (cx) => h0.guardianGet(h, `/v1/payments/${cx}`), waitState: (cx, s) => h0.waitState(h, cx, s, 180_000),
        step: h0.step, check: h0.check,
      });
    } finally {
      await h.stop();
    }
    h0.summary(title);
  });
}
export type { Address };
