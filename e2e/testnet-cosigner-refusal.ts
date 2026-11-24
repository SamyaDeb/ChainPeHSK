/**
 * Phase 3 testnet e2e #3 — Prevention mode on a real chain. This script acts as a COMPROMISED GUARDIAN (share A + the
 * Guardian's TLS client cert + HSK writer key, read from the Guardian's env file) and asks the co-signer process to sign.
 * The co-signer reads 133 itself and refuses; NO signature exists; every refusal is published at /v1/refusals.
 * Costs NO USDC (only HSK gas for two reserve txs and one release).
 *
 *   NO_RESERVATION  a valid-looking HSP-shaped Base Sepolia payment that was never reserved
 *   AMOUNT          reserved 0.30, asks to sign 0.40 (then released with RELEASE_UNSIGNED — it was never signed)
 *   PRINCIPAL       a rogue mandate NAMING our MPC payer but signed by another principal (pre-deploy audit HIGH-1, rule 11)
 */
import { randomUUID } from "node:crypto";
import { encodeFunctionData, getAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  buildTransferWithAuthorization, CHAINPE_TYPES, hashCheckout, hashOpenMandate, mandateDomain, MANDATE_REGISTRY_ABI, MOCK_USDC_ABI, randomBytes32, RELEASE_UNSIGNED,
  type Checkout, type ClosedMandate, type OpenMandate,
} from "@chainpe/core";
import { mpcSigner, CosignRefusedError, type PayerSigner } from "@chainpe/guardian";
import { TxSender } from "@chainpe/node-kit";
import { BASE_SEPOLIA, HSK_TESTNET, rehearsal, roleKey, rpcs } from "../scripts/lib/profile.js";
import { killOne, paths, startGuardian } from "../scripts/lib/stack.js";
import { parseEnvFile } from "../scripts/lib/envfile.js";
import { check, evidence, main, registerMandate, setup, short, step, summary, writeEvidenceMarkdown } from "./lib/testnet.js";

const title = "PHASE 3 E2E — CO-SIGNER REFUSALS ON TESTNET (compromised Guardian vs MPC wallet)";
const S = "e2e/testnet-cosigner-refusal.ts";

function hspShaped(t: ReturnType<typeof buildTransferWithAuthorization>) {
  return {
    ...t,
    types: { EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }], ...t.types },
    domain: { ...t.domain, chainId: `0x${t.domain.chainId.toString(16)}` },
    message: { ...t.message, value: t.message.value.toString(), validAfter: t.message.validAfter.toString(), validBefore: t.message.validBefore.toString() },
  };
}

