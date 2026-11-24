/** Phase 4 ledger units: reconcile classes, labels, HSP snapshot store (vs live schemas), reputation volume, snapshots, refusals. */
import { describe, expect, it } from "vitest";
import { readFileSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Address, Hex } from "viem";
import { idHash, RELEASE_UNSIGNED } from "@chainpe/core";
import {
  acceptSnapshotFile, applyRegistryLogs, buildRows, countersOf, csvCell, emptyHskIndex, labelOf, mergeRefusals, parseSnapshots, paymentBackedScore, reconcile,
  snapshotRecord, stripSecrets, summarizeHsp, watchedPayers, type LedgerNetwork, type ReservationRecord,
} from "../src/index.js";
import { HspSnapshotWriter, readSnapshotStore, writeSnapshotGeneration } from "../src/node.js";

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const payer = A(1);
const seller = A(2);
const relayer = A(9);
const res = (o: Partial<ReservationRecord>): ReservationRecord => ({
  reservationKey: H(100), checkoutHash: H(101), mandateId: H(102), payer, paymentChainId: 84532, authNonce: H(103), status: 2, validBefore: 1000n,
  paymentTxHash: H(1), cancelTxHash: H(0), amount: 500_000n, payTo: seller, reserveTx: H(200), settleTx: H(201), ...o,
});
const tr = (tx: number, value = 500_000n, o: Record<string, unknown> = {}) => ({ chainId: 84532, txHash: H(tx), token: A(77), from: payer, to: seller, value, seenAtMs: 1_000, ...o });

