/** Phase 5: Accountability Card (DATA-FORMATS §12) + audit export (§13) — PURE functions over the ledger records; the 7
 *  former `it.todo`s are the first 7 tests below. Plus: liability template snapshots, provenance, determinism + golden
 *  files, CSV formula-injection fuzz, ADR-013 V3, dispute reasons, untrusted registration files. */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getAddress, keccak256, stringToBytes, type Address, type Hex } from "viem";
import {
  AUDIT_CSV_COLUMNS, AUDIT_EXPORT_COLUMNS, approvalTypeOf, auditExport, buildCard, checkedReason, csvCell, fixed6, isoUtc, liabilityLine, matchAuthorizedTransfer, parseExportCsv, parseExportJson,
  parseRegistrationFile, VERIFIER_VERSION, type AnchorRecord, type AuditExportInput, type CardInput, type ExportRow, type LiabilityKey, type MandateRecord, type PaymentRow, type ReservationIndexRecord, type VerifyResult,
} from "../src/index.js";

const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;
const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const PRINCIPAL = "0x476410BeD24520F0649530204E9B6f6B9c34bee0" as Address;
const MPC = "0x23c1c6544b8544859fb8615301c1A9b5F55e590B" as Address;

const mandate: MandateRecord = {
  mandateId: H(0x10), principal: PRINCIPAL, agentKey: A(0xa6), guardian: A(0x6a), payer: MPC, paymentChainId: 84532, token: A(0x05dc), budget: 5_000_000n, registerTx: H(0x11), revoked: false,
  terms: { maxPerPayment: 1_000_000n, approvalThreshold: 1_000_000n, allowedPayeeAgentIds: [1n, 2n, 3n], minReputation: 0, validAfter: 1_764_000_000n, validUntil: 1_764_086_400n, maxPayments: 0 },
};
const reservation: ReservationIndexRecord = {
  reservationKey: H(0x20), mandateId: H(0x10), checkoutHash: H(0x21), payeeAgentId: 3n, payTo: A(0x3), amount: 200_000n, authNonce: H(0x22), validBefore: 1_764_001_000n, cartHash: H(0x23),
  status: "Settled", reserveTx: H(0x24), reserveBlock: 100n, paymentTxHash: H(0x25), settleTx: H(0x26),
};
const anchor: AnchorRecord = { receiptHash: H(0x30), reservationKey: H(0x20), paymentRequestIdHash: H(0x31), mandateId: H(0x10), checkoutHash: H(0x21), paymentTxHash: H(0x25), rail: 0, acknowledged: true, anchorTx: H(0x32), anchorBlock: 105n, disputed: false };
const row = (o: Partial<PaymentRow> = {}): PaymentRow => ({
  network: "testnet", reservationKey: H(0x20), mandateId: H(0x10), checkoutHash: H(0x21), rail: "hsp", sellerAgentId: "3", payer: MPC, payTo: A(0x3), amount: "200000", paymentChainId: 84532,
  paymentTxHash: H(0x25), reserveTx: H(0x24), settleTx: H(0x26), anchorTx: H(0x32), receiptHash: H(0x30), acknowledged: true, disputed: false,
  hsp: { paymentRequestId: "cp-abc", flowId: "flow-1", mode: "mock", status: "payment-safe", attributionVerified: true, lastAt: "x", records: 3, lastResponseSha256: "00" },
  label: "HSP mock", countsAs: "hsp-mock", verified: true, ...o,
});
const verified = (ok = true, failedAt?: number): VerifyResult => ({
  ok, ...(failedAt ? { failedStep: failedAt } : {}),
  steps: [1, 2, 3, 4, 5].map((n) => ({ n: n as 1, name: `s${n}`, status: failedAt === undefined ? "pass" : n < failedAt ? "pass" : n === failedAt ? "fail" : "skip", detail: "", block: String(200 + n), rpcHost: "rpc.example" })),
  facts: { paymentTxFrom: A(0x9ba8), acknowledged: true, disputed: false },
});
const input = (o: Partial<CardInput> = {}): CardInput => ({
  network: "testnet", row: row(), mandate, reservation, anchor, receipt: { deliveryHash: H(0x40), issuedAt: 1_764_000_500n }, verify: verified(), reserveCall: { approvalSig: "0x", closedMandate: H(0x41) },
  config: { guardians: [A(0x6a)], payerMode: "mpc", cosigner: A(0xc0), cosignerScope: "local separate process — not 2-of-2 security" }, ...o,
});

