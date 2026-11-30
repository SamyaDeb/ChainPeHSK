/**
 * Tx guards for the Hardhat (ethers, CJS) scripts — the twin of packages/node-kit/src/chain/{guards,spend}.ts
 * (that package is ESM). Same allowlist, same JSON-lines session ledger format (SESSION_SPEND_FILE), same caps.
 * contracts/test/Guard.test.ts pins the constants against the node-kit source text.
 *
 *  - sendGuarded(): eth_chainId check → gas estimate + buffer → EIP-1559 detection (latest block baseFeePerGas) or legacy →
 *    worst-case gas held in the ledger → send → wait for the chain's confirmation depth with a timeout → measured cost.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { ethers, network } from "hardhat";
import type { ContractFactory, TransactionRequest, TransactionResponse, TransactionReceipt } from "ethers";
import { assertFrozenCreation, assertFrozenRuntime } from "./frozen";
/** Any signer that can send (ethers Signer or HardhatEthersSigner). */
export type Signer = { getAddress(): Promise<string>; sendTransaction(tx: TransactionRequest): Promise<TransactionResponse> };

export const SEND_ALLOWED_CHAIN_IDS: ReadonlySet<number> = new Set([31337, 133, 177, 84532, 11155111]);
/** ADR-007 D2 confirmation depths (loopback RPCs: 1). */
export const CONFIRMATIONS: Record<number, number> = { 31337: 1, 133: 5, 177: 5, 84532: 50, 11155111: 3 };
/** Session native-gas caps (Phase 3): 5 testnet HSK, 0.05 ETH on the payment testnets. */
export const NATIVE_CAP_WEI: Record<number, bigint> = { 133: 5n * 10n ** 18n, 177: 50n * 10n ** 18n, 84532: 5n * 10n ** 16n, 11155111: 5n * 10n ** 16n };
export const GAS_BUFFER_BPS = 2500n;
export const TX_TIMEOUT_MS = 180_000;

const isLoopback = (u: string) => {
  try {
    return ["127.0.0.1", "localhost", "[::1]", "::1"].includes(new URL(u).hostname);
  } catch {
    return false;
  }
};

export function rpcUrl(): string {
  return (network.config as { url?: string }).url ?? "hardhat-in-process";
}
export const isLocalRpc = (): boolean => network.name === "hardhat" || isLoopback(rpcUrl());

/** Refuses unless the RPC's own chain id equals the expected one and is in the send allowlist. */
export async function assertSendAllowed(expected: number, what: string): Promise<void> {
  // ADR-020 D7: the mainnet-FORK rehearsal (CHAINPE_MAINNET_FORK=1, loopback RPC, a Hardhat fork of 177) — never the real 177
  if (expected === 177 && process.env.CHAINPE_MAINNET_FORK === "1") {
    if (!isLocalRpc()) throw new Error(`${what}: mainnet-fork rehearsal needs a loopback RPC — refusing`);
    const meta = (await ethers.provider.send("hardhat_metadata", []).catch(() => undefined)) as { forkedNetwork?: { chainId?: number } } | undefined;
    if (Number(meta?.forkedNetwork?.chainId) !== 177) throw new Error(`${what}: the loopback RPC is not a Hardhat fork of chain 177 — refusing`);
    if (Number(await ethers.provider.send("eth_chainId", [])) !== 177) throw new Error(`${what}: the fork does not report chain 177`);
    return;
  }
  if (!SEND_ALLOWED_CHAIN_IDS.has(expected)) throw new Error(`${what}: chain ${expected} is not in the send allowlist {${[...SEND_ALLOWED_CHAIN_IDS].join(", ")}} — refusing`);
  const got = Number(await ethers.provider.send("eth_chainId", []));
  if (got !== expected) throw new Error(`${what}: RPC reports chainId ${got}, expected ${expected} — refusing to sign`);
}

