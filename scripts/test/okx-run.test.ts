/**
 * G4 (OKX-PLAN step 2, ADR-030): the pure parts of the OKX real-payment run — config refusals (which path may run), the K4
 * drain gate (fail closed), the second Guardian's env (no signer secrets leak in, Eth Sepolia only), and the probe
 * record's redaction on real-shaped CLI output.
 */
import { describe, expect, it } from "vitest";
import { TERMINAL } from "@chainpe/guardian";
import { drainGate, FINAL_STATES, okxGuardianEnv, okxPath, redactCliOutput } from "../lib/okx-run.js";

const W = "0x1111111111111111111111111111111111111111";

describe("okx run: which path (config refusals)", () => {
  it("rehearsal is always the labelled mock; off rehearsal only OKX_MODE=cli with a wallet, Eth Sepolia only, no mock key", () => {
    expect(okxPath({ OKX_MODE: "cli", OKX_WALLET_ADDRESS: W }, { rehearsal: true })).toEqual({ kind: "rehearsal-mock", label: "okx (mock — no API key)" });
    expect(okxPath({}, { rehearsal: false })).toMatchObject({ kind: "owner-task", reason: expect.stringMatching(/OKX_MODE=cli is not set/) });
    expect(okxPath({ OKX_MODE: "mock" }, { rehearsal: false }).kind).toBe("owner-task");
    expect(okxPath({ OKX_MODE: "cli" }, { rehearsal: false })).toMatchObject({ kind: "owner-task", reason: expect.stringMatching(/OKX_WALLET_ADDRESS/) });
    expect(okxPath({ OKX_MODE: "cli", OKX_WALLET_ADDRESS: W, OKX_MOCK_KEY: `0x${"1".repeat(64)}` }, { rehearsal: false })).toMatchObject({ kind: "owner-task", reason: expect.stringMatching(/no silent mock/) });
    expect(okxPath({ OKX_MODE: "cli", OKX_WALLET_ADDRESS: W, OKX_CHAIN_IDS: "11155111,84532" }, { rehearsal: false })).toMatchObject({ kind: "owner-task", reason: expect.stringMatching(/must be 11155111/) });
    expect(okxPath({ OKX_MODE: "cli", OKX_WALLET_ADDRESS: W, OKX_CLI_VERSION: "onchainos 2.3.1" }, { rehearsal: false })).toEqual({ kind: "cli", label: "okx", wallet: W, chainIds: [11155111], cliVersion: "onchainos 2.3.1", bin: "onchainos" });
  });
});

describe("okx run: K4 drain gate (the two Guardians share the HSK writer key)", () => {
  it("the final states are exactly the Guardian's TERMINAL set", () => {
    expect([...FINAL_STATES].sort()).toEqual([...TERMINAL].sort());
  });
  it("passes only with every record final and /try paused or not running", () => {
    expect(drainGate({ payments: [{ state: "RECEIPTED" }, { state: "REFUSED" }], sandbox: "paused" })).toEqual({ ok: true, reasons: [] });
    expect(drainGate({ payments: [], sandbox: "none" }).ok).toBe(true);
  });
  it("refuses a non-final record (SETTLED still needs its anchor), a running /try, and anything unreadable", () => {
    const g = drainGate({ payments: [{ checkoutHash: "0xabcdef0123456789", state: "SETTLED" }, { state: "RECEIPTED" }], sandbox: "running" });
    expect(g.ok).toBe(false);
    expect(g.reasons.join(" ")).toMatch(/1 non-final record.*SETTLED/);
    expect(g.reasons.join(" ")).toMatch(/\/try is not paused/);
    expect(drainGate({ payments: "unreachable", sandbox: "paused" })).toMatchObject({ ok: false, reasons: [expect.stringMatching(/fail closed/)] });
    expect(drainGate({ payments: [], sandbox: "unreachable" })).toMatchObject({ ok: false, reasons: [expect.stringMatching(/fail closed/)] });
  });
  it("M1/M2: a full page, a FAILED row (owner decision), a remote Guardian without its sandbox URL, a pending writer tx → refused", () => {
    expect(drainGate({ payments: Array(200).fill({ state: "RECEIPTED" }), limit: 200, sandbox: "paused" }).reasons.join()).toMatch(/full page/);
    expect(drainGate({ payments: [{ state: "FAILED" }], sandbox: "paused" }).reasons.join()).toMatch(/FAILED record.*owner decision/);
    expect(drainGate({ payments: [], sandbox: "none", remote: true }).reasons.join()).toMatch(/OKX_MAIN_SANDBOX_URL/);
    expect(drainGate({ payments: [], sandbox: "paused", writerNonce: { latest: 7, pending: 8 } }).reasons.join()).toMatch(/1 pending tx/);
    expect(drainGate({ payments: [{ state: "RECEIPTED" }], limit: 200, sandbox: "paused", remote: true, writerNonce: { latest: 8, pending: 8 } }).ok).toBe(true);
  });
});

