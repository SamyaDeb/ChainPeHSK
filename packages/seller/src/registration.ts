/**
 * ERC-8004 registration (P0-4): mint (`register(agentURI)`), `setAgentWallet` with the seller wallet's EIP-712 proof
 * (adapted from contracts/scripts/register-sellers.ts and the AVAX repo's erc8004.ts), and the registration file with
 * an `io.chainpe` block (DATA-FORMATS §8), served by `chainpe start` at /.well-known/agent-registration.json.
 */
import { createPublicClient, encodeFunctionData, http, isAddressEqual, parseEventLogs, type Address, type Hex, type PublicClient } from "viem";
import { TxSender, type Logger, type SpendLedger } from "@chainpe/node-kit";
import { privateKeyToAccount } from "viem/accounts";
import { caip2, IDENTITY_REGISTRY_ABI } from "@chainpe/core";
import type { SellerFile } from "./route-config.js";

export function registrationFile(p: { file: SellerFile; agentId?: string; identityRegistry: Address; hskChainId: number; merchantName: string; paymentChainId: number; baseUrl: string }) {
  const f = p.file;
  const r0 = f.routes[0]!;
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: f.name,
    description: f.description || `${f.name}. Paid per request through ${f.settlement === "hsp" ? "HSP" : "the direct HSK rail (not HSP)"}.`,
    image: "",
    // P1-4: the A2A Agent Card (v0.3.0) next to the web endpoint (DATA-FORMATS §8)
    services: [{ name: "web", endpoint: `${p.baseUrl}${r0.path}` }, { name: "A2A", endpoint: `${p.baseUrl}/.well-known/agent-card.json`, version: "0.3.0" }],
    x402Support: false,
    active: true,
    registrations: p.agentId !== undefined ? [{ agentId: Number(p.agentId), agentRegistry: `${caip2(p.hskChainId)}:${p.identityRegistry}` }] : [],
    supportedTrust: ["reputation"],
    "io.chainpe": {
      settlement: f.settlement,
      merchantName: p.merchantName,
      priceUsd: r0.priceUsd,
      paymentNetworks: [caip2(f.settlement === "hsp" ? p.paymentChainId : p.hskChainId)],
      routes: f.routes.map((r) => ({ method: r.method, path: r.path, priceUsd: r.priceUsd })),
      tag: f.tag,
    },
  };
}

export const dataUri = (obj: unknown) => `data:application/json;base64,${Buffer.from(JSON.stringify(obj)).toString("base64")}`;

const WALLET_TYPES = {
  AgentWalletSet: [
    { name: "agentId", type: "uint256" },
    { name: "newWallet", type: "address" },
    { name: "owner", type: "address" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

/**
 * Registers (or re-uses) an agent: owner mints, then sets agentWallet = seller wallet with the wallet's proof.
 * `agentURI` may be a function of the agentId (ADR-007 D5: a data: URI registration file must name its own agentId, so
 * the flow is register → setAgentURI). Idempotent when `agentId` is given and still owned. Every tx goes through the
 * shared TxSender (chain-id guard, spend cap, nonce manager, confirmations — ADR-007 D3). Returns the agentId and txs.
 */
export async function registerAgent(p: {
  rpcUrl: string; chainId: number; identityRegistry: Address; ownerKey: Hex; walletKey: Hex; agentURI: string | ((agentId: string) => string); agentId?: string;
  spend?: SpendLedger; log?: Logger;
}): Promise<{ agentId: string; agentWallet: Address; agentURI: string; txs: { kind: "register" | "setAgentURI" | "setAgentWallet"; hash: Hex }[] }> {
  const owner = privateKeyToAccount(p.ownerKey);
  const wallet = privateKeyToAccount(p.walletKey);
  const pub = createPublicClient({ transport: http(p.rpcUrl, { timeout: process.env.CHAINPE_MAINNET_FORK === "1" ? 300_000 : 60_000 }) }) as PublicClient;
  const got = await pub.getChainId();
  if (got !== p.chainId) throw new Error(`HSK RPC reports chainId ${got}, expected ${p.chainId}`);
  const sender = new TxSender({ key: p.ownerKey, chainId: p.chainId, rpcUrls: [p.rpcUrl], name: "erc8004-owner", ...(p.spend ? { spend: p.spend } : {}), ...(p.log ? { log: p.log } : {}) });
  const send = async (kind: "register" | "setAgentURI" | "setAgentWallet", data: Hex) => {
    const r = await sender.send({ to: p.identityRegistry, data, label: kind });
    if (r.status !== "success") throw new Error(`${kind} reverted (${r.txHash})`);
    txs.push({ kind, hash: r.txHash });
    return r;
  };
  const txs: { kind: "register" | "setAgentURI" | "setAgentWallet"; hash: Hex }[] = [];
  let agentId = p.agentId;
  if (agentId !== undefined) {
    const o = await pub.readContract({ address: p.identityRegistry, abi: IDENTITY_REGISTRY_ABI, functionName: "ownerOf", args: [BigInt(agentId)] }).catch(() => undefined);
    if (!o || !isAddressEqual(o as Address, owner.address)) agentId = undefined;
  }
  if (agentId === undefined) {
    const first = typeof p.agentURI === "string" ? p.agentURI : "";
    const r = await send("register", encodeFunctionData({ abi: IDENTITY_REGISTRY_ABI, functionName: "register", args: [first] }));
    const rc = await pub.getTransactionReceipt({ hash: r.txHash });
    const ev = parseEventLogs({ abi: IDENTITY_REGISTRY_ABI, logs: rc.logs, eventName: "Registered" })[0] as unknown as { args: { agentId: bigint } } | undefined;
    if (!ev) throw new Error("Registered event not found");
    agentId = ev.args.agentId.toString();
  }
  const uriWanted = typeof p.agentURI === "string" ? p.agentURI : p.agentURI(agentId);
  const uri = (await pub.readContract({ address: p.identityRegistry, abi: IDENTITY_REGISTRY_ABI, functionName: "tokenURI", args: [BigInt(agentId)] })) as string;
  if (uri !== uriWanted) await send("setAgentURI", encodeFunctionData({ abi: IDENTITY_REGISTRY_ABI, functionName: "setAgentURI", args: [BigInt(agentId), uriWanted] }));
  const current = (await pub.readContract({ address: p.identityRegistry, abi: IDENTITY_REGISTRY_ABI, functionName: "getAgentWallet", args: [BigInt(agentId)] })) as Address;
  if (!isAddressEqual(current, wallet.address)) {
    const block = await pub.getBlock({ blockTag: "latest" });
    const deadline = block.timestamp + 240n; // contract caps the deadline at now + 5 min
    const sig = await wallet.signTypedData({
      domain: { name: "ERC8004IdentityRegistry", version: "1", chainId: p.chainId, verifyingContract: p.identityRegistry },
      types: WALLET_TYPES, primaryType: "AgentWalletSet", message: { agentId: BigInt(agentId), newWallet: wallet.address, owner: owner.address, deadline },
    });
    await send("setAgentWallet", encodeFunctionData({ abi: IDENTITY_REGISTRY_ABI, functionName: "setAgentWallet", args: [BigInt(agentId), wallet.address, deadline, sig] }));
  }
  return { agentId, agentWallet: wallet.address, agentURI: uriWanted, txs };
}
