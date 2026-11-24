/**
 * `npm run freeze -- write [--tag contracts-frozen-2026-11-30]` — writes contracts/FROZEN.json from the current sources and
 * artifacts AND proves the frozen runtime hashes equal eth_getCode on HSK testnet 133 (immutable-aware; read-only RPC).
 * `npm run freeze:check [-- --onchain]` — fails (exit 1) on ANY difference: a changed source, new dependency, compiler
 * setting, creation or runtime bytecode; with --onchain also the testnet deployment. ADR-018.
 */
import { writeFileSync } from "node:fs";
import { createPublicClient, getAddress, http, keccak256, type Address, type Hex, type PublicClient } from "viem";

import { computeFrozen, EIP1967_IMPL_SLOT, FROZEN_CONTRACTS, FROZEN_FILE, freezeDiff, readFrozen, zeroRanges, type Frozen } from "./lib/freeze.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib/profile.js";

const RPC = process.env.HSK_TESTNET_RPC_URL || "https://testnet.hsk.xyz";

/** testnet manifest key → the frozen contract its code must equal (proxies: the proxy + its implementation). */
async function onchain(f: Pick<Frozen, "contracts">, net: "testnet" | "mainnet" = "testnet"): Promise<NonNullable<Frozen["testnet"]>> {
  const chain = net === "mainnet" ? 177 : 133;
  const rpcUrl = net === "mainnet" ? process.env.HSK_MAINNET_RPC_URL || "https://mainnet.hsk.xyz" : RPC;
  const m = JSON.parse(readFileSync(join(ROOT, `contracts/deployments/hsk-${net}.json`), "utf8")) as { chainId: number; contracts: Record<string, { address: Address; implementation?: Address; contract?: string }> };
  if (m.chainId !== chain) throw new Error(`contracts/deployments/hsk-${net}.json is not chain ${chain}`);
  const pub = createPublicClient({ transport: http(rpcUrl, { timeout: 20_000 }) }) as PublicClient;
  if ((await pub.getChainId()) !== chain) throw new Error(`${rpcUrl} is not chain ${chain}`);
  const fq = (name: string) => FROZEN_CONTRACTS.find((c) => c.endsWith(`:${name}`))!;
  const check = async (key: string, address: Address, contract: string) => {
    const rec = f.contracts[fq(contract)]!;
    const code = (await pub.getCode({ address })) as Hex;
    const z = keccak256(zeroRanges(code, rec.immutableRanges));
    return { key, address, contract, codeKeccakZeroed: z, matches: z === rec.runtimeKeccakZeroed };
  };
  const out: NonNullable<Frozen["testnet"]>["deployments"] = [];
  for (const [key, c] of Object.entries(m.contracts)) {
    if (key === "IdentityRegistry" || key === "ReputationRegistry") {
      out.push(await check(key, c.address, "ERC1967Proxy"));
      const slot = (await pub.getStorageAt({ address: c.address, slot: EIP1967_IMPL_SLOT }))!;
      const impl = getAddress(`0x${slot.slice(-40)}`);
      if (c.implementation && impl !== getAddress(c.implementation)) throw new Error(`${key}: EIP-1967 implementation ${impl} ≠ manifest ${c.implementation}`);
      out.push(await check(`${key} (implementation)`, impl, key === "IdentityRegistry" ? "IdentityRegistryUpgradeable" : "ReputationRegistryUpgradeable"));
    } else if (key === "MandateRegistry" || key === "ReceiptRegistry") out.push(await check(key, c.address, key));
    else if ((key === "BridgedUSDC" || key === "MockUSDC") && net === "testnet") out.push(await check(`${key} (testnet stand-in)`, c.address, "MockUSDC")); // mainnet: the REAL Bridged USDC is not ours
  }
  return { chainId: chain, rpc: new URL(rpcUrl).host, checkedAt: new Date().toISOString(), deployments: out };
}

async function main(): Promise<void> {
  const cmd = process.argv[2] ?? "check";
  if (cmd === "write") {
    const tag = process.argv.includes("--tag") ? process.argv[process.argv.indexOf("--tag") + 1]! : "contracts-frozen-2026-11-30";
    const contracts: Frozen["contracts"] = {};
    let compiler: Frozen["compiler"] | undefined;
    for (const fq of FROZEN_CONTRACTS) {
      const c = computeFrozen(fq);
      for (const [s, h] of Object.entries(c.sourcesInBuild)) if (c.rec.sources[s] !== h) throw new Error(`${s}: the compiled build is stale (disk ≠ build) — npm run build -w contracts first`);
      if (compiler && JSON.stringify(compiler) !== JSON.stringify(c.compiler)) throw new Error("contracts were built with different compiler settings");
      compiler = c.compiler;
      contracts[fq] = c.rec;
    }
    const testnet = await onchain({ contracts });
    const bad = testnet.deployments.filter((d) => !d.matches);
    if (bad.length) throw new Error(`testnet code differs from the frozen runtime for ${bad.map((d) => d.key).join(", ")} — the code on 133 is not this code; refusing to freeze`);
    const f: Frozen = { schema: 1, frozenAt: new Date().toISOString(), tag, compiler: compiler!, contracts, testnet };
    writeFileSync(FROZEN_FILE, JSON.stringify(f, null, 2) + "\n");
    console.log(`FROZEN.json written: ${FROZEN_CONTRACTS.length} contracts · solc ${compiler!.solcVersion} viaIR=${compiler!.viaIR} ${compiler!.evmVersion} · testnet ${testnet.deployments.length}/${testnet.deployments.length} deployments match (immutable-aware) · tag ${tag}`);
    return;
  }
  const f = readFrozen();
  if (!f) throw new Error("contracts/FROZEN.json missing (npm run freeze -- write)");
  const diffs = freezeDiff(f);
  if (process.argv.includes("--onchain")) {
    // ADR-019 c-L3: `--onchain mainnet` re-proves the 177 deployment (contracts/deployments/hsk-mainnet.json)
    const t = await onchain(f, process.argv[process.argv.indexOf("--onchain") + 1] === "mainnet" ? "mainnet" : "testnet");
    for (const d of t.deployments) if (!d.matches) diffs.push(`testnet ${d.key} ${d.address}: eth_getCode differs from the frozen ${d.contract}`);
    console.log(`on-chain (${t.chainId}, ${t.rpc}): ${t.deployments.filter((d) => d.matches).length}/${t.deployments.length} deployments match`);
  }
  if (diffs.length) {
    console.error(`freeze:check FAILED — ${diffs.length} difference(s) from contracts/FROZEN.json (${f.tag}):\n  ${diffs.join("\n  ")}`);
    process.exit(1);
  }
  console.log(`freeze:check OK — ${Object.keys(f.contracts).length} contracts match FROZEN.json (${f.tag}, frozen ${f.frozenAt})`);
}

main().catch((e) => {
  console.error(`freeze failed: ${(e as Error).message}`);
  process.exit(1);
});
