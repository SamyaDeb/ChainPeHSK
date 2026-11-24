/**
 * `npm run mainnet:smoke` — HSK MAINNET (177) toolchain smoke test (ROADMAP Phase 4, Phase 4 prompt §3.6).
 *
 *   always (read-only):  measures 177 — block time over 200 blocks, base fee, eth_getLogs range limit — and prints the
 *                        dedicated smoke address + the HSK it needs (MAINNET_SMOKE_KEY is generated into .env if absent:
 *                        backup first, never overwritten, never printed).
 *   only if docs/MANUAL-TASKS.md has the exact line `MAINNET_SMOKE: APPROVED` AND the smoke key holds enough HSK:
 *                        deploys ONE SmokeTest (a constant + an event) through the narrow guard (scripts/lib/smoke-guard.ts:
 *                        chain 177 only, contract creation of the SmokeTest artifact only, ≤ 0.5 HSK total), verifies it on
 *                        hsk.blockscout.com (Etherscan-compatible API; Sourcify v2 fallback, ADR-010 R1), then writes
 *                        docs/evidence/mainnet-smoke.md + contracts/deployments/hsk-mainnet-smoke.json.
 * Idempotent: an existing manifest whose address has code is never redeployed; a sent-but-unconfirmed tx is awaited, not resent.
 * 177 is NOT added to the general send allowlist (deploy.md §6 is the reviewed Phase 7 unlock).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, formatEther, formatGwei, getAddress, http, keccak256, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ROOT, ENV_FILE, ROLES, loadEnv, roleAddress } from "./lib/profile.js";
import { addMissing, newKey } from "./lib/envfile.js";
import { assertDedicatedKey, assertSmokeTx, smokeApproved, smokeSpent, SMOKE_CAP_WEI, SMOKE_CHAIN_ID } from "./lib/smoke-guard.js";
import { createRequire } from "node:module";

// the Sourcify v2 client lives with the CJS contracts package (ADR-010 R1); loaded at runtime, typed locally
interface BuildInfo { solcLongVersion: string; input: { language: string; sources: Record<string, { content: string }>; settings: Record<string, unknown> } }
const { sourcifyVerify } = createRequire(import.meta.url)("../contracts/scripts/lib/sourcify.ts") as {
  sourcifyVerify: (p: { chainId: number; address: string; bi: BuildInfo; sourceName: string; contractName: string; creationTx?: string }) => Promise<{ match: string | null; error?: string }>;
};

const RPC = process.env.HSK_MAINNET_RPC_URL || "https://mainnet.hsk.xyz";
const EXPLORER = "https://hsk.blockscout.com";
const ART = join(ROOT, "contracts/artifacts/contracts/smoke/SmokeTest.sol/SmokeTest.json");
const MANIFEST = join(ROOT, "contracts/deployments/hsk-mainnet-smoke.json");
const EVIDENCE = join(ROOT, "docs/evidence/mainnet-smoke.md");
const LEDGER = join(ROOT, ".data/mainnet/smoke-spend.jsonl");
const PENDING = join(ROOT, ".data/mainnet/smoke-pending.json");
const CONFIRMATIONS = 5;
const MEASURE_ONLY = process.argv.includes("--measure-only");

interface Measured { at: string; head: string; blockTimeS: number; baseFeeGwei: string; priorityGwei: string; getLogsMaxRange: number | null; rpc: string }

async function measure(pub: PublicClient): Promise<Measured> {
  const head = await pub.getBlock({ blockTag: "latest" });
  const back = await pub.getBlock({ blockNumber: head.number - 200n });
  const blockTimeS = Number(head.timestamp - back.timestamp) / 200;
  const prio = await pub.estimateMaxPriorityFeePerGas().catch(() => 0n);
  // eth_getLogs range limit: largest range that answers (address-filtered so the result stays small)
  let max: number | null = null;
  for (const r of [100_000, 50_000, 10_000, 5_000, 2_000, 1_000]) {
    try {
      await pub.getLogs({ address: "0x054ed45810DbBAb8B27668922D110669c9D88D0a", fromBlock: head.number - BigInt(r - 1), toBlock: head.number });
      max = r;
      break;
    } catch {
      /* too large → try smaller */
    }
  }
  return { at: new Date().toISOString(), head: head.number.toString(), blockTimeS, baseFeeGwei: formatGwei(head.baseFeePerGas ?? 0n), priorityGwei: formatGwei(prio), getLogsMaxRange: max, rpc: RPC };
}

const readJsonl = <T>(f: string): T[] => (existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T) : []);

