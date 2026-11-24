/**
 * Shared chain collectors for the Accountability Card and the audit export (ADR-014 D2). The browser (apps/web) and the
 * cron (ledger:cron) call THESE functions with the same inputs (index, HSP summaries, as-of block from the snapshot
 * generation), then the pure `buildCard` / `auditExport` — so both produce identical bytes. Browser-safe (viem only).
 * Every read for the export is pinned to `asOf.hskBlock`; a node that cannot serve that block's state makes the export
 * fail loudly ("cannot reproduce at block N") — never different bytes.
 */
import { decodeFunctionData, getAddress, keccak256, stringToBytes, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { hashClosedMandate, IDENTITY_REGISTRY_ABI, MANDATE_REGISTRY_ABI, mandateDomain, RECEIPT_REGISTRY_ABI } from "@chainpe/core";
import { approvalTypeOf, buildCard, type AccountabilityCard, type CosignApproval } from "./card.js";
import type { AuditExportInput, ExportMandate, ExportRow } from "./export.js";
import { applyVerification, buildRows } from "./rows.js";
import type { HskIndex } from "./chain-index.js";
import type { HspSummary, LedgerNetwork, PaymentRow } from "./types.js";
import type { VerifyResult } from "./verify.js";
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- decoded struct fields (shape checked per use)
type Loose = Record<string, any>;
type Client = Pick<PublicClient, "readContract" | "getTransaction" | "getBlock"> & Partial<Pick<PublicClient, "getChainId">>;

/** reserve() calldata facts: the approval signature passed and the ClosedMandate's EIP-712 digest. */
export async function reserveCallFacts(client: Client, net: LedgerNetwork, reserveTx: Hex, o: { strict?: boolean } = {}): Promise<{ approvalSig: Hex; closedMandate: Hex } | undefined> {
  try {
    const tx = await client.getTransaction({ hash: reserveTx });
    // ADR-015 c-L2: the RPC must answer for THIS tx and the MandateRegistry (a lying RPC could hand back other calldata)
    if (tx.hash.toLowerCase() !== reserveTx.toLowerCase() || !tx.to || getAddress(tx.to) !== getAddress(net.hsk.mandates)) throw new Error(`reserve tx ${reserveTx}: the RPC returned another transaction`);
    const call = decodeFunctionData({ abi: MANDATE_REGISTRY_ABI as unknown as Abi, data: tx.input });
    if (call.functionName !== "reserve") return undefined;
    const a = call.args as readonly unknown[];
    const c = a[1] as Loose;
    const closedMandate = hashClosedMandate(mandateDomain(net.hsk.chainId, net.hsk.mandates), { mandateId: c.mandateId, checkoutHash: c.checkoutHash, payeeAgentId: BigInt(c.payeeAgentId), maxAmount: BigInt(c.maxAmount), expiresAt: BigInt(c.expiresAt), nonce: c.nonce });
    return { approvalSig: (a[8] as Hex) ?? "0x", closedMandate };
  } catch (e) {
    if (o.strict) throw e; // the export must fail loudly, never change its bytes silently (ADR-015 a-M1)
    return undefined;
  }
}

/** ERC-8004 registration file, UNTRUSTED (DATA-FORMATS §8): only data: URIs are read here; text fields are length-capped
 *  and stripped of control / bidi characters; only https: endpoints survive. Rendered as text only. */
export interface RegistrationView { name?: string; description?: string; image?: string; services: { name: string; endpoint?: string; version?: string }[]; settlement?: string; priceUsd?: string; active?: boolean; registrations: { agentId: string; agentRegistry: string }[] }
export const cleanText = (v: unknown, max: number): string | undefined => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩‎‏]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) || undefined : undefined);
const https = (u: unknown): string | undefined => {
  if (typeof u !== "string") return undefined;
  try {
    const x = new URL(u);
    return x.protocol === "https:" ? x.toString() : undefined;
  } catch {
    return undefined;
  }
};
export function parseRegistrationFile(uri: string): RegistrationView | undefined {
  const m = /^data:application\/json(;base64)?,(.*)$/s.exec(uri);
  if (!m) return undefined;
  let j: Loose;
  try {
    const text = m[1] ? new TextDecoder().decode(Uint8Array.from(atob(m[2]!), (c) => c.charCodeAt(0))) : decodeURIComponent(m[2]!);
    j = JSON.parse(text) as Loose;
  } catch {
    return undefined;
  }
  if (!j || typeof j !== "object") return undefined;
  const services = Array.isArray(j.services) ? (j.services as Loose[]).slice(0, 10).map((s) => ({ name: cleanText(s?.name, 40) ?? "?", ...(https(s?.endpoint) ? { endpoint: https(s?.endpoint)! } : {}), ...(cleanText(s?.version, 20) ? { version: cleanText(s?.version, 20)! } : {}) })) : [];
  const cp = (j["io.chainpe"] ?? {}) as Loose;
  const regs = Array.isArray(j.registrations) ? (j.registrations as Loose[]).slice(0, 5).map((r) => ({ agentId: cleanText(String(r?.agentId ?? ""), 20) ?? "", agentRegistry: cleanText(r?.agentRegistry, 120) ?? "" })) : [];
  return {
    ...(cleanText(j.name, 80) ? { name: cleanText(j.name, 80)! } : {}), ...(cleanText(j.description, 280) ? { description: cleanText(j.description, 280)! } : {}), ...(https(j.image) ? { image: https(j.image)! } : {}),
    services, ...(cp.settlement === "hsp" || cp.settlement === "direct-hsk" ? { settlement: cp.settlement as string } : {}), // allowlist: never a seller-chosen badge ...(cleanText(cp.priceUsd, 20) ? { priceUsd: cleanText(cp.priceUsd, 20)! } : {}),
    ...(typeof j.active === "boolean" ? { active: j.active } : {}), registrations: regs,
  };
}

