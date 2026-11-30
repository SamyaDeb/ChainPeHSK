/**
 * The `okx` signer backend against the RECORDED CONTRACT of the `onchainos` CLI (docs/reference/okx/; P1-1, ADR-020 D3):
 * output parsing, argv-only invocation (no shell: hostile typed-data strings stay inert), one signature per
 * (kind, authorizer, nonce) across restarts, retries only on transport errors, chain allowlist, recovery check,
 * detection-only flags, and the config gates (explicit mode, testnet only).
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { buildTransferWithAuthorization, randomBytes32 } from "@chainpe/core";
import { hashTypedData } from "viem";
import { cliConfirmScene, OkxConfirmPendingError, OkxConfirmTimeoutError, okxSigner, okxTypedDataJson, onchainosCli, parseCliAddresses, parseCliSignature, recordedOkxCli, type OkxCli, type OkxRawOutput } from "../src/signers/okx.js";
import { loadGuardianConfig } from "../src/config.js";

const FAKE = fileURLToPath(new URL("./okx-contract/fake-onchainos.mjs", import.meta.url));
const key = generatePrivateKey();
const acct = privateKeyToAccount(key);
const SEP = 11155111;
const usdc = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238" as const;
const ctx = { reserveTxHash: `0x${"1".repeat(64)}` as `0x${string}`, reservationKey: `0x${"2".repeat(64)}` as `0x${string}` };
const transfer = (o: { nonce?: `0x${string}`; value?: bigint; chainId?: number; from?: `0x${string}` } = {}) =>
  buildTransferWithAuthorization({ token: { address: usdc, name: "USDC", version: "2", chainId: o.chainId ?? SEP }, from: o.from ?? acct.address, to: "0x000000000000000000000000000000000000bEEF", value: o.value ?? 10_000n, validBefore: BigInt(Math.floor(Date.now() / 1000) + 3600), nonce: o.nonce ?? randomBytes32() });

describe("okx recorded contract: CLI output parsing", () => {
  it("accepts the three recorded envelopes, refuses everything else", () => {
    const sig = `0x${"ab".repeat(65)}`;
    for (const o of [{ ok: true, data: [{ signature: sig }] }, { ok: true, data: { signature: sig } }, { signature: sig }]) expect(parseCliSignature(JSON.stringify(o))).toBe(sig);
    expect(() => parseCliSignature(JSON.stringify({ ok: false, error: "session expired, please login again" }))).toThrow(/session expired/);
    expect(() => parseCliSignature(JSON.stringify({ ok: true, data: [{ signature: "0x1234" }] }))).toThrow(/65-byte/);
    expect(() => parseCliSignature("not json")).toThrow(/not JSON/);
    expect(parseCliAddresses(JSON.stringify({ ok: true, data: { addresses: [{ address: acct.address }, "junk", { address: "0x12" }] } }))).toEqual([acct.address]);
    // onchainos 4.6.13 needs eth_signTypedData_v4 JSON: types.EIP712Domain present, canonical order, same digest
    const typed = { domain: { name: "USDC", version: "2", chainId: 11155111n, verifyingContract: acct.address }, types: { TransferWithAuthorization: [{ name: "from", type: "address" }, { name: "value", type: "uint256" }] }, primaryType: "TransferWithAuthorization", message: { from: acct.address, value: 10_000n } };
    const j = JSON.parse(okxTypedDataJson(typed, 11155111));
    expect(j.types.EIP712Domain.map((f: { name: string }) => f.name)).toEqual(["name", "version", "chainId", "verifyingContract"]);
    expect(j.domain.chainId).toBe(11155111);
    expect(j.message.value).toBe("10000");
    expect(hashTypedData({ ...j, message: { ...j.message, value: 10_000n } })).toBe(hashTypedData(typed as never));
    // onchainos 4.6.13 `wallet addresses --chain 11155111` (live shape): data.evm[] of {address, chainIndex, chainName}, deduplicated
    expect(parseCliAddresses(JSON.stringify({ ok: true, data: { accountId: "x", bitcoin: [], evm: [{ address: acct.address.toLowerCase(), chainIndex: "11155111", chainName: "sepolia_eth" }, { address: acct.address, chainIndex: "1", chainName: "eth" }], solana: [] } }))).toEqual([acct.address]);
  });
});

describe("okx signer (real CLI wrapper, against the fake recorded CLI)", () => {
  it("signs Eth Sepolia USDC typed data; argv-only (a hostile typed-data string is passed literally); recovers", async () => {
    const log = join(mkdtempSync(join(tmpdir(), "okx-")), "argv.jsonl");
    try {
      const s = await okxSigner({ cli: onchainosCli({ bin: FAKE, env: { FAKE_OKX_KEY: key, FAKE_OKX_ARGV_LOG: log } }), chainAllowlist: [SEP] });
      expect(s.address).toBe(acct.address);
      expect(s.prevention).toBe(false);
      expect(s.label).toBe("okx");
      const sig = await s.signTransfer(transfer(), ctx);
      expect(sig).toMatch(/^0x[0-9a-f]{130}$/);
      const calls = readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as string[]);
      const sign = calls.find((a) => a[1] === "sign-message")!;
      expect(sign.slice(0, 8)).toEqual(["wallet", "sign-message", "--chain", String(SEP), "--from", acct.address, "--type", "eip712"]);
      expect(JSON.parse(sign[9]!).domain.chainId).toBe(SEP);
    } finally {
      /* nothing to restore: the child env is explicit */
    }
  });

  it("an expired OKX session is a refusal (no retry, no signature)", async () => {
    const s = await okxSigner({ cli: onchainosCli({ bin: FAKE, env: { FAKE_OKX_KEY: key, FAKE_OKX_EXPIRED: "1" } }), chainAllowlist: [SEP] });
    await expect(s.signTransfer(transfer(), ctx)).rejects.toThrow(/session expired/);
  });
});

