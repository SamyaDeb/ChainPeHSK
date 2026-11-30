/**
 * G10: on mainnet, ownership of every contract and proxy goes to the cold wallet (MAINNET_OWNER / OWNER_ADDRESS), and
 * verify-deployment checks it. Unit tests over the pure helpers (scripts/lib/ownership.ts) + an opt-in local run:
 *   CHAINPE_G10_LOCAL=1 npx vitest run scripts/test/ownership.test.ts
 * deploys the real contracts/scripts/deploy.ts to a throwaway Hardhat node on 127.0.0.1:18545 (chain id 133,
 * OWNER_ADDRESS = a fresh address) and runs verifyDeployment against it in mainnet mode (cold owner required).
 */
import { describe, expect, it } from "vitest";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, getAddress, http, zeroAddress, type Address, type PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { checkOwnership, gateOwners, mainnetDeployOwner, resolveMainnetOwner, OwnershipError, type OwnershipRead } from "../lib/ownership.js";

const COLD = getAddress("0x00000000000000000000000000000000000C01D0");
const DEPLOYER = getAddress("0x000000000000000000000000000000000000dE91");
const OTHER = getAddress("0x0000000000000000000000000000000000000BAD");
const lc = (a: Address) => a.toLowerCase();

function reads(owner: Address | null, over: Partial<Record<string, Partial<OwnershipRead>>> = {}): OwnershipRead[] {
  const proxy = (name: string): OwnershipRead => ({ name, owner, manifestOwner: owner ?? undefined, admin: zeroAddress, implementationOwners: [{ label: "implementation", owner: zeroAddress }, { label: "bootstrap implementation", owner: zeroAddress }], ...over[name] });
  return [proxy("IdentityRegistry"), proxy("ReputationRegistry"), { name: "MandateRegistry", owner: null, ...over.MandateRegistry }, { name: "ReceiptRegistry", owner: null, ...over.ReceiptRegistry }];
}
const failed = (c: { ok: boolean; what: string }[]) => c.filter((x) => !x.ok).map((x) => x.what);

describe("G10 resolveMainnetOwner (deploy refusal + verify expectation)", () => {
  it("refuses without any owner source", () => {
    expect(() => resolveMainnetOwner({ env: {} })).toThrow(/OWNER_ADDRESS/);
  });
  it("takes OWNER_ADDRESS / MAINNET_OWNER (env, .env) and the gate line when they agree (case-insensitive)", () => {
    const r = resolveMainnetOwner({ env: { OWNER_ADDRESS: lc(COLD) }, dotenv: { MAINNET_OWNER: COLD }, manualTasks: `x\nMAINNET_OWNER: ${COLD}\n` }, { requireGateLine: true });
    expect(r.owner).toBe(COLD);
    expect(r.sources).toHaveLength(3);
    expect(resolveMainnetOwner({ env: {}, manualTasks: `MAINNET_OWNER: ${COLD}` }).owner).toBe(COLD);
  });
  it("refuses when the sources disagree", () => {
    expect(() => resolveMainnetOwner({ env: { OWNER_ADDRESS: COLD }, manualTasks: `MAINNET_OWNER: ${OTHER}` })).toThrow(/disagree/);
    expect(() => resolveMainnetOwner({ env: { OWNER_ADDRESS: COLD, MAINNET_OWNER: OTHER } })).toThrow(/disagree/);
  });
  it("requires the gate line for the deploy; placeholder / quoted / indented lines never count", () => {
    expect(() => resolveMainnetOwner({ env: { OWNER_ADDRESS: COLD }, manualTasks: "" }, { requireGateLine: true })).toThrow(OwnershipError);
    for (const t of ["- [ ] **(by Nov 30) `MAINNET_OWNER: 0x…`**", `  MAINNET_OWNER: ${COLD}`, `> MAINNET_OWNER: ${COLD}`, "MAINNET_OWNER: 0x…"]) expect(gateOwners(t)).toEqual([]);
    expect(() => resolveMainnetOwner({ env: {}, manualTasks: `MAINNET_OWNER: ${COLD}\nMAINNET_OWNER: ${OTHER}\n` })).toThrow(/different/);
  });
  it("refuses a malformed / zero address and any hot role key as the cold owner", () => {
    expect(() => resolveMainnetOwner({ env: { OWNER_ADDRESS: "0x1234" } })).toThrow(/not an address/);
    expect(() => resolveMainnetOwner({ env: { OWNER_ADDRESS: zeroAddress } })).toThrow(/zero/);
    expect(() => resolveMainnetOwner({ env: { OWNER_ADDRESS: lc(DEPLOYER) } }, { hot: [undefined, DEPLOYER] })).toThrow(/hot role key/);
  });
});

