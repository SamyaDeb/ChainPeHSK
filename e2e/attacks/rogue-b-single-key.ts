/**
 * Rogue (b) — the single-key `local` payer (what every other design relies on) pays a seller with NO reservation. It cannot
 * be prevented with one key — so the rogue alarm must DETECT it: the same AlarmWatcher /proof runs (public RPCs, 2 s poll)
 * is started before the payment; we measure the time from the payment's receipt to the VIOLATION. Target < 10 s.
 */
import { encodeFunctionData, getAddress, parseSignature } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { buildTransferWithAuthorization, MOCK_USDC_ABI, randomBytes32 } from "@chainpe/core";
import { AlarmWatcher, type AlarmEvent } from "@chainpe/ledger";
import { TxSender } from "@chainpe/node-kit";
import { BASE_SEPOLIA, roleKey, rpcs } from "../../scripts/lib/profile.js";
import { buildLedgerNetwork } from "../../scripts/lib/ledger-net.js";
import { check, evidence, main, recordAttack, setup, short, step, summary } from "./lib.js";

const title = "ROGUE (b) — single-key payment → VIOLATION alarm";
const AMOUNT = 10_000n; // 0.01 test-USDC

await main(title, async () => {
  const c = await setup(["rogue"]);
  const net = buildLedgerNetwork();
  const events: AlarmEvent[] = [];
  const w = new AlarmWatcher({ net, intervalMs: 2000, lookbackBlocks: { [BASE_SEPOLIA]: 100 }, onEvent: (e) => void events.push({ ...e, at: String(Date.now()) }) });
  await w.tick(); // warm: index HSK, set the payment-chain cursor at head (older violations are not this test's)
  const baseline = events.length;
  w.start();
  try {
    const payer = privateKeyToAccount(roleKey(c.env, "PAYER_PRIVATE_KEY"));
    const usdc = getAddress(c.stack.paymentUsdc);
    const to = getAddress(c.manifest.sellers["sanctions-screen"]!.agentWallet);
    const nonce = randomBytes32();
    const t = buildTransferWithAuthorization({ token: { address: usdc, name: "USDC", version: "2", chainId: BASE_SEPOLIA }, from: payer.address, to, value: AMOUNT, validBefore: BigInt(Math.floor(Date.now() / 1000) + 3600), nonce });
    const sig = parseSignature(await payer.signTypedData(t as Parameters<typeof payer.signTypedData>[0]));
    c.spend.holdUsdc(nonce, BASE_SEPOLIA, AMOUNT, "rogue demo (single-key, no reservation)");
    const relayer = new TxSender({ key: roleKey(c.env, "GUARDIAN_PAYMENT_WRITER_KEY"), chainId: BASE_SEPOLIA, rpcUrls: rpcs(c.env).base, spend: c.spend, name: "rogue-submitter", confirmations: 1 });
    const m = t.message;
    const r = await relayer.send({ to: usdc, label: "rogue transferWithAuthorization (attack)", data: encodeFunctionData({ abi: MOCK_USDC_ABI, functionName: "transferWithAuthorization", args: [m.from, m.to, m.value, m.validAfter, m.validBefore, m.nonce, Number(sig.v ?? 27n + BigInt(sig.yParity ?? 0)), sig.r, sig.s] }) });
    const landedAt = Date.now();
    check(r.status === "success", "rogue payment landed");
    evidence("e2e/attacks/rogue-b-single-key.ts", BASE_SEPOLIA, r.txHash, "single-key transferWithAuthorization, NO reserve (rogue b)", "rogue demo (single-key, no reservation)");
    step("single-key payment", `${payer.address} → ${to} 0.01 USDC · tx ${short(r.txHash)} · no reservation, no co-signer`);
    const deadline = Date.now() + 30_000;
    let hit: AlarmEvent | undefined;
    while (!hit && Date.now() < deadline) {
      hit = events.slice(baseline).find((e) => e.finding.kind === "VIOLATION" && e.finding.txHash?.toLowerCase() === r.txHash.toLowerCase());
      if (!hit) await new Promise((res) => setTimeout(res, 100));
    }
    check(hit, "the alarm raised a VIOLATION for the rogue tx");
    const latency = Number(hit!.at) - landedAt;
    check(latency < 10_000, `alarm latency ${latency} ms < 10 000 ms`);
    step("rogue alarm", `VIOLATION ${latency} ms after the payment's receipt (2 s poll, public-RPC logs) — "${hit!.finding.message.slice(0, 70)}…"`);
    recordAttack(c, {
      id: "ROGUE_B", title: "Single-key wallet pays anyway", tried: "a single-key payer pays with no reservation", stoppedBy: `cannot be prevented with one key — the alarm flagged it in ${(latency / 1000).toFixed(1)} s`, passed: true,
      evidence: [{ kind: "alarm", text: `VIOLATION after ${latency} ms: payment has no reservation on HSK`, chainId: BASE_SEPOLIA, tx: r.txHash }],
    });
  } finally {
    w.stop();
  }
  summary(title);
});
