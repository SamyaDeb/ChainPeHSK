/**
 * Receipt verification — the exact 5 steps of DEMO-AND-SUBMISSION §4 (Phase 4 §3.2). Pure and injectable: the same code
 * runs in the node cron and in the browser; RPC access comes from `RpcPool`s over PUBLIC RPCs, each check pinned to one RPC
 * and one block (ADR-011 D2). Adapted from the ARB indexer's verify.ts pattern (REUSE-MAP): reason codes per step.
 *   1. recompute the EIP-712 receipt digest from the displayed receipt fields  (a tampered row fails HERE — attack A4)
 *   2. read the ReceiptRegistry anchor; every field must equal the displayed receipt
 *   3. read the MandateRegistry reservation: Settled, fields equal; the mandate's payer / payment chain equal; rail rules
 *   4. read the payment tx receipt from a PUBLIC RPC: success, Transfer(payer → payTo, amount) by the mandate's token, and
 *      AuthorizationUsed(payer, the reservation's authNonce). Rail 1 (direct): the payment chain IS the HSK chain.
 *   5. the seller's Delivery signature (from the anchor tx's calldata) recovers to the ERC-8004 agentWallet of the payee
 *      agentId; an unacknowledged receipt (no signature) is reported "n/a", not as a pass.
 * Reports WHICH step fails; later steps are "skipped".
 */
