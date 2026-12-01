/**
 * The Phase 3 testnet profile: roles and keys from the git-ignored `.env` / `.env.cosigner`, RPCs, payment tokens,
 * funding minimums, and the deployment manifest. Never writes process.env (the Guardian's and the co-signer's secrets
 * must not meet in one environment).
 *
 * REHEARSAL (`CHAINPE_REHEARSAL=1`): the identical scripts run against two local Hardhat nodes that imitate chain 133
 * and chain 84532 (ADR-005 D1), with the same generated role keys funded from Hardhat's public test accounts, a
 * MockUSDC("USDC","2") standing in for Base Sepolia USDC, and the manifest under .data/rehearsal/. Nothing public.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { parseEnvFile } from "./envfile.js";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const ENV_FILE = join(ROOT, ".env");
export const COSIGNER_ENV_FILE = join(ROOT, ".env.cosigner");
export const rehearsal = (): boolean => process.env.CHAINPE_REHEARSAL === "1";
/**
 * Phase 7 profile switch: `CHAINPE_NETWORK=mainnet` runs the SAME scripts against HSK mainnet 177 (manifest
 * contracts/deployments/hsk-mainnet.json, data under .data/mainnet/). Sends to 177 still need the reviewed unlock patch
 * (ops/phase7/mainnet-unlock.patch) — this switch alone sends nothing. Rehearsal always wins (local chains).
 */
export const mainnet = (): boolean => !rehearsal() && process.env.CHAINPE_NETWORK === "mainnet";
export const HSK_MAINNET = 177;
/**
 * Phase 7 A4 — the SERVICE-LEVEL mainnet-fork dress rehearsal (`npm run fork:mainnet -- --services`): the rehearsal profile
 * (local nodes, throwaway keys, .data/rehearsal) with its HSK node replaced by a LOCAL Hardhat fork of HSK mainnet 177.
 * Every send to 177 still passes the fork guard (CHAINPE_MAINNET_FORK=1 + loopback + hardhat_metadata fork of 177).
 */
export const fork = (): boolean => rehearsal() && process.env.CHAINPE_FORK === "1";
/** D3 (ADR-023): the 177 failover RPC for the Guardian, scripts and /proof (never the co-signer) */
export const MAINNET_FALLBACK_RPC = "https://hashkey.drpc.org";

/** The ACTIVE profile's HSK chain: 133 (testnet + rehearsal, the default) or 177 (CHAINPE_NETWORK=mainnet). */
export const HSK_TESTNET = mainnet() || fork() ? HSK_MAINNET : 133;
export const BASE_SEPOLIA = 84532;
export const ETH_SEPOLIA = 11155111;

/** Public payment-chain USDC (HSP-INTEGRATION §5): EIP-712 "USDC"/"2". */
export const PUBLIC_USDC: Record<number, Address> = {
  [BASE_SEPOLIA]: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  [ETH_SEPOLIA]: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
};
export const EXPECTED_USDC_DOMAIN = { name: "USDC", version: "2" };
export const EXPECTED_HSK_USDC_DOMAIN = { name: "Bridged USDC", version: "2" };

export const EXPLORER: Record<number, { tx: (h: string) => string; address: (a: string) => string; name: string }> = {
  [133]: { name: "HSK testnet Blockscout", tx: (h) => `https://testnet-explorer.hskchain.net/tx/${h}`, address: (a) => `https://testnet-explorer.hskchain.net/address/${a}` },
  [HSK_MAINNET]: { name: "HSK mainnet Blockscout", tx: (h) => `https://hsk.blockscout.com/tx/${h}`, address: (a) => `https://hsk.blockscout.com/address/${a}` },
  [BASE_SEPOLIA]: { name: "Base Sepolia Blockscout", tx: (h) => `https://base-sepolia.blockscout.com/tx/${h}`, address: (a) => `https://base-sepolia.blockscout.com/address/${a}` },
  [ETH_SEPOLIA]: { name: "Sepolia Etherscan", tx: (h) => `https://sepolia.etherscan.io/tx/${h}`, address: (a) => `https://sepolia.etherscan.io/address/${a}` },
};

