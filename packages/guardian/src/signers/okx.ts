/**
 * `okx` signer backend (P1-1; ADR-020 D3) — OKX Agentic Wallet (Onchain OS). DETECTION ONLY: OKX signs whatever the
 * logged-in agent asks, so nothing here is Prevention mode; the rogue alarm watches this payer (ARCHITECTURE §3).
 *
 * The only supported OKX path for EIP-712 signing is the `onchainos` CLI (docs/reference/okx/README.md):
 *   onchainos wallet sign-message --chain 11155111 --from <addr> --type eip712 --message '<typed data JSON>' → signature
 * after a one-time browser login. The documented HMAC Open API has no signing endpoint, so there is no API-key request
 * signing here. OKX states that keys are generated, stored and used for signing inside a server-side TEE.
 *
 * Safety (signing is not idempotent at OKX — there is no idempotency key):
 *   - a JOURNAL keyed by (kind, authorizer, EIP-3009 nonce) records the digest BEFORE the CLI is called; a second request
 *     for the same nonce with the SAME digest returns the stored signature (or re-asks OKX for the identical digest, which
 *     is harmless: one EIP-3009 nonce executes at most once on chain); a DIFFERENT digest for a journalled nonce is refused
 *     — never two different payloads for one reservation.
 *   - retries only on transport failures (timeout / 429 / spawn error), at most 2, same digest.
 *   - chain allowlist (testnet only: Ethereum Sepolia) checked on the typed data's domain.
 *   - the 65-byte signature must recover to the OKX wallet address before it is used.
 */
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { getAddress, isAddressEqual, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { Logger } from "@chainpe/node-kit";
import type { PayerSigner, SignContext } from "./types.js";
import { assertRecovers, viemTyped } from "./verify.js";

export const OKX_CHAIN_ALLOWLIST = [11155111] as const;
/** ADR-019 b-2: the ONLY chains the okx backend may ever sign for — Eth Sepolia, plus the local 84532 imitation (rehearsal) */
export const OKX_TESTNET_CHAINS: readonly number[] = [11155111, 84532];

/** The CLI contract we depend on (recorded from the saved docs / source; `OKX-ASSUMPTION` until a real login confirms). */
export interface OkxCli {
  readonly mode: "cli" | "mock";
  /** EVM addresses of the logged-in Agentic Wallet account */
  addresses(): Promise<Address[]>;
  /** eip712 sign-message → the hex signature */
  signTypedData(p: { chainId: number; from: Address; typedDataJson: string }): Promise<Hex>;
  /** `onchainos --version` (the real CLI; the mock answers its recorded version) */
  version?(): Promise<string>;
}

/** Raw CLI output, as seen (for the `--sign-only` probe's redacted record, docs/reference/okx/live-cli-output.json). */
export interface OkxRawOutput {
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
}

export class OkxTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OkxTransportError";
  }
}

const SIG65 = /^0x[0-9a-fA-F]{130}$/;

/**
 * OKX-PLAN K3: the CLI may answer a signing request with `confirming` (scene `approval_code_sent`): it pauses for an
 * e-mail approval by the account owner. Not a signature and not a refusal — the signer waits (bounded), then fails closed.
 */
export class OkxConfirmPendingError extends Error {
  constructor(readonly scene: string) {
    super(`onchainos is waiting for an approval (${scene}) — approve in your OKX e-mail now`);
    this.name = "OkxConfirmPendingError";
  }
}

/** The bounded confirmation wait ran out. The engine records it as a signing failure (maybeSigned: fail closed). */
export class OkxConfirmTimeoutError extends Error {
  readonly code = "OKX_CONFIRM_TIMEOUT";
  constructor(waitedMs: number) {
    super(`REFUSED OKX_CONFIRM_TIMEOUT: no OKX approval within ${Math.round(waitedMs / 1000)} s (inside HSP's 5-minute quote lock) — nothing used, fail closed`);
    this.name = "OkxConfirmTimeoutError";
  }
}

/** ≤ 4 min: inside HSP's 5-minute quote lock (OKX-PLAN step 2.2). */
export const OKX_CONFIRM_WAIT_MS = 4 * 60_000;
export const OKX_CONFIRM_POLL_MS = 10_000;

/** `confirming` / `approval_code_sent` anywhere in the envelope (top level or data / data[0]) → the scene name. */
export function cliConfirmScene(j: unknown): string | undefined {
  const o = j as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return undefined;
  const d = (Array.isArray(o.data) ? o.data[0] : o.data) as Record<string, unknown> | undefined;
  for (const x of [o, d]) {
    if (!x || typeof x !== "object") continue;
    const st = String(x.status ?? x.state ?? "").toLowerCase();
    const scene = String(x.scene ?? "").toLowerCase();
    if (st === "confirming" || scene === "approval_code_sent") return scene || st;
  }
  return undefined;
}