describe("G10 mainnetDeployOwner (deploy-testnet.ts refuses a 177 deploy without the cold owner)", () => {
  const gate = `MAINNET_DEPLOY: APPROVED\nMAINNET_OWNER: ${COLD}\n`;
  it("needs OWNER_ADDRESS (or MAINNET_OWNER) in the env even when the gate line exists", () => {
    expect(() => mainnetDeployOwner({}, gate, [DEPLOYER])).toThrow(/OWNER_ADDRESS/);
  });
  it("needs the gate line, which must agree", () => {
    expect(() => mainnetDeployOwner({ OWNER_ADDRESS: COLD }, "MAINNET_DEPLOY: APPROVED\n", [DEPLOYER])).toThrow(/MAINNET_OWNER/);
    expect(() => mainnetDeployOwner({ OWNER_ADDRESS: OTHER }, gate, [DEPLOYER])).toThrow(/disagree/);
  });
  it("never hands ownership to the deployer / a hot role key", () => {
    expect(() => mainnetDeployOwner({ OWNER_ADDRESS: DEPLOYER }, `MAINNET_OWNER: ${DEPLOYER}`, [DEPLOYER])).toThrow(/hot role key/);
  });
  it("returns the checksummed cold owner when env and gate agree", () => {
    expect(mainnetDeployOwner({ OWNER_ADDRESS: lc(COLD) }, gate, [DEPLOYER])).toBe(COLD);
    expect(mainnetDeployOwner({ MAINNET_OWNER: COLD }, gate, [DEPLOYER])).toBe(COLD);
  });
});

describe("G10 checkOwnership (verify-deployment, pure over the chain reads)", () => {
  const mainnet = { requireColdOwner: true, expected: COLD, deployer: DEPLOYER };
  it("mainnet: passes when both proxies are owned by the cold wallet, no admin, impls zero, registries unowned", () => {
    expect(failed(checkOwnership(reads(COLD), mainnet))).toEqual([]);
  });
  it("mainnet: fails when a proxy still belongs to the deployer (OWNER_ADDRESS forgotten)", () => {
    const f = failed(checkOwnership(reads(DEPLOYER), mainnet));
    expect(f.some((x) => x.startsWith("IdentityRegistry owner"))).toBe(true);
    expect(f.some((x) => x.includes("not owned by the deployer"))).toBe(true);
  });
  it("mainnet: fails on any other owner, one proxy only, or a manifest that disagrees", () => {
    expect(failed(checkOwnership(reads(OTHER), mainnet)).length).toBeGreaterThan(0);
    expect(failed(checkOwnership(reads(COLD, { ReputationRegistry: { owner: OTHER, manifestOwner: OTHER } }), mainnet))).toEqual([expect.stringMatching(/^ReputationRegistry owner/)]);
    expect(failed(checkOwnership(reads(COLD, { IdentityRegistry: { manifestOwner: DEPLOYER } }), mainnet))).toEqual([expect.stringMatching(/manifest owner/)]);
  });
  it("mainnet: a missing / conflicting cold owner is itself a failure, and the cold owner must not be the deployer", () => {
    expect(failed(checkOwnership(reads(COLD), { requireColdOwner: true, error: "no source", deployer: DEPLOYER }))[0]).toMatch(/cold owner/);
    expect(failed(checkOwnership(reads(DEPLOYER), { requireColdOwner: true, expected: DEPLOYER, deployer: DEPLOYER }))).toContain(`cold owner ≠ deployer ${DEPLOYER}`);
  });
  it("fails on a ProxyAdmin / ERC-1967 admin, an initialised implementation, an owned registry, a missing read", () => {
    expect(failed(checkOwnership(reads(COLD, { IdentityRegistry: { admin: OTHER } }), mainnet))).toEqual([expect.stringMatching(/admin slot/)]);
    expect(failed(checkOwnership(reads(COLD, { ReputationRegistry: { implementationOwners: [{ label: "implementation", owner: OTHER }] } }), mainnet))).toEqual([expect.stringMatching(/initializers disabled/)]);
    expect(failed(checkOwnership(reads(COLD, { MandateRegistry: { owner: OTHER } }), mainnet))).toEqual([expect.stringMatching(/MandateRegistry has no owner/)]);
    expect(failed(checkOwnership(reads(COLD).slice(1), mainnet))).toEqual(["IdentityRegistry ownership read missing"]);
  });
  it("testnet: the deployer may own the proxies; owner == manifest; OWNER_ADDRESS, when set, must match", () => {
    expect(failed(checkOwnership(reads(DEPLOYER), { requireColdOwner: false, deployer: DEPLOYER }))).toEqual([]);
    expect(failed(checkOwnership(reads(DEPLOYER, { IdentityRegistry: { manifestOwner: OTHER } }), { requireColdOwner: false, deployer: DEPLOYER })).length).toBe(1);
    expect(failed(checkOwnership(reads(DEPLOYER), { requireColdOwner: false, expected: COLD, deployer: DEPLOYER })).length).toBe(2);
  });
});