export interface RoleDef {
  role: string;
  env: string;
  /** what it pays for */
  purpose: string;
  /** minimum native balance per chain (wei) = the READINESS floor (preflight GO/NO-GO; ≥ 1.5 full Phase 4 + 5 runs) */
  native?: Partial<Record<number, bigint>>;
  /** ADR-013 A2: native level `fund:roles` tops a role up to once it is below its floor (≥ 3 full Phase 4 + 5 runs) */
  nativeTarget?: Partial<Record<number, bigint>>;
  /** minimum USDC (raw, 6 decimals) per chain = the READINESS floor (what one e2e run needs; preflight GO/NO-GO) */
  usdc?: Partial<Record<number, bigint>>;
  /** USDC level `fund:roles` tops a role up to once it is below its floor (ADR-010 R3: floor ≠ target, so the first
   *  payment does not drop a freshly funded payer to NO-GO) */
  usdcTarget?: Partial<Record<number, bigint>>;
  /** the key lives in .env.cosigner? (none today; the co-signer holds only share B) */
}

const E = (x: number) => BigInt(Math.round(x * 1e6)) * 10n ** 12n; // ether-ish units → wei
const U = (x: number) => BigInt(Math.round(x * 1e6)); // USDC → raw

/**
 * ADR-013 A2: the measured cost of ONE full testnet run per role (wei), from the TxSender spend ledger
 * (`.data/testnet/session-spend.jsonl`, actual gasUsed × effectiveGasPrice, funding txs excluded; re-measure with
 * `npm run measure:run-cost -- --since <iso> --until <iso>`).
 *   phase4: `e2e:phase4 -- --network testnet` 2026-11-24 15:54–16:05 UTC (HSP rail + direct rail + A1–A5 + rogue a/b):
 *           Guardian writer 15 txs 0.0040544 HSK · principal 6 registers 0.0017773 · agent 2 txs 0.0002941.
 *   phase5: `e2e:phase5 -- --network testnet` 2026-11-24 18:14:58–18:24:11 UTC (both rails + the dispute e2e's purchase,
 *           feedback and dispute): Guardian writer 10 txs 0.0029012 HSK · principal 3 registers 0.0009569 · agent 3 txs
 *           0.0003831 (measured; the earlier estimate was 0.0030 / 0.0012 / 0.0007).
 * Base Sepolia roles spend ≈ 1e-6 ETH per tx (negligible against 0.002 ETH).
 */
export const MEASURED_RUN_COST: Record<"phase4" | "phase5", Partial<Record<string, bigint>>> = {
  phase4: { guardianHskWriter: 4_054_400_000_000_000n, principal: 1_777_300_000_000_000n, agent: 294_100_000_000_000n },
  phase5: { guardianHskWriter: 2_901_212_314_000_000n, principal: 956_911_956_000_000n, agent: 383_129_747_000_000n },
};

/** One key per role (never reused). Floors / targets on 133 are sized from MEASURED_RUN_COST (tested in fund-plan.test.ts):
 *  floor ≥ 1.5 full Phase 4 + Phase 5 runs (preflight GO), target ≥ 3 runs (what fund:roles tops up to). Base fee 1 gwei. */
// ADR-019 c-M1 → Phase 7 A2 (ADR-021 F13): on HSK mainnet (CHAINPE_NETWORK=mainnet) the floors ARE the evidence-batch
// budget of the `minimum` tier with HSP LIVE (`npm run evidence:batch -- --budget --tier minimum --assume-hsp live`: measured
// gas × 500 gwei × 1.5, deployer × 2 + ≤ 5 outside sellers), so preflight GO means "enough for the Dec 1 batch, live or mock".
// The agent key was 0.1 HSK: the 9 reviews + the dispute alone cost 0.93 HSK at 500 gwei.
const M = (testnet: number, main: number) => E(mainnet() ? main : testnet);
/**
 * ADR-027: the mainnet floors per evidence tier (`EVIDENCE_TIER`, default minimum). `lean` = the ≤ 24 HSK plan: the measured
 * `--budget --tier lean` (500 gwei, ×1.15 every role, ×1.02 the deployer, 3 public /try runs) rounded up to 0.01 HSK; plus
 * the 0.2 smoke key the whole funding is 23.78 HSK. Other tiers keep the minimum-tier floors (unchanged).
 */
