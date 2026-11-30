/**
 * Post-deploy assertions (READ-ONLY): reads every value back from chain and compares it with the manifest
 * (contracts/deployments/hsk-testnet.json; rehearsal: .data/rehearsal/hsk-testnet.json). Fails loudly on any mismatch.
 *
 *   - code exists at every address; runtime bytecode keccak == manifest (implementation's for proxies)
 *   - ERC-8004 proxies: ERC-1967 implementation slot == manifest; owner == manifest; getVersion() == "2.0.0"
 *   - registry links: MandateRegistry.identity == IdentityRegistry; ReceiptRegistry.mandates == MandateRegistry;
 *     ReputationRegistry.getIdentityRegistry() == IdentityRegistry
 *   - EIP-712 domains: MandateRegistry / ReceiptRegistry domainSeparator() == our @chainpe/core domain hash
 *   - MockUSDC domain "Bridged USDC"/"2" (name(), version(), DOMAIN_SEPARATOR())
 *   - sellers: agentWallet / agentURI / owner == manifest; agentURI resolves to a valid registration file naming the agentId
 *   - ownership (G10, scripts/lib/ownership.ts): both ERC-8004 proxies' owner() == the expected owner, their ERC-1967
 *     admin slot is empty (UUPS: no ProxyAdmin), their implementations' owner() is zero, and MandateRegistry /
 *     ReceiptRegistry have no owner(). On mainnet the expected owner is REQUIRED — the cold wallet from OWNER_ADDRESS /
 *     MAINNET_OWNER (env or .env) and the `MAINNET_OWNER: 0x…` line in docs/MANUAL-TASKS.md, all of which must agree —
 *     and it must not be the deployer or any hot role key. On testnet: OWNER_ADDRESS if set, else the manifest's owner.
 *
 *   npm run verify:deployment            (CHAINPE_REHEARSAL=1 for the rehearsal)
 */
import { createPublicClient, getAddress, hashDomain, http, isAddressEqual, keccak256, type Address, type Hex, type PublicClient } from "viem";
import { IDENTITY_REGISTRY_ABI, MANDATE_REGISTRY_ABI, MOCK_USDC_ABI, RECEIPT_REGISTRY_ABI, mandateDomain, receiptDomain } from "@chainpe/core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HSK_TESTNET, ROOT, ROLES, readManifest, rpcs, loadEnv, manifestPath, mainnet, roleAddress, EXPECTED_HSK_USDC_DOMAIN, type Manifest } from "./lib/profile.js";
import { ERC1967_ADMIN_SLOT, OWNED_PROXIES, UNOWNED_CONTRACTS, checkOwnership, resolveMainnetOwner, type OwnershipExpectation, type OwnershipRead } from "./lib/ownership.js";

const IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const DOMAIN_TYPES = { EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }] } as const;
const OWNABLE_ABI = [
  { type: "function", name: "owner", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "getVersion", stateMutability: "pure", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "getIdentityRegistry", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

const fails: string[] = [];
const oks: string[] = [];
function check(cond: unknown, what: string): void {
  (cond ? oks : fails).push(what);
  console.log(`  ${cond ? "✓" : "✗"} ${what}`);
}

/** G10: what the ownership checks expect, from the profile (mainnet: the cold owner is required). */
export function ownershipExpectation(m: Manifest, env: Record<string, string | undefined> = process.env): OwnershipExpectation {
  const deployer = m.deployer ? getAddress(m.deployer) : undefined;
  if (!mainnet()) return { requireColdOwner: false, expected: env.OWNER_ADDRESS?.trim() ? getAddress(env.OWNER_ADDRESS.trim()) : undefined, deployer };
  const dotenv = loadEnv();
  const hot = [deployer, ...ROLES.map((r) => roleAddress(dotenv, r))];
  let manualTasks = "";
  try {
    manualTasks = readFileSync(join(ROOT, "docs/MANUAL-TASKS.md"), "utf8");
  } catch {
    /* no gate file: env must name the owner */
  }
  try {
    return { requireColdOwner: true, expected: resolveMainnetOwner({ env, dotenv, manualTasks }, { hot }).owner, deployer };
  } catch (e) {
    return { requireColdOwner: true, error: (e as Error).message, deployer };
  }
}

async function readOwnership(pub: PublicClient, m: Manifest): Promise<OwnershipRead[]> {
  const ownerOf = async (address: Address): Promise<Address | null> => {
    try {
      return getAddress((await pub.readContract({ address, abi: OWNABLE_ABI, functionName: "owner" })) as Address);
    } catch (e) {
      if (/revert|returned no data/i.test((e as Error).message)) return null; // owner() reverted: not ownable
      throw e; // a transport error is never read as "no owner"
    }
  };
  const reads: OwnershipRead[] = [];
  for (const name of OWNED_PROXIES) {
    const rec = m.contracts[name] as (Manifest["contracts"][typeof name] & { bootstrapImplementation?: Address }) | undefined;
    if (!rec) continue;
    const slot = await pub.getStorageAt({ address: rec.address, slot: ERC1967_ADMIN_SLOT });
    const implementationOwners: { label: string; owner: Address | null }[] = [];
    const impl = getAddress(`0x${(await pub.getStorageAt({ address: rec.address, slot: IMPL_SLOT }))!.slice(-40)}`);
    implementationOwners.push({ label: `implementation ${impl}`, owner: await ownerOf(impl) });
    if (rec.bootstrapImplementation) implementationOwners.push({ label: `bootstrap implementation ${rec.bootstrapImplementation}`, owner: await ownerOf(rec.bootstrapImplementation) });
    reads.push({ name, owner: await ownerOf(rec.address), manifestOwner: rec.owner, admin: getAddress(`0x${(slot ?? "0x").slice(2).padStart(64, "0").slice(-40)}`), implementationOwners });
  }
  for (const name of UNOWNED_CONTRACTS) {
    const rec = m.contracts[name];
    if (rec) reads.push({ name, owner: await ownerOf(rec.address) });
  }
  return reads;
}

export async function verifyDeployment(pub: PublicClient, opts: { manifest?: Manifest; ownership?: OwnershipExpectation } = {}): Promise<{ ok: boolean; passed: number; failed: string[] }> {
  fails.length = 0;
  oks.length = 0;
  const m = opts.manifest ?? readManifest();
  if (!m) throw new Error(`no manifest at ${manifestPath()} — deploy first`);
  const id = await pub.getChainId();
  check(id === m.chainId && id === HSK_TESTNET, `RPC chain ${id} == manifest chain ${m.chainId} == ${HSK_TESTNET}`);
  const c = m.contracts;
  for (const [name, rec] of Object.entries(c)) {
    if (!rec) continue;
    const code = await pub.getCode({ address: rec.address });
    check(!!code && code !== "0x", `${name} has code at ${rec.address}`);
    if (rec.implementation) {
      const slot = await pub.getStorageAt({ address: rec.address, slot: IMPL_SLOT });
      const impl = getAddress(`0x${slot!.slice(-40)}`);
      check(isAddressEqual(impl, rec.implementation), `${name} proxy → implementation ${impl}`);
      const implCode = await pub.getCode({ address: impl });
      if (rec.runtimeBytecodeKeccak) check(implCode && keccak256(implCode) === rec.runtimeBytecodeKeccak, `${name} implementation bytecode keccak == manifest`);
      const v = (await pub.readContract({ address: rec.address, abi: OWNABLE_ABI, functionName: "getVersion" })) as string;
      check(v === "2.0.0", `${name} getVersion() == "2.0.0"`);
    } else if (rec.runtimeBytecodeKeccak && code) {
      check(keccak256(code) === rec.runtimeBytecodeKeccak, `${name} runtime bytecode keccak == manifest`);
    }
  }
  const mr = c.MandateRegistry!.address;
  const rr = c.ReceiptRegistry!.address;
  const idr = c.IdentityRegistry!.address;
  check(isAddressEqual((await pub.readContract({ address: mr, abi: MANDATE_REGISTRY_ABI, functionName: "identity" })) as Address, idr), "MandateRegistry.identity == IdentityRegistry");
  check(isAddressEqual((await pub.readContract({ address: rr, abi: RECEIPT_REGISTRY_ABI, functionName: "mandates" })) as Address, mr), "ReceiptRegistry.mandates == MandateRegistry");
  check(isAddressEqual((await pub.readContract({ address: c.ReputationRegistry!.address, abi: OWNABLE_ABI, functionName: "getIdentityRegistry" })) as Address, idr), "ReputationRegistry.getIdentityRegistry == IdentityRegistry");
  const mdom = hashDomain({ domain: { ...mandateDomain(id, mr), chainId: BigInt(id) }, types: DOMAIN_TYPES });
  const rdom = hashDomain({ domain: { ...receiptDomain(id, rr), chainId: BigInt(id) }, types: DOMAIN_TYPES });
  check(((await pub.readContract({ address: mr, abi: MANDATE_REGISTRY_ABI, functionName: "domainSeparator" })) as Hex) === mdom, `MandateRegistry EIP-712 domain == @chainpe/core ("ChainPe MandateRegistry"/"1"/${id})`);
  check(((await pub.readContract({ address: rr, abi: RECEIPT_REGISTRY_ABI, functionName: "domainSeparator" })) as Hex) === rdom, `ReceiptRegistry EIP-712 domain == @chainpe/core ("ChainPe ReceiptRegistry"/"1"/${id})`);
  if (c.BridgedUSDC) {
    const t = c.BridgedUSDC.address;
    const [name, version, sep] = await Promise.all([
      pub.readContract({ address: t, abi: MOCK_USDC_ABI, functionName: "name" }), pub.readContract({ address: t, abi: MOCK_USDC_ABI, functionName: "version" }), pub.readContract({ address: t, abi: MOCK_USDC_ABI, functionName: "DOMAIN_SEPARATOR" }),
    ]);
    const mine = hashDomain({ domain: { ...EXPECTED_HSK_USDC_DOMAIN, chainId: BigInt(id), verifyingContract: t }, types: DOMAIN_TYPES });
    check(name === "Bridged USDC" && version === "2" && sep === mine, `Bridged USDC mock domain "${String(name)}"/"${String(version)}" + DOMAIN_SEPARATOR`);
  }
  // G10 ownership: every owner()/admin read must be the expected owner (mainnet: the cold wallet)
  const x = opts.ownership ?? ownershipExpectation(m);
  for (const r of checkOwnership(await readOwnership(pub, m), x)) check(r.ok, r.what);
  for (const [slug, s] of Object.entries(m.sellers ?? {})) {
    const [wallet, uri, owner] = await Promise.all([
      pub.readContract({ address: idr, abi: IDENTITY_REGISTRY_ABI, functionName: "getAgentWallet", args: [BigInt(s.agentId)] }) as Promise<Address>,
      pub.readContract({ address: idr, abi: IDENTITY_REGISTRY_ABI, functionName: "tokenURI", args: [BigInt(s.agentId)] }) as Promise<string>,
      pub.readContract({ address: idr, abi: IDENTITY_REGISTRY_ABI, functionName: "ownerOf", args: [BigInt(s.agentId)] }) as Promise<Address>,
    ]);
    check(isAddressEqual(wallet, s.agentWallet), `seller ${slug} #${s.agentId} agentWallet == manifest`);
    check(isAddressEqual(owner, s.owner), `seller ${slug} owner == manifest`);
    check(uri === s.agentURI, `seller ${slug} agentURI == manifest`);
    let doc: { type?: string; registrations?: { agentId: number; agentRegistry: string }[] } | undefined;
    try {
      doc = uri.startsWith("data:application/json;base64,") ? JSON.parse(Buffer.from(uri.split(",")[1]!, "base64").toString("utf8")) : await (await fetch(uri, { signal: AbortSignal.timeout(5000), redirect: "error" })).json();
    } catch {
      /* unresolvable */
    }
    check(doc?.type?.includes("eip-8004") && doc.registrations?.some((r) => String(r.agentId) === s.agentId && r.agentRegistry.endsWith(idr)), `seller ${slug} registration file resolves and names agentId ${s.agentId}`);
  }
  return { ok: fails.length === 0, passed: oks.length, failed: [...fails] };
}

async function main(): Promise<void> {
  const url = rpcs(loadEnv()).hsk[0]!;
  const pub = createPublicClient({ transport: http(url, { timeout: 15_000 }) }) as PublicClient;
  console.log(`verify-deployment: ${manifestPath()} on chain ${HSK_TESTNET} (read-only)`);
  const r = await verifyDeployment(pub);
  console.log(`\n${r.passed} checks passed, ${r.failed.length} failed`);
  if (!r.ok) {
    console.error(`FAILED:\n${r.failed.map((f) => `  - ${f}`).join("\n")}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(`verify-deployment failed: ${(e as Error).message}`);
    process.exit(1);
  });
}
