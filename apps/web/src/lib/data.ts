/**
 * /proof data: the snapshot files are ONLY acceleration (accepted if hash + generation match, else ignored); the browser
 * re-indexes HSK from public RPCs and re-verifies each row itself (5 steps). Nothing here can promote a label.
 */
import { createPublicClient, http, type Hex, type PublicClient } from "viem";
import {
  acceptSnapshotFile, applyVerification, buildRows, emptyHskIndex, indexHsk, RpcPool, summarizeHsp, toReceipt, verifyReceipt,
  type AccountabilityCard, type CosignApproval, type AttackEvidence, type Counters, type Finding, type HskIndex, type HspSummary, type LatestPointer, type LedgerNetwork, type PaymentRow, type RefusalTimelineItem, type VerifyResult,
} from "@chainpe/ledger";
import { RECEIPT_REGISTRY_ABI } from "@chainpe/core";
import { NETWORK } from "./net";
import { reportRpc } from "./status";

export interface SnapshotData {
  latest?: LatestPointer;
  payments?: PaymentRow[];
  findings?: Finding[];
  refusals?: RefusalTimelineItem[];
  reputation?: Record<string, Record<string, unknown>>;
  counters?: Counters;
  attacks?: AttackEvidence[];
  hsp?: HspSummary[];
  /** Phase 5 */
  cards?: Record<string, AccountabilityCard>;
  approvals?: CosignApproval[];
  disputes?: { receiptHash: string; reasonHash: string; reasonJson: string; disputeTx: string }[];
  /** Phase 6: the open-registry log (public-safe) */
  registry?: { agentId?: string; agentWallet: string; status: "unbound" | "bound" | "refused"; name?: string; registerTx?: string; bindTx?: string; selfTest?: boolean }[];
  notes: string[];
}

export async function loadSnapshot(): Promise<SnapshotData> {
  const notes: string[] = [];
  const base = `./data/${NETWORK}/`;
  let latest: LatestPointer;
  try {
    const r = await fetch(`${base}latest.json`, { cache: "no-store" });
    if (!r.ok) return { notes: ["no snapshot published — everything below is read from chain"] };
    latest = (await r.json()) as LatestPointer;
  } catch {
    return { notes: ["snapshot unreachable — everything below is read from chain"] };
  }
  // ADR-015 c-M1: the pointer's fields reach the statement header — reject a malformed (tampered) pointer outright
  const blocksOk = latest && typeof latest.headBlocks === "object" && latest.headBlocks !== null && Object.entries(latest.headBlocks).every(([k, v]) => /^[0-9]{1,20}$/.test(k) && /^[0-9]{1,20}$/.test(String(v)));
  if (!latest || typeof latest.generationId !== "string" || !/^[0-9]{8,14}-[0-9a-f]{4,12}$/.test(latest.generationId) || !blocksOk) return { notes: ["snapshot pointer malformed — ignored, everything below is read from chain"] };
  const out: SnapshotData = { latest, notes };
  for (const kind of ["payments", "findings", "refusals", "reputation", "counters", "attacks", "hsp", "cards", "approvals", "disputes", "registry"] as const) {
    const f = latest.files[kind];
    if (!f) continue;
    try {
      const text = await (await fetch(`${base}${f.file}`)).text();
      const a = acceptSnapshotFile<never>(latest, kind, text);
      if (a.ok) (out as unknown as Record<string, unknown>)[kind] = shapeOk(kind, a.data) ? a.data : (notes.push(`${kind}: unexpected shape — ignored`), undefined);
      else notes.push(a.reason);
    } catch {
      notes.push(`${kind}: unreachable — ignored`);
    }
  }
  return out;
}

export const hskPool = (net: LedgerNetwork) => new RpcPool(net.hsk.chainId, net.hsk.rpcs);
export const payPools = (net: LedgerNetwork) => new Map(net.paymentChains.map((c) => [c.chainId, new RpcPool(c.chainId, c.rpcs)]));