async function verify(address: Address, txHash: Hex): Promise<string> {
  const dbg = JSON.parse(readFileSync(ART.replace(/\.json$/, ".dbg.json"), "utf8")) as { buildInfo: string };
  const bi = JSON.parse(readFileSync(join(ART, "..", dbg.buildInfo), "utf8")) as BuildInfo;
  const src = "contracts/smoke/SmokeTest.sol";
  const input = { language: bi.input.language, sources: { [src]: bi.input.sources[src]! }, settings: bi.input.settings };
  const body = new URLSearchParams({ module: "contract", action: "verifysourcecode", codeformat: "solidity-standard-json-input", contractaddress: address, contractname: `${src}:SmokeTest`, compilerversion: `v${bi.solcLongVersion}`, sourceCode: JSON.stringify(input), constructorArguements: "" });
  try {
    for (let i = 0; i < 6; i++) {
      const r = await fetch(`${EXPLORER}/api`, { method: "POST", body });
      const t = await r.text();
      if (r.ok && t.startsWith("{")) {
        const j = JSON.parse(t) as { status: string; result: string; message?: string };
        if (j.status === "1" || /already verified/i.test(j.result)) return `Blockscout (${EXPLORER}/address/${address}#code)`;
      }
      await new Promise((res) => setTimeout(res, 15_000)); // indexing delay
    }
  } catch {
    /* fall through to Sourcify */
  }
  const s = await sourcifyVerify({ chainId: SMOKE_CHAIN_ID, address, bi, sourceName: src, contractName: "SmokeTest", creationTx: txHash });
  return s.match ? `Sourcify ${s.match} (https://repo.sourcify.dev/${SMOKE_CHAIN_ID}/${address})` : `NOT verified (${s.error ?? "?"})`;
}

