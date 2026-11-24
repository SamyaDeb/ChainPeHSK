/**
 * Phase 6 e2e #4 — the `okx` signer backend (P1-1; ADR-020 D3). DETECTION ONLY, never Prevention mode.
 * Without an OKX login (no `onchainos` session / API key) it runs against the RECORDED-CONTRACT MOCK, labelled
 * "okx (mock — no API key)" on every line.
 *   REHEARSAL: the config-only switch — a second Guardian process with SIGNER_BACKEND=okx OKX_MODE=mock (the main Guardian
 *   is paused meanwhile: the two share the HSK writer) → a mandate whose payer IS the OKX wallet → a normal hire → SETTLED +
 *   anchored → then the OKX wallet signs a transfer with NO reservation → the rogue alarm raises VIOLATION for it.
 *   (The rehearsal payment chain imitates 84532; OKX_CHAIN_IDS names it there. The real backend allows Eth Sepolia only.)
 *   --network testnet: signer-level checks only (no payment: no OKX login, no Sepolia USDC funded) — the typed data for
 *   Eth Sepolia USDC signs, recovers to the OKX wallet, is journalled once, and other chains are refused.
 * With a real OKX login (OKX_MODE=cli) the same script makes ONE real payment on Eth Sepolia (manual task).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeFunctionData, getAddress, parseSignature, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { buildTransferWithAuthorization, MOCK_USDC_ABI, randomBytes32 } from "@chainpe/core";
import { okxSigner, recordedOkxCli } from "@chainpe/guardian";
import { AlarmWatcher, type AlarmEvent } from "@chainpe/ledger";
import { BuyerSdk } from "@chainpe/buyer";
import { TxSender } from "@chainpe/node-kit";
import { BASE_SEPOLIA, ETH_SEPOLIA, HSK_TESTNET, PUBLIC_USDC, rehearsal, roleKey, rpcs } from "../scripts/lib/profile.js";
import { killOne, paths, ports, spawnDetached, startGuardian } from "../scripts/lib/stack.js";
import { buildLedgerNetwork } from "../scripts/lib/ledger-net.js";
import { check, evidence, main, registerMandate, setup, short, step, summary } from "./lib/testnet.js";

const title = "PHASE 6 E2E — OKX SIGNER BACKEND (okx (mock — no API key), detection only)";
const S = "e2e/okx.ts";
const LABEL = "okx (mock — no API key)";

/** The OKX mock wallet (a TEST key, stored with the profile; published as payer mode okx in network.json). */
export function okxMockWallet(): { key: Hex; address: `0x${string}` } {
  const f = join(paths().shared, "okx-mock.json");
  if (!existsSync(f)) {
    mkdirSync(paths().shared, { recursive: true });
    const key = generatePrivateKey();
    writeFileSync(f, JSON.stringify({ key, address: privateKeyToAccount(key).address, label: LABEL, note: "TEST key for the recorded-contract OKX mock only" }, null, 2), { mode: 0o600 });
  }
  const j = JSON.parse(readFileSync(f, "utf8")) as { key: Hex; address: `0x${string}` };
  return j;
}