/** Parses the CLI's JSON stdout. OKX-ASSUMPTION: `{"ok":true,"data":{"signature":"0x…"}}` or `{"signature":"0x…"}`. */
export function parseCliSignature(stdout: string): Hex {
  let j: unknown;
  try {
    j = JSON.parse(stdout.trim().split("\n").filter(Boolean).pop() ?? "");
  } catch {
    throw new Error("onchainos output is not JSON");
  }
  const o = j as { ok?: unknown; signature?: unknown; data?: { signature?: unknown } | { signature?: unknown }[]; error?: unknown; msg?: unknown };
  const scene = cliConfirmScene(j);
  if (scene && o.ok !== false) throw new OkxConfirmPendingError(scene);
  if (o.ok === false) throw new Error(`onchainos refused: ${String(o.error ?? o.msg ?? "unknown").slice(0, 120)}`);
  const d = Array.isArray(o.data) ? o.data[0] : o.data;
  const sig = (typeof o.signature === "string" ? o.signature : d && typeof d.signature === "string" ? d.signature : undefined) as string | undefined;
  if (!sig || !SIG65.test(sig)) throw new Error("onchainos returned no 65-byte hex signature");
  return sig as Hex;
}

/**
 * The logged-in account's EVM addresses. Confirmed against onchainos 4.6.13 (docs/reference/okx/live-cli-output.json):
 * `wallet addresses --chain 11155111` → `{"ok":true,"data":{"evm":[{"address","chainIndex","chainName"}],…}}`. Still accepts
 * the older recorded shapes (`data.addresses[]` / `data.evm.addresses[]`, strings or {address}). Deduplicated.
 */
export function parseCliAddresses(stdout: string): Address[] {
  const j = JSON.parse(stdout.trim().split("\n").filter(Boolean).pop() ?? "{}") as Record<string, unknown>;
  const pick = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
  const d = (j.data ?? j) as Record<string, unknown>;
  const raw = [...pick(d.addresses), ...pick(d.evm), ...pick((d.evm as Record<string, unknown> | undefined)?.addresses)];
  const all = raw.map((a) => (typeof a === "string" ? a : (a as { address?: unknown })?.address)).filter((a): a is string => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a)).map((a) => getAddress(a));
  return [...new Set(all)];
}

/** EIP-712 domain fields in their canonical order with their types (eth_signTypedData_v4). */
const EIP712_DOMAIN_FIELDS = [
  { name: "name", type: "string" },
  { name: "version", type: "string" },
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
  { name: "salt", type: "bytes32" },
] as const;

/**
 * The `--message` JSON for `sign-message --type eip712`: eth_signTypedData_v4 form, i.e. `types` INCLUDES `EIP712Domain`
 * (built from the domain fields present). onchainos 4.6.13 answers `missing msgHash in gen-msg-hash response` without it
 * (live probe 2026-12-01). The digest is unchanged (the domain type is implied by the domain); bigints → decimal strings.
 */