describe("Accountability Card (Phase 5)", () => {
  it("authorized / requested / reserved / cosigned / paid / delivered / anchored sections from PaymentRow + MandateRecord", () => {
    const c = buildCard(input());
    expect(c.receiptHash).toBe(H(0x30));
    expect(c.authorized).toEqual({ principal: PRINCIPAL, mandateId: H(0x10), mandateTx: H(0x11), budget: "5.00", approval: "mandate" });
    expect(c.requested).toEqual({ agentKey: getAddress(A(0xa6)), closedMandate: H(0x41) });
    expect(c.reserved).toEqual({ guardian: getAddress(A(0x6a)), reserveTx: H(0x24) });
    expect(c.cosigned).toMatchObject({ mode: "mpc", status: "co-signed (chain-proven)", cosigner: getAddress(A(0xc0)), rulesPassed: null, rulesSource: "none" });
    // ADR-015: rulesPassed only from a MATCHING record with a valid count; seller id chain-verified only if step 3 compared it
    const ap = { at: "x", kind: "transfer", from: MPC, nonce: H(0x22), reservationKey: H(0x20), rulesPassed: 11 };
    expect(buildCard(input({ approvals: [ap] })).cosigned).toMatchObject({ rulesPassed: 11, rulesSource: "co-signer records" });
    expect(buildCard(input({ approvals: [{ ...ap, rulesPassed: 99 }] })).cosigned.rulesPassed).toBeNull();
    expect(buildCard(input({ approvals: [{ ...ap, nonce: H(0x99) }] })).cosigned.rulesPassed).toBeNull();
    expect(buildCard(input({ approvals: [{ ...ap, nonce: 7 as never }] })).cosigned.rulesPassed).toBeNull(); // malformed feed: no crash
    expect(c.provenance["delivered.sellerAgentId"]!.source).toBe("chain"); // fixture verify has no payeeAgentId fact
    const v3 = verified();
    v3.facts.payeeAgentId = 3n;
    expect(buildCard(input({ verify: v3 })).provenance["delivered.sellerAgentId"]!.source).toBe("chain-verified");
    // a local (single-key) payer never shows a co-signer
    expect(buildCard(input({ config: { guardians: [A(0x6a)], payerMode: "local", cosigner: A(0xc0) } })).cosigned).toMatchObject({ status: "single key (no co-signer)", cosigner: "none (no co-signer for this payer)" });
    // unread calldata: closedMandate is "unknown", never another hash
    expect(buildCard(input({ reserveCall: undefined })).requested.closedMandate).toBe("unknown");
    expect(c.paid).toEqual({ hsp: { paymentRequestId: "cp-abc", flowId: "flow-1", status: "payment-safe", attributionVerified: true, label: "HSP mock" }, tx: H(0x25), paymentChainId: 84532, amount: "0.20" });
    expect(c.delivered).toEqual({ sellerAgentId: "3", deliveryHash: H(0x40), acknowledged: true, disputed: false });
    expect(c.anchored).toEqual({ anchorTx: H(0x32) });
    // provenance: step-checked fields are chain-verified (with step + block + host); HSP fields are OUR records
    expect(c.provenance["paid.tx"]).toMatchObject({ source: "chain-verified", step: 4, block: "204", rpcHost: "rpc.example" });
    expect(c.provenance["receiptHash"]).toMatchObject({ source: "chain-verified", step: 1 });
    expect(c.provenance["paid.hsp"]!.source).toBe("records");
    expect(c.provenance["paid.hsp"]!.note).toMatch(/from our records \(not verified in this browser\).*HSP mock/);
    expect(c.provenance["cosigned.mode"]!.source).toBe("config");
    for (const p of Object.values(c.provenance)) expect(["chain-verified", "chain", "config", "records"]).toContain(p.source);
  });

  it("liability line from fixed templates only (no LLM), names the seller agent that signed the delivery", () => {
    const c = buildCard(input());
    expect(c.liability).toContain("seller agent #3 signed delivery 0x" + "0".repeat(62) + "40 and is accountable for its content");
    expect(c.liability).toContain("not a legal finding");
    expect(c.liability).toContain(`Authorized by principal ${PRINCIPAL} up to 5.00 USDC`);
    // every combination of the key renders from the fixed fragments (snapshot)
    const lines: string[] = [];
    const f = { principal: PRINCIPAL, budget: "5.00", amount: "0.20", sellerAgentId: "3", deliveryHash: H(0x40), disputeTx: H(0x50) };
    for (const label of ["hsp-live", "hsp-mock", "hsp-unverified", "direct", "rehearsal-hsp", "rehearsal-direct"] as const)
      for (const approval of ["threshold-approval", "mandate"] as const)
        for (const acknowledged of [true, false]) for (const disputed of [true, false]) for (const verified of [true, false])
          for (const cosign of ["co-signed (chain-proven)", "single key (no co-signer)", "not proven"] as const) lines.push(`${[label, approval, acknowledged, disputed, verified, cosign].join("|")} → ${liabilityLine({ label, approval, acknowledged, disputed, verified, cosign } as LiabilityKey, f)}`);
    expect(lines).toHaveLength(288);
    expect(lines.join("\n")).toMatchSnapshot();
    // nothing but validated hex / integers / decimals may enter the sentence
    expect(() => liabilityLine({ label: "direct", approval: "mandate", acknowledged: true, disputed: false, verified: true, cosign: "not proven" }, { ...f, sellerAgentId: "3 <img src=x>" })).toThrow(/integer/);
    expect(() => liabilityLine({ label: "direct", approval: "mandate", acknowledged: true, disputed: false, verified: true, cosign: "not proven" }, { ...f, deliveryHash: "0xnothex" })).toThrow(/hex/);
  });

  it("approval = threshold-approval iff the reservation carried an approval signature", () => {
    expect(approvalTypeOf({ amount: 1_500_000n, approvalThreshold: 1_000_000n, approvalSig: "0x1234" })).toBe("threshold-approval");
    expect(approvalTypeOf({ amount: 1_500_000n, approvalThreshold: 1_000_000n, approvalSig: "0x" })).toBe("mandate");
    // ADR-015 a-L1: above the threshold reserve() REQUIRES and checks the principal's signature — a Settled reservation proves it
    expect(approvalTypeOf({ amount: 1_500_000n, approvalThreshold: 1_000_000n })).toBe("threshold-approval");
    expect(approvalTypeOf({ amount: 1_500_000n })).toBe("mandate"); // terms unknown → never claimed
    expect(approvalTypeOf({ amount: 500_000n, approvalThreshold: 1_000_000n, approvalSig: "0x1234" })).toBe("mandate"); // below the threshold: the contract never checked it
    const c = buildCard(input({ reservation: { ...reservation, amount: 1_500_000n }, reserveCall: { approvalSig: "0xabcd", closedMandate: H(0x41) } }));
    expect(c.authorized.approval).toBe("threshold-approval");
    expect(c.liability).toContain("the principal signed an approval");
  });

  it("a mock / rehearsal row's card carries its honest label", () => {
    const mock = buildCard(input());
    expect(mock.label).toBe("HSP mock");
    expect(mock.paid.hsp!.label).toBe("HSP mock");
    expect(mock.liability).toContain("HSP mock (not an HSP payment)");
    expect(mock.liability).not.toMatch(/settled through HSP;/);
    const reh = buildCard(input({ network: "rehearsal", row: row({ network: "rehearsal", label: "local rehearsal · HSP mock", countsAs: "rehearsal" }) }));
    expect(reh.label).toBe("local rehearsal · HSP mock");
    expect(reh.liability.startsWith("Local rehearsal (not a public chain): ")).toBe(true);
    const direct = buildCard(input({ row: row({ rail: "direct-hsk", label: "direct HSK rail (not HSP)", countsAs: "direct", paymentChainId: 133 }) }));
    expect(direct.paid.hsp).toBeUndefined();
    expect(direct.liability).toContain("direct HSK rail (not HSP)");
    // a live-looking row that is NOT verified this session: "HSP (unverified)", never "HSP"
    const unv = buildCard(input({ row: row({ hsp: { ...row().hsp!, mode: "live" }, label: "HSP (unverified)", countsAs: "none" }), verify: undefined }));
    expect(unv.paid.hsp!.label).toBe("HSP (unverified)");
    expect(unv.verified).toBe(false);
    expect(unv.liability).toContain("Not verified in this browser");
    expect(unv.provenance["paid.tx"]).toMatchObject({ source: "chain", note: expect.stringMatching(/not verified in this session$/) });
    expect(unv.cosigned.status).toBe("not proven");
  });
});

