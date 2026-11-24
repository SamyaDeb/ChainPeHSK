/**
 * npm run dev:up — local Phase 2 stack: two Hardhat nodes (133 HSK, 84532 payment), deploy, sellers, MPC keygen, funds,
 * and the HSP MOCK (chain settlement on the 84532 node). Writes .data/local-env.json. Idempotent: re-running reuses
 * running nodes and existing shares. Then, in separate terminals:
 *   npm run cosigner      npm run guardian      npm run seller
 * npm run dev:down stops the nodes and the mock.
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { devUp, keyOf, ROLE, ROOT, spawnLogged, PAY_CHAIN_ID } from "./devenv.js";

const pidsFile = join(ROOT, ".data/dev/pids.json");
const { env, nodes } = await devUp({ name: "dev", detached: true });
const pids: Record<string, number> = existsSync(pidsFile) ? JSON.parse(readFileSync(pidsFile, "utf8")) : {};
nodes.forEach((n, i) => {
  pids[`node${i}`] = n.pid!;
  n.unref();
});
const mockAlive = await fetch(`${env.hspMock.url}health`).then((r) => r.ok, () => false);
if (!mockAlive) {
  const mock = await spawnLogged("node", [join(ROOT, "packages/hsp-mock/dist/cli.js")], {
    logFile: join(ROOT, ".data/dev/logs/hsp-mock.log"), ready: /listening/, detached: true,
    env: { HSP_MOCK_PORT: String(env.ports.mock), HSP_MOCK_SETTLEMENT: "chain", HSP_MOCK_RPC_URL: env.payment.rpcUrl, HSP_MOCK_RELAYER_KEY: keyOf(ROLE.mockRelayer), HSP_MOCK_CHAIN_ID: String(PAY_CHAIN_ID), HSP_MOCK_TOKEN: env.payment.usdc, HSP_MOCK_STEP_MS: "500" },
  });
  pids.hspMock = mock.pid!;
  mock.unref();
}
writeFileSync(pidsFile, JSON.stringify(pids, null, 2));
copyFileSync(join(ROOT, ".data/dev/local-env.json"), join(ROOT, ".data/local-env.json"));
console.log(`\nLocal stack up (HSP MOCK — not real HSP; local chains only). Env: .data/local-env.json
  HSK chain 133      ${env.hsk.rpcUrl}   MandateRegistry ${env.hsk.contracts.MandateRegistry}
  payment chain 84532 ${env.payment.rpcUrl}   USDC ${env.payment.usdc}
  hsp-mock           ${env.hspMock.url} (mock: true)
  MPC payer          ${env.mpc.address}
  sellers            ${env.sellers.map((s) => `${s.slug}#${s.agentId} (${s.settlement}) :${s.port}`).join(", ")}
Next: npm run cosigner · npm run guardian · npm run seller   (each in its own terminal)`);
process.exit(0);