export function okxTypedDataJson(typed: { domain?: unknown; types: Record<string, unknown>; primaryType: string; message: unknown }, chainId: number): string {
  const domain: Record<string, unknown> = { ...(typed.domain as Record<string, unknown>), chainId };
  const EIP712Domain = EIP712_DOMAIN_FIELDS.filter((f) => domain[f.name] !== undefined).map((f) => ({ ...f }));
  const { EIP712Domain: _ignored, ...rest } = typed.types;
  return JSON.stringify({ types: { EIP712Domain, ...rest }, primaryType: typed.primaryType, domain, message: typed.message }, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
}

/** The real CLI (subprocess, no shell; arguments passed as an argv array — the typed data JSON is never interpolated). */
export function onchainosCli(o: { bin?: string; timeoutMs?: number; /** chain whose address is read (default Eth Sepolia, the only chain this signer signs on) */ addressChainId?: number; /** extra env for the child (default: PATH + HOME only) */ env?: Record<string, string>; /** every raw answer (probe record) */ onOutput?: (r: OkxRawOutput) => void } = {}): OkxCli {
  const run = (args: string[]) =>
    new Promise<string>((resolve, reject) => {
      execFile(o.bin ?? "onchainos", args, { timeout: o.timeoutMs ?? 30_000, maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH, HOME: process.env.HOME, ...(o.env ?? {}) } }, (err, stdout, stderr) => {
        o.onOutput?.({ command: args.slice(0, 2).join(" "), exitCode: err ? Number((err as { code?: unknown }).code ?? 1) || 1 : 0, stdout: String(stdout), stderr: String(stderr) });
        if (err) {
          // L6: a `confirming` answer is K3 even when the CLI exits non-zero (fail closed via the bounded wait, not a hard error)
          const last = String(stdout).trim().split("\n").filter(Boolean).pop();
          try {
            const scene = last ? cliConfirmScene(JSON.parse(last)) : undefined;
            if (scene) return reject(new OkxConfirmPendingError(scene));
          } catch {
            /* not JSON: fall through */
          }
          const transient = (err as NodeJS.ErrnoException).code === "ENOENT" || (err as { killed?: boolean }).killed || /429|rate limit|timeout|ECONNRESET|ETIMEDOUT/i.test(String(stderr));
          return reject(transient ? new OkxTransportError(`onchainos ${args[1]}: ${String(err.message).slice(0, 120)}`) : new Error(`onchainos ${args[1]} failed: ${String(stderr || err.message).slice(0, 160)}`));
        }
        resolve(String(stdout));
      });
    });
  return {
    mode: "cli",
    // 4.6.13: `wallet status` has no --format and lists no addresses; `wallet addresses --chain <id>` does (live probe, 2026-12-01)
    addresses: async () => parseCliAddresses(await run(["wallet", "addresses", "--chain", String(o.addressChainId ?? 11155111)])),
    signTypedData: async (p) => parseCliSignature(await run(["wallet", "sign-message", "--chain", String(p.chainId), "--from", p.from, "--type", "eip712", "--message", p.typedDataJson, "--force"])),
    version: async () => (await run(["--version"])).trim(),
  };
}

/**
 * Recorded-contract MOCK of the CLI (no OKX login / API key): produces exactly the recorded output shape, signing with a
 * local TEST key. Labelled `okx (mock — no API key)` everywhere; never used when real OKX credentials are configured.
 */
export function recordedOkxCli(o: { testKey: Hex; failTimes?: number; /** answer `confirming` / approval_code_sent this many times first (K3) */ confirmTimes?: number; onCall?: (n: number) => void }): OkxCli {
  const acct = privateKeyToAccount(o.testKey);
  let calls = 0;
  let fails = o.failTimes ?? 0;
  let confirms = o.confirmTimes ?? 0;
  return {
    mode: "mock",
    addresses: async () => parseCliAddresses(JSON.stringify({ ok: true, data: { evm: [{ address: acct.address, chainIndex: "11155111", chainName: "sepolia_eth" }] } })),
    async signTypedData(p) {
      o.onCall?.(++calls);
      if (fails > 0) {
        fails--;
        throw new OkxTransportError("onchainos sign-message: Rate limited — retry with backoff (mock)");
      }
      if (confirms > 0) {
        confirms--;
        return parseCliSignature(JSON.stringify({ ok: true, data: { status: "confirming", scene: "approval_code_sent" } }));
      }
      if (!isAddressEqual(p.from, acct.address)) return parseCliSignature(JSON.stringify({ ok: false, error: "from is not this account" }));
      const t = JSON.parse(p.typedDataJson) as Parameters<typeof acct.signTypedData>[0];
      const sig = await acct.signTypedData({ ...t, message: reviveBigints((t as { message: Record<string, unknown> }).message) } as Parameters<typeof acct.signTypedData>[0]);
      return parseCliSignature(JSON.stringify({ ok: true, data: [{ signature: sig }] }));
    },
    version: async () => "onchainos (recorded mock)",
  };
}

const reviveBigints = (m: Record<string, unknown>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, typeof v === "string" && /^\d+$/.test(v) ? BigInt(v) : v]));

interface JournalRow {
  key: string;
  digest: Hex;
  signature?: Hex;
  at: string;
}

/** One signature per (kind, authorizer, nonce): append-only JSON lines (crash-safe: the pending row is written first). */
export class SignJournal {
  private rows = new Map<string, JournalRow>();
  constructor(private readonly file?: string) {
    if (file && existsSync(file)) for (const l of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
      try {
        const r = JSON.parse(l) as JournalRow;
        const prev = this.rows.get(r.key);
        this.rows.set(r.key, { ...prev, ...r, ...(r.signature ?? prev?.signature ? { signature: r.signature ?? prev?.signature } : {}) });
      } catch {
        /* torn last line */
      }
    }
  }
  get(key: string): JournalRow | undefined {
    return this.rows.get(key);
  }
  put(r: JournalRow): void {
    this.rows.set(r.key, r);
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      appendFileSync(this.file, JSON.stringify(r) + "\n");
    }
  }
}

