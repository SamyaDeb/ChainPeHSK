/**
 * `npm run register:testnet` — registers the three P0-8 seller agents on HSK testnet (ERC-8004 mint + setAgentWallet +
 * registration file), idempotent and manifest-driven, re-runnable on mainnet in Phase 7 (the chain-id guard blocks 177
 * until the documented unlock). Also mints test "Bridged USDC" (our testnet mock) to the MPC payer for the direct rail.
 *
 * Registration-file hosting (ADR-007 D5): the on-chain agentURI is a `data:` URI of the registration file, which names
 * its own agentId (register → setAgentURI). The advertised endpoint is SELLER_BASE_URL/<slug> when set (https on the
 * VPS), else the local `chainpe start` URL. Switch to https later with one setAgentURI (manual task).
 */
import { createPublicClient, encodeFunctionData, http, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { MOCK_USDC_ABI } from "@chainpe/core";
import { dataUri, loadSellerFile, registerAgent, registrationFile } from "@chainpe/seller";
import { SpendLedger, TxSender, assertSendAllowed, assertMainnetForkRpc } from "@chainpe/node-kit";
import { ROOT, HSK_TESTNET, loadEnv, rpcs, roleKey, readManifest, manifestPath, rehearsal, fork, type Manifest } from "./lib/profile.js";
import { SELLERS, mpcAddress, paths, ports } from "./lib/stack.js";

export const DIRECT_RAIL_MINT = 5_000_000n; // 5 test "Bridged USDC" (our mock) for the direct-rail payer

export async function registerSellers(): Promise<Manifest> {
  const env = loadEnv();
  const m = readManifest();
  if (!m?.contracts.IdentityRegistry) throw new Error(`no IdentityRegistry in ${manifestPath()} — run npm run deploy:testnet first`);
  const rpc = rpcs(env).hsk[0]!;
  const pub = createPublicClient({ transport: http(rpc) }) as PublicClient;
  if (fork()) await assertMainnetForkRpc(rpc); // A4: the local fork of 177 only
  else assertSendAllowed(await pub.getChainId(), HSK_TESTNET, "register:testnet");
  const ownerKey = roleKey(env, "DEPLOYER_PRIVATE_KEY");
  const spend = new SpendLedger(paths().spendFile);
  const base = (process.env.SELLER_BASE_URL || env.SELLER_BASE_URL || "").replace(/\/$/, "");
  console.log(`register:testnet on chain ${HSK_TESTNET} · owner ${privateKeyToAccount(ownerKey).address} · ${base ? `endpoints ${base}/<slug>` : "endpoints: local chainpe start URLs (testnet, until the VPS is up)"}`);
  for (const s of SELLERS) {
    const file = loadSellerFile(join(ROOT, "examples/sellers", s.example, "chainpe.config.json"));
    const port = ports().seller[s.slug];
    const baseUrl = base ? `${base}/${s.slug}` : `http://127.0.0.1:${port}`;
    const doc = (agentId: string) => registrationFile({ file: { ...file, port }, agentId, identityRegistry: m.contracts.IdentityRegistry!.address, hskChainId: HSK_TESTNET, merchantName: env.HSP_MERCHANT_NAME || "ChainPe", paymentChainId: file.paymentChainId, baseUrl });
    const prev = m.sellers[s.slug];
    const r = await registerAgent({ rpcUrl: rpc, chainId: HSK_TESTNET, identityRegistry: m.contracts.IdentityRegistry!.address, ownerKey, walletKey: roleKey(env, s.env), agentURI: (id) => dataUri(doc(id)), ...(prev ? { agentId: prev.agentId } : {}), spend });
    m.sellers[s.slug] = {
      agentId: r.agentId, owner: privateKeyToAccount(ownerKey).address, agentWallet: r.agentWallet, agentURI: r.agentURI,
      ...(r.txs.find((t) => t.kind === "register") ? { registerTx: r.txs.find((t) => t.kind === "register")!.hash } : prev?.registerTx ? { registerTx: prev.registerTx } : {}),
    };
    m.updatedAt = new Date().toISOString();
    writeFileSync(manifestPath(), JSON.stringify(m, null, 2) + "\n");
    console.log(`  ${r.txs.length ? "+" : "✓"} ${s.slug.padEnd(17)} agentId ${r.agentId} · agentWallet ${r.agentWallet} · ${r.txs.map((t) => `${t.kind} ${t.hash}`).join(", ") || "unchanged"}`);
  }
  // direct-rail payer funding: our MockUSDC "Bridged USDC"/"2" on 133 (testnet only; mainnet uses the real token)
  const mpc = mpcAddress();
  const token = m.contracts.BridgedUSDC?.address as Address | undefined;
  if (fork()) console.log("  · fork rehearsal: the REAL Bridged USDC cannot be minted — fork:mainnet --services writes the payer's balance on the fork only");
  else if (mpc && token) {
    const bal = (await pub.readContract({ address: token, abi: MOCK_USDC_ABI, functionName: "balanceOf", args: [mpc] })) as bigint;
    if (bal < DIRECT_RAIL_MINT) {
      const tx = new TxSender({ key: ownerKey, chainId: HSK_TESTNET, rpcUrls: [rpc], spend, name: "deployer" });
      const r = await tx.send({ to: token, data: encodeFunctionData({ abi: MOCK_USDC_ABI, functionName: "mint", args: [mpc, DIRECT_RAIL_MINT] }), label: "mint test Bridged USDC (mock) to the MPC payer" });
      console.log(`  + minted 5 test "Bridged USDC" (our mock, not real USDC) to the MPC payer ${mpc}: ${r.txHash}`);
    } else console.log(`  ✓ MPC payer holds ${bal} raw test "Bridged USDC" (mock) on 133`);
  }
  return m;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  registerSellers().catch((e) => {
    console.error(`register:testnet failed: ${(e as Error).message}`);
    process.exit(1);
  });
}
void ({} as Hex);
void rehearsal;
