/**
 * G9: the landing page's numbers and LIVE_RECEIPT, computed from a network's PUBLISHED snapshot
 * (apps/web/public/data/<net>/latest.json → the counters / payments / network files it names). Pure: no I/O here.
 * Honesty labels (hard rules): HSP mock rows are never counted as HSP; the direct rail is "direct HSK rail (not HSP)";
 * the network (testnet / mainnet) is carried in the data and shown on the page.
 */
export type Counters = {
  hspPaymentsByNetwork: Record<string, number>;
  hspPayments: number;
  directHsk: number;
  attacksRefused: number;
  cosignerRefusals: number;
  violations: number;
  mockRehearsal: number;
  rows: number;
};

export type PaymentRow = {
  receiptHash: string;
  mandateId: string;
  rail: string;
  amount: string;
  paymentChainId: number;
  signerMode?: string;
  label?: string;
  countsAs?: string;
  verified?: boolean;
  hsp?: { mode?: string; lastAt?: string };
};

export type NetworkFile = { name: string; label: string; hsk: { chainId: number }; paymentChains: { chainId: number; name: string }[] };

export type LiveData = {
  _generated: string;
  network: string;
  networkLabel: string;
  hskChainId: number;
  generationId: string;
  generatedAt: string;
  snapshotDate: string;
  counts: {
    receipts: number;
    verified: number;
    allVerified: boolean;
    hspLive: number;
    hspLiveChains: string;
    hspMock: number;
    directHsk: number;
    attacksRefused: number;
    cosignerRefusals: number;
    violations: number;
  };
  labels: string[];
  liveReceipt: null | {
    receiptHash: string;
    short: string;
    rail: "hsp" | "direct-hsk";
    railLabel: string;
    title: string;
    tag: string;
    mandateShort: string;
    amount: string;
    unit: string;
    chainName: string;
    paidAt: string | null;
    signerMode: string;
  };
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const TEST_CHAINS = new Set([84532, 11155111, 133]);
const SHORT_CHAIN: Record<string, string> = { "Base Sepolia": "Base Sep", "Ethereum Sepolia": "Eth Sep" };

export const shortHex = (h: string): string => `${h.slice(0, 6)}…${h.slice(-4)}`;
export const dayLabel = (iso: string): string => { const d = new Date(iso); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`; };
const timeLabel = (iso: string): string => { const d = new Date(iso); return `${dayLabel(iso)}, ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`; };
const amount6 = (raw: string): string => (Number(BigInt(raw)) / 1e6).toFixed(2);

/**
 * The featured receipt: the earliest VERIFIED live-HSP row (countsAs "hsp-live", HSP mode live), MPC-signed rows first
 * (Prevention) before detection-only signers. If there is none, the first verified direct-HSK-rail row, labelled
 * "direct HSK rail (not HSP)". Never an HSP mock row.
 */
export function pickLiveReceipt(rows: PaymentRow[]): PaymentRow | null {
  const ok = rows.filter((r) => r.verified === true && /^0x[0-9a-f]{64}$/i.test(r.receiptHash));
  const live = ok.filter((r) => r.rail === "hsp" && r.countsAs === "hsp-live" && r.hsp?.mode === "live")
    .sort((a, b) => Number(b.signerMode === "mpc") - Number(a.signerMode === "mpc") || (a.hsp?.lastAt ?? "").localeCompare(b.hsp?.lastAt ?? ""));
  if (live.length) return live[0]!;
  return ok.find((r) => r.rail === "direct-hsk" && r.countsAs === "direct") ?? null;
}

export function landingData(args: { network: string; latest: { generationId: string; generatedAt: string; network: string; labels?: string[] }; counters: Counters; payments: PaymentRow[]; net: NetworkFile }): LiveData {
  const { network, latest, counters: c, payments, net } = args;
  if (latest.network !== network) throw new Error(`snapshot is for ${latest.network}, not ${network}`);
  if (net.name !== network) throw new Error(`network.json is for ${net.name}, not ${network}`);
  if (payments.length !== c.rows) throw new Error(`payments (${payments.length}) ≠ counters.rows (${c.rows}): stale snapshot`);
  // recount from the rows; the published counters must agree (HSP mock never counted as HSP)
  const hspLive = payments.filter((r) => r.countsAs === "hsp-live").length;
  const hspMock = payments.filter((r) => r.countsAs === "hsp-mock").length;
  const direct = payments.filter((r) => r.countsAs === "direct").length;
  if (hspLive !== c.hspPayments || direct !== c.directHsk || hspMock !== c.mockRehearsal)
    throw new Error(`counters disagree with the payment rows (hsp ${c.hspPayments}/${hspLive}, direct ${c.directHsk}/${direct}, mock ${c.mockRehearsal}/${hspMock})`);
  const verified = payments.filter((r) => r.verified === true).length;
  const chains = Object.entries(c.hspPaymentsByNetwork ?? {}).filter(([, n]) => n > 0).map(([k]) => SHORT_CHAIN[k] ?? k);
  const chainName = (id: number) => (id === net.hsk.chainId ? net.label : net.paymentChains.find((p) => p.chainId === id)?.name ?? `chain ${id}`);
  const pick = pickLiveReceipt(payments);
  return {
    _generated: `by \`npm run landing:refresh -- --network ${network}\` from apps/web/public/data/${network}/latest.json — do not edit by hand`,
    network,
    networkLabel: net.label,
    hskChainId: net.hsk.chainId,
    generationId: latest.generationId,
    generatedAt: latest.generatedAt,
    snapshotDate: dayLabel(latest.generatedAt),
    counts: {
      receipts: c.rows,
      verified,
      allVerified: verified === c.rows,
      hspLive: c.hspPayments,
      hspLiveChains: chains.length ? chains.join(" + ") : "none yet",
      hspMock,
      directHsk: c.directHsk,
      attacksRefused: c.attacksRefused,
      cosignerRefusals: c.cosignerRefusals,
      violations: c.violations,
    },
    labels: latest.labels ?? [],
    liveReceipt: pick && {
      receiptHash: pick.receiptHash,
      short: shortHex(pick.receiptHash),
      rail: pick.rail === "hsp" ? "hsp" : "direct-hsk",
      railLabel: pick.rail === "hsp" ? "HSP" : "direct HSK rail (not HSP)",
      title: pick.rail === "hsp" ? "HSP Payment" : "Direct HSK Payment",
      tag: pick.rail === "hsp" ? "HSP live" : "Not HSP",
      mandateShort: shortHex(pick.mandateId),
      amount: amount6(pick.amount),
      unit: TEST_CHAINS.has(pick.paymentChainId) ? "test-USDC" : "USDC",
      chainName: chainName(pick.paymentChainId),
      paidAt: pick.hsp?.lastAt ? timeLabel(pick.hsp.lastAt) : null,
      signerMode: pick.signerMode ?? "unknown",
    },
  };
}