/** A published dispute reason (DATA-FORMATS §5): shown ONLY when keccak256(reasonJson) equals the on-chain reasonHash and
 *  its receiptHash matches (ADR-014 D3). The note is an unverified claim by the buyer, rendered as text. */
export function checkedReason(p: { reasonJson?: string; reasonHash?: string; receiptHash: string }): { ok: true; code: string; note: string } | { ok: false; why: string } {
  if (!p.reasonHash) return { ok: false, why: "no dispute" };
  if (!p.reasonJson) return { ok: false, why: `reason not published · reasonHash ${p.reasonHash}` };
  if (keccak256(stringToBytes(p.reasonJson)).toLowerCase() !== p.reasonHash.toLowerCase()) return { ok: false, why: `published reason does not match the on-chain reasonHash ${p.reasonHash}` };
  try {
    const j = JSON.parse(p.reasonJson) as Loose;
    if (String(j.receiptHash ?? "").toLowerCase() !== p.receiptHash.toLowerCase()) return { ok: false, why: "published reason names another receipt" };
    const code = ["not_delivered", "wrong_content", "late", "other"].includes(j.code) ? (j.code as string) : "other";
    return { ok: true, code, note: cleanText(j.note, 280) ?? "" };
  } catch {
    return { ok: false, why: "published reason is not JSON" };
  }
}

export interface CollectCtx {
  client: Client;
  net: LedgerNetwork;
  ix: HskIndex;
  hsp: Map<string, HspSummary>;
  /** this session's verification for a row (undefined = not verified) */
  verify: (row: PaymentRow) => Promise<VerifyResult | undefined>;
  /** ADR-015 a-M2: who sent each payment tx (lowercased hash → sender), when known — a mock relayer ⇒ "HSP mock" even if
   *  the verification never reached step 4. Downgrade-only input (the cron passes its own reads; the browser the snapshot's). */
  paymentTxFrom?: Map<string, Address>;
}

async function assertChain(c: Client, net: LedgerNetwork): Promise<void> {
  if (!c.getChainId) return;
  const id = await c.getChainId();
  if (id !== net.hsk.chainId) throw new Error(`the HSK RPC answers for chain ${id}, not ${net.hsk.chainId}`);
}

