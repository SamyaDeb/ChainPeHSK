/** Phase 7 profile switch (mainnet-day.md): CHAINPE_NETWORK=mainnet moves the SAME scripts to chain 177; the default is testnet. */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const probe = (env: Record<string, string>) =>
  JSON.parse(execFileSync(`${ROOT}/node_modules/.bin/tsx`, ["-e", `import("./scripts/lib/profile.ts").then(async (p) => { const s = await import("./scripts/lib/stack.ts"); console.log(JSON.stringify({ chain: p.HSK_TESTNET, manifest: p.manifestPath().replace(process.cwd(), ""), profile: s.profileName(), rpc: p.rpcs({}).hsk[0], explorer: p.EXPLORER[p.HSK_TESTNET].name })); })`], { cwd: ROOT, env: { PATH: process.env.PATH!, HOME: process.env.HOME!, ...env } }).toString().trim().split("\n").pop()!);

describe("network profile switch", () => {
  it("default = HSK testnet 133", () => {
    expect(probe({})).toEqual({ chain: 133, manifest: "/contracts/deployments/hsk-testnet.json", profile: "testnet", rpc: "https://testnet.hsk.xyz", explorer: "HSK testnet Blockscout" });
  });
  it("CHAINPE_NETWORK=mainnet = HSK mainnet 177 (manifest hsk-mainnet.json, data under .data/mainnet)", () => {
    expect(probe({ CHAINPE_NETWORK: "mainnet" })).toEqual({ chain: 177, manifest: "/contracts/deployments/hsk-mainnet.json", profile: "mainnet", rpc: "https://mainnet.hsk.xyz", explorer: "HSK mainnet Blockscout" });
  });
  it("D3 (ADR-023): mainnet 177 RPCs — official first, the fallback (HSK_MAINNET_RPC_FALLBACK_URL, default drpc) second; the co-signer: keyed first + the official RPC as _2 (ADR-028), else the official one alone", () => {
    const rp = (env: Record<string, string>, extra: Record<string, string> = {}) =>
      JSON.parse(execFileSync(`${ROOT}/node_modules/.bin/tsx`, ["-e", `import("./scripts/lib/profile.ts").then((p) => { const r = p.rpcs(${JSON.stringify(extra)}); console.log(JSON.stringify({ hsk: r.hsk, cos: r.cosignerHsk })); })`], { cwd: ROOT, env: { PATH: process.env.PATH!, HOME: process.env.HOME!, ...env } }).toString().trim().split("\n").pop()!);
    expect(rp({ CHAINPE_NETWORK: "mainnet" })).toEqual({ hsk: ["https://mainnet.hsk.xyz", "https://hashkey.drpc.org"], cos: ["https://mainnet.hsk.xyz"] });
    // the env-name drift (ADR-017 said HSK_RPC_FALLBACK_URL): on mainnet only HSK_MAINNET_RPC_FALLBACK_URL counts — a testnet
    // fallback in .env must never become a 177 RPC
    expect(rp({ CHAINPE_NETWORK: "mainnet" }, { HSK_MAINNET_RPC_FALLBACK_URL: "https://keyed.example/177", HSK_RPC_FALLBACK_URL: "https://testnet-fallback.example" })).toEqual({ hsk: ["https://mainnet.hsk.xyz", "https://keyed.example/177"], cos: ["https://mainnet.hsk.xyz"] });
    expect(rp({ CHAINPE_NETWORK: "mainnet" }, { COSIGNER_HSK_MAINNET_RPC_URL: "https://keyed.example/cos" }).cos).toEqual(["https://keyed.example/cos", "https://mainnet.hsk.xyz"]);
  });
  it("rehearsal always wins (local chains, never 177)", () => {
    expect(probe({ CHAINPE_REHEARSAL: "1", CHAINPE_NETWORK: "mainnet" })).toMatchObject({ chain: 133, profile: "rehearsal" });
  });
  it("ADR-027: EVIDENCE_TIER=lean lowers the mainnet floors to the ≤ 24 HSK plan; the default stays the minimum tier", () => {
    const floors = (env: Record<string, string>) =>
      JSON.parse(execFileSync(`${ROOT}/node_modules/.bin/tsx`, ["-e", `import("./scripts/lib/profile.ts").then((p) => console.log(JSON.stringify(Object.fromEntries(p.ROLES.filter((r) => r.native?.[177]).map((r) => [r.role, Number(r.native[177]) / 1e18])))))`], { cwd: ROOT, env: { PATH: process.env.PATH!, HOME: process.env.HOME!, ...env } }).toString().trim().split("\n").pop()!);
    expect(floors({ CHAINPE_NETWORK: "mainnet" })).toEqual({ deployer: 17.5, guardianHskWriter: 25.3, principal: 2.4, agent: 1.4 });
    expect(floors({ CHAINPE_NETWORK: "mainnet", EVIDENCE_TIER: "lean" })).toEqual({ deployer: 7.94, guardianHskWriter: 12.88, principal: 2.18, agent: 0.77 });
  });
});
