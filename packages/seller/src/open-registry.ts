/**
 * Open registry for outside sellers (P1-2; ADR-020 D4) — the parts shared by the seller CLI (`chainpe register --open`)
 * and the operator (`npm run register:external`).
 *
 *   1. The seller signs a CHAIN-BOUND EIP-712 `RegisterRequest{agentWallet, agentURIHash, nonce, expiresAt}` with its
 *      agentWallet key (domain {name: "ChainPe Open Registry", version: "1", chainId}). No signature → no registration.
 *   2. Our registrar mints the ERC-8004 identity with that agentURI (paying gas) and immediately unsets the agentWallet the
 *      mint gave it (so no payment can ever reach the registrar), then returns the ERC-8004 `AgentWalletSet` typed data.
 *   3. The seller signs AgentWalletSet (deadline ≤ now + 5 min, the contract's cap) → the registrar calls setAgentWallet.
 *      Until step 3 the identity is "unbound": not counted, not discoverable as payable.
 * Phase 7 (mainnet): the documented re-sign step — the seller re-runs the same command against the mainnet registrar.
 * Every registration file / URI is UNTRUSTED: https only (loopback http only in local mode), size-capped, DATA-FORMATS §8.
 */
import { getAddress, isAddressEqual, keccak256, recoverTypedDataAddress, stringToBytes, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const OPEN_REGISTRY_NAME = "ChainPe Open Registry";
export const REQUEST_TTL_DEFAULT_S = 24 * 3600;
export const REQUEST_TTL_MAX_S = 7 * 24 * 3600;
export const MAX_AGENT_URI = 2048;
export const MAX_REGISTRATION_FILE = 16 * 1024;
/** the ERC-8004 IdentityRegistry caps setAgentWallet's deadline at now + 5 min */
export const BIND_MAX_DELAY_S = 300;

export const registryDomain = (chainId: number) => ({ name: OPEN_REGISTRY_NAME, version: "1", chainId });
export const REGISTER_REQUEST_TYPES = {
  RegisterRequest: [
    { name: "agentWallet", type: "address" },
    { name: "agentURIHash", type: "bytes32" },
    { name: "nonce", type: "bytes32" },
    { name: "expiresAt", type: "uint64" },
  ],
} as const;
export const AGENT_WALLET_SET_TYPES = {
  AgentWalletSet: [
    { name: "agentId", type: "uint256" },
    { name: "newWallet", type: "address" },
    { name: "owner", type: "address" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

/** The file a seller sends (or POSTs): everything a registrar needs, all strings (JSON-safe). */
export interface SignedRegisterRequest {
  kind: "chainpe-register-request/1";
  chainId: number;
  agentURI: string;
  request: { agentWallet: Address; agentURIHash: Hex; nonce: Hex; expiresAt: string };
  signature: Hex;
}

export interface BindRequest {
  agentId: string;
  chainId: number;
  identityRegistry: Address;
  owner: Address;
  newWallet: Address;
  deadline: string;
}

export const agentUriHash = (uri: string): Hex => keccak256(stringToBytes(uri));

export class RegistryInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RegistryInputError";
  }
}

/** Validates an agentURI as untrusted input: https (or loopback http in local mode) or a small data:application/json. */
export function checkAgentUri(uri: unknown, o: { local?: boolean } = {}): string {
  if (typeof uri !== "string" || !uri) throw new RegistryInputError("agentURI must be a string");
  if (uri.length > MAX_AGENT_URI) throw new RegistryInputError(`agentURI longer than ${MAX_AGENT_URI} characters (host the file at an https URL)`);
  if (uri.startsWith("data:")) {
    if (!/^data:application\/json(;charset=utf-8)?;base64,[A-Za-z0-9+/=]+$/.test(uri)) throw new RegistryInputError("data: agentURI must be data:application/json;base64,…");
    return uri;
  }
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    throw new RegistryInputError("agentURI is not a URL");
  }
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (u.username || u.password) throw new RegistryInputError("agentURI must not carry credentials");
  if (u.protocol === "https:" && !loopback) return u.toString();
  if (u.protocol === "http:" && loopback && o.local) return u.toString();
  throw new RegistryInputError("agentURI must be https:// (http only for loopback in local mode)");
}

// eslint-disable-next-line no-control-regex
const CTRL = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/;

/** DATA-FORMATS §8 shape check of an UNTRUSTED registration file (already fetched / decoded text). */
export function checkRegistrationFile(text: string, o: { local?: boolean } = {}): { name: string; settlement: "hsp" | "direct-hsk"; priceUsd: string; webEndpoint: string } {
  if (text.length > MAX_REGISTRATION_FILE) throw new RegistryInputError(`registration file larger than ${MAX_REGISTRATION_FILE} bytes`);
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new RegistryInputError("registration file is not JSON");
  }
  if (!String(j.type ?? "").includes("eip-8004")) throw new RegistryInputError("not an ERC-8004 registration file (type)");
  if (typeof j.name !== "string" || !j.name.trim() || j.name.length > 80 || CTRL.test(j.name)) throw new RegistryInputError("name: 1–80 printable characters");
  if (j.description !== undefined && (typeof j.description !== "string" || j.description.length > 500)) throw new RegistryInputError("description: ≤ 500 characters");
  const cp = j["io.chainpe"] as Record<string, unknown> | undefined;
  if (!cp || (cp.settlement !== "hsp" && cp.settlement !== "direct-hsk")) throw new RegistryInputError('io.chainpe.settlement must be "hsp" or "direct-hsk"');
  if (typeof cp.priceUsd !== "string" || !/^\d{1,4}(\.\d{1,6})?$/.test(cp.priceUsd)) throw new RegistryInputError("io.chainpe.priceUsd must be a USD amount like 0.50");
  const services = Array.isArray(j.services) ? (j.services as { name?: unknown; endpoint?: unknown }[]) : [];
  const web = services.find((s) => s?.name === "web");
  if (!web || typeof web.endpoint !== "string") throw new RegistryInputError('services must include {"name": "web", "endpoint": "https://…"}');
  checkAgentUri(web.endpoint, o); // same scheme rules as the URI
  return { name: j.name.trim(), settlement: cp.settlement, priceUsd: cp.priceUsd, webEndpoint: web.endpoint };
}

