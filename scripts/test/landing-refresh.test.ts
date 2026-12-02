/** G9: landing:refresh — the landing's numbers + LIVE_RECEIPT come from the published snapshot, honesty labels kept. */
import { describe, expect, it } from "vitest";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { refresh, readSnapshot } from "../landing-refresh.js";
import { landingData, pickLiveReceipt, type PaymentRow } from "../lib/landing-data.js";

const DATA = fileURLToPath(new URL("../../apps/web/public/data", import.meta.url));
const LIVE_FILE = fileURLToPath(new URL("../../apps/landing/lib/live-data.json", import.meta.url));

describe("landing:refresh on the testnet snapshot", () => {
  const snap = readSnapshot(DATA, "testnet");
  const d = refresh("testnet", DATA);

  it("numbers match the published counters", () => {
    const c = snap.counters;
    expect(d.counts).toMatchObject({ receipts: c.rows, hspLive: c.hspPayments, directHsk: c.directHsk, hspMock: c.mockRehearsal, attacksRefused: c.attacksRefused, cosignerRefusals: c.cosignerRefusals, violations: c.violations });
    expect(d.counts).toMatchObject({ receipts: 33, hspLive: 3, directHsk: 10, hspMock: 20, verified: 33, allVerified: true, hspLiveChains: "Base Sep" });
    expect(d.generationId).toBe(snap.latest.generationId);
  });

  it("labels the network and never counts HSP mock as HSP", () => {
    expect(d).toMatchObject({ network: "testnet", networkLabel: "HSK testnet", hskChainId: 133, snapshotDate: "Nov 25" });
    expect(d.counts.hspLive).toBe(snap.payments.filter((r) => r.countsAs === "hsp-live").length);
    expect(d.labels).toContain("HSP mock rows are labelled and never counted as HSP payments");
  });

  it("LIVE_RECEIPT is the first verified live-HSP row (0x632d…5054, MPC, Base Sepolia)", () => {
    expect(d.liveReceipt).toMatchObject({
      receiptHash: "0x632d4e3b0c7bd78f527f7ff6ed81fc9f9c429cfa23013d95eee57b9575505054",
      rail: "hsp", railLabel: "HSP", tag: "HSP live", mandateShort: "0x60f3…1fd3", amount: "0.20", unit: "test-USDC",
      chainName: "Base Sepolia", paidAt: "Nov 25, 09:46 UTC", signerMode: "mpc",
    });
  });

  it("the committed apps/landing/lib/live-data.json is a real snapshot's output", () => {
    const live = JSON.parse(readFileSync(LIVE_FILE, "utf8")) as ReturnType<typeof refresh>;
    if (live.network === "testnet") {
      // the testnet snapshot is committed: the file must be exactly what landing:refresh makes of it
      expect(live).toEqual(JSON.parse(JSON.stringify(d)));
      return;
    }
    // mainnet (the published site since 2026-12-02): its snapshot lives on the server, not in git, so check the shape and
    // the honesty rules instead of recomputing
    expect(live).toMatchObject({ network: "mainnet", networkLabel: "HSK mainnet", hskChainId: 177 });
    expect(live.generationId).toMatch(/^\d{14}-[0-9a-f]{6}$/);
    expect(live.counts.verified).toBeLessThanOrEqual(live.counts.receipts);
    expect(live.counts.hspLive + live.counts.directHsk).toBeLessThanOrEqual(live.counts.receipts);
    if (live.liveReceipt) {
      expect(live.liveReceipt.receiptHash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(live.liveReceipt.tag).not.toMatch(/mock/i);
    }
  });

  it("refuses a missing network, a tampered file and a snapshot of another network", () => {
    expect(() => refresh("mainnet", mkdtempSync(join(tmpdir(), "landing-")))).toThrow(/latest\.json not found/);
    const dir = mkdtempSync(join(tmpdir(), "landing-"));
    cpSync(join(DATA, "testnet"), join(dir, "testnet"), { recursive: true });
    const cf = join(dir, "testnet", snap.latest.files.counters!.file);
    writeFileSync(cf, readFileSync(cf, "utf8").replace('"hspPayments": 3', '"hspPayments": 23'));
    expect(() => refresh("testnet", dir)).toThrow(/sha256 mismatch/);
    expect(() => landingData({ network: "mainnet", ...snap })).toThrow(/snapshot is for testnet/);
  });

  it("refuses counters that count HSP mock rows as HSP", () => {
    expect(() => landingData({ network: "testnet", ...snap, counters: { ...snap.counters, hspPayments: 23 } })).toThrow(/counters disagree/);
  });
});

describe("pickLiveReceipt", () => {
  const row = (o: Partial<PaymentRow>): PaymentRow => ({ receiptHash: `0x${"1".repeat(64)}`, mandateId: `0x${"2".repeat(64)}`, rail: "hsp", amount: "200000", paymentChainId: 84532, verified: true, ...o });
  it("never features an HSP mock row; falls back to a direct row labelled not-HSP; null if none", () => {
    const mock = row({ countsAs: "hsp-mock", hsp: { mode: "mock" } });
    const direct = row({ rail: "direct-hsk", countsAs: "direct", receiptHash: `0x${"3".repeat(64)}` });
    expect(pickLiveReceipt([mock])).toBeNull();
    expect(pickLiveReceipt([mock, direct])).toBe(direct);
    expect(pickLiveReceipt([row({ countsAs: "hsp-live", hsp: { mode: "live" }, verified: false }), direct])).toBe(direct);
    const a = row({ countsAs: "hsp-live", hsp: { mode: "live", lastAt: "2026-12-01T10:00:00Z" } });
    const b = row({ countsAs: "hsp-live", hsp: { mode: "live", lastAt: "2026-12-01T09:00:00Z" } });
    expect(pickLiveReceipt([mock, direct, a, b])).toBe(b);
    const okx = row({ countsAs: "hsp-live", signerMode: "okx", hsp: { mode: "live", lastAt: "2026-12-01T08:00:00Z" } });
    expect(pickLiveReceipt([okx, { ...a, signerMode: "mpc" }])).toMatchObject({ signerMode: "mpc" });
  });
});