const exportRow = (n: number, o: Partial<ExportRow> = {}): ExportRow => ({
  issuedAt: 1_764_000_000n + BigInt(n), rail: "hsp", sellerAgentId: "3", sellerName: "EN→KR Translation Agent", amount: 200_000n, paymentChainId: 84532, paymentTx: H(0x100 + n),
  hsp: { paymentRequestId: `cp-${n}`, flowId: `flow-${n}`, status: "payment-safe", mode: "mock" }, reserveTx: H(0x200 + n), settleTx: H(0x300 + n), anchorTx: H(0x400 + n), receiptHash: H(0x500 + n),
  deliveryHash: H(0x600 + n), acknowledged: true, disputed: false, approvalType: "mandate", verified: true, label: "HSP mock", ...o,
});
const exportInput = (o: Partial<AuditExportInput> = {}): AuditExportInput => ({
  network: "testnet", networkLabel: "HSK testnet", asOf: { hskChainId: 133, hskBlock: 12_345_678n, hskBlockTime: 1_764_001_234n, paymentBlocks: { "84532": "9999" } }, generationId: "20261124180354-055ecd",
  mandate: { mandateId: H(0x10), principal: PRINCIPAL, agentKey: A(0xa6), guardian: A(0x6a), payer: MPC, paymentChainId: 84532, token: A(0x05dc), registerTx: H(0x11), revoked: false, budget: 5_000_000n, spent: 600_000n, reserved: 200_000n, terms: mandate.terms! },
  rows: [exportRow(2), exportRow(1, { rail: "direct-hsk", hsp: undefined, paymentChainId: 133, label: "direct HSK rail (not HSP)", disputed: true }), exportRow(3, { approvalType: "threshold-approval", amount: 1_500_000n })],
  ...o,
});