describe("reconcile — every class (Phase 4 §3.2, ADR-011 PENDING_SETTLE, ADR-004 #7)", () => {
  const base = { payers: [payer], now: 10n, hskChainId: 133, nowMs: 2_000 };
  it("OK and VIOLATION carry evidence tx links", () => {
    const f = reconcile({ ...base, reservations: [res({})], transfers: [tr(1), tr(2, 7n)] });
    expect(f.map((x) => x.kind)).toEqual(["OK", "VIOLATION"]);
    expect(f[0]!.evidence.map((e) => e.what)).toEqual(["payment transfer", "reserve", "settle"]);
    expect(f[1]!.evidence).toEqual([{ chainId: 84532, tx: H(2), what: "payment transfer" }]);
    expect(f[1]!.message).toMatch(/^Payment 0x0+2 has no reservation on HSK → VIOLATION/);
  });
  it("PENDING_SETTLE inside the grace window, INCONSISTENT after it (never a false red flash on an honest payment)", () => {
    const reserved = res({ status: 1, paymentTxHash: H(0), settleTx: undefined, authNonce: H(55) });
    const used = [{ chainId: 84532, payer, nonce: H(55), txHash: H(3) }];
    expect(reconcile({ ...base, reservations: [reserved], transfers: [tr(3)], usedAuthorizations: used }).map((x) => x.kind)).toEqual(["PENDING_SETTLE"]);
    const late = reconcile({ ...base, nowMs: 1_000 + 121_000, reservations: [reserved], transfers: [tr(3)], usedAuthorizations: used });
    expect(late.map((x) => x.kind)).toEqual(["INCONSISTENT"]);
    expect(late[0]!.message).toMatch(/still not settled after 121 s/);
    // a transfer to ANOTHER payee with the reserved nonce is not pending, it is inconsistent at once
    expect(reconcile({ ...base, reservations: [reserved], transfers: [tr(3, 500_000n, { to: A(66) })], usedAuthorizations: used }).map((x) => x.kind)).toEqual(["INCONSISTENT"]);
  });
  it("INCONSISTENT: settled amount ≠ transfer; payment for a RELEASED reservation (ADR-004 #7, reported once); RELEASE_UNSIGNED used; missing cancel", () => {
    expect(reconcile({ ...base, reservations: [res({ amount: 400_000n })], transfers: [tr(1)] })[0]!.kind).toBe("INCONSISTENT");
    const released = res({ status: 3, authNonce: H(56), paymentTxHash: H(0), cancelTxHash: H(77) });
    const f = reconcile({ ...base, reservations: [released], transfers: [tr(4)], usedAuthorizations: [{ chainId: 84532, payer, nonce: H(56), txHash: H(4) }] });
    expect(f.map((x) => x.kind)).toEqual(["INCONSISTENT"]);
    expect(f[0]!.message).toMatch(/RELEASED reservation .*ADR-004 #7/);
    const unsigned = reconcile({ ...base, reservations: [res({ status: 3, authNonce: H(57), cancelTxHash: RELEASE_UNSIGNED })], transfers: [], usedAuthorizations: [{ chainId: 84532, payer, nonce: H(57), txHash: H(5) }] });
    expect(unsigned[0]!.message).toMatch(/never-signed/);
    expect(reconcile({ ...base, reservations: [res({ status: 3, authNonce: H(58), cancelTxHash: H(88) })], transfers: [], canceledAuthorizations: [] })[0]!.message).toMatch(/no such cancelAuthorization/);
    // a transfer that consumed the nonce of a reservation SETTLED with another tx
    expect(reconcile({ ...base, reservations: [res({ authNonce: H(59) })], transfers: [tr(6)], usedAuthorizations: [{ chainId: 84532, payer, nonce: H(59), txHash: H(6) }] }).map((x) => x.kind)).toEqual(["INCONSISTENT"]);
  });
  it("STALE: Reserved past validBefore", () => {
    expect(reconcile({ ...base, now: 2000n, reservations: [res({ status: 1, settleTx: undefined })], transfers: [] }).map((x) => x.kind)).toEqual(["STALE"]);
  });
});

describe("labels (downgrade-only, ADR-011 D7)", () => {
  const live = { paymentRequestId: "cp-1", mode: "live" as const, status: "payment-safe", cartHash: "ab".repeat(32), paymentHash: "cd".repeat(32), lastAt: "", records: 3, lastResponseSha256: "" };
  const anchored = { hspStatus: 6, cartHash: `0x${"ab".repeat(32)}` as Hex, paymentHash: `0x${"cd".repeat(32)}` as Hex };
  const ok = { network: "testnet" as const, rail: "hsp" as const, hsp: live, paymentTxFrom: A(50), mockRelayers: [relayer], anchored, verified: true };
  it("live only with every condition; any missing one downgrades", () => {
    expect(labelOf(ok)).toMatchObject({ label: "HSP", countsAs: "hsp-live" });
    expect(labelOf({ ...ok, verified: false }).countsAs).toBe("none");
    expect(labelOf({ ...ok, anchored: { ...anchored, hspStatus: 0 } }).countsAs).toBe("none");
    expect(labelOf({ ...ok, anchored: { ...anchored, cartHash: H(1) } }).countsAs).toBe("none");
    expect(labelOf({ ...ok, hsp: { ...live, status: "payment-submitted" } }).countsAs).toBe("none");
    const { hsp: _h, ...noHsp } = ok;
    expect(labelOf(noHsp).label).toBe("HSP (unverified)");
  });
  it("a mock row can NEVER land in the live counter: mock snapshot, mock relayer (real testnet transfer!), or rehearsal", () => {
    expect(labelOf({ ...ok, hsp: { ...live, mode: "mock" } })).toMatchObject({ label: "HSP mock", countsAs: "hsp-mock" });
    expect(labelOf({ ...ok, paymentTxFrom: relayer })).toMatchObject({ label: "HSP mock", countsAs: "hsp-mock" });
    expect(labelOf({ ...ok, network: "rehearsal" }).countsAs).toBe("rehearsal");
    expect(labelOf({ ...ok, rail: "direct-hsk" })).toMatchObject({ label: "direct HSK rail (not HSP)", countsAs: "direct" });
    const rows = [
      { countsAs: "hsp-mock", verified: true, paymentChainId: 84532 }, { countsAs: "rehearsal", verified: true, paymentChainId: 84532 },
      { countsAs: "hsp-live", verified: false, paymentChainId: 84532 }, { countsAs: "hsp-live", verified: true, paymentChainId: 84532 }, { countsAs: "direct", verified: true, paymentChainId: 133 }, { countsAs: "direct", verified: false, paymentChainId: 133 },
    ] as never[];
    const c = countersOf({ rows, findings: [], refusals: [], attacks: [], registry: [{ agentId: "7", agentWallet: "0x0000000000000000000000000000000000000007", status: "bound" }, { agentId: "8", agentWallet: "0x0000000000000000000000000000000000000008", status: "bound", selfTest: true }], ourAddresses: [], chainName: () => "Base Sepolia" });
    expect(c).toMatchObject({ hspPayments: 1, hspPaymentsByNetwork: { "Base Sepolia": 1 }, mockRehearsal: 2, directHsk: 1, outsideSellers: 1 });
  });
});

describe("HSP status snapshot store (§3.1)", () => {
  const tools = JSON.parse(readFileSync(new URL("../../../docs/reference/hsp-mcp-live-fixtures/tools-list.json", import.meta.url), "utf8")) as { result?: { tools: { name: string; outputSchema?: { properties?: Record<string, { properties?: Record<string, unknown> }> } }[] }; tools?: never };
  const list = (tools.result ?? (tools as unknown as { tools: never[] })).tools as { name: string; outputSchema?: { properties?: Record<string, { properties?: Record<string, unknown> }> } }[];
  const schema = (n: string) => list.find((t) => t.name.endsWith(n))!.outputSchema!.properties!;
  it("CONTRACT: every field path the store reads exists in the LIVE output schemas (recorded tools/list)", () => {
    const q = schema("query_payment");
    for (const k of ["payment_request_id", "flow_id", "status", "attribution_verified", "payment"]) expect(q, k).toHaveProperty(k);
    expect(q.payment!.properties).toHaveProperty("tx_signature");
    expect(q.payment!.properties).toHaveProperty("network");
    expect(schema("prepare_payment")).toHaveProperty("cart_hash");
    expect(schema("finalize_payment")).toHaveProperty("payment_hash");
    expect(schema("create_order")).toHaveProperty("flow_id");
    expect(schema("create_order")).toHaveProperty("payment_request_id");
  });
  it("records the same shape for mock and live; the recorded live get_chain_config parses; JWTs are stripped", () => {
    const cfg = JSON.parse(readFileSync(new URL("../../../docs/reference/hsp-mcp-live-fixtures/get-chain-config.json", import.meta.url), "utf8")) as Record<string, unknown>;
    const out = (cfg.result as { structuredContent?: unknown })?.structuredContent ?? cfg;
    const r = snapshotRecord({ tool: "get_chain_config", input: {}, output: out, ok: true, mode: "live" });
    expect(r).toMatchObject({ v: 1, mode: "live", tool: "get_chain_config", ok: true });
    expect(r.responseSha256).toMatch(/^[0-9a-f]{64}$/);
    const q = snapshotRecord({ tool: "query_payment", input: { flow_id: "f1" }, ok: true, mode: "mock", mockMarker: true, output: { payment_request_id: "cp-1", flow_id: "f1", status: "payment-safe", attribution_verified: true, payment: { tx_signature: "0xabc", network: "base-sepolia" } } });
    expect(Object.keys(q).sort()).toEqual(Object.keys({ ...r, paymentRequestId: 1, flowId: 1, status: 1, attributionVerified: 1, txHash: 1, network: 1, mockMarker: 1 }).sort());
    expect(stripSecrets({ user_authorization: "a.b.c", x: "eyJhbGciOiJIUzI1NiJ9.eyJpc3MiOiIweCJ9.c2lnbmF0dXJlc2ln", payment_mandate_json: "{}" })).toEqual({ user_authorization: "[stripped]", x: "[stripped]", payment_mandate_json: "[stripped: contains user_authorization]" });
  });
  it("summary is downgrade-only (one mock record ⇒ mock), joins flow_id → payment_request_id; writer is append-only; torn lines ignored", () => {
    const dir = mkdtempSync(join(tmpdir(), "hsp-store-"));
    const w = new HspSnapshotWriter(join(dir, "s.jsonl"), "live");
    w.append({ tool: "create_order", input: {}, output: { flow_id: "f1", payment_request_id: "cp-1" }, ok: true });
    w.append({ tool: "query_payment", input: { flow_id: "f1" }, output: { status: "payment-safe", attribution_verified: true, payment: { tx_signature: "0x1" } }, ok: true });
    const recs = readSnapshotStore(join(dir, "s.jsonl"));
    expect(recs).toHaveLength(2);
    const s1 = summarizeHsp(recs).get("cp-1")!;
    expect(s1).toMatchObject({ mode: "live", status: "payment-safe", txHash: "0x1", records: 2 });
    const marked = summarizeHsp([...recs, { ...recs[1]!, at: "z", mockMarker: true }]).get("cp-1")!;
    expect(marked.mode).toBe("mock");
    expect(parseSnapshots(`${JSON.stringify(recs[0])}\n{"v":1,"mode":"live","tool":"x"`).records).toHaveLength(1);
  });
});

describe("reputation volume fields (ADR-006 C14) + wash flag", () => {
  const rc = (n: number, o: Record<string, unknown> = {}) => ({ receiptHash: H(n), payTo: seller, amount: 1_000_000n, mandateAgentKey: A(3), disputed: false, mandateId: H(500 + (n % 2)), payer, ...o });
  it("total settled volume and distinct paying mandates count ALL receipts; raw vs backed; label", () => {
    const s = paymentBackedScore({ sellerWallets: [seller], receipts: [rc(1), rc(2), rc(3, { amount: 2_000_000n })], feedback: [{ agentId: 1n, clientAddress: A(3), value: 80, receiptHash: H(1), feedbackHash: H(9) }, { agentId: 1n, clientAddress: A(4), value: 100, feedbackHash: H(8) }] });
    expect(s).toMatchObject({ raw: 2, backed: 1, totalSettledUsdMicros: 4_000_000n, distinctPayingMandates: 2, receipts: 3, label: "payment-backed, not Sybil-proof" });
  });
  it("a review whose payer was funded by the seller is wash-flagged and does not count", () => {
    const s = paymentBackedScore({ sellerWallets: [seller], fundedBySeller: [payer], receipts: [rc(1)], feedback: [{ agentId: 1n, clientAddress: A(3), value: 100, receiptHash: H(1), feedbackHash: H(9) }] });
    expect(s).toMatchObject({ backed: 0, washFlagged: 1, score: null });
  });
});

describe("snapshot generations (ADR-011 D4)", () => {
  it("accepts a matching file; rejects tampered content, another generation, a wrong kind; keeps 3 generations", () => {
    const dir = mkdtempSync(join(tmpdir(), "snap-"));
    const meta = { network: "rehearsal", headBlocks: { "133": "10" }, generatedAt: "t", mode: "mock" as const, labels: ["local rehearsal"] };
    const g1 = writeSnapshotGeneration(dir, meta, { payments: [{ a: 1 }], findings: [] });
    const text = readFileSync(join(dir, g1.files.payments!.file), "utf8");
    expect(acceptSnapshotFile(g1, "payments", text)).toEqual({ ok: true, data: [{ a: 1 }] });
    expect(acceptSnapshotFile(g1, "payments", text.replace('"a": 1', '"a": 2'))).toMatchObject({ ok: false, reason: expect.stringMatching(/sha256 mismatch/) });
    expect(acceptSnapshotFile({ ...g1, generationId: "other", files: { payments: g1.files.payments! } }, "payments", text)).toMatchObject({ ok: false, reason: expect.stringMatching(/another generation/) });
    expect(acceptSnapshotFile(g1, "findings", text).ok).toBe(false);
    for (let i = 0; i < 4; i++) writeSnapshotGeneration(dir, meta, { payments: [{ i }] });
    expect(readdirSync(dir).filter((f) => f.startsWith("payments.")).length).toBe(3);
  });
  it("CSV cells neutralise formula injection", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe(`"'=HYPERLINK(1)"`);
    expect(csvCell('a"b')).toBe(`"a""b"`);
  });
});

