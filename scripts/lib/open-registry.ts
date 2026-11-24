/**
 * Open-registry OPERATOR (P1-2; ADR-020 D4): our registrar key pays the gas for outside sellers' ERC-8004 registrations
 * on HSK TESTNET 133 only (rehearsal: the local 133 imitation). Hard rules (Phase 6 §2, T15):
 *   - one registration per agentWallet per network · a global daily cap · a gas cap per registration · a kill switch
 *     (REGISTRY_PAUSED=yes or the pause file) · it NEVER sends value (every tx has value 0, to the IdentityRegistry only)
 *   - every input is untrusted (signed request, agentURI, registration file — @chainpe/seller open-registry checks)
 *   - every step is logged to .data/<profile>/external-registrations.jsonl (public-safe; /proof shows it)
 * The registrar is the deployer role (it already owns our sellers' identities). Mint → unsetAgentWallet (the mint names the
 * registrar as wallet; it must never be payable) → "unbound" → the seller's AgentWalletSet → setAgentWallet → "bound".
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createPublicClient, encodeFunctionData, http, parseEventLogs, recoverTypedDataAddress, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { IDENTITY_REGISTRY_ABI } from "@chainpe/core";
import { SpendLedger, TxSender } from "@chainpe/node-kit";
import { AGENT_WALLET_SET_TYPES, BIND_MAX_DELAY_S, checkRegistrationFile, MAX_REGISTRATION_FILE, RegistryInputError, verifyRegisterRequest, type BindRequest } from "@chainpe/seller";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { HSK_TESTNET, loadEnv, readManifest, rehearsal, roleKey, rpcs } from "./profile.js";
import { paths } from "./stack.js";

export interface RegistryCaps {
  perWalletPerNetwork: number;
  globalDaily: number;
  /** gas limit per registration tx (mint with a URI; setAgentWallet; unset) */
  gasPerTx: bigint;
}
export const DEFAULT_CAPS: RegistryCaps = { perWalletPerNetwork: 1, globalDaily: 10, gasPerTx: 1_500_000n };
/** The open registry pays gas ONLY on HSK testnet (rehearsal imitates 133 on loopback). */
export const REGISTRY_CHAINS = [HSK_TESTNET] as const;

export interface ExternalRegistration {
  at: string;
  network: string;
  chainId: number;
  /** pending = a request accepted and being minted (counted by every cap, written BEFORE any network I/O — ADR-019 a-H2) */
  status: "pending" | "unbound" | "bound" | "refused" | "bind-refused";
  agentWallet: Address;
  agentId?: string;
  agentURI?: string;
  name?: string;
  nonce?: Hex;
  registerTx?: Hex;
  unsetTx?: Hex;
  bindTx?: Hex;
  /** set by the operator for our own end-to-end check ("self-test outside seller") — never counted as outside */
  selfTest?: boolean;
  reason?: string;
}

export const registrationsFile = (): string => join(paths().shared, "external-registrations.jsonl");
export const pauseFile = (): string => join(paths().shared, "registry.PAUSED");

export function readRegistrations(file = registrationsFile()): ExternalRegistration[] {
  if (!existsSync(file)) return [];
  const rows: ExternalRegistration[] = [];
  for (const l of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    try {
      rows.push(JSON.parse(l) as ExternalRegistration);
    } catch {
      /* torn line */
    }
  }
  return rows;
}

/** The latest state per (agentId | wallet). */
export function currentRegistrations(rows: ExternalRegistration[]): ExternalRegistration[] {
  const m = new Map<string, ExternalRegistration>();
  for (const r of rows) {
    if (r.status === "refused" || r.status === "bind-refused") continue;
    const k = r.agentId ? `id:${r.agentId}` : `w:${r.agentWallet.toLowerCase()}`;
    m.set(k, { ...m.get(k), ...r });
  }
  return [...m.values()];
}

export class OpenRegistry {
  readonly registrar: Address;
  private readonly pub: PublicClient;
  private readonly sender: TxSender;
  readonly identity: Address;
  readonly chainId = HSK_TESTNET;