async function main(): Promise<void> {
  const pub = createPublicClient({ transport: http(RPC, { timeout: 15_000 }) }) as PublicClient;
  const rpcChain = await pub.getChainId();
  if (rpcChain !== SMOKE_CHAIN_ID) throw new Error(`RPC ${RPC} is chain ${rpcChain}, not 177`);
  const m = await measure(pub);
  console.log(`HSK mainnet 177 (read-only) via ${RPC}: head ${m.head} · block time ${m.blockTimeS.toFixed(2)} s (200 blocks) · base fee ${m.baseFeeGwei} gwei · priority ${m.priorityGwei} gwei · eth_getLogs ≤ ${m.getLogsMaxRange ?? "?"} blocks`);
  mkdirSync(join(ROOT, ".data/mainnet"), { recursive: true, mode: 0o700 });
  writeFileSync(join(ROOT, ".data/mainnet/measured-177.json"), JSON.stringify(m, null, 2));
  if (MEASURE_ONLY) return;

  addMissing(ENV_FILE, { MAINNET_SMOKE_KEY: newKey() }, "HSK mainnet smoke-test key (mainnet-smoke.ts) — throwaway, ≤ 0.5 HSK");
  const env = loadEnv();
  const acct = privateKeyToAccount(env.MAINNET_SMOKE_KEY as Hex);
  assertDedicatedKey(acct.address, [...ROLES.map((r) => roleAddress(env, r)), env.FUNDER_PRIVATE_KEY ? privateKeyToAccount(env.FUNDER_PRIVATE_KEY as Hex).address : undefined]);
  const artifact = JSON.parse(readFileSync(ART, "utf8")) as { bytecode: Hex; deployedBytecode: Hex };
  const gas = (await pub.estimateGas({ account: acct.address, data: artifact.bytecode })) * 12n / 10n;
  const block = await pub.getBlock({ blockTag: "latest" });
  const prio = await pub.estimateMaxPriorityFeePerGas().catch(() => 10n ** 9n);
  const maxFee = (block.baseFeePerGas ?? 0n) * 2n + prio;
  const need = gas * maxFee;
  const bal = await pub.getBalance({ address: acct.address });
  console.log(`smoke key ${acct.address}: balance ${formatEther(bal)} HSK · needs ≈ ${formatEther(need)} HSK worst case (gas ${gas} × ${formatGwei(maxFee)} gwei) · hard cap 0.5 HSK`);

  // idempotency: already deployed?
  if (existsSync(MANIFEST)) {
    const man = JSON.parse(readFileSync(MANIFEST, "utf8")) as { address?: Address };
    if (man.address && (await pub.getCode({ address: man.address }))?.length) return console.log(`already deployed: ${man.address} — nothing to do (${EXPLORER}/address/${man.address})`);
  }
  const mt = readFileSync(join(ROOT, "docs/MANUAL-TASKS.md"), "utf8");
  if (!smokeApproved(mt)) return console.log("NOT RUN: docs/MANUAL-TASKS.md has no `MAINNET_SMOKE: APPROVED` line (measurement above is read-only).");
  if (bal < need) return console.log(`NOT RUN: fund ${acct.address} with ≥ ${formatEther(need)} HSK on HSK mainnet (≤ 0.5), then re-run npm run mainnet:smoke`);

  let txHash: Hex;
  if (existsSync(PENDING)) {
    txHash = (JSON.parse(readFileSync(PENDING, "utf8")) as { txHash: Hex }).txHash;
    console.log(`resuming: waiting for the already-sent smoke tx ${txHash} (never re-sent)`);
  } else {
    const nonce = await pub.getTransactionCount({ address: acct.address, blockTag: "pending" });
    const tx = { chainId: SMOKE_CHAIN_ID, nonce, gas, data: artifact.bytecode, value: 0n, type: "eip1559" as const, maxFeePerGas: maxFee, maxPriorityFeePerGas: prio };
    const spent = smokeSpent(readJsonl(LEDGER));
    assertSmokeTx({ rpcChainId: await pub.getChainId(), tx, artifactBytecode: artifact.bytecode, spentWei: spent, capWei: SMOKE_CAP_WEI });
    const raw = await acct.signTransaction(tx);
    txHash = keccak256(raw);
    appendFileSync(LEDGER, JSON.stringify({ id: txHash, wei: (gas * maxFee).toString(), phase: "hold", at: new Date().toISOString() }) + "\n");
    writeFileSync(PENDING, JSON.stringify({ txHash, nonce, at: new Date().toISOString() }));
    await pub.sendRawTransaction({ serializedTransaction: raw });
    console.log(`sent smoke deploy ${txHash} (nonce ${nonce})`);
  }
  const rc = await pub.waitForTransactionReceipt({ hash: txHash, confirmations: CONFIRMATIONS, timeout: 600_000 });
  appendFileSync(LEDGER, JSON.stringify({ id: txHash, wei: (rc.gasUsed * rc.effectiveGasPrice).toString(), phase: "actual", at: new Date().toISOString() }) + "\n");
  if (rc.status !== "success" || !rc.contractAddress) throw new Error(`smoke deploy reverted (${txHash})`);
  const address = getAddress(rc.contractAddress);
  const code = await pub.getCode({ address });
  if (keccak256(code!) !== keccak256(artifact.deployedBytecode)) console.warn("! runtime bytecode differs from the artifact's deployedBytecode (metadata?) — recorded");
  const verified = await verify(address, txHash);
  const cost = rc.gasUsed * rc.effectiveGasPrice;
  writeFileSync(MANIFEST, JSON.stringify({ network: "hsk", chainId: SMOKE_CHAIN_ID, contract: "SmokeTest", address, tx: txHash, block: rc.blockNumber.toString(), deployer: acct.address, gasUsed: rc.gasUsed.toString(), effectiveGasPriceGwei: formatGwei(rc.effectiveGasPrice), costHsk: formatEther(cost), verified, measured: m, updatedAt: new Date().toISOString() }, null, 2) + "\n");
  writeFileSync(EVIDENCE, [
    "# HSK mainnet smoke test (chain 177)", "",
    "One throwaway contract (`contracts/contracts/smoke/SmokeTest.sol`: a constant + an event, nothing of value) deployed by a",
    "dedicated smoke key through the narrow guard (`scripts/lib/smoke-guard.ts`). **Not** a ChainPe production contract.", "",
    "| | |", "|---|---|",
    `| Contract | [\`${address}\`](${EXPLORER}/address/${address}) |`, `| Deploy tx | [\`${txHash}\`](${EXPLORER}/tx/${txHash}) |`,
    `| Gas used | ${rc.gasUsed} × ${formatGwei(rc.effectiveGasPrice)} gwei = ${formatEther(cost)} HSK |`, `| Verification | ${verified} |`,
    `| Block time (200 blocks) | ${m.blockTimeS.toFixed(2)} s |`, `| Base fee | ${m.baseFeeGwei} gwei |`, `| eth_getLogs max range | ${m.getLogsMaxRange ?? "?"} blocks |`,
    `| Measured at | ${m.at} (head ${m.head}, ${m.rpc}) |`, "",
  ].join("\n"));
  writeFileSync(PENDING + ".done", readFileSync(PENDING));
  console.log(`✓ SmokeTest ${address} · ${formatEther(cost)} HSK · ${verified}\nevidence → ${EVIDENCE}`);
}

main().catch((e) => {
  console.error(`mainnet-smoke failed: ${(e as Error).message.split("\n")[0]}`);
  process.exit(1);
});
