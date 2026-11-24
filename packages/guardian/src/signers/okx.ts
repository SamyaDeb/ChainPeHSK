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
}

export class OkxTransportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OkxTransportError";
  }
}

const SIG65 = /^0x[0-9a-fA-F]{130}$/;

/** Parses the CLI's JSON stdout. OKX-ASSUMPTION: `{"ok":true,"data":{"signature":"0x…"}}` or `{"signature":"0x…"}`. */
export function parseCliSignature(stdout: string): Hex {
  let j: unknown;
  try {
    j = JSON.parse(stdout.trim().split("\n").filter(Boolean).pop() ?? "");
  } catch {
    throw new Error("onchainos output is not JSON");
  }
  const o = j as { ok?: unknown; signature?: unknown; data?: { signature?: unknown } | { signature?: unknown }[]; error?: unknown; msg?: unknown };
  if (o.ok === false) throw new Error(`onchainos refused: ${String(o.error ?? o.msg ?? "unknown").slice(0, 120)}`);
  const d = Array.isArray(o.data) ? o.data[0] : o.data;
  const sig = (typeof o.signature === "string" ? o.signature : d && typeof d.signature === "string" ? d.signature : undefined) as string | undefined;
  if (!sig || !SIG65.test(sig)) throw new Error("onchainos returned no 65-byte hex signature");
  return sig as Hex;
}

/** OKX-ASSUMPTION: `wallet status` prints JSON with an EVM address list (`data.addresses[]` / `addresses[]` of strings or {address}). */
export function parseCliAddresses(stdout: string): Address[] {
  const j = JSON.parse(stdout.trim().split("\n").filter(Boolean).pop() ?? "{}") as Record<string, unknown>;
  const pick = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
  const d = (j.data ?? j) as Record<string, unknown>;
  const raw = [...pick(d.addresses), ...pick((d.evm as Record<string, unknown> | undefined)?.addresses)];
  return raw.map((a) => (typeof a === "string" ? a : (a as { address?: unknown })?.address)).filter((a): a is string => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a)).map((a) => getAddress(a));
}

/** The real CLI (subprocess, no shell; arguments passed as an argv array — the typed data JSON is never interpolated). */
export function onchainosCli(o: { bin?: string; timeoutMs?: number; /** extra env for the child (default: PATH + HOME only) */ env?: Record<string, string> } = {}): OkxCli {
  const run = (args: string[]) =>
    new Promise<string>((resolve, reject) => {
      execFile(o.bin ?? "onchainos", args, { timeout: o.timeoutMs ?? 30_000, maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH, HOME: process.env.HOME, ...(o.env ?? {}) } }, (err, stdout, stderr) => {
        if (err) {
          const transient = (err as NodeJS.ErrnoException).code === "ENOENT" || (err as { killed?: boolean }).killed || /429|rate limit|timeout|ECONNRESET|ETIMEDOUT/i.test(String(stderr));
          return reject(transient ? new OkxTransportError(`onchainos ${args[1]}: ${String(err.message).slice(0, 120)}`) : new Error(`onchainos ${args[1]} failed: ${String(stderr || err.message).slice(0, 160)}`));
        }
        resolve(String(stdout));
      });
    });
  return {
    mode: "cli",
    addresses: async () => parseCliAddresses(await run(["wallet", "status", "--format", "json"])),
    signTypedData: async (p) => parseCliSignature(await run(["wallet", "sign-message", "--chain", String(p.chainId), "--from", p.from, "--type", "eip712", "--message", p.typedDataJson, "--force"])),
  };
}

/**
 * Recorded-contract MOCK of the CLI (no OKX login / API key): produces exactly the recorded output shape, signing with a
 * local TEST key. Labelled `okx (mock — no API key)` everywhere; never used when real OKX credentials are configured.
 */
export function recordedOkxCli(o: { testKey: Hex; failTimes?: number; onCall?: (n: number) => void }): OkxCli {
  const acct = privateKeyToAccount(o.testKey);
  let calls = 0;
  let fails = o.failTimes ?? 0;
  return {
    mode: "mock",
    addresses: async () => parseCliAddresses(JSON.stringify({ ok: true, data: { addresses: [{ address: acct.address, chainIndex: "11155111" }] } })),
    async signTypedData(p) {
      o.onCall?.(++calls);
      if (fails > 0) {
        fails--;
        throw new OkxTransportError("onchainos sign-message: Rate limited — retry with backoff (mock)");
      }
      if (!isAddressEqual(p.from, acct.address)) return parseCliSignature(JSON.stringify({ ok: false, error: "from is not this account" }));
      const t = JSON.parse(p.typedDataJson) as Parameters<typeof acct.signTypedData>[0];
      const sig = await acct.signTypedData({ ...t, message: reviveBigints((t as { message: Record<string, unknown> }).message) } as Parameters<typeof acct.signTypedData>[0]);
      return parseCliSignature(JSON.stringify({ ok: true, data: [{ signature: sig }] }));
    },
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

export async function okxSigner(o: { cli: OkxCli; expectedAddress?: Address; journalPath?: string; log?: Logger; retries?: number; chainAllowlist?: readonly number[] }): Promise<PayerSigner & { okxMode: "cli" | "mock"; label: string }> {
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
    const typedDataJson = JSON.stringify({ ...v.typed, domain: { ...v.typed.domain, chainId } }, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
    let lastErr: Error | undefined;
    for (let attempt = 0; attempt <= (o.retries ?? 2); attempt++) {
      try {
        const sig = await o.cli.signTypedData({ chainId, from: address!, typedDataJson });
        await assertRecovers(typed, sig, address!); // 65 bytes, recovers to the OKX wallet
        journal.put({ key, digest: v.digest, signature: sig, at: new Date().toISOString() });
        return sig;
      } catch (e) {
        lastErr = e as Error;
        if (!(e instanceof OkxTransportError)) throw e;
        await new Promise((r) => setTimeout(r, 300 * 2 ** attempt));
      }
    }
    throw lastErr ?? new Error("okx signer failed");
  }

  return { kind: "okx", address: address!, prevention: false, okxMode: o.cli.mode, label, signTransfer: (t, c) => sign("transfer", t, c), signCancel: (t, c) => sign("cancel", t, c), close: async () => undefined };
}