await main(title, async () => {
  const c = await setup(["hspE2e"]);
  const w = okxMockWallet();
  console.log(`${title}\n  OKX wallet ${w.address} — ${LABEL}. OKX states its keys are generated, stored and used inside a server-side TEE; for ChainPe this backend is DETECTION ONLY.\n`);

  // ---------------------------------------------------------------- signer-level contract (both profiles)
  const signer = await okxSigner({ cli: recordedOkxCli({ testKey: w.key, failTimes: 1 }), expectedAddress: w.address, journalPath: join(paths().shared, "okx-e2e-journal.jsonl"), chainAllowlist: [ETH_SEPOLIA] });
  check(signer.kind === "okx" && signer.prevention === false && signer.label === LABEL, "kind okx · prevention false · labelled mock");
  const nonce = randomBytes32();
  const sep = buildTransferWithAuthorization({ token: { address: PUBLIC_USDC[ETH_SEPOLIA]!, name: "USDC", version: "2", chainId: ETH_SEPOLIA }, from: w.address, to: getAddress(c.manifest.sellers["translate-en-kr"]!.agentWallet), value: 10_000n, validBefore: BigInt(Math.floor(Date.now() / 1000) + 3600), nonce });
  const ctx = { reserveTxHash: `0x${"0".repeat(64)}` as Hex, reservationKey: `0x${"0".repeat(64)}` as Hex };
  const s1 = await signer.signTransfer(sep, ctx); // first CLI call fails transiently (429) → one safe retry, same digest
  const s2 = await signer.signTransfer(sep, ctx);
  check(s1 === s2, "same nonce + same digest → the journalled signature (no second OKX signature)");
  const other = buildTransferWithAuthorization({ token: { address: PUBLIC_USDC[ETH_SEPOLIA]!, name: "USDC", version: "2", chainId: ETH_SEPOLIA }, from: w.address, to: w.address, value: 999_999n, validBefore: BigInt(Math.floor(Date.now() / 1000) + 3600), nonce });
  check(await signer.signTransfer(other, ctx).then(() => false, (e: Error) => /already used for a different/.test(e.message)), "same nonce + DIFFERENT payload → refused (never two payloads for one reservation)");
  const base = buildTransferWithAuthorization({ token: { address: PUBLIC_USDC[BASE_SEPOLIA]!, name: "USDC", version: "2", chainId: BASE_SEPOLIA }, from: w.address, to: w.address, value: 1n, validBefore: BigInt(Math.floor(Date.now() / 1000) + 3600), nonce: randomBytes32() });
  check(await signer.signTransfer(base, ctx).then(() => false, (e: Error) => /not allowed/.test(e.message)), "a chain outside the allowlist (Base Sepolia for the real backend) → refused");
  step("signer contract (Eth Sepolia typed data)", `65-byte signature recovers to the OKX wallet · retry-safe · journal one-per-nonce · chain allowlist — ${LABEL}`);

  if (!rehearsal()) {
    step("testnet", "no payment: no OKX login (OKX_MODE=cli) and no Sepolia USDC funded — manual task: `onchainos wallet login`, fund 1 Sepolia USDC, OKX_MODE=cli npm run e2e:okx -- --network testnet");
    summary(title);
    return;
  }

  // ---------------------------------------------------------------- REHEARSAL: the config-only switch, end to end
  const P = ports();
  const gEnv = readFileSync(paths().gEnv, "utf8").split("\n").filter((l) => l && !l.startsWith("#") && !/^(GUARDIAN_PORT|GUARDIAN_DB_PATH|SIGNER_BACKEND|MPC_|COSIGNER_URL|GUARDIAN_TLS|COSIGNER_CERT|PAYER_PRIVATE_KEY|HSP_SNAPSHOT_FILE)=/.test(l));
  const okxDir = join(paths().g, "okx");
  mkdirSync(okxDir, { recursive: true, mode: 0o700 });
  const okxEnvFile = join(okxDir, "guardian-okx.env");
  writeFileSync(okxEnvFile, [...gEnv, `GUARDIAN_PORT=${P.guardian + 1}`, `GUARDIAN_DB_PATH=${join(okxDir, "guardian-okx.db")}`, "SIGNER_BACKEND=okx", "OKX_MODE=mock", `OKX_MOCK_KEY=${w.key}`, `OKX_WALLET_ADDRESS=${w.address}`, `OKX_CHAIN_IDS=${BASE_SEPOLIA}`, `HSP_SNAPSHOT_FILE=${join(okxDir, "hsp-snapshots.jsonl")}`].join("\n") + "\n", { mode: 0o600 });
  // fund the OKX wallet with the rehearsal USDC stand-in (MockUSDC: permissionless mint on the LOCAL chain only)
  const usdc = getAddress(c.stack.paymentUsdc);
  const minter = new TxSender({ key: roleKey(c.env, "GUARDIAN_PAYMENT_WRITER_KEY"), chainId: BASE_SEPOLIA, rpcUrls: rpcs(c.env).base, spend: c.spend, name: "okx-e2e-mint", confirmations: 1 });
  const bal = (await c.base.readContract({ address: usdc, abi: MOCK_USDC_ABI, functionName: "balanceOf", args: [w.address] })) as bigint;
  if (bal < 1_000_000n) await minter.send({ to: usdc, label: "MockUSDC.mint (rehearsal OKX wallet)", data: encodeFunctionData({ abi: MOCK_USDC_ABI, functionName: "mint", args: [w.address, 2_000_000n] }) });
  const translate = c.stack.sellers.find((s) => s.slug === "kr-market-data")!; // 0.20 per brief
  const { mandateId, txHash } = await registerMandate(c, { payer: w.address, paymentChainId: BigInt(BASE_SEPOLIA), token: usdc, allowedPayeeAgentIds: [BigInt(translate.agentId)], budget: 500_000n, maxPerPayment: 300_000n, approvalThreshold: 300_000n });
  evidence(S, HSK_TESTNET, txHash, "MandateRegistry.register (payer = OKX wallet)", "HSK testnet (no payment)");
  killOne("guardian", "SIGTERM"); // the two Guardians share the HSK writer key: never run them at the same time
  await new Promise((r) => setTimeout(r, 1500));
  const g = await spawnDetached("guardian-okx", "node", [join(process.cwd(), "packages/guardian/dist/cli.js"), "serve", "--env", okxEnvFile], {}, /guardian API listening/, 120_000);
  const net = buildLedgerNetwork();
  const events: AlarmEvent[] = [];
  const alarm = new AlarmWatcher({ net, intervalMs: 2000, lookbackBlocks: { [BASE_SEPOLIA]: 100 }, onEvent: (e) => void events.push({ ...e, at: String(Date.now()) }) });
  try {
    check(net.payers.some((p) => p.mode === "okx" && p.address.toLowerCase() === w.address.toLowerCase()), "network.json lists the OKX wallet with signer mode okx");
    const sdk = new BuyerSdk({ hskRpcUrl: rpcs(c.env).hsk[0]!, hskChainId: HSK_TESTNET, agentKey: roleKey(c.env, "AGENT_KEY"), guardianUrl: `http://127.0.0.1:${P.guardian + 1}`, guardianToken: c.stack.guardian.apiToken, local: true, registries: { identity: net.hsk.identity, reputation: net.hsk.reputation, receipts: net.hsk.receipts, mandates: net.hsk.mandates, fromBlock: BigInt(net.hsk.fromBlock), trustedGuardians: net.guardians } });
    const { sellers } = await sdk.discover();
    const seller = { ...sellers.find((s) => s.agentId.toString() === translate.agentId)!, baseUrl: translate.url, endpoint: translate.url };
    const res = await sdk.hire({ seller, mandateId, path: "/brief", body: JSON.stringify({ markets: ["KRW-BTC"] }), waitMs: 600_000 });
    check(res.status === "delivered" && res.receipt, `Guardian with SIGNER_BACKEND=okx (${LABEL}) paid + anchored: ${res.status}`);
    evidence(S, BASE_SEPOLIA, String(res.payment.paymentTx ?? ""), `EIP-3009 transferWithAuthorization signed by ${LABEL} (HSP mock)`, "HSP mock");
    evidence(S, HSK_TESTNET, res.receipt!.anchorTx, "ReceiptRegistry.anchor (okx payer)", "HSP mock");
    step("config-only switch", `SIGNER_BACKEND=okx → reserve → OKX-signed EIP-3009 → settle → receipt ${short(res.receipt!.receiptHash)} (no co-signer: detection only)`);

    // rogue: the OKX wallet signs a transfer with NO reservation — OKX would sign it; only the alarm can catch it
    await alarm.tick();
    const baseline = events.length;
    alarm.start();
    const rogueNonce = randomBytes32();
    const rogue = buildTransferWithAuthorization({ token: { address: usdc, name: "USDC", version: "2", chainId: BASE_SEPOLIA }, from: w.address, to: getAddress(c.manifest.sellers["sanctions-screen"]!.agentWallet), value: 10_000n, validBefore: BigInt(Math.floor(Date.now() / 1000) + 3600), nonce: rogueNonce });
    const rs = await okxSigner({ cli: recordedOkxCli({ testKey: w.key }), expectedAddress: w.address, chainAllowlist: [BASE_SEPOLIA] });
    const sig = parseSignature(await rs.signTransfer(rogue, ctx));
    c.spend.holdUsdc(rogueNonce, BASE_SEPOLIA, 10_000n, "rogue demo (okx wallet, no reservation)");
    const m = rogue.message;
    const r = await minter.send({ to: usdc, label: "rogue transferWithAuthorization (okx wallet, no reserve)", data: encodeFunctionData({ abi: MOCK_USDC_ABI, functionName: "transferWithAuthorization", args: [m.from, m.to, m.value, m.validAfter, m.validBefore, m.nonce, Number(sig.v ?? 27n + BigInt(sig.yParity ?? 0)), sig.r, sig.s] }) });
    const landed = Date.now();
    evidence(S, BASE_SEPOLIA, r.txHash, "OKX-signed transferWithAuthorization, NO reserve (rogue, okx mock)", "rogue demo (single-key, no reservation)");
    let hit: AlarmEvent | undefined;
    while (!hit && Date.now() < landed + 30_000) {
      hit = events.slice(baseline).find((e) => e.finding.kind === "VIOLATION" && e.finding.txHash?.toLowerCase() === r.txHash.toLowerCase());
      if (!hit) await new Promise((x) => setTimeout(x, 100));
    }
    check(hit, "the rogue alarm raised VIOLATION for the unreserved OKX-signed transfer");
    step("rogue alarm (okx payer)", `VIOLATION ${Number(hit!.at) - landed} ms after the receipt — the okx backend is detection only`);
  } finally {
    alarm.stop();
    g.kill("SIGTERM");
    killOne("guardian-okx", "SIGTERM");
    await new Promise((x) => setTimeout(x, 1000));
    await startGuardian(); // the main (mpc) Guardian back
  }
  summary(title);
});