/** Seller side: sign a RegisterRequest with the agentWallet key. */
export async function signRegisterRequest(p: { walletKey: Hex; chainId: number; agentURI: string; ttlS?: number; nonce?: Hex; now?: number }): Promise<SignedRegisterRequest> {
  const acct = privateKeyToAccount(p.walletKey);
  const ttl = p.ttlS ?? REQUEST_TTL_DEFAULT_S;
  if (ttl <= 0 || ttl > REQUEST_TTL_MAX_S) throw new RegistryInputError(`ttl must be 1 s … ${REQUEST_TTL_MAX_S} s`);
  const now = p.now ?? Math.floor(Date.now() / 1000);
  const nonce = p.nonce ?? (`0x${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex")}` as Hex);
  const request = { agentWallet: acct.address, agentURIHash: agentUriHash(p.agentURI), nonce, expiresAt: BigInt(now + ttl) };
  const signature = await acct.signTypedData({ domain: registryDomain(p.chainId), types: REGISTER_REQUEST_TYPES, primaryType: "RegisterRequest", message: request });
  return { kind: "chainpe-register-request/1", chainId: p.chainId, agentURI: p.agentURI, request: { ...request, expiresAt: request.expiresAt.toString() }, signature };
}

/** Registrar side: every check on an untrusted signed request. Returns the normalised request. */
export async function verifyRegisterRequest(raw: unknown, o: { chainId: number; now?: number; local?: boolean }): Promise<SignedRegisterRequest> {
  const s = raw as SignedRegisterRequest;
  if (!s || typeof s !== "object" || s.kind !== "chainpe-register-request/1") throw new RegistryInputError('not a "chainpe-register-request/1" file');
  if (s.chainId !== o.chainId) throw new RegistryInputError(`request is for chain ${String(s.chainId)}, this registrar is on ${o.chainId} (re-sign for this chain)`);
  const r = s.request ?? ({} as SignedRegisterRequest["request"]);
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(r.agentWallet)) || !/^0x[0-9a-fA-F]{64}$/.test(String(r.agentURIHash)) || !/^0x[0-9a-fA-F]{64}$/.test(String(r.nonce)) || !/^\d{1,12}$/.test(String(r.expiresAt))) throw new RegistryInputError("malformed request fields");
  if (!/^0x[0-9a-fA-F]{130}$/.test(String(s.signature))) throw new RegistryInputError("signature must be 65 bytes hex");
  const uri = checkAgentUri(s.agentURI, o.local ? { local: true } : {});
  if (agentUriHash(s.agentURI) !== r.agentURIHash.toLowerCase() && agentUriHash(s.agentURI) !== r.agentURIHash) throw new RegistryInputError("agentURIHash does not match agentURI");
  const now = o.now ?? Math.floor(Date.now() / 1000);
  const exp = Number(r.expiresAt);
  if (exp <= now) throw new RegistryInputError("request expired — re-sign it");
  if (exp > now + REQUEST_TTL_MAX_S + 60) throw new RegistryInputError("request expiry is too far ahead (≤ 7 days)");
  const who = await recoverTypedDataAddress({ domain: registryDomain(o.chainId), types: REGISTER_REQUEST_TYPES, primaryType: "RegisterRequest", message: { agentWallet: getAddress(r.agentWallet), agentURIHash: r.agentURIHash, nonce: r.nonce, expiresAt: BigInt(r.expiresAt) }, signature: s.signature });
  if (!isAddressEqual(who, r.agentWallet)) throw new RegistryInputError("signature is not by agentWallet — no proof of control");
  return { ...s, agentURI: uri, request: { ...r, agentWallet: getAddress(r.agentWallet) } };
}

/** Seller side: check the bind request the registrar returned, then sign AgentWalletSet. */
export async function signBind(p: { walletKey: Hex; bind: BindRequest; expect: { chainId: number; identityRegistry: Address }; now?: number }): Promise<Hex> {
  const acct = privateKeyToAccount(p.walletKey);
  const b = p.bind;
  const now = p.now ?? Math.floor(Date.now() / 1000);
  if (b.chainId !== p.expect.chainId || !isAddressEqual(b.identityRegistry, p.expect.identityRegistry)) throw new RegistryInputError("bind is for another chain / IdentityRegistry");
  if (!isAddressEqual(b.newWallet, acct.address)) throw new RegistryInputError("bind names another wallet");
  if (!/^\d{1,20}$/.test(b.agentId)) throw new RegistryInputError("bad agentId");
  const d = Number(b.deadline);
  if (d < now || d > now + BIND_MAX_DELAY_S) throw new RegistryInputError("bind deadline outside now … now + 5 min");
  return acct.signTypedData({
    domain: { name: "ERC8004IdentityRegistry", version: "1", chainId: b.chainId, verifyingContract: b.identityRegistry },
    types: AGENT_WALLET_SET_TYPES, primaryType: "AgentWalletSet", message: { agentId: BigInt(b.agentId), newWallet: acct.address, owner: getAddress(b.owner), deadline: BigInt(b.deadline) },
  });
}
