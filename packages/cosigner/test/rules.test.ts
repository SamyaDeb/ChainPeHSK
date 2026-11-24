import { describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { hashTypedData, type Address, type Hex } from "viem";
import { buildCancelAuthorization, buildTransferWithAuthorization, decodeTransferWithAuthorization } from "@chainpe/core";
import { checkRules, replayKey, ReaderError, RES_STATUS, type CosignedTransfer, type ReservationReader, type ReservationView, type RuleInput } from "../src/rules.js";

const me = privateKeyToAccount(`0x${"11".repeat(32)}`).address;
const other = privateKeyToAccount(`0x${"22".repeat(32)}`).address;
const payTo = privateKeyToAccount(`0x${"33".repeat(32)}`).address;
const token = "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as Address;
const nonce = `0x${"ab".repeat(32)}` as Hex;
const reserveTx = `0x${"cd".repeat(32)}` as Hex;
const validBefore = 2_000_000_000n;
const tok = { address: token, name: "USDC", version: "2", chainId: 84532 };

function td(over: Partial<{ from: Address; to: Address; value: bigint; validBefore: bigint; nonce: Hex; chainId: number; token: Address }> = {}) {
  const t = buildTransferWithAuthorization({
    token: { ...tok, chainId: over.chainId ?? 84532, address: over.token ?? token },
    from: over.from ?? me, to: over.to ?? payTo, value: over.value ?? 500_000n, validBefore: over.validBefore ?? validBefore, nonce: over.nonce ?? nonce,
  });
  // as HSP sends it: hex chainId, decimal-string uints
  return {
    ...t,
    domain: { ...t.domain, chainId: `0x${t.domain.chainId.toString(16)}` },
    message: { ...t.message, value: t.message.value.toString(), validAfter: "0", validBefore: t.message.validBefore.toString() },
  };
}

function view(over: Partial<ReservationView> = {}): ReservationView {
  return {
    key: `0x${"01".repeat(32)}`, status: RES_STATUS.Reserved, payTo, amount: 500_000n, validBefore, paymentChainId: 84532n, token,
    mandateRevoked: false, mandateValidUntil: 1_900_000_000n, principal: "0x00000000000000000000000000000000000000Aa", blockTimestamp: 1_800_000_000n, ...over,
  };
}

function reader(v: ReservationView | Error, confirm: Error | undefined = undefined, o: { confirmKey?: Hex; others?: Map<string, ReservationView>; outcome?: "used" | "canceled" | "none"; now?: bigint } = {}): ReservationReader & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async awaitConfirmed(h) {
      calls.push(`confirm:${h}`);
      if (confirm) throw confirm;
      return { reservationKey: o.confirmKey ?? (v instanceof Error ? `0x${"00".repeat(32)}` : v.key), confirmedBlock: 10n };
    },
    async reservationOf(p, n) {
      const other = o.others?.get(n.toLowerCase());
      if (other) return other;
      calls.push(`read:${p}:${n}`);
      if (v instanceof Error) throw v;
      return v;
    },
    async authorizationOutcome() {
      return { outcome: o.outcome ?? "none", now: o.now ?? 1_800_000_000n };
    },
  };
}

const empty = { has: () => false };
function input(over: Partial<RuleInput> = {}): RuleInput {
  const typedData = over.typedData ?? td();
  return {
    sessionId: "s1", kind: "transfer", typedData,
    claimedDigest: "claimedDigest" in over ? over.claimedDigest : decodeTransferWithAuthorization(typedData).digest, reserveTxHash: reserveTx,
    myAddress: me, reader: reader(view()), signed: empty, inFlight: empty, minConfirmations: 1, confirmTimeoutMs: 1000, allowedPrincipals: ["0x00000000000000000000000000000000000000Aa"], ...over,
  };
}

async function rule(over: Partial<RuleInput>) {
  const r = await checkRules(input(over));
  return r.ok ? "OK" : r.refusal.rule;
}