describe("okx run: the second Guardian's env", () => {
  const main = ["# comment", "GUARDIAN_PORT=8787", "GUARDIAN_DB_PATH=/x/g.db", "SIGNER_BACKEND=mpc", "MPC_SHARE_A_PATH=/x/a", "MPC_SHARE_A_PASSPHRASE=p", "COSIGNER_URL=wss://h", "COSIGNER_REMOTE_URL=wss://r", "GUARDIAN_TLS_KEY=/k", "COSIGNER_CERT_SHA256=aa", "PAYER_PRIVATE_KEY=0x1", "OKX_MOCK_KEY=0x2", "HSP_MODE=live", "HSK_CHAIN_ID=177", "GUARDIAN_HSK_WRITER_KEY=0x3"].join("\n");
  it("cli: keeps the shared settings, drops every signer / port / DB / OKX line, sets its own port, DB and Eth Sepolia", () => {
    const e = okxGuardianEnv(main, { port: 8788, dbPath: "/o/okx.db", snapshotFile: "/o/s.jsonl", mode: "cli", wallet: W, chainIds: [11155111], cliVersion: "onchainos 2.3.1", bin: "onchainos", journalPath: "/o/j.jsonl" });
    const lines = e.trim().split("\n");
    for (const bad of ["SIGNER_BACKEND=mpc", "MPC_SHARE_A_PASSPHRASE=p", "COSIGNER_URL=wss://h", "COSIGNER_REMOTE_URL=wss://r", "GUARDIAN_TLS_KEY=/k", "PAYER_PRIVATE_KEY=0x1", "OKX_MOCK_KEY=0x2", "GUARDIAN_PORT=8787", "GUARDIAN_DB_PATH=/x/g.db"]) expect(lines).not.toContain(bad);
    for (const good of ["HSP_MODE=live", "HSK_CHAIN_ID=177", "GUARDIAN_HSK_WRITER_KEY=0x3", "GUARDIAN_PORT=8788", "GUARDIAN_DB_PATH=/o/okx.db", "SIGNER_BACKEND=okx", "OKX_MODE=cli", "OKX_CLI_VERSION=onchainos 2.3.1", `OKX_WALLET_ADDRESS=${W}`, "OKX_CHAIN_IDS=11155111", "OKX_JOURNAL_PATH=/o/j.jsonl"]) expect(lines).toContain(good);
  });
});

describe("okx run: the probe record is redacted (real-shaped CLI output)", () => {
  it("keeps the shape; drops signatures, addresses, tokens, e-mails and session material", () => {
    const sig = `0x${"ab".repeat(65)}`;
    const r = redactCliOutput({ command: "wallet sign-message", exitCode: 0, stdout: `progress…\n${JSON.stringify({ ok: true, data: [{ signature: sig, from: W, to: "0x2222222222222222222222222222222222222222", sessionCert: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA", email: "owner@example.com" }] })}`, stderr: `note for owner@example.com token eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJl` }, W);
    expect(r.stdout).toEqual({ ok: true, data: [{ signature: "<sig65>", from: "<string>", to: "<string>", sessionCert: "<string>", email: "<string>" }] });
    // M4: pretty-printed JSON, numbers under unknown keys, a known key holding the wallet
    const pretty = redactCliOutput({ command: "wallet status", exitCode: 0, stdout: JSON.stringify({ ok: true, data: { addresses: [{ address: W, chainIndex: "11155111" }], uid: 123456, phone: 821012345678, loginIp: "1.2.3.4", nickname: "kim" } }, null, 2), stderr: "Bearer abc.def" }, W);
    expect(pretty.stdout).toEqual({ ok: true, data: { addresses: [{ address: "<OKX_WALLET_ADDRESS>", chainIndex: "11155111" }], uid: "<number>", phone: "<number>", loginIp: "<string>", nickname: "<string>" } });
    expect(pretty.stderr).toBe("Bearer <token>");
    const nj = redactCliOutput({ command: "x", exitCode: 1, stdout: 'warn "uid": 42, "status": "confirming", call +82 10 1234 5678', stderr: "" });
    expect(JSON.stringify(nj.stdout)).not.toMatch(/42|1234/);
    expect(JSON.stringify(nj.stdout)).toMatch(/confirming/);
    expect(r.stderr).not.toMatch(/example\.com|eyJ/);
    const c = redactCliOutput({ command: "wallet sign-message", exitCode: 0, stdout: JSON.stringify({ ok: true, data: { status: "confirming", scene: "approval_code_sent" } }), stderr: "" });
    expect(c.stdout).toEqual({ ok: true, data: { status: "confirming", scene: "approval_code_sent" } });
    expect(redactCliOutput({ command: "--version", exitCode: 0, stdout: "onchainos 2.3.1\n", stderr: "" }).stdout).toEqual({ nonJson: ["onchainos 2.3.1"] });
  });
});

describe("okx run: the mainnet gate line", () => {
  it("only an exact line of its own counts", async () => {
    const { hasGateLine } = await import("../lib/okx-run.js");
    expect(hasGateLine("x\nMAINNET_DEPLOY: APPROVED\ny", "MAINNET_DEPLOY: APPROVED")).toBe(true);
    expect(hasGateLine("- `MAINNET_DEPLOY: APPROVED` on its own line", "MAINNET_DEPLOY: APPROVED")).toBe(false);
    expect(hasGateLine("MAINNET_DEPLOY: APPROVED later", "MAINNET_DEPLOY: APPROVED")).toBe(false);
    expect(hasGateLine("    MAINNET_DEPLOY: APPROVED", "MAINNET_DEPLOY: APPROVED")).toBe(false); // an indented (code-block) line never counts
  });
});