import { decodeFunctionData, getAddress, parseEventLogs, recoverAddress, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { hashDelivery, hashReceipt, IDENTITY_REGISTRY_ABI, MANDATE_REGISTRY_ABI, MOCK_USDC_ABI, RECEIPT_REGISTRY_ABI, receiptDomain, ZERO_HASH, type Receipt } from "@chainpe/core";
import { CheckFailure, type RpcPool } from "./rpc.js";
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- decoded event / struct fields (shape checked per use)
type Loose = Record<string, any>;

export type StepStatus = "pass" | "fail" | "skip" | "n/a" | "error";
export interface StepResult {
  n: 1 | 2 | 3 | 4 | 5;
  name: string;
  status: StepStatus;
  detail: string;
  rpcHost?: string;
  block?: string;
}
export interface VerifyResult {
  ok: boolean;
  failedStep?: number;
  steps: StepResult[];
  /** facts learned along the way (labels: who sent the payment tx; anchored HSP fields; flags) */
  facts: { paymentTxFrom?: Address; otherPayerTransfers?: number; acknowledged?: boolean; disputed?: boolean; anchoredAt?: bigint; payeeAgentId?: bigint; hspStatus?: number; cartHash?: Hex; paymentHash?: Hex };
}

export interface VerifyContext {
  hskChainId: number;
  receiptRegistry: Address;
  mandateRegistry: Address;
  identityRegistry: Address;
  hsk: RpcPool;
  payment: (chainId: number) => RpcPool | undefined;
  /** ADR-012 V1: when set, step 3 requires the mandate's guardian ∈ guardians and its token ∈ tokens (else an attacker's
   *  self-guarded mandate around their own EIP-3009 token would pass all 5 steps) */
  expect?: { guardians: Address[]; tokens: Address[] };
}

/**
 * ADR-013 V3 (was ADR-012 V3, recorded): Transfer and AuthorizationUsed must be the SAME EIP-3009 call, not two
 * independent matches anywhere in the tx (a batch tx could carry the authorised nonce for one transfer and a second,
 * unrelated Transfer of the receipt's amount). EIP-3009 tokens (Circle FiatToken v2, our MockUSDC) emit
 * AuthorizationUsed(authorizer, nonce) immediately followed by the Transfer it authorises — so the matching Transfer must be
 * the NEXT log of the token after the AuthorizationUsed. Other Transfers from the payer in the same tx are counted (the
 * Card / export state them; reconciliation handles them, ADR-012 D2/D3). PURE (input: the token's parsed logs in order).
 */
export function matchAuthorizedTransfer(logs: { eventName: string; args: Loose }[], p: { payer: Address; payTo: Address; amount: bigint; nonce: Hex }): { transfer: boolean; used: boolean; bound: boolean; otherPayerTransfers: number } {
  const isT = (l: { eventName: string; args: Loose }) => l.eventName === "Transfer" && getAddress(l.args.from) === getAddress(p.payer) && getAddress(l.args.to) === getAddress(p.payTo) && BigInt(l.args.value) === p.amount;
  const usedAt = logs.findIndex((l) => l.eventName === "AuthorizationUsed" && getAddress(l.args.authorizer) === getAddress(p.payer) && String(l.args.nonce).toLowerCase() === p.nonce.toLowerCase());
  const next = usedAt >= 0 ? logs[usedAt + 1] : undefined;
  const bound = !!next && isT(next);
  const payerTransfers = logs.filter((l) => l.eventName === "Transfer" && getAddress(l.args.from) === getAddress(p.payer)).length;
  return { transfer: logs.some(isT), used: usedAt >= 0, bound, otherPayerTransfers: Math.max(0, payerTransfers - (bound ? 1 : 0)) };
}

export const STEP_NAMES = [
  "receipt digest (EIP-712, recomputed)",
  "ReceiptRegistry anchor",
  "MandateRegistry reservation (Settled, fields equal)",
  "payment tx on a public RPC (Transfer + AuthorizationUsed)",
  "seller Delivery signature vs ERC-8004 agentWallet",
] as const;

const RECEIPT_KEYS: (keyof Receipt)[] = ["rail", "reservationKey", "mandateId", "checkoutHash", "paymentRequestIdHash", "flowIdHash", "cartHash", "paymentHash", "paymentChainId", "paymentTxHash", "payer", "payTo", "amount", "deliveryHash", "hspStatus", "issuedAt"];
const norm = (v: unknown) => (typeof v === "string" ? v.toLowerCase() : typeof v === "bigint" ? v.toString() : String(v));
const fail = (m: string): never => {
  throw new CheckFailure(m);
};

/** Normalises a receipt from JSON (strings) or chain (bigints) into the typed struct. */
export function toReceipt(x: Record<string, unknown>): Receipt {
  const b = (k: string) => BigInt(String(x[k]));
  return {
    rail: Number(x.rail), reservationKey: x.reservationKey as Hex, mandateId: x.mandateId as Hex, checkoutHash: x.checkoutHash as Hex, paymentRequestIdHash: x.paymentRequestIdHash as Hex,
    flowIdHash: x.flowIdHash as Hex, cartHash: x.cartHash as Hex, paymentHash: x.paymentHash as Hex, paymentChainId: b("paymentChainId"), paymentTxHash: x.paymentTxHash as Hex,
    payer: getAddress(String(x.payer)), payTo: getAddress(String(x.payTo)), amount: b("amount"), deliveryHash: x.deliveryHash as Hex, hspStatus: Number(x.hspStatus), issuedAt: b("issuedAt"),
  } as Receipt;
}

export async function verifyReceipt(ctx: VerifyContext, input: { receiptHash: Hex; receipt: Receipt; anchorTx?: Hex }): Promise<VerifyResult> {
  const steps: StepResult[] = [];
  const facts: VerifyResult["facts"] = {};
  const r = input.receipt;
  let failed: number | undefined;
  const run = async (n: 1 | 2 | 3 | 4 | 5, fn: () => Promise<{ detail: string; status?: StepStatus; rpcHost?: string; block?: bigint }>) => {
    if (failed !== undefined) return void steps.push({ n, name: STEP_NAMES[n - 1]!, status: "skip", detail: `skipped — step ${failed} failed` });
    try {
      const o = await fn();
      steps.push({ n, name: STEP_NAMES[n - 1]!, status: o.status ?? "pass", detail: o.detail, ...(o.rpcHost ? { rpcHost: o.rpcHost } : {}), ...(o.block !== undefined ? { block: o.block.toString() } : {}) });
    } catch (e) {
      failed = n;
      const isCheck = e instanceof CheckFailure;
      steps.push({ n, name: STEP_NAMES[n - 1]!, status: isCheck ? "fail" : "error", detail: isCheck ? e.message : `UNVERIFIED — ${(e as Error).message.split("\n")[0]}` });
    }
  };

  // 1 — digest
  await run(1, async () => {
    const d = hashReceipt(receiptDomain(ctx.hskChainId, ctx.receiptRegistry), r);
    if (d.toLowerCase() !== input.receiptHash.toLowerCase()) fail(`recomputed digest ${d} ≠ receiptHash ${input.receiptHash} — the displayed receipt was altered`);
    return { detail: `digest ${d} = receiptHash` };
  });

  let reservation: { payeeAgentId: bigint; authNonce: Hex } | undefined;
  let token: Address | undefined;

  // 2 — anchor
  await run(2, async () => {
    const o = await ctx.hsk.pinned(async ({ client, block }) => {
      let got: readonly [Record<string, unknown>, boolean, boolean, bigint];
      try {
        got = (await client.readContract({ address: ctx.receiptRegistry, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [input.receiptHash], blockNumber: block })) as unknown as typeof got;
      } catch (e) {
        if (/NoReceipt|revert/i.test((e as Error).message)) fail(`no receipt anchored under ${input.receiptHash}`);
        throw e;
      }
      const [onchain, ack, disputed, anchoredAt] = got;
      const diff = RECEIPT_KEYS.filter((k) => norm(onchain[k]) !== norm(r[k]));
      if (diff.length) fail(`anchored receipt differs in: ${diff.join(", ")}`);
      Object.assign(facts, { acknowledged: ack, disputed, anchoredAt, hspStatus: Number(r.hspStatus), cartHash: r.cartHash, paymentHash: r.paymentHash });
      return { ack, disputed };
    });
    return { detail: `anchored · acknowledged ${o.ack} · disputed ${o.disputed}`, rpcHost: o.rpcHost, block: o.block };
  });

  // 3 — reservation + mandate + rail rules
  await run(3, async () => {
    const o = await ctx.hsk.pinned(async ({ client, block }) => {
      const res = (await client.readContract({ address: ctx.mandateRegistry, abi: MANDATE_REGISTRY_ABI, functionName: "getReservation", args: [r.reservationKey], blockNumber: block })) as unknown as Loose;
      if (Number(res.status) !== 2) fail(`reservation ${r.reservationKey} status ${["None", "Reserved", "Settled", "Released"][Number(res.status)] ?? res.status}, expected Settled`);
      const want: [string, unknown, unknown][] = [["mandateId", res.mandateId, r.mandateId], ["checkoutHash", res.checkoutHash, r.checkoutHash], ["payTo", res.payTo, r.payTo], ["amount", res.amount, r.amount], ["cartHash", res.cartHash, r.cartHash], ["paymentTxHash", res.paymentTxHash, r.paymentTxHash]];
      const bad = want.filter(([, a, b]) => norm(a) !== norm(b)).map(([k]) => k);
      if (bad.length) fail(`reservation differs from the receipt in: ${bad.join(", ")}`);
      const m = (await client.readContract({ address: ctx.mandateRegistry, abi: MANDATE_REGISTRY_ABI, functionName: "getMandate", args: [r.mandateId], blockNumber: block })) as unknown as Loose;
      if (getAddress(m.payer) !== getAddress(r.payer)) fail(`mandate payer ${m.payer} ≠ receipt payer ${r.payer}`);
      if (BigInt(m.paymentChainId) !== BigInt(r.paymentChainId)) fail(`mandate payment chain ${m.paymentChainId} ≠ receipt ${r.paymentChainId}`);
      if (Number(r.rail) === 1) {
        if (r.flowIdHash !== ZERO_HASH || r.paymentHash !== ZERO_HASH || r.cartHash !== ZERO_HASH || Number(r.hspStatus) !== 0) fail("rail 1 (direct) must have zero HSP fields and hspStatus 0");
        if (BigInt(r.paymentChainId) !== BigInt(ctx.hskChainId)) fail(`rail 1 payment chain ${r.paymentChainId} is not the HSK chain ${ctx.hskChainId}`);
      } else if (Number(r.rail) === 0) {
        if (Number(r.hspStatus) !== 6 && Number(r.hspStatus) !== 7) fail(`rail 0 hspStatus ${r.hspStatus} is not payment-safe/finalized`);
      } else fail(`unknown rail ${r.rail}`);
      if (ctx.expect) {
        if (!ctx.expect.guardians.some((g) => getAddress(g) === getAddress(m.guardian))) fail(`mandate guardian ${m.guardian} is not one of ours`);
        if (!ctx.expect.tokens.some((t) => getAddress(t) === getAddress(m.token))) fail(`mandate token ${m.token} is not a configured payment token`);
      }
      reservation = { payeeAgentId: BigInt(res.payeeAgentId), authNonce: res.authNonce };
      token = getAddress(m.token);
      facts.payeeAgentId = reservation.payeeAgentId;
      return {};
    });
    return { detail: `Settled · payee agent #${reservation!.payeeAgentId} · fields equal · rail ${r.rail} rules ok`, rpcHost: o.rpcHost, block: o.block };
  });

  // 4 — payment tx on a public RPC
  await run(4, async () => {
    const chainId = Number(r.paymentChainId);
    const pool = Number(r.rail) === 1 ? ctx.hsk : ctx.payment(chainId);
    if (!pool) fail(`no public RPC configured for payment chain ${chainId}`);
    const o = await pool!.pinned(async ({ client }) => {
      const rc = await (client as PublicClient).getTransactionReceipt({ hash: r.paymentTxHash }).catch((e: Error) => {
        if (/not found|could not be found/i.test(e.message)) fail(`payment tx ${r.paymentTxHash} not found on chain ${chainId}`);
        throw e;
      });
      if (rc.status !== "success") fail(`payment tx ${r.paymentTxHash} reverted`);
      const logs = parseEventLogs({ abi: MOCK_USDC_ABI as unknown as Abi, logs: rc.logs.filter((l) => getAddress(l.address) === token) }) as unknown as { eventName: string; args: Loose }[];
      const m = matchAuthorizedTransfer(logs, { payer: r.payer, payTo: r.payTo, amount: BigInt(r.amount), nonce: reservation!.authNonce });
      if (!m.transfer) fail(`no Transfer(${r.payer} → ${r.payTo}, ${r.amount}) by token ${token} in ${r.paymentTxHash}`);
      if (!m.used) fail(`no AuthorizationUsed(${r.payer}, reserved nonce ${reservation!.authNonce}) in ${r.paymentTxHash}`);
      if (!m.bound) fail(`the Transfer(${r.payer} → ${r.payTo}, ${r.amount}) in ${r.paymentTxHash} is not the one authorised by the reserved nonce (ADR-013 V3)`);
      facts.otherPayerTransfers = m.otherPayerTransfers;
      const tx = await (client as PublicClient).getTransaction({ hash: r.paymentTxHash });
      facts.paymentTxFrom = getAddress(tx.from);
      return { block: rc.blockNumber };
    });
    return { detail: `Transfer + AuthorizationUsed in block ${o.block} (chain ${chainId}${pool!.single ? ", single public RPC" : ""})`, rpcHost: o.rpcHost, block: o.block };
  });

  // 5 — delivery signature
  await run(5, async () => {
    if (!input.anchorTx) fail("anchor tx unknown — cannot read the delivery signature");
    const o = await ctx.hsk.pinned(async ({ client, block }) => {
      const rc = await (client as PublicClient).getTransactionReceipt({ hash: input.anchorTx! });
      const anchored = parseEventLogs({ abi: RECEIPT_REGISTRY_ABI as unknown as Abi, logs: rc.logs.filter((l) => getAddress(l.address) === getAddress(ctx.receiptRegistry)), eventName: "ReceiptAnchored" } as never) as unknown as { args: { receiptHash: Hex } }[];
      if (!anchored.some((l) => l.args.receiptHash.toLowerCase() === input.receiptHash.toLowerCase())) fail(`tx ${input.anchorTx} did not anchor ${input.receiptHash}`);
      const tx = await (client as PublicClient).getTransaction({ hash: input.anchorTx! });
      const call = decodeFunctionData({ abi: RECEIPT_REGISTRY_ABI as unknown as Abi, data: tx.input });
      if (call.functionName !== "anchor") fail("anchor tx does not call anchor()");
      const sellerSig = (call.args as readonly unknown[])[1] as Hex;
      if (!sellerSig || sellerSig === "0x") return { na: true as const };
      const digest = hashDelivery(receiptDomain(ctx.hskChainId, ctx.receiptRegistry), { checkoutHash: r.checkoutHash, deliveryHash: r.deliveryHash });
      const signer = await recoverAddress({ hash: digest, signature: sellerSig });
      const wallet = getAddress((await client.readContract({ address: ctx.identityRegistry, abi: IDENTITY_REGISTRY_ABI, functionName: "getAgentWallet", args: [reservation!.payeeAgentId], blockNumber: block })) as Address);
      // ADR-012 V2: the contract checked signer == payTo at anchor time; a later agentWallet rotation must not fail an honest receipt
      if (getAddress(signer) !== wallet && getAddress(signer) !== getAddress(r.payTo)) fail(`delivery signed by ${signer}, but agent #${reservation!.payeeAgentId}'s agentWallet is ${wallet} (payTo ${r.payTo})`);
      return { na: false as const, signer, rotated: getAddress(signer) !== wallet };
    });
    if (o.na) return { status: "n/a", detail: "unacknowledged receipt — the seller signed no delivery (shown, not counted as acknowledged)", rpcHost: o.rpcHost, block: o.block };
    return { detail: o.rotated ? `signed by ${o.signer} = the receipt's payTo (agent #${reservation!.payeeAgentId} has rotated its agentWallet since)` : `signed by agentWallet ${o.signer} of agent #${reservation!.payeeAgentId}`, rpcHost: o.rpcHost, block: o.block };
  });

  return { ok: failed === undefined, ...(failed !== undefined ? { failedStep: failed } : {}), steps, facts };
}

/** True when a result is UNVERIFIED only because an RPC call errored (429, timeout, …): some step is "error", none "fail". */
export const isTransientVerify = (v: VerifyResult): boolean => !v.ok && v.steps.some((s) => s.status === "error") && !v.steps.some((s) => s.status === "fail");

/**
 * `verifyReceipt` for node-side runners on PUBLIC RPCs (attacks, cron, verify-export, e2e). `RpcPool` deliberately never
 * retries (the browser shows "UNVERIFIED" honestly), but a throttled public RPC (testnet has ONE HSK RPC; mainnet.hsk.xyz
 * answered 429 to ~32 % of a burst, ADR-017 / ADR-021 F16) must not turn a genuine receipt into a failed run. Re-runs ONLY
 * the transient case, with exponential back-off; a "fail" is returned at once and never retried.
 */
export async function verifyReceiptRetrying(
  ctx: VerifyContext,
  input: { receiptHash: Hex; receipt: Receipt; anchorTx?: Hex },
  o: { retries?: number; baseMs?: number; onRetry?: (attempt: number, v: VerifyResult) => void } = {},
): Promise<VerifyResult> {
  const retries = o.retries ?? 4;
  let v = await verifyReceipt(ctx, input);
  for (let i = 0; i < retries && isTransientVerify(v); i++) {
    o.onRetry?.(i + 1, v);
    await new Promise((r) => setTimeout(r, (o.baseMs ?? 2_000) * 2 ** i));
    v = await verifyReceipt(ctx, input);
  }
  return v;
}

/**
 * ADR-012 R1: the payment-chain check behind "payment-backed" reputation — the receipt's payment tx succeeded and carries
 * Transfer(payer → payTo, amount) by the mandate's token AND AuthorizationUsed(payer, the reservation's authNonce).
 * (Step 4 of verifyReceipt, as a standalone predicate.)
 */
export function paymentVerifier(p: { hskChainId: number; mandateRegistry: Address; hsk: RpcPool; payment: (chainId: number) => RpcPool | undefined }) {
  return async (r: { paymentChainId: bigint; paymentTxHash: Hex; payer: Address; payTo: Address; amount: bigint; reservationKey: Hex; token: Address }): Promise<boolean> => {
    const res = await p.hsk.pinned(async ({ client, block }) => ({ v: (await client.readContract({ address: p.mandateRegistry, abi: MANDATE_REGISTRY_ABI, functionName: "getReservation", args: [r.reservationKey], blockNumber: block })) as unknown as Loose }));
    const pool = Number(r.paymentChainId) === p.hskChainId ? p.hsk : p.payment(Number(r.paymentChainId));
    if (!pool) return false;
    const o = await pool.pinned(async ({ client }) => {
      const rc = await (client as PublicClient).getTransactionReceipt({ hash: r.paymentTxHash });
      if (rc.status !== "success") return { ok: false };
      const logs = parseEventLogs({ abi: MOCK_USDC_ABI as unknown as Abi, logs: rc.logs.filter((l) => getAddress(l.address) === getAddress(r.token)) }) as unknown as { eventName: string; args: Loose }[];
      return { ok: matchAuthorizedTransfer(logs, { payer: r.payer, payTo: r.payTo, amount: BigInt(r.amount), nonce: String(res.v.authNonce) as Hex }).bound };
    });
    return o.ok;
  };
}
