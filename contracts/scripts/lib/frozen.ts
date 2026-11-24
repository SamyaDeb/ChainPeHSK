/**
 * Contract freeze enforcement at DEPLOY time (ADR-018; the twin of scripts/lib/freeze.ts, CJS for Hardhat):
 *   - before every deploy tx: keccak256(creation bytecode) must be one of contracts/FROZEN.json's `creationKeccak`
 *     (HSK mainnet 177 refuses when FROZEN.json is missing; other chains enforce it whenever FROZEN.json exists)
 *   - after every deploy: eth_getCode with the frozen immutable ranges zeroed must equal the frozen runtime hash.
 * contracts/test/Frozen.test.ts proves both against a mutated bytecode.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ethers } from "hardhat";

interface FrozenContract { sourceName: string; contractName: string; creationKeccak: string; runtimeKeccakZeroed: string; immutableRanges: [number, number][] }
interface Frozen { tag: string; contracts: Record<string, FrozenContract> }

export const FROZEN_PATH = join(__dirname, "..", "..", "FROZEN.json");

export function readFrozen(path = FROZEN_PATH): Frozen | undefined {
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Frozen) : undefined;
}

export function zeroRanges(code: string, ranges: [number, number][]): string {
  const b = Buffer.from(code.replace(/^0x/, ""), "hex");
  for (const [s, l] of ranges) b.fill(0, s, s + l);
  return `0x${b.toString("hex")}`;
}

/** Throws unless this creation bytecode is frozen. Returns the frozen record (or undefined when not enforced). */
export function assertFrozenCreation(bytecode: string, label: string, chainId: number, frozen = readFrozen()): FrozenContract | undefined {
  if (!frozen) {
    if (chainId === 177) throw new Error(`deploy ${label}: contracts/FROZEN.json is missing — HSK mainnet deploys only frozen bytecode (ADR-018)`);
    return undefined;
  }
  const h = ethers.keccak256(bytecode);
  const rec = Object.values(frozen.contracts).find((c) => c.creationKeccak === h);
  if (!rec) throw new Error(`deploy ${label}: creation bytecode ${h.slice(0, 18)}… is NOT in contracts/FROZEN.json (${frozen.tag}) — refusing (ADR-018: contracts are frozen)`);
  return rec;
}

/** After a deploy: the runtime code at `address` (immutables zeroed) must equal the frozen runtime of `contractName`. */
export async function assertFrozenRuntime(address: string, contractName: string, frozen = readFrozen()): Promise<void> {
  if (!frozen) return;
  const rec = Object.values(frozen.contracts).find((c) => c.contractName === contractName);
  if (!rec) throw new Error(`${contractName} is not a frozen contract`);
  const code = await ethers.provider.getCode(address);
  const h = ethers.keccak256(zeroRanges(code, rec.immutableRanges));
  if (h !== rec.runtimeKeccakZeroed) throw new Error(`${address}: deployed ${contractName} runtime ${h.slice(0, 18)}… ≠ frozen ${rec.runtimeKeccakZeroed.slice(0, 18)}…`);
}