/** Re-index HSK from public RPCs (events only; the first RPC that answers). */
export async function indexFromChain(net: LedgerNetwork, prev?: HskIndex): Promise<{ ix: HskIndex; rpc: string }> {
  let last: unknown;
  for (const url of net.hsk.rpcs) {
    try {
      const c = createPublicClient({ transport: http(url, { timeout: 8000, retryCount: 0 }) }) as PublicClient;
      const ix = await indexHsk(c, { mandates: net.hsk.mandates, receipts: net.hsk.receipts, index: prev ?? emptyHskIndex(BigInt(net.hsk.fromBlock)) });
      reportRpc({ state: "ok", host: new URL(url).host });
      return { ix, rpc: new URL(url).host };
    } catch (e) {
      last = e;
    }
  }
  reportRpc({ state: "down" });
  throw new Error(`HSK ${net.hsk.chainId}: no public RPC reachable (${(last as Error)?.message?.split("\n")[0] ?? "?"})`);
}

export function rowsFrom(net: LedgerNetwork, ix: HskIndex, snap: SnapshotData, verified: Map<string, VerifyResult>): PaymentRow[] {
  const hsp = summarizeHsp([]); // the browser has no HSP store of its own: the snapshot's summaries are a DOWNGRADE-only input
  for (const s of snap.hsp ?? []) hsp.set(s.paymentRequestId, s);
  const rows = buildRows(net, ix, hsp);
  return rows.map((r) => {
    const v = r.receiptHash ? verified.get(r.receiptHash.toLowerCase()) : undefined;
    return v ? applyVerification(net, r, v) : r;
  });
}

/** The 5 steps in the browser. `tamper` exists for attack A4's demo (alters the DISPLAYED receipt, never the chain). */
export async function verifyRow(net: LedgerNetwork, row: PaymentRow, o: { tamper?: boolean } = {}): Promise<VerifyResult> {
  if (!row.receiptHash || !row.anchorTx) throw new Error("this payment has no anchored receipt yet");
  const pool = hskPool(net);
  // the displayed receipt: read once from the anchor (a snapshot could also supply it — the digest step checks it either way)
  const got = await pool.pinned(async ({ client, block }) => ({ r: (await client.readContract({ address: net.hsk.receipts, abi: RECEIPT_REGISTRY_ABI, functionName: "getReceipt", args: [row.receiptHash as Hex], blockNumber: block })) as unknown as readonly [Record<string, unknown>] }));
  let receipt = toReceipt(got.r[0]);
  if (o.tamper) receipt = { ...receipt, amount: receipt.amount + 1n };
  const pays = payPools(net);
  return verifyReceipt(
    {
      hskChainId: net.hsk.chainId, receiptRegistry: net.hsk.receipts, mandateRegistry: net.hsk.mandates, identityRegistry: net.hsk.identity, hsk: pool, payment: (id) => pays.get(id),
      expect: { guardians: net.guardians, tokens: [...net.paymentChains.map((c) => c.token), ...(net.hsk.directToken ? [net.hsk.directToken] : [])] }, // ADR-012 V1
    },
    { receiptHash: row.receiptHash, receipt, anchorTx: row.anchorTx },
  );
}

/** ADR-015 c-L3: minimal shape checks for the snapshot kinds the new pages index into (a bad file is ignored, not rendered). */
function shapeOk(kind: string, d: unknown): boolean {
  const str = (x: unknown) => typeof x === "string";
  switch (kind) {
    case "disputes": return Array.isArray(d) && d.every((x) => x && str(x.receiptHash) && str(x.reasonHash) && str(x.reasonJson) && str(x.disputeTx));
    case "approvals": return Array.isArray(d) && d.every((x) => x && str(x.from) && str(x.nonce) && (x.reservationKey === null || str(x.reservationKey)) && typeof x.rulesPassed === "number");
    case "cards": return !!d && typeof d === "object" && !Array.isArray(d) && Object.values(d as object).every((c) => c && str((c as { receiptHash?: unknown }).receiptHash));
    case "reputation": return !!d && typeof d === "object" && !Array.isArray(d) && Object.values(d as object).every((r) => r && typeof r === "object" && ["raw", "backed", "disputes"].every((k) => (r as Record<string, unknown>)[k] === undefined || typeof (r as Record<string, unknown>)[k] === "number"));
    case "payments": case "findings": case "attacks": case "hsp": return Array.isArray(d);
    case "registry": return Array.isArray(d) && d.every((x) => x && str(x.agentWallet) && /^0x[0-9a-fA-F]{40}$/.test(x.agentWallet) && ["unbound", "bound", "refused"].includes(x.status) && (x.agentId === undefined || /^\d{1,20}$/.test(String(x.agentId))));
    default: return true;
  }
}