/** Rows of a mandate as seen at `hskBlock`: reserved + anchored at or before it, Settled and anchored in state at it. */
export async function collectMandateExport(c: CollectCtx, p: { mandateId: Hex; asOf: { hskBlock: bigint; paymentBlocks: Record<string, string> }; generationId?: string }): Promise<AuditExportInput> {
  const { client, net, ix } = c;
  const block = p.asOf.hskBlock;
  const mk = p.mandateId.toLowerCase();
  const rec = ix.mandates.get(mk);
  if (!rec) throw new Error(`mandate ${p.mandateId} not found in the index`);
  const read = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      throw new Error(`cannot reproduce the export at HSK block ${block}: ${(e as Error).message.split("\n")[0]}`);
    }
  };
  await read(() => assertChain(client, net));
  const mm = await read(() => client.readContract({ address: net.hsk.mandates, abi: MANDATE_REGISTRY_ABI, functionName: "getMandate", args: [p.mandateId], blockNumber: block })) as unknown as Loose;
  const hskBlockTime = (await read(() => client.getBlock({ blockNumber: block }))).timestamp;
  const mandate: ExportMandate = {
    mandateId: rec.mandateId, principal: rec.principal, agentKey: rec.agentKey, guardian: rec.guardian, payer: rec.payer, paymentChainId: rec.paymentChainId, token: rec.token, registerTx: rec.registerTx,
    revoked: Boolean(mm.revoked), budget: BigInt(mm.budget), spent: BigInt(mm.spent), reserved: BigInt(mm.reserved), ...(rec.terms ? { terms: rec.terms } : {}),
  };
  const anchorsByRes = new Map([...ix.anchors.values()].map((a) => [a.reservationKey.toLowerCase(), a]));
  const rows: ExportRow[] = [];
  let unanchoredCount = 0;
  let unanchoredAmount = 0n;
  for (const r of ix.reservations.values()) {
    if (r.mandateId.toLowerCase() !== mk || r.status !== "Settled" || r.reserveBlock > block) continue;
    const a = [...ix.anchors.values()].find((x) => x.reservationKey.toLowerCase() === r.reservationKey.toLowerCase());
    if (a && a.anchorBlock <= block) continue;
    const st = (await read(() => client.readContract({ address: net.hsk.mandates, abi: MANDATE_REGISTRY_ABI, functionName: "getReservation", args: [r.reservationKey], blockNumber: block }))) as unknown as Loose;
    if (Number(st.status) === 2) {
      unanchoredCount++;
      unanchoredAmount += BigInt(st.amount);
    }
  }
  for (const row0 of buildRows(net, ix, c.hsp, c.paymentTxFrom ? { paymentTxFrom: c.paymentTxFrom } : {}).filter((r) => r.mandateId.toLowerCase() === mk)) {
    const a = anchorsByRes.get(row0.reservationKey.toLowerCase());
    const res = ix.reservations.get(row0.reservationKey.toLowerCase());
    if (!a || !res || a.anchorBlock > block || res.reserveBlock > block) continue;
    const got = (await read(() => client.readContract({ address: net.hsk.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [a.receiptHash], blockNumber: block }))) as unknown as readonly [Loose, boolean, boolean, bigint];
    const [receipt, acknowledged, disputed] = got;
    const v = await c.verify(row0).catch(() => undefined);
    const row = v ? applyVerification(net, row0, v) : row0;
    const call = await read(() => reserveCallFacts(client, net, res.reserveTx, { strict: true }));
    const uri = (await read(() => client.readContract({ address: net.hsk.identity, abi: IDENTITY_REGISTRY_ABI, functionName: "tokenURI", args: [res.payeeAgentId], blockNumber: block }))) as string;
    const name = parseRegistrationFile(uri)?.name;
    rows.push({
      issuedAt: BigInt(receipt.issuedAt), rail: row.rail, sellerAgentId: row.sellerAgentId, ...(name ? { sellerName: name } : {}), amount: BigInt(receipt.amount), paymentChainId: row.paymentChainId, paymentTx: row.paymentTxHash,
      ...(row.rail === "hsp" ? { hsp: { ...(row.hsp?.paymentRequestId ? { paymentRequestId: row.hsp.paymentRequestId } : {}), ...(row.hsp?.flowId ? { flowId: row.hsp.flowId } : {}), ...(row.hsp?.status ? { status: row.hsp.status } : {}), ...(row.hsp?.mode ? { mode: row.hsp.mode } : {}) } } : {}),
      reserveTx: res.reserveTx, ...(res.settleTx ? { settleTx: res.settleTx } : {}), anchorTx: a.anchorTx, receiptHash: a.receiptHash, deliveryHash: receipt.deliveryHash as string,
      acknowledged, disputed, approvalType: approvalTypeOf({ amount: res.amount, ...(rec.terms ? { approvalThreshold: rec.terms.approvalThreshold } : {}), ...(call ? { approvalSig: call.approvalSig } : {}) }),
      verified: row.verified === true, label: row.label,
    });
  }
  return { network: net.name, networkLabel: net.label, mandate, rows, ...(unanchoredCount ? { unanchored: { count: unanchoredCount, amount: unanchoredAmount } } : {}), asOf: { hskChainId: net.hsk.chainId, hskBlock: block, hskBlockTime, paymentBlocks: p.asOf.paymentBlocks }, ...(p.generationId ? { generationId: p.generationId } : {}) };
}