describe("co-signer rules (DATA-FORMATS §11)", () => {
  it("happy path passes all 9 rules and reads (from, nonce) after confirmation", async () => {
    const rd = reader(view());
    const r = await checkRules(input({ reader: rd }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.rulesPassed).toBe(10);
      expect(r.digest).toBe(hashTypedData({ ...buildTransferWithAuthorization({ token: tok, from: me, to: payTo, value: 500_000n, validBefore, nonce }) }));
    }
    // confirmed-height read (existence + key binding) AND a latest read (status / revocation) — ADR-009 A4
    expect(rd.calls).toEqual([`confirm:${reserveTx}`, `read:${me}:${nonce}`, `read:${me}:${nonce}`]);
  });

  it("ADR-009 A4: Reserved at the confirmed height but Released / revoked at latest → refused", async () => {
    const mk = (latest: Partial<ReservationView>) => {
      const base = reader(view());
      let n = 0;
      return { ...base, async reservationOf(p: Address, x: Hex, at?: bigint) { n++; return n === 1 ? base.reservationOf(p, x, at) : view(latest); } } as ReservationReader;
    };
    expect(await rule({ reader: mk({ status: RES_STATUS.Released }) })).toBe("STATUS");
    expect(await rule({ reader: mk({ mandateRevoked: true }) })).toBe("REVOKED");
  });

  it("rule 1 MALFORMED: wrong primaryType / extra domain key / bad uint", async () => {
    expect(await rule({ typedData: { ...td(), primaryType: "Permit" }, claimedDigest: "0x" })).toBe("MALFORMED");
    expect(await rule({ typedData: { ...td(), domain: { ...td().domain, salt: "0x00" } }, claimedDigest: "0x" })).toBe("MALFORMED");
    const bad = td();
    expect(await rule({ typedData: { ...bad, message: { ...bad.message, value: "1".repeat(80) } }, claimedDigest: "0x" })).toBe("MALFORMED");
    expect(await rule({ typedData: null, claimedDigest: "0x" })).toBe("MALFORMED");
    expect(await rule({ kind: "weird" as never, claimedDigest: "0x" })).toBe("MALFORMED");
  });

  it("rule 2 NOT_MY_KEY", async () => {
    const t = td({ from: other });
    expect(await rule({ typedData: t, claimedDigest: decodeTransferWithAuthorization(t).digest })).toBe("NOT_MY_KEY");
  });

  it("rule 3 NO_RESERVATION: zero key, missing tx hash, unconfirmed, RPC error (fail closed)", async () => {
    expect(await rule({ reader: reader(view({ key: `0x${"00".repeat(32)}` })) })).toBe("NO_RESERVATION");
    expect(await rule({ reserveTxHash: undefined })).toBe("NO_RESERVATION");
    expect(await rule({ reader: reader(view(), new ReaderError("not confirmed")) })).toBe("NO_RESERVATION");
    expect(await rule({ reader: reader(new ReaderError("RPC disagreement")) })).toBe("NO_RESERVATION");
  });

  it("rule 11 PRINCIPAL (ADR-008): a mandate naming our payer but signed by another principal is refused; empty list refuses all", async () => {
    const r = await checkRules(input({ reader: reader(view({ principal: "0x00000000000000000000000000000000000000bB" })) }));
    expect(!r.ok && r.refusal.rule).toBe("PRINCIPAL");
    const none = await checkRules(input({ allowedPrincipals: [] }));
    expect(!none.ok && none.refusal.rule).toBe("PRINCIPAL");
  });

  it("rule 4 STATUS: Settled / Released", async () => {
    expect(await rule({ reader: reader(view({ status: RES_STATUS.Settled })) })).toBe("STATUS");
    expect(await rule({ reader: reader(view({ status: RES_STATUS.Released })) })).toBe("STATUS");
  });

  it("rule 5 PAYTO / AMOUNT / VALIDITY", async () => {
    expect(await rule({ reader: reader(view({ payTo: other })) })).toBe("PAYTO");
    expect(await rule({ reader: reader(view({ amount: 499_999n })) })).toBe("AMOUNT");
    expect(await rule({ reader: reader(view({ amount: 600_000n })) })).toBe("OK"); // value ≤ amount is fine
    expect(await rule({ reader: reader(view({ validBefore: validBefore + 1n })) })).toBe("VALIDITY");
  });

  it("rule 6 CHAIN_TOKEN: chain or token differ from the mandate", async () => {
    expect(await rule({ reader: reader(view({ paymentChainId: 177n })) })).toBe("CHAIN_TOKEN");
    expect(await rule({ reader: reader(view({ token: other })) })).toBe("CHAIN_TOKEN");
  });

  it("rule 7 REVOKED: revoked or expired mandate (chain time)", async () => {
    expect(await rule({ reader: reader(view({ mandateRevoked: true })) })).toBe("REVOKED");
    expect(await rule({ reader: reader(view({ blockTimestamp: 1_900_000_001n })) })).toBe("REVOKED");
  });

  it("rule 8 REPLAY: persisted or in flight", async () => {
    const k = replayKey("transfer", me, nonce);
    expect(await rule({ signed: { has: (x) => x === k } })).toBe("REPLAY");
    expect(await rule({ inFlight: { has: (x) => x === k } })).toBe("REPLAY");
    expect(await rule({ signed: { has: (x) => x === replayKey("cancel", me, nonce) } })).toBe("OK"); // separate sets per kind
  });

  it("rule 9 DIGEST: claimed digest differs or is missing", async () => {
    expect(await rule({ claimedDigest: `0x${"ee".repeat(32)}` })).toBe("DIGEST");
    expect(await rule({ claimedDigest: undefined })).toBe("DIGEST");
  });

  it("hex vs number chainId yield the same decision and digest", async () => {
    const t = td();
    const numeric = { ...t, domain: { ...t.domain, chainId: 84532 } };
    const a = await checkRules(input({ typedData: t }));
    const b = await checkRules(input({ typedData: numeric, claimedDigest: decodeTransferWithAuthorization(numeric).digest }));
    expect(a.ok && b.ok && a.digest === b.digest).toBe(true);
  });

  it("rule 3: the reserve tx must carry THIS reservation's Reserved event (confirmation bound to the reservation)", async () => {
    expect(await rule({ reader: reader(view(), undefined, { confirmKey: `0x${"99".repeat(32)}` }) })).toBe("NO_RESERVATION");
  });

  it("never publishes raw RPC errors (they may contain the RPC URL / API key)", async () => {
    const r = await checkRules(input({ reader: reader(new Error("HTTP request failed. URL: https://rpc.example/v2/SECRET_KEY")) }));
    expect(!r.ok && r.refusal.detail).toBe("fail closed: rpc_error");
  });

  describe("rule 10 (ADR-006): no co-signed authorization may live outside the budget", () => {
    const prev: CosignedTransfer = { from: me, nonce: `0x${"aa".repeat(32)}`, reservationKey: `0x${"02".repeat(32)}`, paymentChainId: 84532, token, validBefore: "1900000000" };
    const ledger = (open: CosignedTransfer[]) => {
      const closed: string[] = [];
      return { closed, open: () => open.filter((x) => !closed.includes(x.nonce)), close: (n: Hex, why: string) => void closed.push(n, why) };
    };
    const others = (status: number) => new Map([[prev.nonce.toLowerCase(), view({ key: prev.reservationKey, status })]]);
    it("refuses while an earlier co-signed authorization is live but its reservation was released", async () => {
      expect(await rule({ ledger: ledger([prev]), reader: reader(view(), undefined, { others: others(RES_STATUS.Released), outcome: "none" }) })).toBe("UNSETTLED_RELEASE");
    });
    it("refuses (permanently) if it was used after its reservation was released", async () => {
      expect(await rule({ ledger: ledger([prev]), reader: reader(view(), undefined, { others: others(RES_STATUS.Released), outcome: "used" }) })).toBe("UNSETTLED_RELEASE");
    });
    it("passes and closes it when cancelled, expired or settled; keeps it open while Reserved", async () => {
      for (const [status, outcome, now, why] of [[RES_STATUS.Released, "canceled", 1_800_000_000n, "released after cancel"], [RES_STATUS.Released, "none", 1_900_000_001n, "released after validBefore"], [RES_STATUS.Settled, "none", 0n, "settled"]] as const) {
        const l = ledger([prev]);
        expect(await rule({ ledger: l, reader: reader(view(), undefined, { others: others(status), outcome, now }) })).toBe("OK");
        expect(l.closed).toEqual([prev.nonce, why]);
      }
      const l = ledger([prev]);
      const ok = await checkRules(input({ ledger: l, reader: reader(view(), undefined, { others: others(RES_STATUS.Reserved) }) }));
      expect(ok.ok && ok.rulesPassed).toBe(11);
      expect(l.closed).toEqual([]);
      expect(ok.ok && ok.cosigned).toMatchObject({ from: me, nonce, paymentChainId: 84532, validBefore: validBefore.toString() });
    });
  });

  it("refusal records carry only public typed-data fields", async () => {
    const r = await checkRules(input({ reader: reader(view({ key: `0x${"00".repeat(32)}` })) }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.refusal).sort()).toEqual(["at", "chainId", "from", "kind", "nonce", "rule", "sessionId", "to", "value"]);
      expect(r.refusal.chainId).toBe(84532);
    }
  });

  describe("cancel requests (ADR-005 D8)", () => {
    const cancel = () => buildCancelAuthorization({ token: tok, authorizer: me, nonce });
    const digestOf = (t: ReturnType<typeof cancel>) => hashTypedData(t);
    it("passes for a Reserved nonce on the same chain/token", async () => {
      const t = cancel();
      const r = await checkRules(input({ kind: "cancel", typedData: t, claimedDigest: digestOf(t) }));
      expect(r.ok && r.rulesPassed).toBe(8);
    });
    it("refuses without reservation, other key, settled, other chain, replay, bad digest", async () => {
      const t = cancel();
      const base = { kind: "cancel" as const, typedData: t, claimedDigest: digestOf(t) };
      expect(await rule({ ...base, reader: reader(view({ key: `0x${"00".repeat(32)}` })) })).toBe("NO_RESERVATION");
      const o = buildCancelAuthorization({ token: tok, authorizer: other, nonce });
      expect(await rule({ ...base, typedData: o, claimedDigest: digestOf(o) })).toBe("NOT_MY_KEY");
      expect(await rule({ ...base, reader: reader(view({ status: RES_STATUS.Settled })) })).toBe("STATUS");
      expect(await rule({ ...base, reader: reader(view({ paymentChainId: 1n })) })).toBe("CHAIN_TOKEN");
      expect(await rule({ ...base, signed: { has: (x) => x === replayKey("cancel", me, nonce) } })).toBe("REPLAY");
      expect(await rule({ ...base, claimedDigest: `0x${"00".repeat(32)}` })).toBe("DIGEST");
      // a cancel is not a transfer and vice versa
      expect(await rule({ ...base, kind: "transfer" })).toBe("MALFORMED");
    });
  });
});

