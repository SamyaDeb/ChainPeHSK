/**
 * `npm run deploy:testnet` / `npm run verify:testnet` — run the Hardhat scripts against HSK testnet (133) with the
 * profile's key, RPC and session spend ledger, without loading the Guardian's or the co-signer's secrets into Hardhat.
 *
 *   deploy-testnet.ts deploy    contracts/scripts/deploy.ts --network hskTestnet  (CONFIRM_PUBLIC_DEPLOY=yes, testnet ONLY)
 *   deploy-testnet.ts verify    contracts/scripts/verify-blockscout.ts --network hskTestnet  (skipped in rehearsal)
 * FORCE=<Name>[,<Name>] is passed through (redeploys the named contracts).
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import { ROOT, HSK_TESTNET, loadEnv, rpcs, roleKey, rehearsal, manifestPath, mainnet, fork } from "./lib/profile.js";
import { paths } from "./lib/stack.js";
import { rpcChainIdOf, assertSendAllowed, assertMainnetForkRpc } from "@chainpe/node-kit";

const cmd = process.argv[2];
const env = loadEnv();
const key = roleKey(env, "DEPLOYER_PRIVATE_KEY");
const rpc = rpcs(env).hsk[0]!;
const id = await rpcChainIdOf(rpc);
// A4 fork rehearsal: the LOCAL fork of 177 passes the fork guard (flag + loopback + hardhat_metadata), never the allowlist
if (fork()) await assertMainnetForkRpc(rpc);
else assertSendAllowed(id, HSK_TESTNET, "deploy:testnet") /* ADR-019 c-H1: the profile chain (177 under CHAINPE_NETWORK=mainnet) */; // the HSK TESTNET only — never 177 from this script
console.log(`chain ${id} via ${rehearsal() ? rpc : new URL(rpc).host} · sender ${privateKeyToAccount(key).address} · manifest ${manifestPath()}`);

const script = cmd === "deploy" ? "scripts/deploy.ts" : cmd === "verify" ? "scripts/verify-blockscout.ts" : undefined;
if (!script) {
  console.error("usage: deploy-testnet.ts deploy|verify");
  process.exit(2);
}
if (cmd === "verify" && rehearsal()) {
  console.log("rehearsal: Blockscout verification skipped (no explorer for the local node)");
  process.exit(0);
}
const childEnv: NodeJS.ProcessEnv = {
  PATH: process.env.PATH, HOME: process.env.HOME,
  CHAINPE_NO_DOTENV: "1", DEPLOYER_PRIVATE_KEY: key, ...(mainnet() || fork() ? { HSK_MAINNET_RPC_URL: rpc, HSK_NETWORK: "mainnet", ...(fork() ? { CHAINPE_MAINNET_FORK: "1" } : {}) } : { HSK_TESTNET_RPC_URL: rpc, HSK_NETWORK: "testnet" }), CONFIRM_PUBLIC_DEPLOY: "yes",
  SESSION_SPEND_FILE: paths().spendFile, ...(process.env.FORCE ? { FORCE: process.env.FORCE } : {}), ...(process.env.OWNER_ADDRESS ? { OWNER_ADDRESS: process.env.OWNER_ADDRESS } : {}),
  ...(rehearsal() ? { CHAINPE_REHEARSAL: "1", CHAINPE_DEPLOYMENTS_FILE: manifestPath() } : {}),
  // hardhat.config.ts also reads ../.env with dotenv; it never overrides the values set here
};
// Phase 7 (CHAINPE_NETWORK=mainnet, after the unlock patch): the same deploy against `--network hsk` (HSK_NETWORK=mainnet)
const r = spawnSync("npx", ["hardhat", "run", script, "--network", mainnet() || fork() ? "hsk" : "hskTestnet"], { cwd: join(ROOT, "contracts"), env: childEnv, stdio: "inherit" });
process.exit(r.status ?? 1);