// ------------------------------------------------------------------------------------------------ opt-in local run
const PORT = 18545; // never the rehearsal stack's 8545/8546
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const HH_KEY0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // Hardhat's public dev account #0

describe.skipIf(process.env.CHAINPE_G10_LOCAL !== "1")("G10 local deploy + verify (Hardhat node :18545, chain 133)", () => {
  it("deploy.ts hands both proxies to OWNER_ADDRESS; verifyDeployment (cold owner required) passes, a wrong owner fails", async () => {
    const dir = mkdtempSync(join(tmpdir(), "g10-"));
    const manifest = join(dir, "hsk-testnet.json");
    const cold = privateKeyToAccount(generatePrivateKey()).address;
    const node: ChildProcess = spawn("npx", ["hardhat", "node", "--hostname", "127.0.0.1", "--port", String(PORT)], { cwd: join(ROOT, "contracts"), env: { ...process.env, HARDHAT_CHAIN_ID: "133" }, stdio: "ignore", detached: true });
    try {
      const pub = createPublicClient({ transport: http(`http://127.0.0.1:${PORT}`) }) as PublicClient;
      for (let i = 0; i < 120; i++) {
        try {
          if ((await pub.getChainId()) === 133) break;
        } catch {
          /* starting */
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      const r = spawnSync("npx", ["hardhat", "run", "scripts/deploy.ts", "--network", "hskTestnet"], {
        cwd: join(ROOT, "contracts"), encoding: "utf8",
        env: { PATH: process.env.PATH, HOME: process.env.HOME, CHAINPE_NO_DOTENV: "1", CHAINPE_REHEARSAL: "1", HSK_NETWORK: "testnet", HSK_TESTNET_RPC_URL: `http://127.0.0.1:${PORT}`, DEPLOYER_PRIVATE_KEY: HH_KEY0, CONFIRM_PUBLIC_DEPLOY: "yes", CHAINPE_DEPLOYMENTS_FILE: manifest, SESSION_SPEND_FILE: join(dir, "spend.jsonl"), OWNER_ADDRESS: cold },
      });
      expect(r.status, r.stdout + r.stderr).toBe(0);
      const m = JSON.parse(readFileSync(manifest, "utf8"));
      expect(getAddress(m.contracts.IdentityRegistry.owner)).toBe(cold);
      expect(getAddress(m.contracts.ReputationRegistry.owner)).toBe(cold);
      const { verifyDeployment } = await import("../verify-deployment.js");
      const deployer = getAddress(m.deployer);
      const good = await verifyDeployment(pub, { manifest: m, ownership: { requireColdOwner: true, expected: cold, deployer } });
      expect(good.failed).toEqual([]);
      const bad = await verifyDeployment(pub, { manifest: m, ownership: { requireColdOwner: true, expected: deployer, deployer } });
      expect(bad.ok).toBe(false);
      expect(bad.failed.some((f) => f.startsWith("IdentityRegistry owner")) && bad.failed.some((f) => f.startsWith("ReputationRegistry owner"))).toBe(true);
    } finally {
      try {
        process.kill(-node.pid!, "SIGTERM");
      } catch {
        /* gone */
      }
      rmSync(dir, { recursive: true, force: true });
    }
  }, 300_000);
});
