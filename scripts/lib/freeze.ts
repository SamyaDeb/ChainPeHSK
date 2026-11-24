/**
 * Contract freeze (Part C4; ADR-020 D8, ADR-018). `contracts/FROZEN.json` pins, per deployable contract:
 *   - sha256 of every source file in its solc metadata (project sources + vendored ERC-8004 + OpenZeppelin)
 *   - the compiler (solc version, optimizer, viaIR, evmVersion)
 *   - keccak256 of the creation bytecode (without constructor args)
 *   - keccak256 of the runtime bytecode with solc `immutableReferences` ZEROED, and those ranges
 *   - testnet: the deployed address(es) and keccak256 of eth_getCode with the same ranges zeroed (proxies: the
 *     implementation behind the EIP-1967 slot is compared against the implementation contract; the proxy against
 *     ERC1967Proxy)
 * `freeze:check` recomputes everything from the current sources + artifacts (and, with --onchain, from 133) and fails on
 * any difference; the deploy script refuses creation bytecode that is not in FROZEN.json (contracts/scripts/lib/frozen.ts).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { keccak256, type Hex } from "viem";
import { ROOT } from "./profile.js";

export const CONTRACTS_DIR = join(ROOT, "contracts");
export const FROZEN_FILE = join(CONTRACTS_DIR, "FROZEN.json");

/** Every contract a deploy script can create (fully qualified). */
export const FROZEN_CONTRACTS = [
  "contracts/MandateRegistry.sol:MandateRegistry",
  "contracts/ReceiptRegistry.sol:ReceiptRegistry",
  "contracts/erc8004/IdentityRegistryUpgradeable.sol:IdentityRegistryUpgradeable",
  "contracts/erc8004/ReputationRegistryUpgradeable.sol:ReputationRegistryUpgradeable",
  "contracts/erc8004/ERC1967Proxy.sol:ERC1967Proxy",
  "contracts/erc8004/HardhatMinimalUUPS.sol:HardhatMinimalUUPS",
  "contracts/mocks/MockUSDC.sol:MockUSDC",
  "contracts/smoke/SmokeTest.sol:SmokeTest",
] as const;

export interface FrozenContract {
  sourceName: string;
  contractName: string;
  sources: Record<string, string>;
  creationKeccak: Hex;
  runtimeKeccakZeroed: Hex;
  immutableRanges: [number, number][];
}

export interface Frozen {
  schema: 1;
  frozenAt: string;
  tag: string;
  compiler: { solcVersion: string; optimizer: unknown; viaIR: boolean; evmVersion: string };
  contracts: Record<string, FrozenContract>;
  testnet?: { chainId: number; rpc: string; checkedAt: string; deployments: { key: string; address: string; contract: string; codeKeccakZeroed: Hex; matches: boolean }[] };
}

const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

/** The disk file behind a solc source path (project file, or node_modules for imports). */
export function diskPathOf(source: string): string {
  return source.startsWith("contracts/") ? join(CONTRACTS_DIR, source) : join(ROOT, "node_modules", source);
}

/** Zeroes [start, start+len) byte ranges of a 0x-hex bytecode string. */
export function zeroRanges(code: Hex, ranges: [number, number][]): Hex {
  const b = Buffer.from(code.slice(2), "hex");
  for (const [s, l] of ranges) b.fill(0, s, s + l);
  return `0x${b.toString("hex")}` as Hex;
}

interface Artifact {
  bytecode: Hex;
  deployedBytecode: Hex;
}