describe("audit export (Phase 5)", () => {
  it("the CSV columns are fixed by DATA-FORMATS §13 (+ label)", () => {
    expect(AUDIT_CSV_COLUMNS).toHaveLength(20);
    expect(AUDIT_EXPORT_COLUMNS.slice(0, 20)).toEqual([...AUDIT_CSV_COLUMNS]);
    expect(AUDIT_EXPORT_COLUMNS.at(-1)).toBe("label");
  });

  it("header block: mandate fields, principal, budget / spent / remaining, export time, verifier version, honest-scope labels", () => {
    const e = auditExport(exportInput());
    const h = parseExportJson(e.json).header as Record<string, unknown>;
    expect(h).toMatchObject({ kind: "chainpe.audit-export", schema: 1, verifierVersion: VERIFIER_VERSION, network: "testnet", principal: PRINCIPAL, budget: "5.00", spent: "0.60", reserved: "0.20", remaining: "4.20", remainingRaw: "4200000", exportTime: "2025-11-24T16:20:34Z", generationId: "20261124180354-055ecd" });
    expect((h.asOf as Record<string, unknown>).hskBlock).toBe("12345678");
    expect((h.mandate as Record<string, unknown>)).toMatchObject({ mandateId: H(0x10), payer: MPC, approvalThreshold: "1.00", allowedPayeeAgentIds: ["1", "2", "3"] });
    const labels = h.labels as string[];
    expect(labels.some((l) => /HSP mock rows .* NOT HSP payments/.test(l))).toBe(true);
    expect(labels.some((l) => /direct HSK rail rows are not HSP payments/.test(l))).toBe(true);
    expect(labels.some((l) => /from our records/.test(l))).toBe(true);
    expect(e.csv.split("\n").filter((l) => l.startsWith("\"# ")).length).toBeGreaterThan(20);
    expect(e.csv).toContain('"# remaining: 4.20"\n');
    expect(e.csv).toContain(`"# verifierVersion: ${VERIFIER_VERSION}"\n`);
    // ADR-015 a-M3: settled-but-unanchored payments are in `spent` without a row — the header says so
    const u = parseExportJson(auditExport(exportInput({ unanchored: { count: 1, amount: 200_000n } })).json).header;
    expect(u).toMatchObject({ settledNotAnchored: 1, settledNotAnchoredRaw: "200000" });
    expect((u.labels as string[]).some((l) => /1 settled payment\(s\) \(0\.20 USDC\) whose receipt was not yet anchored/.test(l))).toBe(true);
    // ADR-015 c-M1: a tampered pointer cannot inject into the header; every header line is ONE quoted cell
    expect(() => auditExport(exportInput({ generationId: 'x,"=HYPERLINK(""https://evil"")"' }))).toThrow(/generationId/);
    expect(() => auditExport(exportInput({ asOf: { ...exportInput().asOf, paymentBlocks: { "84532": '1,"=1+1"' } } }))).toThrow(/paymentBlocks/);
    for (const l of e.csv.split("\n").filter((x) => x.includes("# "))) expect(l).toMatch(/^"# [^\n]*"$/);
    // a huge validUntil (uint64 max) prints raw seconds instead of throwing
    expect(isoUtc(18_446_744_073_709_551_615n)).toBe("18446744073709551615 (unix seconds)");
    // rehearsal says so in the header
    expect((parseExportJson(auditExport(exportInput({ network: "rehearsal" })).json).header.labels as string[])[0]).toMatch(/local rehearsal/);
  });

  it("every row re-verifiable (receiptHash + tx links); CSV cells neutralised against formula injection", () => {
    const e = auditExport(exportInput({ rows: [exportRow(1, { sellerName: '=HYPERLINK("http://evil","x")' }), exportRow(2, { sellerName: "+SUM(A1)" }), exportRow(3, { sellerName: "line1\nline2,\"q\"" })] }));
    const rows = parseExportCsv(e.csv);
    expect(rows).toHaveLength(3);
    for (const r of rows) for (const k of ["receiptHash", "paymentTx", "reserveTx", "settleTx", "anchorTx", "deliveryHash"]) expect(r[k]).toMatch(/^0x[0-9a-f]{64}$/);
    expect(rows[0]!.sellerName).toBe(`'=HYPERLINK("http://evil","x")`);
    expect(rows[1]!.sellerName).toBe("'+SUM(A1)");
    expect(rows[2]!.sellerName).toBe('line1 line2,"q"');
    expect(rows.map((r) => r.hspStatus)).toEqual(["payment-safe (HSP mock)", "payment-safe (HSP mock)", "payment-safe (HSP mock)"]);
    expect(parseExportJson(e.json).rows.map((r) => r.receiptHash)).toEqual([H(0x501), H(0x502), H(0x503)]);
  });

  it("client-side generation from chain data equals the cron's export (same inputs → byte-identical, order-independent)", () => {
    const a = auditExport(exportInput());
    const b = auditExport(exportInput({ rows: [...exportInput().rows].reverse() }));
    expect(b.csv).toBe(a.csv);
    expect(b.json).toBe(a.json);
    expect(a.csvSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(a.fileBase).toBe(`chainpe-export-${H(0x10)}-b12345678`);
    expect(a.csv.endsWith("\n") && !a.csv.includes("\r")).toBe(true);
    expect(a.json.endsWith("}\n")).toBe(true);
    // rows sorted by (issuedAt, receiptHash)
    expect(parseExportJson(a.json).rows.map((r) => r.issuedAt)).toEqual(["2025-11-24T16:00:01Z", "2025-11-24T16:00:02Z", "2025-11-24T16:00:03Z"]);
    // the apps/web ↔ ledger:cron byte equality over real code paths is in apps/web/test/statement.test.ts + Playwright
  });

  it("golden files: the bytes for a fixed input never change without a VERIFIER_VERSION bump", () => {
    const e = auditExport(exportInput());
    const dir = new URL("./golden/", import.meta.url);
    if (process.env.UPDATE_GOLDEN === "1" || !existsSync(new URL("export.csv", dir))) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(new URL("export.csv", dir), e.csv);
      writeFileSync(new URL("export.json", dir), e.json);
    }
    expect(e.csv).toBe(readFileSync(new URL("export.csv", dir), "utf8"));
    expect(e.json).toBe(readFileSync(new URL("export.json", dir), "utf8"));
    expect(readFileSync(new URL("export.csv", dir), "utf8")).toContain(VERIFIER_VERSION);
  });

  it("CSV fuzz: no hostile seller name ever yields a cell a spreadsheet evaluates, breaks a row or shifts a column", () => {
    const seeds = ["=", "+", "-", "@", "\t", "\r", " =", "  +", "＝", "＋", "－", "＠", '"', "\n", ",", "=cmd|' /C calc'!A0", "@SUM(1)", "-2+3", "=1\n=2"];
    let x = 0x9e3779b9;
    const rnd = () => ((x = (x * 1103515245 + 12345) >>> 0), x);
    const alphabet = ['=', '+', '-', '@', '"', ',', '\n', '\r', '\t', ' ', 'a', '1', '|', '!', '(', ')', '＝', '<', '>'];
    const names = [...seeds];
    for (let i = 0; i < 400; i++) names.push(Array.from({ length: 1 + (rnd() % 12) }, () => alphabet[rnd() % alphabet.length]).join(""));
    for (const name of names) {
      const cell = csvCell(name);
      const inner = cell.slice(1, -1).replace(/""/g, '"');
      expect(cell.startsWith('"') && cell.endsWith('"')).toBe(true);
      expect(/[\r\n]/.test(cell)).toBe(false);
      expect(/^\s*[=+\-@＝＋－＠]|^[\t\r]/.test(inner)).toBe(false);
      const e = auditExport(exportInput({ rows: [exportRow(1, { sellerName: name })] }));
      const parsed = parseExportCsv(e.csv);
      expect(parsed).toHaveLength(1);
      expect(Object.keys(parsed[0]!)).toEqual([...AUDIT_EXPORT_COLUMNS]);
      expect(parsed[0]!.receiptHash).toBe(H(0x501));
    }
  });

  it("formatting helpers are exact and locale-free", () => {
    expect(fixed6(200_000n)).toBe("0.20");
    expect(fixed6(1_234_567n)).toBe("1.234567");
    expect(fixed6(5_000_000n)).toBe("5.00");
    expect(fixed6("10")).toBe("0.00001");
    expect(isoUtc(0)).toBe("1970-01-01T00:00:00Z");
  });
});