export const MAINNET_FLOORS: Record<"minimum" | "lean", Record<"deployer" | "guardianHskWriter" | "principal" | "agent", number>> = {
  minimum: { deployer: 17.5, guardianHskWriter: 25.3, principal: 2.4, agent: 1.4 },
  // ADR-030: principal 2.01 → 2.18 (+ the OKX mandate, 0.17).
  // ADR-031: the writer 12.88 → 12.26 (it holds 12.2695 after the owner moved 0.6 HSK to the deployer; headroom ×1.15 → ×1.09, every unit kept)
  lean: { deployer: 7.94, guardianHskWriter: 12.26, principal: 2.18, agent: 0.77 },
};
const floor = (role: keyof (typeof MAINNET_FLOORS)["minimum"]): number =>
  (process.env.EVIDENCE_TIER === "lean" ? MAINNET_FLOORS.lean : MAINNET_FLOORS.minimum)[role];
export const ROLES: RoleDef[] = [
  { role: "deployer", env: "DEPLOYER_PRIVATE_KEY", purpose: "deploys + verifies contracts, owns ERC-8004 registrations, mints test Bridged USDC", native: { [HSK_TESTNET]: M(0.08, floor("deployer")) } },
  { role: "guardianHskWriter", env: "GUARDIAN_HSK_WRITER_KEY", purpose: "Guardian reserve/settle/release/anchor + direct-rail transferWithAuthorization on 133", native: { [HSK_TESTNET]: M(0.012, floor("guardianHskWriter")) }, nativeTarget: { [HSK_TESTNET]: M(0.025, floor("guardianHskWriter")) } },
  { role: "guardianPaymentWriter", env: "GUARDIAN_PAYMENT_WRITER_KEY", purpose: "cancelAuthorization txs on payment chains; submits the rogue demo transfer", native: { [BASE_SEPOLIA]: E(0.002) } },
  { role: "hspMockRelayer", env: "HSP_MOCK_RELAYER_KEY", purpose: "hsp-mock chain settlement: broadcasts the signed EIP-3009 transfer on Base Sepolia (HSP mock)", native: { [BASE_SEPOLIA]: E(0.002) } },
  { role: "principal", env: "PRINCIPAL_KEY", purpose: "testnet demo principal: signs + registers mandates", native: { [HSK_TESTNET]: M(0.005, floor("principal")) }, nativeTarget: { [HSK_TESTNET]: M(0.01, floor("principal")) } },
  { role: "agent", env: "AGENT_KEY", purpose: "buyer agent key: signs closed mandates, ERC-8004 feedback, disputes", native: { [HSK_TESTNET]: M(0.002, floor("agent")) }, nativeTarget: { [HSK_TESTNET]: M(0.005, floor("agent")) } },
  { role: "sandboxAgent", env: "SANDBOX_AGENT_KEY", purpose: "/try sandbox agent (Phase 6)", native: {} },
  { role: "localPayer", env: "PAYER_PRIVATE_KEY", purpose: "single-key payer: rogue VIOLATION demo (no reservation)", usdc: { [BASE_SEPOLIA]: U(0.05) }, usdcTarget: { [BASE_SEPOLIA]: U(1) } },
  { role: "sellerKrData", env: "SELLER_KR_DATA_KEY", purpose: "seller agentWallet (receives payments, signs checkouts) — no gas needed" },
  { role: "sellerTranslate", env: "SELLER_TRANSLATE_KEY", purpose: "seller agentWallet — no gas needed" },
  { role: "sellerSanctions", env: "SELLER_SANCTIONS_KEY", purpose: "seller agentWallet — no gas needed" },
];

/**
 * Phase 7 A3 — Eth Sepolia (11155111), the SECOND HSP network. Kept apart from ROLES on purpose: these floors gate only the
 * `sepoliaE2e` readiness and `fund:roles -- --sepolia`, so an unfunded Sepolia never turns the Base Sepolia runs NO-GO.
 * Sizing: a transferWithAuthorization ≈ 85 k gas, a cancelAuthorization ≈ 60 k; at a 20 gwei spike that is ≈ 0.0017 ETH per
 * relayer tx, so 0.01 ETH covers ≈ 6 payments and the 0.015 target ≈ 9 (well inside the 0.05 ETH session cap).
 */
