/** npm run seller — starts the example EN→KR backend and both local sellers (hsp + direct-hsk) from .data/local-env.json. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadSellerFile, startSeller } from "@chainpe/seller";
import { ROOT, type LocalEnv } from "./devenv.js";
// @ts-expect-error — plain .mjs example backend without types
import { startBackend } from "../examples/sellers/translate-en-kr/server.mjs";

const env = JSON.parse(readFileSync(join(ROOT, ".data/local-env.json"), "utf8")) as LocalEnv;
await startBackend(env.ports.backend);
for (const s of env.sellers) {
  await startSeller({
    file: loadSellerFile(s.config), sellerKey: s.key, dataDir: s.dataDir,
    hsk: { rpcUrl: env.hsk.rpcUrl, chainId: env.hsk.chainId, identityRegistry: env.hsk.contracts.IdentityRegistry!, mandateRegistry: env.hsk.contracts.MandateRegistry!, receiptRegistry: env.hsk.contracts.ReceiptRegistry!, usdc: env.hsk.contracts.BridgedUSDC! },
    paymentRpcs: new Map([[env.payment.chainId, env.payment.rpcUrl]]), hsp: { mode: "mock", mockUrl: env.hspMock.url, merchantName: "ChainPe" }, retryWaitMs: 30_000,
  });
}
console.log("sellers running (Ctrl-C to stop)");