describe("okx signer safety (recorded-contract mock)", () => {
  it("never signs twice for one reservation nonce: same digest → journalled signature (also after a restart); a different payload → refused", async () => {
    const journal = join(mkdtempSync(join(tmpdir(), "okxj-")), "journal.jsonl");
    let calls = 0;
    const s = await okxSigner({ cli: recordedOkxCli({ testKey: key, onCall: () => calls++ }), journalPath: journal, chainAllowlist: [SEP] });
    const nonce = randomBytes32();
    const t = transfer({ nonce });
    const a = await s.signTransfer(t, ctx);
    const b = await s.signTransfer(t, ctx);
    expect(b).toBe(a);
    expect(calls).toBe(1);
    const restarted = await okxSigner({ cli: recordedOkxCli({ testKey: key, onCall: () => calls++ }), journalPath: journal, chainAllowlist: [SEP] });
    expect(await restarted.signTransfer(t, ctx)).toBe(a);
    expect(calls).toBe(1);
    await expect(restarted.signTransfer(transfer({ nonce, value: 999_999n }), ctx)).rejects.toThrow(/already used for a different transfer payload/);
    expect(calls).toBe(1);
  });

  it("retries only transport errors (≤ 2, same digest); refuses foreign chains, foreign signers, a wrong recovered address", async () => {
    let calls = 0;
    const s = await okxSigner({ cli: recordedOkxCli({ testKey: key, failTimes: 2, onCall: () => calls++ }), chainAllowlist: [SEP] });
    expect(await s.signTransfer(transfer(), ctx)).toMatch(/^0x/);
    expect(calls).toBe(3);
    const s3 = await okxSigner({ cli: recordedOkxCli({ testKey: key, failTimes: 3 }), chainAllowlist: [SEP] });
    await expect(s3.signTransfer(transfer(), ctx)).rejects.toThrow(/Rate limited/);
    await expect(s.signTransfer(transfer({ chainId: 84532 }), ctx)).rejects.toThrow(/not allowed/);
    await expect(s.signTransfer(transfer({ from: "0x000000000000000000000000000000000000dEaD" }), ctx)).rejects.toThrow(/OKX payer is/);
    // a CLI that answers with another key's signature is caught by the recovery check
    const liar: OkxCli = { mode: "mock", addresses: async () => [acct.address], signTypedData: async (p) => recordedOkxCli({ testKey: generatePrivateKey() }).signTypedData({ ...p, from: privateKeyToAccount(generatePrivateKey()).address }).catch(() => `0x${"11".repeat(65)}` as `0x${string}`) };
    const sl = await okxSigner({ cli: liar, chainAllowlist: [SEP] });
    await expect(sl.signTransfer(transfer(), ctx)).rejects.toThrow();
    await expect(okxSigner({ cli: recordedOkxCli({ testKey: key }), expectedAddress: "0x000000000000000000000000000000000000dEaD" })).rejects.toThrow(/not an address of the logged-in OKX account/);
    expect((await okxSigner({ cli: recordedOkxCli({ testKey: key }) })).label).toBe("okx (mock — no API key)");
  });
});

