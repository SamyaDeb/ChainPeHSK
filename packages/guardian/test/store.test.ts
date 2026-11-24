import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import { recoverTypedDataAddress } from "viem";
import { buildCancelAuthorization, buildTransferWithAuthorization } from "@chainpe/core";
import { SqliteStore, StoreConflictError } from "../src/store.js";
import { canTransition, STATES, TERMINAL, TRANSITIONS } from "../src/states.js";
import { localSigner } from "../src/signers/local.js";
import { okxSigner, recordedOkxCli } from "../src/signers/okx.js";

const mk = () => new SqliteStore(join(mkdtempSync(join(tmpdir(), "gstore-")), "g.db"));
const base = { rail: "hsp" as const, state: "RECEIVED" as const, mandateId: "0x01", mock: true, data: { a: 1 } };

describe("state machine table (PAYMENT-LIFECYCLE §3)", () => {
  it("every state has an entry; terminal states have no way back except RELEASED → new attempt", () => {
    for (const s of STATES) expect(TRANSITIONS[s]).toBeDefined();
    for (const s of TERMINAL) if (s !== "RELEASED" && s !== "RECEIPTED") expect(TRANSITIONS[s]).toEqual([]);
    expect(TRANSITIONS.RELEASED).toEqual(["ORDER_LOADED", "PREPARED"]);
  });
  it("encodes the lifecycle's branches", () => {
    const yes: [string, string][] = [
      ["CHECKED", "AWAITING_APPROVAL"], ["AWAITING_APPROVAL", "EXPIRED"], ["RESERVING", "RESERVE_REVERTED"], ["RESERVE_REVERTED", "REFUSED"], ["RESERVED", "RELEASING"],
      ["SIGNING", "COSIGN_REFUSED"], ["COSIGN_REFUSED", "RELEASING"], ["SUBMITTED", "FAILED"], ["FAILED", "CANCELLING"], ["FAILED", "WAIT_VALID_BEFORE"],
      ["CANCELLING", "RELEASING"], ["WAIT_VALID_BEFORE", "RELEASING"], ["RECEIPTED", "DISPUTED"], ["FAILED", "SAFE"],
    ];
    for (const [a, b] of yes) expect(canTransition(a as never, b as never), `${a} → ${b}`).toBe(true);
    const no: [string, string][] = [["RECEIVED", "SIGNING"], ["CHECKED", "SIGNING"], ["RESERVED", "SUBMITTING"], ["REFUSED", "RESERVING"], ["SETTLED", "RELEASING"], ["COSIGN_REFUSED", "SIGNING"]];
    for (const [a, b] of no) expect(canTransition(a as never, b as never), `${a} ↛ ${b}`).toBe(false);
  });
});