  constructor(
    private readonly o: { caps?: RegistryCaps; file?: string; paused?: () => boolean; fetchFile?: (uri: string) => Promise<string>; now?: () => number } = {},
  ) {
    const m = readManifest();
    if (!m?.contracts.IdentityRegistry) throw new Error("no deployment manifest (deploy first)");
    if (!(REGISTRY_CHAINS as readonly number[]).includes(m.chainId)) throw new Error(`the open registry pays gas only on HSK testnet — manifest is for chain ${m.chainId}`);
    const env = loadEnv();
    const key = roleKey(env, "DEPLOYER_PRIVATE_KEY");
    this.registrar = privateKeyToAccount(key).address;
    this.identity = m.contracts.IdentityRegistry.address;
    const r = rpcs(env);
    this.pub = createPublicClient({ transport: http(r.hsk[0]!) }) as PublicClient;
    // TxSender: chain-id allowlist (133 only) + the session spend cap + value 0 (we never pass value)
    this.sender = new TxSender({ key, chainId: HSK_TESTNET, rpcUrls: r.hsk, spend: new SpendLedger(paths().spendFile), name: "open-registry" });
  }

  private get file(): string {
    return this.o.file ?? registrationsFile();
  }
  private log(r: Omit<ExternalRegistration, "at" | "network" | "chainId">): ExternalRegistration {
    const row: ExternalRegistration = { at: new Date((this.o.now ?? Date.now)()).toISOString(), network: rehearsal() ? "rehearsal" : "testnet", chainId: this.chainId, ...r };
    mkdirSync(dirname(this.file), { recursive: true });
    appendFileSync(this.file, JSON.stringify(row) + "\n");
    return row;
  }
  paused(): boolean {
    return (this.o.paused?.() ?? false) || process.env.REGISTRY_PAUSED === "yes" || existsSync(pauseFile());
  }

  private async send(data: Hex, label: string): Promise<Hex> {
    const rc = await this.sender.send({ to: this.identity, data, label, gas: (this.o.caps ?? DEFAULT_CAPS).gasPerTx });
    if (rc.status !== "success") throw new Error(`${label} reverted (${rc.txHash})`);
    return rc.txHash;
  }

