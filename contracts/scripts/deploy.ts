/**
 * Idempotent, network-agnostic, manifest-driven deploy (docs/runbooks/deploy.md):
 *   ERC-8004 Identity → ERC-8004 Reputation(identity) → MandateRegistry(identity) → ReceiptRegistry(mandateRegistry)
 *   + local:   MockUSDC "USDC"/"2" (imitates Base Sepolia USDC) and MockUSDC "Bridged USDC"/"2" (imitates HSK USDC)
 *   + testnet: MockUSDC "Bridged USDC"/"2" for the direct rail
 *   + mainnet: records the real Bridged USDC address (code + name/version checked), deploys no token
 *
 * Re-running skips every contract whose recorded address still has the recorded runtime bytecode; FORCE=<Name>[,<Name>]
 * redeploys the named ones (and, for MandateRegistry, ReceiptRegistry, which is bound to it). The manifest is written
 * after EVERY step (crash-safe resume). It records per contract: address, deploy tx + block, args, implementation
 * (proxies), runtime bytecode keccak, owner, verified state; plus compiler settings and the git commit / dirty flag.
 * Every tx: chain-id allowlist + RPC chain-id check before signing, session spend cap, explicit gas + EIP-1559/legacy
 * detection, confirmation depth, timeout (scripts/lib/guard.ts). Optional OWNER_ADDRESS: proxies' ownership is
 * transferred to it after deploy (audit MED-4; mainnet: the owner's cold wallet / multisig).
 *
 *   npx hardhat run scripts/deploy.ts --network localhost
 *   CONFIRM_PUBLIC_DEPLOY=yes SESSION_SPEND_FILE=.data/session-spend.jsonl npx hardhat run scripts/deploy.ts --network hskTestnet
 */
import { execSync } from "node:child_process";
import { config, ethers } from "hardhat";
import { deployIdentityFull, deployReputationFull, implementationOf } from "./lib/deployErc8004";
import { resolveNetwork, load, save, HSK_MAINNET_BRIDGED_USDC, type ContractName, type ContractRecord, type Deployment } from "./lib/deployments";
import { assertSendAllowed, deployGuarded, isLocalRpc, rpcUrl, sendGuarded } from "./lib/guard";

const EXPLORERS: Record<number, { browser: string; api: string }> = {
  133: { browser: "https://testnet-explorer.hskchain.net", api: "https://testnet-explorer.hskchain.net/api" },
  177: { browser: "https://hsk.blockscout.com", api: "https://hsk.blockscout.com/api" },
};

const force = new Set((process.env.FORCE ?? "").split(",").map((s) => s.trim()).filter(Boolean));

