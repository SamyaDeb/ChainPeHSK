/**
 * Phase 5, browser path for the Accountability Card and the per-mandate statement (audit export). It calls the SAME
 * ledger collectors as `ledger:cron` (collectCard / collectMandateExport → buildCard / auditExport) with the snapshot
 * generation's as-of block and generation id, so the downloaded bytes equal the cron's published file (ADR-014 D2).
 * Everything is read from public RPCs; the snapshot only supplies the HSP status summaries ("from our records") and the
 * co-signer approval records, both downgrade-only inputs.
 */
import { createPublicClient, http, type Hex, type PublicClient } from "viem";
import { auditExport, collectCard, collectMandateExport, summarizeHsp, type AccountabilityCard, type AuditExport, type CosignApproval, type HskIndex, type LedgerNetwork, type PaymentRow, type VerifyResult } from "@chainpe/ledger";
import type { SnapshotData } from "./data";
import { verifyRow } from "./data";

export const hskClient = (net: LedgerNetwork): PublicClient => createPublicClient({ transport: http(net.hsk.rpcs[0]!, { timeout: 15_000, retryCount: 1 }) }) as PublicClient;

function ctxOf(net: LedgerNetwork, ix: HskIndex, snap: SnapshotData, verified?: Map<string, VerifyResult>) {
  const hsp = summarizeHsp([]);
  for (const s of snap.hsp ?? []) hsp.set(s.paymentRequestId, s);
  const verify = async (r: PaymentRow) => {
    const k = r.receiptHash?.toLowerCase();
    if (!k) return undefined;
    const have = verified?.get(k);
    if (have) return have;
    const v = await verifyRow(net, r);
    verified?.set(k, v);
    return v;
  };
  // ADR-015 a-M2: the snapshot's "who sent the payment tx" — downgrade-only (only a KNOWN mock relayer is ever used)
  const paymentTxFrom = new Map((snap.payments ?? []).filter((r) => typeof r.paymentTxHash === "string" && typeof r.paymentTxFrom === "string" && /^0x[0-9a-fA-F]{40}$/.test(r.paymentTxFrom)).map((r) => [r.paymentTxHash.toLowerCase(), r.paymentTxFrom!]));
  return { client: hskClient(net), net, ix, hsp, verify, paymentTxFrom };
}

export async function cardFor(net: LedgerNetwork, ix: HskIndex, snap: SnapshotData, receiptHash: Hex, verified?: Map<string, VerifyResult>): Promise<{ card: AccountabilityCard; row: PaymentRow; verify?: VerifyResult }> {
  const mpc = net.payers.find((p) => p.mode === "mpc");
  return collectCard({ ...ctxOf(net, ix, snap, verified), approvals: (snap.approvals ?? []) as CosignApproval[], ...(mpc ? { cosigner: mpc.address } : {}), ...(net.cosignerScope ? { cosignerScope: net.cosignerScope } : {}) }, receiptHash);
}

/** The statement as of the snapshot generation (default) or as of the current head (`latest: true`). */
export async function statementFor(net: LedgerNetwork, ix: HskIndex, snap: SnapshotData, mandateId: Hex, o: { latest?: boolean; verified?: Map<string, VerifyResult> } = {}): Promise<AuditExport & { asOfSource: "snapshot generation" | "latest block"; published?: { csv: string; json: string } }> {
  const c = ctxOf(net, ix, snap, o.verified);
  const heads = snap.latest?.headBlocks ?? {};
  const useSnap = !o.latest && heads[String(net.hsk.chainId)] !== undefined;
  const hskBlock = useSnap ? BigInt(heads[String(net.hsk.chainId)]!) : await c.client.getBlockNumber();
  const paymentBlocks = useSnap ? Object.fromEntries(Object.entries(heads).filter(([k]) => k !== String(net.hsk.chainId))) : {};
  const inp = await collectMandateExport(c, { mandateId, asOf: { hskBlock, paymentBlocks }, ...(useSnap && snap.latest ? { generationId: snap.latest.generationId } : {}) });
  const e = auditExport(inp);
  const pub = useSnap ? snap.latest?.exports?.[mandateId.toLowerCase()] : undefined;
  return { ...e, asOfSource: useSnap ? "snapshot generation" : "latest block", ...(pub ? { published: { csv: pub.csv.sha256, json: pub.json.sha256 } } : {}) };
}

/** Hands the viewer a file (no server): a Blob URL on a temporary <a download>. */
export function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