  private async loadFile(uri: string): Promise<string> {
    if (uri.startsWith("data:")) return Buffer.from(uri.split(",")[1]!, "base64").toString("utf8");
    if (this.o.fetchFile) return this.o.fetchFile(uri);
    // ADR-019 a-M1: SSRF — the host must resolve ONLY to public addresses; the body is streamed with a hard cap; errors
    // returned to the caller are generic (no probing of internal services). Residual: DNS rebinding between the check and
    // the fetch (recorded; the fetch has no credentials and a 5 s / 16 KiB budget).
    const u = new URL(uri);
    const addrs = await lookup(u.hostname, { all: true }).catch(() => []);
    if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new RegistryInputError("registration file host is not a public address");
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(5000), redirect: "error" });
      if (!r.ok || !r.body) throw new Error("bad status");
      const reader = r.body.getReader();
      const chunks: Uint8Array[] = [];
      let n = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        n += value.length;
        if (n > MAX_REGISTRATION_FILE) {
          await reader.cancel();
          throw new Error("too large");
        }
        chunks.push(value);
      }
      return Buffer.concat(chunks).toString("utf8");
    } catch {
      throw new RegistryInputError("registration file could not be fetched (https, public host, ≤ 16 KiB, no redirects)");
    }
  }

  /** Step 1+2: verify the signed request, apply the caps, mint + unset the wallet. Returns the bind request to sign. */
  private chain: Promise<unknown> = Promise.resolve();
  /** ADR-019 a-H2: one request at a time (the caps read the log) */
  private serial<T>(f: () => Promise<T>): Promise<T> {
    const next = this.chain.then(f, f);
    this.chain = next.catch(() => undefined);
    return next;
  }

  request(raw: unknown, o: { selfTest?: boolean } = {}): Promise<{ agentId: string; bind: BindRequest; registerTx: Hex; unsetTx: Hex }> {
    return this.serial(() => this.requestNow(raw, o));
  }

  private async requestNow(raw: unknown, o: { selfTest?: boolean } = {}): Promise<{ agentId: string; bind: BindRequest; registerTx: Hex; unsetTx: Hex }> {
    if (this.paused()) throw new RegistryInputError("the open registry is paused (kill switch)");
    const caps = this.o.caps ?? DEFAULT_CAPS;
    const s = await verifyRegisterRequest(raw, { chainId: this.chainId, now: Math.floor((this.o.now ?? Date.now)() / 1000), local: rehearsal() });
    const rows = readRegistrations(this.file);
    const live = currentRegistrations(rows);
    const wallet = s.request.agentWallet;
    if (live.filter((r) => r.agentWallet.toLowerCase() === wallet.toLowerCase()).length >= caps.perWalletPerNetwork) throw new RegistryInputError("this agentWallet already has a registration on this network (one per wallet)");
    if (rows.some((r) => r.nonce?.toLowerCase() === s.request.nonce.toLowerCase() && r.status !== "refused")) throw new RegistryInputError("request nonce already used");
    const dayAgo = (this.o.now ?? Date.now)() - 86_400_000;
    // pending + unbound + bound (minus refusals) all count toward the daily cap
    if (rows.filter((r) => (r.status === "pending" || r.status === "unbound") && Date.parse(r.at) > dayAgo).length >= caps.globalDaily) throw new RegistryInputError(`global daily cap reached (${caps.globalDaily} registrations / 24 h)`);
    if (rows.some((r) => r.status === "pending" && r.agentWallet.toLowerCase() === wallet.toLowerCase())) throw new RegistryInputError("a registration for this agentWallet is already in progress");
    const file = checkRegistrationFile(await this.loadFile(s.agentURI), rehearsal() ? { local: true } : {});
    // our own role addresses never register through the open registry (they are not outside sellers)
    if (wallet.toLowerCase() === this.registrar.toLowerCase()) throw new RegistryInputError("the registrar cannot register itself");
    // ADR-019 a-H2: the pending row is written BEFORE any tx (a crash between mint and unset leaves a visible row)
    this.log({ status: "pending", agentWallet: wallet, agentURI: s.agentURI.slice(0, 300), name: file.name, nonce: s.request.nonce, ...(o.selfTest ? { selfTest: true } : {}) });
    const registerTx = await this.send(encodeFunctionData({ abi: IDENTITY_REGISTRY_ABI, functionName: "register", args: [s.agentURI] }), "IdentityRegistry.register (open registry)");
    const rc = await this.pub.getTransactionReceipt({ hash: registerTx });
    const ev = parseEventLogs({ abi: IDENTITY_REGISTRY_ABI, logs: rc.logs, eventName: "Registered" })[0] as unknown as { args: { agentId: bigint } } | undefined;
    if (!ev) throw new Error("Registered event not found");
    const agentId = ev.args.agentId.toString();
    this.log({ status: "pending", agentWallet: wallet, agentId, registerTx, nonce: s.request.nonce, ...(o.selfTest ? { selfTest: true } : {}) }); // minted, wallet = registrar until the unset
    // the mint set agentWallet = registrar: unset it at once, so the identity is never payable to us
    const unsetTx = await this.send(encodeFunctionData({ abi: IDENTITY_REGISTRY_ABI, functionName: "unsetAgentWallet", args: [BigInt(agentId)] }), "IdentityRegistry.unsetAgentWallet (open registry)");
    this.log({ status: "unbound", agentWallet: wallet, agentId, agentURI: s.agentURI.slice(0, 300), name: file.name, nonce: s.request.nonce, registerTx, unsetTx, ...(o.selfTest ? { selfTest: true } : {}) });
    return { agentId, registerTx, unsetTx, bind: await this.bindRequest(agentId, wallet) };
  }

  async bindRequest(agentId: string, wallet: Address): Promise<BindRequest> {
    const now = (await this.pub.getBlock({ blockTag: "latest" })).timestamp;
    return { agentId, chainId: this.chainId, identityRegistry: this.identity, owner: this.registrar, newWallet: wallet, deadline: (now + BigInt(BIND_MAX_DELAY_S - 60)).toString() };
  }

  /** Step 3: submit the seller's AgentWalletSet signature (setAgentWallet). */
  bind(p: { agentId: string; deadline: string; signature: Hex }): Promise<Hex> {
    return this.serial(() => this.bindNow(p));
  }

  private async bindNow(p: { agentId: string; deadline: string; signature: Hex }): Promise<Hex> {
    if (this.paused()) throw new RegistryInputError("the open registry is paused (kill switch)");
    if (!/^\d{1,20}$/.test(p.agentId) || !/^\d{1,12}$/.test(p.deadline) || !/^0x[0-9a-fA-F]{130}$/.test(p.signature)) throw new RegistryInputError("malformed bind");
    const rows = readRegistrations(this.file);
    const reg = currentRegistrations(rows).find((r) => r.agentId === p.agentId);
    if (!reg) throw new RegistryInputError(`agentId ${p.agentId} was not minted by the open registry`);
    if (reg.status === "bound") throw new RegistryInputError("already bound");
    if (reg.status !== "unbound") throw new RegistryInputError("this registration is not ready to bind");
    // ADR-019 a-H1: never broadcast a bind that would revert — check the AgentWalletSet signature and deadline OFF-chain,
    // and cap attempts (≤ 3 per identity, ≤ 30 per day overall): no gas drain through bogus binds
    const tries = rows.filter((r) => r.status === "bind-refused" && r.agentId === p.agentId).length;
    const today = rows.filter((r) => r.status === "bind-refused" && Date.parse(r.at) > (this.o.now ?? Date.now)() - 86_400_000).length;
    if (tries >= 3 || today >= 30) throw new RegistryInputError("too many failed binds — ask the operator");
    const head = (await this.pub.getBlock({ blockTag: "latest" })).timestamp;
    const d = BigInt(p.deadline);
    const signer = await recoverTypedDataAddress({
      domain: { name: "ERC8004IdentityRegistry", version: "1", chainId: this.chainId, verifyingContract: this.identity }, types: AGENT_WALLET_SET_TYPES, primaryType: "AgentWalletSet",
      message: { agentId: BigInt(p.agentId), newWallet: reg.agentWallet, owner: this.registrar, deadline: d }, signature: p.signature,
    }).catch(() => undefined);
    if (!signer || signer.toLowerCase() !== reg.agentWallet.toLowerCase() || d < head || d > head + BigInt(BIND_MAX_DELAY_S)) {
      this.log({ status: "bind-refused", agentWallet: reg.agentWallet, agentId: p.agentId, reason: "bad AgentWalletSet signature or deadline" });
      throw new RegistryInputError("the bind signature is not the seller wallet's AgentWalletSet for this agentId, or its deadline is outside now … now + 5 min");
    }
    const bindTx = await this.send(encodeFunctionData({ abi: IDENTITY_REGISTRY_ABI, functionName: "setAgentWallet", args: [BigInt(p.agentId), reg.agentWallet, BigInt(p.deadline), p.signature] }), "IdentityRegistry.setAgentWallet (open registry)");
    const now = (await this.pub.readContract({ address: this.identity, abi: IDENTITY_REGISTRY_ABI, functionName: "getAgentWallet", args: [BigInt(p.agentId)] })) as Address;
    if (now.toLowerCase() !== reg.agentWallet.toLowerCase()) throw new Error("setAgentWallet did not bind the seller's wallet");
    this.log({ status: "bound", agentWallet: reg.agentWallet, agentId: p.agentId, bindTx, ...(reg.selfTest ? { selfTest: true } : {}) });
    return bindTx;
  }

  refuse(wallet: string, reason: string): void {
    if (/^0x[0-9a-fA-F]{40}$/.test(wallet)) this.log({ status: "refused", agentWallet: wallet as Address, reason: reason.slice(0, 160) });
  }
}

/** ADR-019 a-M1: loopback, private, link-local, CGNAT, unspecified, ULA and IPv4-mapped forms of those. */
export function isPrivateAddress(a: string): boolean {
  const x = a.toLowerCase().replace(/^\[|\]$/g, "");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x);
  if (mapped) return isPrivateAddress(mapped[1]!);
  if (isIP(x) === 4) {
    const [a1, a2] = x.split(".").map(Number) as [number, number];
    return a1 === 0 || a1 === 10 || a1 === 127 || (a1 === 169 && a2 === 254) || (a1 === 172 && a2 >= 16 && a2 <= 31) || (a1 === 192 && a2 === 168) || (a1 === 100 && a2 >= 64 && a2 <= 127) || a1 >= 224;
  }
  if (isIP(x) === 6) return x === "::" || x === "::1" || /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || /^ff/.test(x);
  return true; // not an IP: refuse
}