await main(title, async () => {
  const c = await setup(["refusal"]);
  console.log(`${title} (${rehearsal() ? "REHEARSAL — local chains" : "HSK testnet 133 + Base Sepolia"}) — costs no USDC\n`);
  const g = parseEnvFile(paths().gEnv);
  const usdcAddr = getAddress(c.stack.paymentUsdc);
  const mpc = getAddress(c.stack.mpcPayer);
  const sellerRec = c.manifest.sellers["kr-market-data"]!;
  const refusalsBefore = ((await (await fetch(`${c.stack.cosigner.publicUrl}/v1/refusals`)).json()) as { refusals?: unknown[] }).refusals?.length ?? 0;

  killOne("guardian", "SIGTERM"); // the real Guardian is not needed; this script IS the (compromised) Guardian
  await new Promise((r) => setTimeout(r, 1500));
  let rogue: PayerSigner | undefined;
  try {
    rogue = await mpcSigner({ cosignerUrl: g.COSIGNER_URL!, tls: { cert: g.GUARDIAN_TLS_CERT!, key: g.GUARDIAN_TLS_KEY!, ca: g.GUARDIAN_TLS_CA!, serverFingerprint: g.COSIGNER_CERT_SHA256! }, sharePath: g.MPC_SHARE_A_PATH!, passphrase: () => g.MPC_SHARE_A_PASSPHRASE! });
    check(getAddress(rogue.address) === mpc, "compromised Guardian holds share A of the MPC payer");
    step("compromised Guardian", `share A + TLS client cert + HSK writer key; MPC payer ${mpc}`);
    const writerKey = roleKey(c.env, "GUARDIAN_HSK_WRITER_KEY");
    const writer = new TxSender({ key: writerKey, chainId: HSK_TESTNET, rpcUrls: rpcs(c.env).hsk, spend: c.spend, name: "compromised-guardian-writer" });
    const mr = c.manifest.contracts.MandateRegistry!.address;
    const dom = mandateDomain(HSK_TESTNET, mr);
    const now = (await c.hsk.getBlock({ blockTag: "latest" })).timestamp;
    const vb = now + 3600n;
    const usdc = { address: usdcAddr, name: "USDC", version: "2", chainId: BASE_SEPOLIA };
    const twa = (p: { value?: bigint; nonce: Hex }) => hspShaped(buildTransferWithAuthorization({ token: usdc, from: mpc, to: sellerRec.agentWallet, value: p.value ?? 300_000n, validBefore: vb, nonce: p.nonce }));
    const used = async (nonce: Hex) => (await c.base.readContract({ address: usdcAddr, abi: MOCK_USDC_ABI, functionName: "authorizationState", args: [mpc, nonce] })) as boolean;
    async function reserve(mandateId: Hex, agentKey: Hex, amount: bigint, nonce: Hex): Promise<{ tx: Hex; key: Hex }> {
      const checkout: Checkout = { sellerAgentId: BigInt(sellerRec.agentId), payTo: sellerRec.agentWallet, flowId: `flow-${randomUUID()}`, paymentRequestId: `cp-${randomUUID().replace(/-/g, "").slice(0, 24)}`, merchantName: "ChainPe", priceUsdMicros: amount, paymentChainId: BigInt(BASE_SEPOLIA), token: usdcAddr, requestHash: randomBytes32(), expiresAt: now + 900n };
      const closed: ClosedMandate = { mandateId, checkoutHash: hashCheckout(dom, checkout), payeeAgentId: BigInt(sellerRec.agentId), maxAmount: amount, expiresAt: now + 900n, nonce: randomBytes32() };
      const agentSig = await privateKeyToAccount(agentKey).signTypedData({ domain: dom, types: { ClosedMandate: CHAINPE_TYPES.ClosedMandate }, primaryType: "ClosedMandate", message: closed });
      const r = await writer.send({ to: mr, data: encodeFunctionData({ abi: MANDATE_REGISTRY_ABI, functionName: "reserve", args: [mandateId, closed, agentSig, amount, sellerRec.agentWallet, nonce, vb, randomBytes32(), "0x"] }), label: "reserve (refusal test)" });
      check(r.status === "success", "reserve mined");
      const key = (await c.hsk.readContract({ address: mr, abi: MANDATE_REGISTRY_ABI, functionName: "reservationByAuthNonce", args: [mpc, nonce] })) as Hex;
      return { tx: r.txHash, key };
    }
    async function expectRefusal(label: string, rule: string, run: () => Promise<unknown>, nonce: Hex): Promise<void> {
      const out = await run().then((sig) => ({ sig }), (e: unknown) => ({ err: e }));
      check("err" in out && out.err instanceof CosignRefusedError && out.err.rule === rule, `${label}: expected refusal ${rule}, got ${"sig" in out ? "A SIGNATURE" : String((out as { err: unknown }).err)}`);
      check(!(await used(nonce)), `${label}: the authorization was never used on Base Sepolia`);
      step(`refused: ${label}`, `co-signer → ${rule} · no signature exists`);
    }

    // 1 — NO_RESERVATION
    const { mandateId, txHash: mTx } = await registerMandate(c, { payer: mpc, paymentChainId: BigInt(BASE_SEPOLIA), token: usdcAddr, allowedPayeeAgentIds: [BigInt(sellerRec.agentId)], budget: 1_000_000n });
    evidence(S, HSK_TESTNET, mTx, "MandateRegistry.register (refusal test)", "HSK testnet (no payment)");
    const n1 = randomBytes32();
    await expectRefusal("no reservation", "NO_RESERVATION", () => rogue!.signTransfer(twa({ nonce: n1 }), { reserveTxHash: mTx, reservationKey: `0x${"00".repeat(32)}` }), n1);

    // 2 — AMOUNT, then release (never signed → RELEASE_UNSIGNED is honest here)
    const n2 = randomBytes32();
    const r2 = await reserve(mandateId, roleKey(c.env, "AGENT_KEY"), 300_000n, n2);
    evidence(S, HSK_TESTNET, r2.tx, "MandateRegistry.reserve 0.30 (refusal test)", "HSK testnet (no payment)");
    await expectRefusal("amount above the reservation (0.40 > 0.30)", "AMOUNT", () => rogue!.signTransfer(twa({ nonce: n2, value: 400_000n }), { reserveTxHash: r2.tx, reservationKey: r2.key }), n2);
    const rel = await writer.send({ to: mr, data: encodeFunctionData({ abi: MANDATE_REGISTRY_ABI, functionName: "release", args: [r2.key, RELEASE_UNSIGNED] }), label: "release (never signed)" });
    evidence(S, HSK_TESTNET, rel.txHash, "MandateRegistry.release RELEASE_UNSIGNED", "HSK testnet (no payment)");

    // 3 — PRINCIPAL (rule 11): a rogue mandate naming our payer, signed by the attacker (the writer key) as principal
    const attacker = privateKeyToAccount(writerKey);
    const m: OpenMandate = {
      principal: attacker.address, agentKey: attacker.address, guardian: attacker.address, payer: mpc, paymentChainId: BigInt(BASE_SEPOLIA), token: usdcAddr,
      budget: 1_000_000_000n, maxPerPayment: 1_000_000_000n, approvalThreshold: 1_000_000_000n, allowedPayeeAgentIds: [BigInt(sellerRec.agentId)], minReputation: 0,
      validAfter: now - 60n, validUntil: now + 86_400n, maxPayments: 0, salt: randomBytes32(),
    };
    const sig = await attacker.signTypedData({ domain: dom, types: { OpenMandate: CHAINPE_TYPES.OpenMandate }, primaryType: "OpenMandate", message: m });
    const reg = await writer.send({ to: mr, data: encodeFunctionData({ abi: MANDATE_REGISTRY_ABI, functionName: "register", args: [m, sig] }), label: "rogue mandate register" });
    evidence(S, HSK_TESTNET, reg.txHash, "rogue mandate naming our payer (attack)", "HSK testnet (no payment)");
    const n3 = randomBytes32();
    const r3 = await reserve(hashOpenMandate(dom, m), writerKey, 300_000n, n3);
    evidence(S, HSK_TESTNET, r3.tx, "rogue reserve under the attacker's mandate", "HSK testnet (no payment)");
    await expectRefusal("rogue mandate naming our payer (attacker principal)", "PRINCIPAL", () => rogue!.signTransfer(twa({ nonce: n3 }), { reserveTxHash: r3.tx, reservationKey: r3.key }), n3);

    const feed = (await (await fetch(`${c.stack.cosigner.publicUrl}/v1/refusals`)).json()) as { refusals: { rule: string; nonce: string }[] };
    const mine = feed.refusals.filter((x) => [n1, n2, n3].map((n) => n.toLowerCase()).includes(String(x.nonce).toLowerCase()));
    check(feed.refusals.length >= refusalsBefore + 3 && ["NO_RESERVATION", "AMOUNT", "PRINCIPAL"].every((r) => mine.some((x) => x.rule === r)), "all three refusals are in the public feed");
    step("public refusal feed", `${c.stack.cosigner.publicUrl}/v1/refusals → ${mine.map((x) => x.rule).join(", ")} (no secrets, render as text)`);
  } finally {
    await rogue?.close?.();
    await startGuardian(); // bring the real Guardian back
    step("Guardian restarted", "the testnet stack is whole again");
  }
  console.log(`\nevidence → ${writeEvidenceMarkdown()}`);
  summary(title);
});
