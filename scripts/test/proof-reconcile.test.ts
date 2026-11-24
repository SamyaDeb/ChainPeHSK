import { describe, expect, it } from "vitest";
import { reconcileProof, type ProofRow } from "../lib/proof-reconcile.js";
import type { JournalRow } from "../lib/evidence-plan.js";

const j = (o: Partial<JournalRow>): JournalRow => ({ unit: "u#1", item: "i", kind: "hsp", status: "done", at: "2026-12-01T00:00:00Z", profile: "mainnet", tier: "minimum", ...o });
const row = (o: Partial<ProofRow> & { receiptHash: string }): ProofRow => ({ countsAs: "direct", verified: true, paymentChainId: 177, ...o });

describe("Phase 7 §2: /proof counters == the script-computed count from chain data (the batch journal)", () => {
  const journal = [
    j({ unit: "d#1", kind: "direct", label: "direct HSK rail (not HSP)", receiptHash: "0xaa" }),
    j({ unit: "d#2", kind: "direct", label: "direct HSK rail (not HSP)", receiptHash: "0xbb", disputed: true }),
    j({ unit: "h#1", label: "HSP mock", receiptHash: "0xcc", paymentChainId: 84532 }),
    j({ unit: "x#1", status: "failed" }),
  ];
  const rows = [row({ receiptHash: "0xAA" }), row({ receiptHash: "0xbb", disputed: true }), row({ receiptHash: "0xcc", countsAs: "hsp-mock", paymentChainId: 84532 }), row({ receiptHash: "0xdd", countsAs: "direct" })];

  it("agrees when every journal receipt is a verified row of the same category and the published counters are the rows'", () => {
    const r = reconcileProof(journal, rows, { hspPayments: 0, directHsk: 3, mockRehearsal: 1 });
    expect(r.problems).toEqual([]);
    expect(r.batch).toEqual({ hspLive: 0, direct: 2, mock: 1 });
  });

  it("HONESTY: a mock payment counted as HSP, a stale counter, a missing or unverified row, a lost dispute are all caught", () => {
    const lie = rows.map((x) => (x.receiptHash === "0xcc" ? { ...x, countsAs: "hsp-live" } : x));
    expect(reconcileProof(journal, lie, { hspPayments: 1, directHsk: 3, mockRehearsal: 0 }).problems.join("\n")).toMatch(/journal "HSP mock" but \/proof counts it as "hsp-live"/);
    expect(reconcileProof(journal, rows, { hspPayments: 1, directHsk: 3, mockRehearsal: 1 }).problems.join("\n")).toMatch(/published hspPayments 1 ≠ 0/);
    expect(reconcileProof(journal, rows.slice(1), { hspPayments: 0, directHsk: 2, mockRehearsal: 1 }).problems.join("\n")).toMatch(/d#1: receipt 0xaa… is not a \/proof row/);
    expect(reconcileProof(journal, rows.map((x) => ({ ...x, verified: false })), { hspPayments: 0, directHsk: 0, mockRehearsal: 1 }).problems.join("\n")).toMatch(/not verified/);
    expect(reconcileProof(journal, rows.map((x) => ({ ...x, disputed: false })), { hspPayments: 0, directHsk: 3, mockRehearsal: 1 }).problems.join("\n")).toMatch(/disputed in the journal/);
  });

  it("live HSP: the published counter can exceed the batch (judges' /try runs) but never fall below it", () => {
    const live = [j({ unit: "h#1", label: "HSP live", receiptHash: "0x11", paymentChainId: 84532 })];
    const lrows = [row({ receiptHash: "0x11", countsAs: "hsp-live", paymentChainId: 84532 }), row({ receiptHash: "0x12", countsAs: "hsp-live", paymentChainId: 84532 })];
    expect(reconcileProof(live, lrows, { hspPayments: 2, directHsk: 0, mockRehearsal: 0 }).ok).toBe(true);
    expect(reconcileProof(live, lrows.map((x) => ({ ...x, verified: x.receiptHash === "0x12" })), { hspPayments: 1, directHsk: 0, mockRehearsal: 0 }).problems.join("\n")).toMatch(/HSP-live: the batch's \/proof rows give 0, the journal 1/);
  });

  it("a LOCAL network (rehearsal / fork): every batch payment is a 'rehearsal' row and no counter moves", () => {
    const local = rows.map((x) => ({ ...x, countsAs: "rehearsal" }));
    expect(reconcileProof(journal, local, { hspPayments: 0, directHsk: 0, mockRehearsal: 4 }, { local: true }).ok).toBe(true);
    expect(reconcileProof(journal, rows, { hspPayments: 0, directHsk: 3, mockRehearsal: 1 }, { local: true }).ok).toBe(false); // a counted row on a local chain
  });
});
