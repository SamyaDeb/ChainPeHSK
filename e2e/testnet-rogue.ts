/**
 * Phase 3 testnet e2e #4 — Detection on a real chain (PAYMENT-LIFECYCLE §5): the single-key `local` payer signs an
 * EIP-3009 transfer ALONE (0.01 test-USDC on Base Sepolia, no reservation, no co-signer — what every single-key design
 * allows). The minimal reconciler (packages/ledger, pure) compares the payer's Transfer logs on Base Sepolia with the
 * reservations on HSK 133 and flags the payment as a VIOLATION. Labelled "rogue demo (single-key, no reservation)".
 */
import { encodeFunctionData, getAddress, parseSignature, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { buildTransferWithAuthorization, MOCK_USDC_ABI, randomBytes32 } from "@chainpe/core";
import { reconcile, scanPayerTransfers, scanReservations, scanUsedAuthorizations } from "@chainpe/ledger";
import { TxSender } from "@chainpe/node-kit";
import { BASE_SEPOLIA, rehearsal, roleKey, rpcs } from "../scripts/lib/profile.js";
import { check, evidence, main, setup, short, step, summary, writeEvidenceMarkdown } from "./lib/testnet.js";

const title = "PHASE 3 E2E — ROGUE SINGLE-KEY PAYMENT → VIOLATION (Base Sepolia vs reservations on 133)";
const S = "e2e/testnet-rogue.ts";
const AMOUNT = 10_000n; // 0.01 test-USDC

await main(title, async () => {
  const c = await setup(["rogue"]);
  console.log(`${title} (${rehearsal() ? "REHEARSAL — local chains" : "public testnets"})\n`);
  const payer = privateKeyToAccount(roleKey(c.env, "PAYER_PRIVATE_KEY"));
  const usdc = getAddress(c.stack.paymentUsdc);
  const to = getAddress(c.manifest.sellers["sanctions-screen"]!.agentWallet);
  const startBlock = await c.base.getBlockNumber();
  const now = BigInt(Math.floor(Date.now() / 1000));
  const nonce = randomBytes32();
  const t = buildTransferWithAuthorization({ token: { address: usdc, name: "USDC", version: "2", chainId: BASE_SEPOLIA }, from: payer.address, to, value: AMOUNT, validBefore: now + 3600n, nonce });
  const sig = parseSignature(await payer.signTypedData(t as Parameters<typeof payer.signTypedData>[0])); // one key, alone
  step("rogue authorization", `single key ${payer.address} signs 0.01 USDC → ${to} — no reservation, no co-signer`);
  c.spend.holdUsdc(nonce, BASE_SEPOLIA, AMOUNT, "rogue demo (single-key, no reservation)");
  const relayer = new TxSender({ key: roleKey(c.env, "GUARDIAN_PAYMENT_WRITER_KEY"), chainId: BASE_SEPOLIA, rpcUrls: rpcs(c.env).base, spend: c.spend, name: "rogue-submitter" });
  const m = t.message;
  const r = await relayer.send({
    to: usdc, label: "rogue transferWithAuthorization",
    data: encodeFunctionData({ abi: MOCK_USDC_ABI, functionName: "transferWithAuthorization", args: [m.from, m.to, m.value, m.validAfter, m.validBefore, m.nonce, Number(sig.v ?? 27n + BigInt(sig.yParity ?? 0)), sig.r, sig.s] }),
  });
  check(r.status === "success", "rogue payment landed");
  step("rogue payment landed (Base Sepolia)", `tx ${short(r.txHash)}`);
  evidence(S, BASE_SEPOLIA, r.txHash, "single-key transferWithAuthorization, NO reserve", "rogue demo (single-key, no reservation)");

  const payers: Address[] = [payer.address];
  const from = startBlock > 50n ? startBlock - 50n : 0n;
  const findings = reconcile({
    payers,
    transfers: await scanPayerTransfers(c.basePublic, { chainId: BASE_SEPOLIA, token: usdc, payers, fromBlock: from }),
    reservations: await scanReservations(c.hsk, c.manifest.contracts.MandateRegistry!.address, BigInt(c.manifest.contracts.MandateRegistry!.block ?? 0)),
    usedAuthorizations: await scanUsedAuthorizations(c.basePublic, { chainId: BASE_SEPOLIA, token: usdc, payers, fromBlock: from }),
    now: BigInt(Math.floor(Date.now() / 1000)),
  });
  for (const x of findings) console.log(`     ${x.kind.padEnd(10)} ${x.message}`);
  const v = findings.filter((x) => x.kind === "VIOLATION" && x.txHash?.toLowerCase() === r.txHash.toLowerCase());
  check(v.length === 1, "the rogue tx is flagged VIOLATION (no Settled reservation on 133 names it)");
  step("reconciler finding", `${short(r.txHash)} → VIOLATION (scanned Base Sepolia from a public RPC + reservations on 133)`);
  console.log(`\nevidence → ${writeEvidenceMarkdown()}`);
  summary(title);
  void ({} as Hex);
});