describe("okx config gates", () => {
  const base = { GUARDIAN_API_TOKEN: "t".repeat(40), HSK_RPC_URL: "http://127.0.0.1:8545", HSK_CHAIN_ID: "133", MANDATE_REGISTRY: `0x${"1".repeat(40)}`, RECEIPT_REGISTRY: `0x${"2".repeat(40)}`, IDENTITY_REGISTRY: `0x${"3".repeat(40)}`, GUARDIAN_HSK_WRITER_KEY: `0x${"4".repeat(64)}`, GUARDIAN_DB_PATH: ":memory:", SIGNER_BACKEND: "okx" };
  it("requires an explicit mode; mock needs a test key; cli refuses a mock key; never on HSK mainnet; testnet chains only", () => {
    expect(() => loadGuardianConfig(base)).toThrow(/OKX_MODE/);
    expect(() => loadGuardianConfig({ ...base, OKX_MODE: "mock" })).toThrow(/OKX_MOCK_KEY/);
    expect(loadGuardianConfig({ ...base, OKX_MODE: "mock", OKX_MOCK_KEY: key }).SIGNER_BACKEND).toBe("okx");
    expect(() => loadGuardianConfig({ ...base, OKX_MODE: "cli", OKX_MOCK_KEY: key })).toThrow(/no silent mock/);
    // ADR-030: on 177 only the real CLI, and only Eth Sepolia payments (never the mock, never the 84532 imitation)
    expect(() => loadGuardianConfig({ ...base, OKX_MODE: "mock", OKX_MOCK_KEY: key, HSK_CHAIN_ID: "177" })).toThrow(/needs OKX_MODE=cli/);
    expect(() => loadGuardianConfig({ ...base, OKX_MODE: "cli", HSK_CHAIN_ID: "177", OKX_WALLET_ADDRESS: acct.address, OKX_CHAIN_IDS: "11155111,84532" })).toThrow(/Eth Sepolia \(11155111\) payments only/);
    expect(() => loadGuardianConfig({ ...base, OKX_MODE: "cli", HSK_CHAIN_ID: "177" })).toThrow(/pin the OKX wallet/);
    expect(loadGuardianConfig({ ...base, OKX_MODE: "cli", HSK_CHAIN_ID: "177", OKX_WALLET_ADDRESS: acct.address }).OKX_CHAIN_IDS).toBe("11155111");
    expect(() => loadGuardianConfig({ ...base, OKX_MODE: "cli", OKX_CHAIN_IDS: "8453" })).toThrow(/testnet payment chains only/);
  });
});

describe("okx K3: confirmation prompts (confirming / approval_code_sent)", () => {
  it("parses the pending envelope in every recorded position; a refusal stays a refusal", () => {
    expect(cliConfirmScene({ ok: true, data: { status: "confirming", scene: "approval_code_sent" } })).toBe("approval_code_sent");
    expect(cliConfirmScene({ ok: true, data: [{ status: "confirming" }] })).toBe("confirming");
    expect(cliConfirmScene({ status: "confirming", scene: "approval_code_sent" })).toBe("approval_code_sent");
    expect(cliConfirmScene({ ok: true, data: [{ signature: "0x" }] })).toBeUndefined();
    expect(() => parseCliSignature(JSON.stringify({ ok: true, data: { status: "confirming", scene: "approval_code_sent" } }))).toThrow(OkxConfirmPendingError);
    expect(() => parseCliSignature(JSON.stringify({ ok: false, error: "denied", data: { status: "confirming" } }))).toThrow(/onchainos refused/);
  });

  it("waits with a clear prompt and signs once the owner approves (same digest re-asked; not counted as transport retries)", async () => {
    let t = 0;
    const prompts: string[] = [];
    let calls = 0;
    const s = await okxSigner({ cli: recordedOkxCli({ testKey: key, confirmTimes: 3, onCall: () => calls++ }), chainAllowlist: [SEP], retries: 0, confirm: { maxWaitMs: 240_000, pollMs: 10_000, now: () => t, sleep: async (ms) => void (t += ms), onPrompt: (m) => prompts.push(m) } });
    expect(await s.signTransfer(transfer(), ctx)).toMatch(/^0x[0-9a-f]{130}$/);
    expect(calls).toBe(4);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toMatch(/approve in your OKX e-mail now/);
    expect(t).toBe(30_000);
  });

  it("fails closed after ≤ 4 minutes: REFUSED OKX_CONFIRM_TIMEOUT, nothing returned", async () => {
    let t = 0;
    const s = await okxSigner({ cli: recordedOkxCli({ testKey: key, confirmTimes: 1_000 }), chainAllowlist: [SEP], confirm: { now: () => t, sleep: async (ms) => void (t += ms) } });
    const err = await s.signTransfer(transfer(), ctx).then(() => undefined, (e: Error) => e);
    expect(err).toBeInstanceOf(OkxConfirmTimeoutError);
    expect((err as OkxConfirmTimeoutError).code).toBe("OKX_CONFIRM_TIMEOUT");
    expect(err!.message).toMatch(/^REFUSED OKX_CONFIRM_TIMEOUT/);
    expect(t).toBe(240_000); // the default wait is 4 minutes, inside HSP's 5-minute quote lock
  });

  it("the real CLI wrapper: confirming twice, then a signature (fake CLI); every raw answer is reported for the probe record", async () => {
    const dir = mkdtempSync(join(tmpdir(), "okxc-"));
    const raw: OkxRawOutput[] = [];
    let t = 0;
    const cli = onchainosCli({ bin: FAKE, env: { FAKE_OKX_KEY: key, FAKE_OKX_CONFIRM: "2", FAKE_OKX_CONFIRM_STATE: join(dir, "n") }, onOutput: (r) => raw.push(r) });
    const s = await okxSigner({ cli, chainAllowlist: [SEP], confirm: { now: () => t, sleep: async (ms) => void (t += ms) } });
    expect(await s.signTransfer(transfer(), ctx)).toMatch(/^0x[0-9a-f]{130}$/);
    expect(raw.map((r) => r.command)).toEqual(["wallet addresses", "wallet sign-message", "wallet sign-message", "wallet sign-message"]);
    expect(JSON.parse(raw[1]!.stdout).data.scene).toBe("approval_code_sent");
    expect(await cli.version!()).toBe("onchainos 2.3.1");
  });
});