describe("index from events + rows + refusal feed", () => {
  const net: LedgerNetwork = {
    schema: 1, name: "testnet", label: "HSK testnet", generatedAt: "",
    hsk: { chainId: 133, rpcs: ["http://x"], explorer: null, identity: A(10), reputation: A(11), mandates: A(12), receipts: A(13), fromBlock: "0" },
    paymentChains: [{ chainId: 84532, name: "Base Sepolia", rpcs: ["http://y"], explorer: null, token: A(77), maxRange: 200 }],
    guardians: [A(20)], payers: [{ address: payer, mode: "mpc" }], mockRelayers: [relayer], ourSellerAgentIds: ["0"],
  };
  const ix = emptyHskIndex(0n);
  const L = (eventName: string, args: Record<string, unknown>, tx: number) => ({ eventName, args, transactionHash: H(tx), blockNumber: BigInt(tx) });
  applyRegistryLogs(ix, [
    L("MandateRegistered", { mandateId: H(1), principal: A(30), agentKey: A(3), guardian: A(20), payer, paymentChainId: 84532n, token: A(77), budget: 5n }, 1),
    L("MandateRegistered", { mandateId: H(2), principal: A(31), agentKey: A(3), guardian: A(99), payer: A(40), paymentChainId: 84532n, token: A(77), budget: 5n }, 2),
    L("Reserved", { reservationKey: H(10), mandateId: H(1), checkoutHash: H(11), payeeAgentId: 0n, payTo: seller, amount: 500_000n, authNonce: H(12), validBefore: 99n, cartHash: H(13) }, 3),
    L("Settled", { reservationKey: H(10), mandateId: H(1), paymentTxHash: H(14) }, 4),
    L("ReceiptAnchored", { receiptHash: H(15), reservationKey: H(10), paymentRequestIdHash: idHash("cp-1"), mandateId: H(1), checkoutHash: H(11), paymentTxHash: H(14), rail: 0, acknowledged: true }, 5),
    L("Reserved", { reservationKey: H(20), mandateId: H(1), checkoutHash: H(21), payeeAgentId: 0n, payTo: seller, amount: 1n, authNonce: H(22), validBefore: 99n, cartHash: H(23) }, 6),
  ]);
  it("watched payers come only from mandates guarded by OUR Guardian", () => {
    expect(watchedPayers(ix, net.guardians)).toEqual([payer]);
    // our own single-key payer is watched even with no mandate naming it (the rogue case)
    expect(watchedPayers(ix, net.guardians, undefined, [A(41)]).sort()).toEqual([payer, A(41)].sort());
  });
  it("rows: settled only, mock relayer ⇒ HSP mock, signer mode from config, unverified at first", () => {
    const hsp = new Map([["cp-1", { paymentRequestId: "cp-1", mode: "live" as const, status: "payment-safe", lastAt: "", records: 1, lastResponseSha256: "" }]]);
    const rows = buildRows(net, ix, hsp, { paymentTxFrom: new Map([[H(14).toLowerCase(), relayer]]) });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ rail: "hsp", label: "HSP mock", countsAs: "hsp-mock", signerMode: "mpc", verified: false, anchorTx: H(5), receiptHash: H(15) });
  });
  it("refusals: linked to the presence / absence of a reservation for (from, nonce)", () => {
    const t = mergeRefusals([
      { at: "2", sessionId: "cs-1", kind: "transfer", rule: "NO_RESERVATION", from: payer, nonce: H(999) },
      { at: "1", sessionId: "cs-2", kind: "transfer", rule: "AMOUNT", from: payer, nonce: H(22), detail: "<script>x</script>" },
    ], ix);
    expect(t.map((x) => [x.sessionId, x.reservation.exists, x.signature])).toEqual([["cs-1", false, "none (refused before the final round)"], ["cs-2", true, "none (refused before the final round)"]]);
    expect(t[1]!.detail).toBe("<script>x</script>"); // kept as TEXT; the UI renders it as text only
  });
});