describe("ADR-013 V3: Transfer bound to its AuthorizationUsed (batch txs)", () => {
  const used = (nonce: Hex) => ({ eventName: "AuthorizationUsed", args: { authorizer: MPC, nonce } });
  const tr = (to: Address, value: bigint) => ({ eventName: "Transfer", args: { from: MPC, to, value } });
  const p = { payer: MPC, payTo: A(3), amount: 200_000n, nonce: H(0x22) };
  it("binds only the Transfer that immediately follows the reserved nonce's AuthorizationUsed", () => {
    expect(matchAuthorizedTransfer([used(H(0x22)), tr(A(3), 200_000n)], p)).toEqual({ transfer: true, used: true, bound: true, otherPayerTransfers: 0 });
    // batch: the reserved nonce authorised a transfer elsewhere; an unrelated Transfer of the same amount sits later
    const batch = [used(H(0x22)), tr(A(0xbad), 200_000n), used(H(0x99)), tr(A(3), 200_000n)];
    expect(matchAuthorizedTransfer(batch, p)).toMatchObject({ transfer: true, used: true, bound: false });
    // a second payer transfer in the same tx is reported
    expect(matchAuthorizedTransfer([used(H(0x22)), tr(A(3), 200_000n), used(H(0x23)), tr(A(4), 1n)], p)).toMatchObject({ bound: true, otherPayerTransfers: 1 });
  });
});