/** The Card for one anchored receipt (reads at latest; the verification is this session's). */
export async function collectCard(c: CollectCtx & { approvals?: CosignApproval[]; cosigner?: Address; cosignerScope?: string }, receiptHash: Hex): Promise<{ card: AccountabilityCard; row: PaymentRow; verify?: VerifyResult }> {
  const { client, net, ix } = c;
  const a = ix.anchors.get(receiptHash.toLowerCase());
  if (!a) throw new Error(`receipt ${receiptHash} is not in the index`);
  const res = ix.reservations.get(a.reservationKey.toLowerCase());
  const m = ix.mandates.get(a.mandateId.toLowerCase());
  if (!res || !m) throw new Error(`receipt ${receiptHash}: reservation or mandate missing from the index`);
  const row0 = buildRows(net, ix, c.hsp, c.paymentTxFrom ? { paymentTxFrom: c.paymentTxFrom } : {}).find((r) => r.reservationKey.toLowerCase() === res.reservationKey.toLowerCase());
  if (!row0) throw new Error(`receipt ${receiptHash} is not one of our payments`);
  const v = await c.verify(row0).catch(() => undefined);
  const row = v ? applyVerification(net, row0, v) : row0;
  await assertChain(client, net);
  const [receipt, ackNow, disputedNow] = (await client.readContract({ address: net.hsk.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [receiptHash] })) as unknown as readonly [Loose, boolean, boolean, bigint];
  const call = await reserveCallFacts(client, net, res.reserveTx);
  const payerEntry = net.payers.find((p) => getAddress(p.address) === getAddress(m.payer));
  const payerMode = payerEntry?.mode ?? "unknown";
  const card = buildCard({
    network: net.name, row, mandate: m, reservation: res, anchor: a, receipt: { deliveryHash: receipt.deliveryHash as Hex, issuedAt: BigInt(receipt.issuedAt), acknowledged: ackNow, disputed: disputedNow }, ...(v ? { verify: v } : {}), ...(call ? { reserveCall: call } : {}),
    config: { guardians: net.guardians, payerMode, ...(payerEntry?.label ? { payerLabel: String(payerEntry.label).slice(0, 60) } : {}), ...(c.cosigner ? { cosigner: c.cosigner } : {}), ...(c.cosignerScope ? { cosignerScope: c.cosignerScope } : {}) }, ...(c.approvals ? { approvals: c.approvals } : {}),
  });
  return { card, row, ...(v ? { verify: v } : {}) };
}