// ------------------------------------------------------------------ spend ledger (same format as node-kit SpendLedger)
interface Rec { id: string; kind: "usdc" | "gas"; chainId: number; amount: string; label: string; txHash?: string; at: string; phase: "hold" | "actual" | "void" }
function ledgerFile(): string | undefined {
  return process.env.SESSION_SPEND_FILE?.trim() || undefined;
}
function readLedger(file: string): Rec[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).flatMap((l) => {
    try {
      return [JSON.parse(l) as Rec];
    } catch {
      return [];
    }
  });
}
function append(file: string, r: Rec): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const fd = openSync(file, "a", 0o600);
  try {
    writeSync(fd, JSON.stringify(r) + "\n");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
export function gasUsedSoFar(file: string, chainId: number): bigint {
  const byId = new Map<string, Rec>();
  for (const r of readLedger(file)) byId.set(`${r.kind}:${r.id}`, r);
  let t = 0n;
  for (const r of byId.values()) if (r.kind === "gas" && r.phase !== "void" && r.chainId === chainId) t += BigInt(r.amount);
  return t;
}

let seq = 0;

/** Sends one tx through every guard and waits for the chain's confirmation depth. */
export async function sendGuarded(signer: Signer, req: TransactionRequest, label: string): Promise<{ tx: TransactionResponse; receipt: TransactionReceipt }> {
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  await assertSendAllowed(chainId, label);
  const local = isLocalRpc();
  const file = ledgerFile();
  if (!local && !file) throw new Error(`${label}: SESSION_SPEND_FILE is required on a public chain (Phase 3 spend cap)`);
  const from = await signer.getAddress();
  const gasLimit = req.gasLimit ? BigInt(req.gasLimit) : ((await ethers.provider.estimateGas({ ...req, from })) * (10_000n + GAS_BUFFER_BPS)) / 10_000n;
  const block = await ethers.provider.getBlock("latest");
  let fees: Partial<TransactionRequest>;
  let maxPrice: bigint;
  if (block?.baseFeePerGas !== null && block?.baseFeePerGas !== undefined) {
    let tip = 1_000_000n;
    try {
      tip = BigInt(await ethers.provider.send("eth_maxPriorityFeePerGas", []));
    } catch {
      /* testnets often lack it */
    }
    if (tip < 1n) tip = 1n;
    maxPrice = block.baseFeePerGas * 2n + tip;
    fees = { type: 2, maxFeePerGas: maxPrice, maxPriorityFeePerGas: tip };
  } else {
    maxPrice = (BigInt(await ethers.provider.send("eth_gasPrice", [])) * 11n) / 10n;
    fees = { type: 0, gasPrice: maxPrice };
  }
  const worst = gasLimit * maxPrice;
  const id = `${chainId}:${from}:${Date.now()}:${seq++}`;
  if (file) {
    const cap = NATIVE_CAP_WEI[chainId];
    const used = gasUsedSoFar(file, chainId);
    if (cap !== undefined && used + worst > cap) throw new Error(`${label}: gas would bring chain ${chainId} to ${used + worst} wei > session cap ${cap} — stop and log a manual task`);
    append(file, { id, kind: "gas", chainId, amount: worst.toString(), label, at: new Date().toISOString(), phase: "hold" });
  }
  let tx: TransactionResponse;
  try {
    await assertSendAllowed(chainId, label); // immediately before the signature
    tx = await signer.sendTransaction({ ...req, ...fees, gasLimit, chainId });
  } catch (e) {
    if (file) append(file, { id, kind: "gas", chainId, amount: "0", label, at: new Date().toISOString(), phase: "void" });
    throw e;
  }
  console.log(`    tx ${label}: ${tx.hash} (nonce ${tx.nonce}, gas ≤ ${gasLimit}, ${fees.type === 2 ? "EIP-1559" : "legacy"})`);
  const conf = local ? 1 : CONFIRMATIONS[chainId] ?? 5;
  const receipt = await tx.wait(conf, TX_TIMEOUT_MS).catch((e: Error) => {
    throw new Error(`${label}: tx ${tx.hash} (nonce ${tx.nonce}) not confirmed ×${conf} within ${TX_TIMEOUT_MS / 1000}s — STUCK, see docs/runbooks/deploy.md "stuck tx" (${e.message.slice(0, 120)})`);
  });
  if (!receipt) throw new Error(`${label}: no receipt for ${tx.hash}`);
  if (receipt.status !== 1) throw new Error(`${label}: tx ${tx.hash} reverted`);
  // reorg-aware: the receipt's block must still be canonical after the confirmations
  const canon = await ethers.provider.getBlock(receipt.blockNumber);
  if (canon?.hash !== receipt.blockHash) throw new Error(`${label}: block ${receipt.blockNumber} reorged after confirmation — re-run (idempotent)`);
  if (file) append(file, { id, kind: "gas", chainId, amount: (receipt.gasUsed * (receipt.gasPrice ?? 0n)).toString(), label, txHash: tx.hash, at: new Date().toISOString(), phase: "actual" });
  return { tx, receipt };
}

/** Deploys a factory's contract through sendGuarded. */
export async function deployGuarded(factory: ContractFactory, args: unknown[], label: string): Promise<{ address: string; tx: string; block: number }> {
  const signer = factory.runner as unknown as Signer;
  // ADR-018: only FROZEN creation bytecode is ever deployed (mainnet: FROZEN.json required)
  const frozenRec = assertFrozenCreation(factory.bytecode, label, Number((await ethers.provider.getNetwork()).chainId));
  const req = await factory.getDeployTransaction(...args);
  const { tx, receipt } = await sendGuarded(signer, req, `deploy ${label}`);
  if (!receipt.contractAddress) throw new Error(`deploy ${label}: no contract address in receipt ${tx.hash}`);
  if (frozenRec) await assertFrozenRuntime(receipt.contractAddress, frozenRec.contractName);
  return { address: receipt.contractAddress, tx: tx.hash, block: receipt.blockNumber };
}
