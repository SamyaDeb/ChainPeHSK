/**
 * G10: contract ownership. Pure helpers shared by scripts/deploy-testnet.ts (refuse a 177 deploy without a cold owner)
 * and scripts/verify-deployment.ts (every owner()/admin read back from chain must be the expected owner).
 *
 * What "every contract and proxy" means for the frozen contracts (read from contracts/contracts, unchanged):
 *   - IdentityRegistry, ReputationRegistry: ERC-1967 proxies, UUPS. The upgrade power is `_authorizeUpgrade onlyOwner`,
 *     i.e. owner() (OZ 5.x OwnableUpgradeable: single-step transferOwnership, no acceptOwnership). There is no
 *     ProxyAdmin: the ERC-1967 admin slot must stay zero. Their implementation and bootstrap-implementation contracts
 *     call _disableInitializers(), so owner() there is address(0) and they cannot be taken over.
 *   - MandateRegistry, ReceiptRegistry: no owner, no admin, no upgrade path (owner() reverts).
 *   - BridgedUSDC: the token (mainnet: the real Bridged USDC, not ours; testnet: an unowned MockUSDC). Not checked.
 */
import { getAddress, isAddress, zeroAddress, type Address } from "viem";

export const ERC1967_ADMIN_SLOT = "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103";
export const OWNED_PROXIES = ["IdentityRegistry", "ReputationRegistry"] as const;
export const UNOWNED_CONTRACTS = ["MandateRegistry", "ReceiptRegistry"] as const;
/** The gate line in docs/MANUAL-TASKS.md: `MAINNET_OWNER: 0x…` at the start of a line (quoted/indented text never counts). */
export const MAINNET_OWNER_LINE = /^MAINNET_OWNER:\s*(0x[0-9a-fA-F]{40})\s*$/gm;

export class OwnershipError extends Error {}

export function gateOwners(manualTasks: string): Address[] {
  return [...manualTasks.matchAll(MAINNET_OWNER_LINE)].map((m) => getAddress(m[1]!));
}

export interface OwnerSources {
  /** process.env (wins over .env) */
  env: Record<string, string | undefined>;
  /** the profile's .env, parsed */
  dotenv?: Record<string, string | undefined>;
  /** docs/MANUAL-TASKS.md text */
  manualTasks?: string;
}

/**
 * The cold owner for a 177 deploy / verify. Sources: OWNER_ADDRESS / MAINNET_OWNER (process env, then .env) and the
 * `MAINNET_OWNER: 0x…` gate line. Every source present must name the same address; at least one is required; with
 * `requireGateLine` the gate line itself is required. Never the zero address or one of the hot role addresses.
 */
export function resolveMainnetOwner(src: OwnerSources, opts: { requireGateLine?: boolean; hot?: (Address | undefined)[] } = {}): { owner: Address; sources: string[] } {
  const found: { from: string; value: string }[] = [];
  for (const [label, bag] of [["env", src.env], [".env", src.dotenv ?? {}]] as const) {
    for (const k of ["OWNER_ADDRESS", "MAINNET_OWNER"]) {
      const v = bag[k]?.trim();
      if (v) found.push({ from: `${k} (${label})`, value: v });
    }
  }
  const gate = gateOwners(src.manualTasks ?? "");
  if (gate.length > 1 && new Set(gate).size > 1) throw new OwnershipError(`docs/MANUAL-TASKS.md has ${gate.length} different MAINNET_OWNER lines — refusing`);
  if (gate[0]) found.push({ from: "MAINNET_OWNER line (docs/MANUAL-TASKS.md)", value: gate[0] });
  if (opts.requireGateLine && !gate[0]) throw new OwnershipError("no `MAINNET_OWNER: 0x…` line in docs/MANUAL-TASKS.md — the cold owner is not approved");
  if (found.length === 0) throw new OwnershipError("mainnet needs the cold owner: set OWNER_ADDRESS=<MAINNET_OWNER> (or MAINNET_OWNER) — refusing");
  for (const f of found) if (!isAddress(f.value, { strict: false })) throw new OwnershipError(`${f.from} is not an address: ${f.value}`);
  const owner = getAddress(found[0]!.value);
  for (const f of found) if (getAddress(f.value) !== owner) throw new OwnershipError(`owner sources disagree: ${found[0]!.from}=${owner} vs ${f.from}=${getAddress(f.value)} — refusing`);
  if (owner === zeroAddress) throw new OwnershipError("the cold owner cannot be the zero address");
  for (const h of opts.hot ?? []) if (h && getAddress(h) === owner) throw new OwnershipError(`the cold owner ${owner} is a hot role key (${h}) — refusing`);
  return { owner, sources: found.map((f) => f.from) };
}

