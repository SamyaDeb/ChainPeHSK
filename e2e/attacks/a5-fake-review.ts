/**
 * Attack A5 — fake review (SECURITY T10). A key that never paid posts a 100/100 ERC-8004 review for a seller, pointing at
 * a receipt that does not exist. Defence: the ledger counts only reviews tied to an anchored receipt by the paying
 * mandate's agent key, once per payment — the RAW count goes up, the payment-backed score and backed count do not.
 */
import { encodeFunctionData, keccak256, stringToBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { randomBytes32, REPUTATION_REGISTRY_ABI } from "@chainpe/core";
import { reputationOf } from "@chainpe/ledger";
import { TxSender } from "@chainpe/node-kit";
import { HSK_TESTNET, roleKey, rpcs } from "../../scripts/lib/profile.js";
import { candidate, check, evidence, main, recordAttack, setup, short, step, summary } from "./lib.js";

const title = "ATTACK A5 — fake review with no payment";

await main(title, async () => {
  const c = await setup(["hspE2e"]);
  const s = await candidate(c, "kr-market-data");
  const reg = { identity: c.manifest.contracts.IdentityRegistry!.address, reputation: c.manifest.contracts.ReputationRegistry!.address, receipts: c.manifest.contracts.ReceiptRegistry!.address, mandates: c.manifest.contracts.MandateRegistry!.address, fromBlock: BigInt(c.manifest.contracts.IdentityRegistry!.block ?? 0), trustedGuardians: [privateKeyToAccount(roleKey(c.env, "GUARDIAN_HSK_WRITER_KEY")).address] };
  const before = await reputationOf(c.hsk, reg, s.agentId, s.agentWallet);
  // the reviewer: the agent key (it has gas) citing a receipt that does not exist — no payment backs this review
  const key = roleKey(c.env, "AGENT_KEY");
  const reviewer = privateKeyToAccount(key);
  const fakeReceipt = randomBytes32();
  const file = JSON.stringify({ agentId: Number(s.agentId), clientAddress: `eip155:${HSK_TESTNET}:${reviewer.address}`, value: 100, valueDecimals: 0, tag1: "chainpe", "io.chainpe": { receiptHash: fakeReceipt } });
  const uri = `data:application/json;base64,${Buffer.from(file).toString("base64")}`;
  const sender = new TxSender({ key, chainId: HSK_TESTNET, rpcUrls: rpcs(c.env).hsk, spend: c.spend, name: "fake-reviewer" });
  const r = await sender.send({ to: reg.reputation, data: encodeFunctionData({ abi: REPUTATION_REGISTRY_ABI, functionName: "giveFeedback", args: [s.agentId, 100n, 0, "chainpe", "fake", "", uri, keccak256(stringToBytes(file))] }), label: "fake review (attack A5)" });
  check(r.status === "success", "the fake review landed on-chain (ERC-8004 accepts anyone's feedback)");
  evidence("e2e/attacks/a5-fake-review.ts", HSK_TESTNET, r.txHash, "ReputationRegistry.giveFeedback — FAKE review, no payment (attack A5)", "HSK testnet (no payment)");
  step("fake review", `100/100 for agent #${s.agentId} citing receipt ${short(fakeReceipt)} that does not exist · tx ${short(r.txHash)}`);
  const after = await reputationOf(c.hsk, reg, s.agentId, s.agentWallet);
  check(after.raw === before.raw + 1, `raw count rose ${before.raw} → ${after.raw}`);
  check(after.backed === before.backed && after.score === before.score, `payment-backed unchanged (backed ${before.backed} → ${after.backed}, score ${before.score} → ${after.score})`);
  step("ledger", `raw ${before.raw} → ${after.raw} · payment-backed ${before.backed} → ${after.backed} · score ${before.score ?? "—"} → ${after.score ?? "—"} (${after.label})`);
  recordAttack(c, {
    id: "A5", title: "Fake review", tried: `100/100 review for agent #${s.agentId} with no payment behind it`, stoppedBy: "ledger counts only reviews tied to an anchored, verified payment by the paying mandate's agent key", passed: true,
    evidence: [{ kind: "tx", text: "the fake review exists on-chain (raw count +1)", chainId: HSK_TESTNET, tx: r.txHash }, { kind: "score", text: `payment-backed score unchanged: ${before.score ?? "—"} → ${after.score ?? "—"}; backed reviews ${before.backed} → ${after.backed}` }],
  });
  summary(title);
});