function git(): { commit: string | null; dirty: boolean } {
  const run = (c: string) => {
    try {
      return execSync(c, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    } catch {
      return null;
    }
  };
  const commit = run("git rev-parse HEAD");
  const status = run("git status --porcelain -- contracts/contracts contracts/scripts contracts/hardhat.config.ts");
  return { commit, dirty: status === null ? true : status.length > 0 };
}

async function codeHash(address: string): Promise<string | undefined> {
  const code = await ethers.provider.getCode(address);
  return code === "0x" ? undefined : ethers.keccak256(code);
}

/** True if the recorded contract still exists with the recorded runtime bytecode (so it is skipped). */
async function intact(rec: ContractRecord | undefined): Promise<boolean> {
  if (!rec?.address) return false;
  const target = rec.implementation ?? rec.address;
  const h = await codeHash(target);
  if (!h || !(await codeHash(rec.address))) return false;
  if (rec.runtimeBytecodeKeccak && rec.runtimeBytecodeKeccak !== h) throw new Error(`${rec.address}: on-chain bytecode differs from the manifest (${h} ≠ ${rec.runtimeBytecodeKeccak}) — refusing; investigate or FORCE`);
  return true;
}

async function step(d: Deployment, file: string, key: ContractName, fn: () => Promise<ContractRecord>): Promise<ContractRecord> {
  const existing = d.contracts[key];
  if (!force.has(key) && (await intact(existing))) {
    console.log(`  ✓ ${key.padEnd(18)} ${existing!.address} (exists, skipped)`);
    return existing!;
  }
  if (force.has(key)) console.log(`  ! ${key}: FORCE redeploy`);
  const rec = await fn();
  rec.runtimeBytecodeKeccak = await codeHash(rec.implementation ?? rec.address);
  rec.verified = false;
  const ex = EXPLORERS[d.chainId];
  if (ex) rec.explorer = `${ex.browser}/address/${rec.address}`;
  d.contracts[key] = rec;
  save(file, d); // persist after every contract so a crash mid-deploy resumes cleanly
  console.log(`  + ${key.padEnd(18)} ${rec.address}${rec.implementation ? ` (impl ${rec.implementation})` : ""}  tx ${rec.tx}`);
  return rec;
}

async function plain(name: string, args: unknown[], label = name): Promise<ContractRecord> {
  const f = await ethers.getContractFactory(name);
  const r = await deployGuarded(f, args, label);
  return { address: r.address, tx: r.tx, block: r.block, args, contract: name };
}

export async function main(): Promise<Deployment> {
  const { hsk, file } = resolveNetwork();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  await assertSendAllowed(chainId, "deploy"); // HSK mainnet (177) is not in the allowlist this phase (runbook "Mainnet unlock")
  const d = await load(file, hsk);
  const [deployer] = await ethers.getSigners();
  d.deployer = deployer!.address;
  d.compiler = { version: config.solidity.compilers[0]!.version, settings: config.solidity.compilers[0]!.settings };
  d.git = git();
  if (EXPLORERS[chainId]) d.explorer = EXPLORERS[chainId];
  const bal = await ethers.provider.getBalance(deployer!.address);
  console.log(`Deploying ChainPe contracts → ${d.network} (HSK_NETWORK=${hsk}, chainId ${chainId}) from ${deployer!.address}`);
  console.log(`  rpc ${isLocalRpc() ? rpcUrl() : new URL(rpcUrl()).host} · balance ${ethers.formatEther(bal)} · manifest ${file} · git ${d.git.commit?.slice(0, 10) ?? "(no commit)"}${d.git.dirty ? " DIRTY" : ""}`);
  if (force.has("MandateRegistry")) force.add("ReceiptRegistry"); // the receipt registry is bound to the mandate registry

  const identity = await step(d, file, "IdentityRegistry", async () => {
    const r = await deployIdentityFull();
    return { address: r.proxy, tx: r.txs.proxy, block: r.block, args: [], contract: "IdentityRegistryUpgradeable", implementation: r.implementation, implementationTx: r.txs.implementation, bootstrapImplementation: r.bootstrapImplementation, upgradeTx: r.txs.upgrade };
  });
  await step(d, file, "ReputationRegistry", async () => {
    const r = await deployReputationFull(identity.address);
    return { address: r.proxy, tx: r.txs.proxy, block: r.block, args: [identity.address], contract: "ReputationRegistryUpgradeable", implementation: r.implementation, implementationTx: r.txs.implementation, bootstrapImplementation: r.bootstrapImplementation, upgradeTx: r.txs.upgrade };
  });
  const mandates = await step(d, file, "MandateRegistry", () => plain("MandateRegistry", [identity.address]));
  await step(d, file, "ReceiptRegistry", () => plain("ReceiptRegistry", [mandates.address]));

  if (hsk === "local") {
    await step(d, file, "MockUSDC", () => plain("MockUSDC", ["USDC", "2", "USDC"], "MockUSDC USDC/2"));
    await step(d, file, "BridgedUSDC", () => plain("MockUSDC", ["Bridged USDC", "2", "USDC.e"], "MockUSDC Bridged USDC/2"));
  } else if (hsk === "testnet") {
    await step(d, file, "BridgedUSDC", () => plain("MockUSDC", ["Bridged USDC", "2", "USDC.e"], "MockUSDC Bridged USDC/2"));
  } else {
    // audit LOW-7: never record the mainnet token blindly
    const t = await ethers.getContractAt("MockUSDC", HSK_MAINNET_BRIDGED_USDC);
    if (!(await codeHash(HSK_MAINNET_BRIDGED_USDC))) throw new Error("HSK mainnet Bridged USDC has no code at the documented address");
    const [name, version] = await Promise.all([t.name(), t.version()]);
    if (name !== "Bridged USDC" || version !== "2") throw new Error(`HSK mainnet USDC domain is "${name}"/"${version}", expected "Bridged USDC"/"2"`);
    d.contracts.BridgedUSDC = { address: HSK_MAINNET_BRIDGED_USDC, note: "real HSK mainnet Bridged USDC (EIP-3009), name/version checked", runtimeBytecodeKeccak: await codeHash(HSK_MAINNET_BRIDGED_USDC) };
  }

  // ownership (audit MED-4): record the owner; optionally hand the proxies to OWNER_ADDRESS
  const target = process.env.OWNER_ADDRESS?.trim();
  for (const k of ["IdentityRegistry", "ReputationRegistry"] as const) {
    const rec = d.contracts[k]!;
    const c = await ethers.getContractAt("IdentityRegistryUpgradeable", rec.address); // owner()/transferOwnership() are OwnableUpgradeable on both
    let owner = await c.owner();
    if (target && owner.toLowerCase() !== target.toLowerCase()) {
      if (owner.toLowerCase() !== deployer!.address.toLowerCase()) throw new Error(`${k} is owned by ${owner}, not the deployer — cannot transfer`);
      await sendGuarded(deployer!, { to: rec.address, data: c.interface.encodeFunctionData("transferOwnership", [target]) }, `${k} transferOwnership`);
      owner = await c.owner();
    }
    rec.owner = owner;
    const impl = await implementationOf(rec.address);
    if (rec.implementation && impl.toLowerCase() !== rec.implementation.toLowerCase()) throw new Error(`${k}: proxy implementation ${impl} ≠ manifest ${rec.implementation}`);
    rec.implementation = impl;
  }

  // sanity: the wiring is what we expect (scripts/verify-deployment.ts checks everything again, read-only)
  const mr = await ethers.getContractAt("MandateRegistry", mandates.address);
  if ((await mr.identity()).toLowerCase() !== identity.address.toLowerCase()) throw new Error("MandateRegistry.identity mismatch");
  const rr = await ethers.getContractAt("ReceiptRegistry", d.contracts.ReceiptRegistry!.address);
  if ((await rr.mandates()).toLowerCase() !== mandates.address.toLowerCase()) throw new Error("ReceiptRegistry.mandates mismatch");

  save(file, d);
  console.log(`Done. Deployer balance now ${ethers.formatEther(await ethers.provider.getBalance(deployer!.address))}. Next: verify (npm run verify:testnet) and scripts/verify-deployment.ts.`);
  return d;
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