export async function okxSigner(o: {
  cli: OkxCli;
  expectedAddress?: Address;
  journalPath?: string;
  log?: Logger;
  retries?: number;
  chainAllowlist?: readonly number[];
  /** K3 confirmation wait (default 4 min, poll 10 s); `now` / `sleep` injectable for tests */
  confirm?: { maxWaitMs?: number; pollMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void>; onPrompt?: (msg: string) => void };
}): Promise<PayerSigner & { okxMode: "cli" | "mock"; label: string }> {
  const addrs = await o.cli.addresses();
  if (!addrs.length) throw new Error("OKX Agentic Wallet returned no EVM address (log in with `onchainos wallet login` first)");
  const address = o.expectedAddress ? addrs.find((a) => isAddressEqual(a, o.expectedAddress!)) : addrs[0];
  if (!address) throw new Error(`OKX_WALLET_ADDRESS ${o.expectedAddress} is not an address of the logged-in OKX account`);
  const journal = new SignJournal(o.journalPath);
  const allow = (o.chainAllowlist ?? OKX_CHAIN_ALLOWLIST).filter((c) => OKX_TESTNET_CHAINS.includes(c));
  if (!allow.length) throw new Error("okx signer: no testnet chain in the allowlist");
  const label = o.cli.mode === "mock" ? "okx (mock — no API key)" : "okx";

  async function sign(kind: "transfer" | "cancel", typed: unknown, _ctx: SignContext): Promise<Hex> {
    const v = viemTyped(typed);
    if (!isAddressEqual(v.signer, address!)) throw new Error(`typed data is for ${v.signer}, OKX payer is ${address}`);
    const chainId = Number((v.typed.domain as { chainId?: number | bigint }).chainId);
    if (!allow.includes(chainId)) throw new Error(`okx signer: chain ${chainId} is not allowed (testnet only: ${allow.join(", ")})`);
    const nonce = String((v.typed.message as { nonce: Hex }).nonce).toLowerCase();
    const key = `${kind}:${address!.toLowerCase()}:${nonce}`;
    const prev = journal.get(key);
    if (prev && prev.digest.toLowerCase() !== v.digest.toLowerCase()) throw new Error(`okx signer: nonce ${nonce} was already used for a different ${kind} payload — refusing to sign a second one`);
    if (prev?.signature) {
      o.log?.info("okx signer: returning the journalled signature (no second OKX call)", { kind, nonce });
      return prev.signature;
    }
    if (!prev) journal.put({ key, digest: v.digest, at: new Date().toISOString() });
    const typedDataJson = okxTypedDataJson(v.typed, chainId);
    const now = o.confirm?.now ?? Date.now;
    const sleep = o.confirm?.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const maxWait = o.confirm?.maxWaitMs ?? OKX_CONFIRM_WAIT_MS;
    const poll = o.confirm?.pollMs ?? OKX_CONFIRM_POLL_MS;
    let confirmSince: number | undefined;
    let lastErr: Error | undefined;
    for (let attempt = 0; attempt <= (o.retries ?? 2); ) {
      try {
        const sig = await o.cli.signTypedData({ chainId, from: address!, typedDataJson });
        await assertRecovers(typed, sig, address!); // 65 bytes, recovers to the OKX wallet
        journal.put({ key, digest: v.digest, signature: sig, at: new Date().toISOString() });
        return sig;
      } catch (e) {
        lastErr = e as Error;
        if (e instanceof OkxConfirmPendingError) {
          // K3: the account owner must approve by e-mail. Ask again for the SAME digest (one EIP-3009 nonce executes at
          // most once on chain) until a signature comes back or the wait runs out — then fail closed.
          if (confirmSince === undefined) {
            confirmSince = now();
            const msg = `OKX asks for an approval (${e.scene}): approve in your OKX e-mail now — waiting up to ${Math.round(maxWait / 1000)} s`;
            o.log?.warn(msg, { kind, nonce });
            o.confirm?.onPrompt?.(msg);
          }
          if (now() - confirmSince >= maxWait) {
            o.log?.warn("REFUSED OKX_CONFIRM_TIMEOUT", { kind, nonce });
            throw new OkxConfirmTimeoutError(now() - confirmSince);
          }
          await sleep(Math.min(poll, Math.max(0, maxWait - (now() - confirmSince))));
          continue; // a confirmation wait is not a transport retry
        }
        if (!(e instanceof OkxTransportError)) throw e;
        await sleep(300 * 2 ** attempt);
        attempt++;
      }
    }
    throw lastErr ?? new Error("okx signer failed");
  }

  return { kind: "okx", address: address!, prevention: false, okxMode: o.cli.mode, label, signTransfer: (t, c) => sign("transfer", t, c), signCancel: (t, c) => sign("cancel", t, c), close: async () => undefined };
}
