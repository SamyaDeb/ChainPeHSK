/** Live-HSP guard (Phase 3 hard rules): persisted Cloudflare latch, ≤ 1 req/s across processes, live-payment cap. */
import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HspBlockedError, HspClient, LiveGuard } from "../src/index.js";

const dir = () => mkdtempSync(join(tmpdir(), "hsp-guard-"));

describe("LiveGuard", () => {
  it("a tripped latch stops EVERY client on the machine (persisted), mock mode is untouched", async () => {
    const d = dir();
    const a = new LiveGuard({ dir: d });
    a.trip(403, "Sorry, you have been blocked", "create_order");
    const b = new LiveGuard({ dir: d });
    expect(() => b.assertNotLatched()).toThrow(HspBlockedError);
    const live = new HspClient({ mode: "live", liveUrl: "http://127.0.0.1:1/", liveGuard: b });
    await expect(live.getChainConfig()).rejects.toThrow(/latched off/);
    const mock = new HspClient({ mode: "mock", mockUrl: "http://127.0.0.1:1/" });
    await expect(mock.getChainConfig()).rejects.not.toThrow(/latched/);
  });

  it("paces requests to ≤ 1 per interval across instances", async () => {
    const d = dir();
    const g1 = new LiveGuard({ dir: d, minIntervalMs: 200 });
    const g2 = new LiveGuard({ dir: d, minIntervalMs: 200 });
    const t0 = Date.now();
    await g1.pace();
    await g2.pace();
    await g1.pace();
    expect(Date.now() - t0).toBeGreaterThanOrEqual(380);
  });

  it("caps live payments per session (idempotent per payment_details_id)", () => {
    const g = new LiveGuard({ dir: dir(), paymentCap: 2 });
    g.reservePayment("a");
    g.reservePayment("a");
    g.reservePayment("b");
    expect(g.livePayments()).toBe(2);
    expect(() => g.reservePayment("c")).toThrow(/cap reached/);
  });
});