export const SEPOLIA_ROLES: RoleDef[] = [
  { role: "hspMockRelayer", env: "HSP_MOCK_RELAYER_KEY", purpose: "hsp-mock chain settlement on Eth Sepolia (HSP mock)", native: { [ETH_SEPOLIA]: E(0.01) }, nativeTarget: { [ETH_SEPOLIA]: E(0.015) } },
  { role: "guardianPaymentWriter", env: "GUARDIAN_PAYMENT_WRITER_KEY", purpose: "cancelAuthorization txs on Eth Sepolia", native: { [ETH_SEPOLIA]: E(0.003) }, nativeTarget: { [ETH_SEPOLIA]: E(0.005) } },
];
export const SEPOLIA_MPC_PAYER: RoleDef = { role: "mpcPayer", env: "", purpose: "MPC 2-of-2 payer on Eth Sepolia (HSP mock payments)", usdc: { [ETH_SEPOLIA]: U(1) }, usdcTarget: { [ETH_SEPOLIA]: U(3) } };

/** The MPC 2-of-2 payer (address from the share store, no key in .env). Floor: one maximum payment (≤ 1 USDC). */
export const MPC_PAYER_ROLE: RoleDef = { role: "mpcPayer", env: "", purpose: "MPC 2-of-2 payer (testnet key; never needs gas)", usdc: { [BASE_SEPOLIA]: U(1) }, usdcTarget: { [BASE_SEPOLIA]: U(3) } };

/** Non-key secrets generated into .env / .env.cosigner. */
export const GUARDIAN_SECRETS_GEN = ["GUARDIAN_API_TOKEN", "MPC_SHARE_A_PASSPHRASE"] as const;
export const COSIGNER_SECRETS_GEN = ["COSIGNER_MPC_SHARE_B_PASSPHRASE"] as const;

export interface Rpcs {
  hsk: string[];
  base: string[];
  sepolia: string[];
  /** the co-signer's OWN RPCs (ADR-005/006: not the Guardian's provider where an alternative exists) */
  cosignerHsk: string[];
  cosignerBase: string;
  /** Phase 7 A3: the co-signer's OWN Eth Sepolia RPC (rule 10 on the second HSP network; not the Guardian's provider) */
  cosignerSepolia: string;
}