describe("ADR-012 review fixes (ledger)", () => {
  it("D3: a settled reservation matches only ITS payer's transfer, and only one transfer", () => {
    const p2 = A(42);
    const settledForP2 = res({ payer: p2, paymentTxHash: H(70) });
    const f = reconcile({ payers: [payer, p2], now: 0n, reservations: [settledForP2], transfers: [tr(70, 500_000n, { from: p2 }), tr(70, 500_000n)] });
    expect(f.map((x) => [x.kind, x.payer?.toLowerCase()])).toEqual([["OK", p2.toLowerCase()], ["VIOLATION", payer.toLowerCase()]]);
    // two identical transfers from the same payer in one tx: one OK, the second is unreserved
    const g = reconcile({ payers: [payer], now: 0n, reservations: [res({ paymentTxHash: H(71) })], transfers: [tr(71), tr(71)] });
    expect(g.map((x) => x.kind)).toEqual(["OK", "VIOLATION"]);
  });

  it("D2: two identical transfers in one tx are kept as two (dedupe by log index)", async () => {
    const { indexPaymentChain } = await import("../src/index.js");
    const { encodeEventTopics, padHex, numberToHex } = await import("viem");
    const { MOCK_USDC_ABI } = await import("@chainpe/core");
    const topics = encodeEventTopics({ abi: MOCK_USDC_ABI as never, eventName: "Transfer", args: { from: payer, to: seller } } as never);
    const log = (i: number) => ({ address: A(77), topics: [...topics], data: padHex(numberToHex(500_000n), { size: 32 }), blockNumber: "0x5", blockHash: H(5), transactionHash: H(90), transactionIndex: "0x0", logIndex: numberToHex(i), removed: false });
    const client = { getBlockNumber: async () => 5n, request: async () => [log(0), log(1)] };
    const ix = await indexPaymentChain(client as never, { chainId: 84532, token: A(77), payers: [payer], fromBlock: 0n, maxRange: 200 });
    expect(ix.transfers).toHaveLength(2);
    // a re-scan of the same block does not duplicate them
    const again = await indexPaymentChain(client as never, { chainId: 84532, token: A(77), payers: [payer], fromBlock: 0n, maxRange: 200, prev: { ...ix, next: 0n } });
    expect(again.transfers).toHaveLength(2);
  });

  it("D4: a mandate that NAMES our Guardian but is signed by a stranger is not ours (no watched payer, no row)", async () => {
    const { isOurMandate } = await import("../src/index.js");
    const ix2 = emptyHskIndex(0n);
    applyRegistryLogs(ix2, [
      { eventName: "MandateRegistered", args: { mandateId: H(1), principal: A(30), agentKey: A(3), guardian: A(20), payer, paymentChainId: 84532n, token: A(77), budget: 5n }, transactionHash: H(1), blockNumber: 1n },
      { eventName: "MandateRegistered", args: { mandateId: H(2), principal: A(66), agentKey: A(3), guardian: A(20), payer: A(67), paymentChainId: 84532n, token: A(77), budget: 5n }, transactionHash: H(2), blockNumber: 2n },
    ]);
    expect(watchedPayers(ix2, [A(20)], undefined, [], [A(30)])).toEqual([payer]);
    expect(watchedPayers(ix2, [A(20)]).sort()).toEqual([payer, A(67)].sort()); // without a principal list: both (documented)
    expect(isOurMandate(ix2.mandates.get(H(2).toLowerCase())!, [A(20)], [A(30)])).toBe(false);
  });
});