export function loadArtifact(fq: string): { artifact: Artifact; build: { solcVersion: string; input: { sources: Record<string, { content: string }>; settings: { optimizer: unknown; viaIR?: boolean; evmVersion?: string } }; output: { contracts: Record<string, Record<string, { metadata: string; evm: { deployedBytecode: { immutableReferences?: Record<string, { start: number; length: number }[]> } } }>> } } } {
  const [src, name] = fq.split(":") as [string, string];
  const dir = join(CONTRACTS_DIR, "artifacts", src);
  const artifact = JSON.parse(readFileSync(join(dir, `${name}.json`), "utf8")) as Artifact;
  const dbg = JSON.parse(readFileSync(join(dir, `${name}.dbg.json`), "utf8")) as { buildInfo: string };
  const build = JSON.parse(readFileSync(join(dir, dbg.buildInfo), "utf8"));
  return { artifact, build };
}

/** Recomputes one contract's frozen record from the CURRENT artifacts; `sources` hashes come from the files ON DISK. */
export function computeFrozen(fq: string): { rec: FrozenContract; compiler: Frozen["compiler"]; sourcesInBuild: Record<string, string> } {
  const [src, name] = fq.split(":") as [string, string];
  const { artifact, build } = loadArtifact(fq);
  const out = build.output.contracts[src]![name]!;
  const meta = JSON.parse(out.metadata) as { sources: Record<string, unknown> };
  const sources: Record<string, string> = {};
  const sourcesInBuild: Record<string, string> = {};
  for (const s of Object.keys(meta.sources).sort()) {
    const disk = diskPathOf(s);
    sources[s] = existsSync(disk) ? sha256(readFileSync(disk)) : "missing";
    sourcesInBuild[s] = sha256(build.input.sources[s]!.content);
  }
  const ranges = Object.values(out.evm.deployedBytecode.immutableReferences ?? {}).flat().map((r) => [r.start, r.length] as [number, number]).sort((a, b) => a[0] - b[0]);
  return {
    rec: { sourceName: src, contractName: name, sources, creationKeccak: keccak256(artifact.bytecode), runtimeKeccakZeroed: keccak256(zeroRanges(artifact.deployedBytecode, ranges)), immutableRanges: ranges },
    compiler: { solcVersion: build.solcVersion, optimizer: build.input.settings.optimizer, viaIR: !!build.input.settings.viaIR, evmVersion: build.input.settings.evmVersion ?? "" },
    sourcesInBuild,
  };
}

export function readFrozen(): Frozen | undefined {
  return existsSync(FROZEN_FILE) ? (JSON.parse(readFileSync(FROZEN_FILE, "utf8")) as Frozen) : undefined;
}

/** Every difference between FROZEN.json and the current sources / artifacts (empty = frozen). */
export function freezeDiff(f: Frozen): string[] {
  const diffs: string[] = [];
  for (const fq of FROZEN_CONTRACTS) {
    const want = f.contracts[fq];
    if (!want) {
      diffs.push(`${fq}: not in FROZEN.json`);
      continue;
    }
    let got: ReturnType<typeof computeFrozen>;
    try {
      got = computeFrozen(fq);
    } catch (e) {
      diffs.push(`${fq}: artifact unreadable (${(e as Error).message.slice(0, 80)}) — run npm run build -w contracts`);
      continue;
    }
    if (JSON.stringify(got.compiler) !== JSON.stringify(f.compiler)) diffs.push(`${fq}: compiler settings differ (${JSON.stringify(got.compiler)})`);
    for (const [s, h] of Object.entries(want.sources)) {
      if (got.rec.sources[s] !== h) diffs.push(`${fq}: source ${s} changed on disk`);
      if (got.sourcesInBuild[s] !== h) diffs.push(`${fq}: source ${s} in the compiled build differs from FROZEN.json (stale artifacts?)`);
    }
    for (const s of Object.keys(got.rec.sources)) if (!(s in want.sources)) diffs.push(`${fq}: new source dependency ${s}`);
    if (got.rec.creationKeccak !== want.creationKeccak) diffs.push(`${fq}: creation bytecode differs`);
    if (got.rec.runtimeKeccakZeroed !== want.runtimeKeccakZeroed) diffs.push(`${fq}: runtime bytecode differs`);
  }
  return diffs;
}

/** EIP-1967 implementation slot. */
export const EIP1967_IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" as const;