export function rpcs(env = loadEnv()): Rpcs {
  if (rehearsal()) {
    const h = `http://127.0.0.1:${process.env.REHEARSAL_HSK_PORT ?? 8645}`;
    const p = `http://127.0.0.1:${process.env.REHEARSAL_PAY_PORT ?? 8646}`;
    const e = `http://127.0.0.1:${process.env.REHEARSAL_SEPOLIA_PORT ?? 8647}`; // Phase 7 A3: a node imitating Eth Sepolia
    return { hsk: [h], base: [p], sepolia: [e], cosignerHsk: [h], cosignerBase: p, cosignerSepolia: e };
  }
  const list = (...xs: (string | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x && x.trim() !== "").map((x) => x.trim()))];
  if (mainnet()) {
    return {
      // D3 (ADR-023): the official RPC first; the fallback (HSK_MAINNET_RPC_FALLBACK_URL, else hashkey.drpc.org — checked
      // 2026-11-25: chainId 177 and the same block hash as the official RPC) serves the Guardian + scripts ONLY. The
      // co-signer (the security boundary): ADR-028 amends D3 — a KEYED 177 RPC first (COSIGNER_HSK_MAINNET_RPC_URL), the
      // official RPC second; it cross-checks every reservation read against both (packages/cosigner), so a lying provider
      // can only cause a refusal. Without a keyed URL it is the official RPC alone (preflight: mainnetRpc NO-GO).
      hsk: list(env.HSK_MAINNET_RPC_URL || "https://mainnet.hsk.xyz", env.HSK_MAINNET_RPC_FALLBACK_URL || MAINNET_FALLBACK_RPC),
      base: list(env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org", env.BASE_SEPOLIA_RPC_FALLBACK_URL),
      sepolia: list(env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com"),
      cosignerHsk: list(env.COSIGNER_HSK_MAINNET_RPC_URL || "https://mainnet.hsk.xyz", "https://mainnet.hsk.xyz"),
      cosignerBase: env.COSIGNER_BASE_SEPOLIA_RPC_URL || "https://base-sepolia-rpc.publicnode.com",
      cosignerSepolia: env.COSIGNER_SEPOLIA_RPC_URL || "https://sepolia.gateway.tenderly.co",
    };
  }
  return {
    hsk: list(env.HSK_TESTNET_RPC_URL || "https://testnet.hsk.xyz", env.HSK_RPC_FALLBACK_URL),
    // no default fallback for the Guardian: publicnode is reserved as the co-signer's / verifier's independent RPC
    base: list(env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org", env.BASE_SEPOLIA_RPC_FALLBACK_URL),
    sepolia: list(env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com"),
    // HSK testnet has ONE public RPC (research, ADR-007): the co-signer necessarily shares the provider (deviation, logged)
    cosignerHsk: list(env.COSIGNER_HSK_RPC_URL_OVERRIDE || "https://testnet.hsk.xyz"),
    cosignerBase: env.COSIGNER_BASE_SEPOLIA_RPC_URL || "https://base-sepolia-rpc.publicnode.com",
    // Phase 7 A3: the Guardian reads Sepolia via publicnode; the co-signer and the independent verifier via another provider
    cosignerSepolia: env.COSIGNER_SEPOLIA_RPC_URL || "https://sepolia.gateway.tenderly.co",
  };
}

export function loadEnv(): Record<string, string> {
  return parseEnvFile(rehearsal() ? join(ROOT, ".data/rehearsal/env") : ENV_FILE);
}
export function loadCosignerEnv(): Record<string, string> {
  return parseEnvFile(rehearsal() ? join(ROOT, ".data/rehearsal/env.cosigner") : COSIGNER_ENV_FILE);
}

export function roleAddress(env: Record<string, string>, r: RoleDef): Address | undefined {
  const k = env[r.env];
  if (!k || !/^0x[0-9a-fA-F]{64}$/.test(k)) return undefined;
  return privateKeyToAccount(k as Hex).address;
}
export function roleKey(env: Record<string, string>, envName: string): Hex {
  const k = env[envName];
  if (!k || !/^0x[0-9a-fA-F]{64}$/.test(k)) throw new Error(`${envName} missing in ${rehearsal() ? ".data/rehearsal/env" : ".env"} — run npm run preflight -- --init`);
  return k as Hex;
}

// ------------------------------------------------------------------ manifest (contracts/deployments/hsk-testnet.json)
export const manifestPath = (): string => (rehearsal() ? join(ROOT, ".data/rehearsal/hsk-testnet.json") : mainnet() ? join(ROOT, "contracts/deployments/hsk-mainnet.json") : join(ROOT, "contracts/deployments/hsk-testnet.json"));

export interface ManifestContract {
  address: Address;
  tx?: Hex;
  block?: number;
  args?: unknown[];
  implementation?: Address;
  implementationTx?: Hex;
  runtimeBytecodeKeccak?: Hex;
  owner?: Address;
  verified?: boolean | "pending" | "failed" | "sourcify" | "sourcify-partial";
  explorer?: string;
  note?: string;
}
export interface Manifest {
  network: string;
  chainId: number;
  deployer: Address;
  contracts: Partial<Record<"IdentityRegistry" | "ReputationRegistry" | "MandateRegistry" | "ReceiptRegistry" | "MockUSDC" | "BridgedUSDC", ManifestContract>>;
  sellers: Record<string, { agentId: string; owner: Address; agentWallet: Address; agentURI: string; registerTx?: Hex }>;
  compiler?: Record<string, unknown>;
  git?: { commit: string | null; dirty: boolean };
  updatedAt: string;
}

export function readManifest(): Manifest | undefined {
  const p = manifestPath();
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as Manifest) : undefined;
}

export const addr = (a: string): Address => getAddress(a);