/**
 * The 177 deploy gate (scripts/deploy-testnet.ts): OWNER_ADDRESS (or MAINNET_OWNER) from the process env is required,
 * the `MAINNET_OWNER: 0x…` gate line is required, both must agree, and neither may be a hot role key.
 */
export function mainnetDeployOwner(env: Record<string, string | undefined>, manualTasks: string, hot: (Address | undefined)[]): Address {
  const owner = resolveMainnetOwner({ env: { OWNER_ADDRESS: env.OWNER_ADDRESS, MAINNET_OWNER: env.MAINNET_OWNER } }, { hot }).owner;
  resolveMainnetOwner({ env: { OWNER_ADDRESS: owner }, manualTasks }, { requireGateLine: true, hot });
  return owner;
}

/** What verify-deployment read from chain for one contract (null = owner() reverted / not ownable). */
export interface OwnershipRead {
  name: string;
  owner: Address | null;
  manifestOwner?: Address;
  /** ERC-1967 admin slot as an address (proxies only) */
  admin?: Address;
  /** owner() of the implementation / bootstrap implementation behind a proxy (null = reverted) */
  implementationOwners?: { label: string; owner: Address | null }[];
}

export interface OwnershipExpectation {
  /** mainnet: the cold owner is required and the deployer must not own anything */
  requireColdOwner: boolean;
  /** the cold owner (mainnet) or, on testnet, OWNER_ADDRESS when it was set for the deploy */
  expected?: Address;
  /** resolution error (mainnet: missing / conflicting sources) — reported as a failure */
  error?: string;
  deployer?: Address;
}

export interface Check {
  ok: boolean;
  what: string;
}

const eq = (a: Address | null | undefined, b: Address | null | undefined): boolean => !!a && !!b && getAddress(a) === getAddress(b);

/** Pure: the ownership checks over the reads. Every owned proxy and every proxy admin must equal the expected owner. */
export function checkOwnership(reads: OwnershipRead[], x: OwnershipExpectation): Check[] {
  const out: Check[] = [];
  const add = (ok: boolean, what: string) => out.push({ ok, what });
  if (x.requireColdOwner) {
    add(!x.error && !!x.expected, x.error ? `cold owner (MAINNET_OWNER): ${x.error}` : `cold owner (MAINNET_OWNER) = ${x.expected}`);
    if (x.expected && x.deployer) add(!eq(x.expected, x.deployer), `cold owner ≠ deployer ${x.deployer}`);
  }
  const by = new Map(reads.map((r) => [r.name, r]));
  for (const name of OWNED_PROXIES) {
    const r = by.get(name);
    if (!r) {
      add(false, `${name} ownership read missing`);
      continue;
    }
    const target = x.expected ?? r.manifestOwner;
    add(eq(r.owner, target), `${name} owner ${r.owner ?? "(none)"} == ${x.expected ? "expected owner" : "manifest owner"} ${target ?? "(none)"}`);
    if (x.expected && r.manifestOwner) add(eq(r.owner, r.manifestOwner), `${name} manifest owner ${r.manifestOwner} == on-chain owner`);
    if (x.requireColdOwner && x.deployer) add(!eq(r.owner, x.deployer), `${name} is not owned by the deployer (hot key)`);
    // UUPS: the upgrade power is owner(); a ProxyAdmin / ERC-1967 admin would be a second upgrade authority
    add(r.admin !== undefined && getAddress(r.admin) === zeroAddress, `${name} ERC-1967 admin slot is empty (UUPS: upgrades only via owner())`);
    for (const i of r.implementationOwners ?? []) add(i.owner === null || getAddress(i.owner) === zeroAddress, `${name} ${i.label} owner() is zero (initializers disabled)`);
  }
  for (const name of UNOWNED_CONTRACTS) {
    const r = by.get(name);
    if (!r) {
      add(false, `${name} ownership read missing`);
      continue;
    }
    add(r.owner === null, `${name} has no owner() (no admin, not upgradeable)`);
  }
  return out;
}