describe("SqliteStore", () => {
  it("creates once (409 on duplicate checkout), transitions with validation, patches and logs events", () => {
    const s = mk();
    s.createPayment({ checkoutHash: "0xaa", ...base });
    expect(() => s.createPayment({ checkoutHash: "0xaa", ...base })).toThrow(StoreConflictError);
    const r = s.transition("0xaa", "RECEIVED", "ORDER_LOADED", { b: 2 }, { note: "x" });
    expect(r).toMatchObject({ state: "ORDER_LOADED", version: 2, data: { a: 1, b: 2 }, mock: true });
    expect(() => s.transition("0xaa", "ORDER_LOADED", "SIGNING")).toThrow(/illegal transition/);
    expect(() => s.transition("0xaa", "RECEIVED", "ORDER_LOADED")).toThrow(/expected RECEIVED/); // stale writer (rule 8: fail closed)
    s.patch("0xaa", "ORDER_LOADED", { c: 3 });
    expect(s.getPayment("0xaa")!.data).toEqual({ a: 1, b: 2, c: 3 });
    expect(s.events("0xaa").map((e) => e.state)).toEqual(["RECEIVED", "ORDER_LOADED"]);
    s.snapshot("0xaa", "query_payment", { flow_id: "f" }, { status: "payment-safe" }, true, true);
    expect(s.snapshots("0xaa")[0]).toMatchObject({ tool: "query_payment", mock: true, output: { status: "payment-safe" } });
  });
  it("rule 7: at most one ACTIVE and one SETTLED attempt per checkout; an authNonce is used once", () => {
    const s = mk();
    s.createPayment({ checkoutHash: "0xbb", ...base });
    const att = (k: string, n: number, nonce: string, active: boolean, settled = false) => ({ reservationKey: k, checkoutHash: "0xbb", attempt: n, authNonce: nonce, state: "RESERVING" as const, active, settled, data: {} });
    s.upsertAttempt(att("k1", 1, "0x01", true));
    expect(() => s.upsertAttempt(att("k2", 2, "0x02", true))).toThrow(/UNIQUE/);
    s.upsertAttempt({ ...att("k1", 1, "0x01", false), state: "RELEASED" });
    s.upsertAttempt(att("k2", 2, "0x02", true));
    expect(s.activeAttempt("0xbb")!.reservationKey).toBe("k2");
    expect(() => s.upsertAttempt(att("k3", 3, "0x02", false))).toThrow(/UNIQUE/); // nonce reuse
    s.upsertAttempt(att("k2", 2, "0x02", false, true));
    expect(() => s.upsertAttempt(att("k4", 4, "0x04", false, true))).toThrow(/UNIQUE/); // second settled
    expect(s.attemptsOf("0xbb").map((a) => a.reservationKey)).toEqual(["k1", "k2"]);
  });
  it("a second process sees the same state and cannot clobber it (optimistic version)", () => {
    const dir = mkdtempSync(join(tmpdir(), "gstore-"));
    const a = new SqliteStore(join(dir, "g.db"));
    const b = new SqliteStore(join(dir, "g.db"));
    a.createPayment({ checkoutHash: "0xcc", ...base });
    b.transition("0xcc", "RECEIVED", "ORDER_LOADED");
    expect(() => a.transition("0xcc", "RECEIVED", "ORDER_LOADED")).toThrow(StoreConflictError);
    expect(a.nonTerminal(TERMINAL).map((p) => p.checkoutHash)).toEqual(["0xcc"]);
    a.close();
    b.close();
  });
});

describe("signer backends", () => {
  const key = `0x${"42".repeat(32)}` as const;
  const me = privateKeyToAccount(key).address;
  const tok = { address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as const, name: "USDC", version: "2", chainId: 84532 };
  const ctx = { reserveTxHash: `0x${"00".repeat(32)}` as const, reservationKey: `0x${"00".repeat(32)}` as const };
  it("local signs transfers and cancels and verifies its own output (detection only)", async () => {
    const s = localSigner(key);
    expect(s).toMatchObject({ kind: "local", prevention: false, address: me });
    const t = buildTransferWithAuthorization({ token: tok, from: me, to: "0x000000000000000000000000000000000000dEaD", value: 1n, validBefore: 9n ** 12n, nonce: `0x${"01".repeat(32)}` });
    expect(await recoverTypedDataAddress({ ...t, signature: await s.signTransfer(t, ctx) })).toBe(me);
    const c = buildCancelAuthorization({ token: tok, authorizer: me, nonce: `0x${"01".repeat(32)}` });
    expect(await recoverTypedDataAddress({ ...c, signature: await s.signCancel(c, ctx) })).toBe(me);
    const other = buildTransferWithAuthorization({ token: tok, from: "0x000000000000000000000000000000000000bEEF", to: me, value: 1n, validBefore: 9n ** 12n, nonce: `0x${"01".repeat(32)}` });
    await expect(s.signTransfer(other, ctx)).rejects.toThrow(/local signer is/);
  });
  it("okx (Phase 6, ADR-020 D3) is detection only and refuses malformed typed data", async () => {
    const s = await okxSigner({ cli: recordedOkxCli({ testKey: `0x${"7".repeat(64)}` }) });
    expect(s.kind).toBe("okx");
    expect(s.prevention).toBe(false);
    await expect(s.signTransfer({}, ctx)).rejects.toThrow();
  });
});