describe("dispute reasons (ADR-014 D3) and untrusted registration files", () => {
  it("a reason is shown only when its bytes hash to the on-chain reasonHash and name this receipt", () => {
    const reason = JSON.stringify({ code: "wrong_content", note: "translation was empty ‮<script>alert(1)</script>", receiptHash: H(0x30) });
    const rh = keccak256(stringToBytes(reason));
    const ok = checkedReason({ reasonJson: reason, reasonHash: rh, receiptHash: H(0x30) });
    expect(ok).toMatchObject({ ok: true, code: "wrong_content" });
    expect((ok as { note: string }).note).not.toContain("‮");
    expect(checkedReason({ reasonJson: reason + " ", reasonHash: rh, receiptHash: H(0x30) }).ok).toBe(false);
    expect(checkedReason({ reasonHash: rh, receiptHash: H(0x30) })).toEqual({ ok: false, why: `reason not published · reasonHash ${rh}` });
    expect(checkedReason({ reasonJson: reason, reasonHash: rh, receiptHash: H(0x31) }).ok).toBe(false);
  });
  it("registration files: text capped and cleaned, only https endpoints, never throws", () => {
    const f = { type: "x", name: "<img src=x onerror=alert(1)>\u0000‮" + "A".repeat(200), description: "d", image: "javascript:alert(1)", services: [{ name: "web", endpoint: "javascript:alert(1)" }, { name: "A2A", endpoint: "https://ok.example/card.json", version: "0.3.0" }], "io.chainpe": { settlement: "hsp", priceUsd: "0.50" } };
    const v = parseRegistrationFile(`data:application/json;base64,${Buffer.from(JSON.stringify(f)).toString("base64")}`)!;
    expect(v.name!.length).toBeLessThanOrEqual(80);
    expect(v.name).not.toMatch(/[\u0000‮]/);
    expect(v.image).toBeUndefined();
    expect(v.services).toEqual([{ name: "web" }, { name: "A2A", endpoint: "https://ok.example/card.json", version: "0.3.0" }]);
    expect(parseRegistrationFile("data:application/json,{not json")).toBeUndefined();
    expect(parseRegistrationFile("https://x.example/a.json")).toBeUndefined();
  });
});