describe("journal guard (ADR-007 D1)", () => {
  it("a share without its journal refuses to start; a fresh journal is bound to the share address", async () => {
    const { ensureJournal } = await import("../src/server.js");
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "cos-journal-"));
    const a = "0x00000000000000000000000000000000000000Aa";
    expect(() => ensureJournal(dir, a, false)).toThrow(/journal missing/);
    ensureJournal(dir, a, true);
    expect(() => ensureJournal(dir, a, false)).not.toThrow();
    expect(() => ensureJournal(dir, "0x00000000000000000000000000000000000000bB", false)).toThrow(/belongs to/);
  });

  it("ADR-010 R2: a legacy marker-only journal upgrades only with the operator flag; a v2 journal missing a file never does", async () => {
    const { ensureJournal } = await import("../src/server.js");
    const { mkdtempSync, writeFileSync, readFileSync, existsSync, unlinkSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const a = "0x00000000000000000000000000000000000000Aa";
    const legacy = mkdtempSync(join(tmpdir(), "cos-legacy-"));
    writeFileSync(join(legacy, "journal.json"), JSON.stringify({ address: a, createdAt: "2026-11-24T09:38:38.898Z", fresh: "COSIGNER_ALLOW_FRESH_JOURNAL" }));
    expect(() => ensureJournal(legacy, a, false)).toThrow(/legacy .* COSIGNER_JOURNAL_UPGRADE=yes/);
    expect(() => ensureJournal(legacy, "0x00000000000000000000000000000000000000bB", false, undefined, true)).toThrow(/belongs to/);
    // only ONE file present = the share co-signed and the other file was lost: never "upgrade" that away
    const half = mkdtempSync(join(tmpdir(), "cos-half-"));
    writeFileSync(join(half, "journal.json"), JSON.stringify({ address: a }));
    writeFileSync(join(half, "signed.jsonl"), "");
    expect(() => ensureJournal(half, a, false, undefined, true)).toThrow(/journal incomplete: cosigned.jsonl/);
    ensureJournal(legacy, a, false, undefined, true);
    expect(existsSync(join(legacy, "signed.jsonl")) && existsSync(join(legacy, "cosigned.jsonl"))).toBe(true);
    expect(JSON.parse(readFileSync(join(legacy, "journal.json"), "utf8"))).toMatchObject({ address: a, v: 2, upgraded: "COSIGNER_JOURNAL_UPGRADE" });
    // after the upgrade the journal is v2: losing a file is a real loss again, and the flag cannot paper over it
    unlinkSync(join(legacy, "signed.jsonl"));
    expect(() => ensureJournal(legacy, a, false, undefined, true)).toThrow(/journal incomplete: signed.jsonl/);
    // fresh journals are v2 from the start
    const fresh = mkdtempSync(join(tmpdir(), "cos-fresh-"));
    ensureJournal(fresh, a, true);
    expect(JSON.parse(readFileSync(join(fresh, "journal.json"), "utf8")).v).toBe(2);
  });
});
