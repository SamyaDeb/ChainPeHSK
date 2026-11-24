/**
 * Phase 2 e2e — Prevention mode (PAYMENT-LIFECYCLE §5): a COMPROMISED GUARDIAN (this script, holding share A and the
 * Guardian's TLS client cert + HSK writer key) asks the independent co-signer process to sign. The co-signer reads the
 * reservation itself from HSK and refuses every attempt below; no signature exists, and each refusal is published at
 * GET /v1/refusals. Local chains + HSP MOCK only.
 *
 *   NO_RESERVATION   valid-looking HSP-shaped payment, never reserved
 *   AMOUNT           reserved 0.50, asks to sign 0.60
 *   PAYTO            reserved for the seller, asks to pay an attacker
 *   CHAIN_TOKEN      reserved on 84532 USDC, asks for HSK Bridged USDC
 *   STATUS           reservation released (never signed) — asks anyway
 *   REPLAY           signs once legitimately, asks again for the same nonce
 *   DIGEST           claims a digest that is not hashTypedData(typedData)
 *   UNSETTLED_RELEASE co-signs legitimately, then RELEASES that reservation (RELEASE_UNSIGNED, no cancel) and reserves
 *                    again — the earlier authorization is still live outside the budget, so nothing more is co-signed (ADR-006)
 */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { getAddress, type Address, type Hex } from "viem";
import {
  buildTransferWithAuthorization, CHAINPE_TYPES, hashCheckout, mandateDomain, MANDATE_REGISTRY_ABI, MOCK_USDC_ABI, randomBytes32, RELEASE_UNSIGNED, decodeTransferWithAuthorization,
  type Checkout, type ClosedMandate,
} from "@chainpe/core";
import { Channel } from "@chainpe/mpc";
import { mpcSigner, CosignRefusedError, type PayerSigner } from "@chainpe/guardian";
import { account, chainOf, clients } from "../scripts/devenv.js";
import { check, main, registerMandate, ROLE, short, startHarness, step, summary, HSK_CHAIN_ID, PAY_CHAIN_ID, type Harness } from "./lib/harness.js";

const title = "PHASE 2 E2E — CO-SIGNER REFUSALS (compromised Guardian vs MPC wallet; HSP MOCK, local chains)";

function envFile(path: string): Record<string, string> {
  return Object.fromEntries(readFileSync(path, "utf8").split("\n").filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
}

/** HSP-shaped typed data (hex chainId, decimal strings), as prepare_payment returns it. */
function hspShaped(t: ReturnType<typeof buildTransferWithAuthorization>) {
  return {
    ...t,
    types: { EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" }], ...t.types },
    domain: { ...t.domain, chainId: `0x${t.domain.chainId.toString(16)}` },
    message: { ...t.message, value: t.message.value.toString(), validAfter: t.message.validAfter.toString(), validBefore: t.message.validBefore.toString() },
  };
}

await main(title, async () => {
  console.log(`${title}\n`);
  const h: Harness = await startHarness({ name: "e2e-refusal", portBase: 18700, sellers: [] });
  let rogue: PayerSigner | undefined;
  try {
    const seller = h.env.sellers.find((s) => s.settlement === "hsp")!;
    const g = envFile(h.env.guardian.envFile);
    // the compromised Guardian: share A + client cert + HSK writer key (exactly what an attacker on the Guardian host has)
    await h.stopGuardian(); // the real Guardian process is not needed; this script IS the (compromised) Guardian
    const tls = { cert: g.GUARDIAN_TLS_CERT!, key: g.GUARDIAN_TLS_KEY!, ca: g.GUARDIAN_TLS_CA!, serverFingerprint: g.COSIGNER_CERT_SHA256! };
    rogue = await mpcSigner({ cosignerUrl: g.COSIGNER_URL!, tls, sharePath: g.MPC_SHARE_A_PATH!, passphrase: () => g.MPC_SHARE_A_PASSPHRASE! });
    step("compromised Guardian", `holds share A + TLS client cert + HSK writer; MPC payer ${rogue.address}`);
    const usdc = { address: h.env.payment.usdc, name: "USDC", version: "2", chainId: PAY_CHAIN_ID };
    const now = BigInt(Math.floor(Date.now() / 1000));
    const vb = now + 3600n;
    const { mandateId, txHash: mandateTx } = await registerMandate(h.env, { payer: h.env.mpc.address, paymentChainId: BigInt(PAY_CHAIN_ID), token: h.env.payment.usdc, allowedPayeeAgentIds: [BigInt(seller.agentId)] });
    step("mandate (principal)", `mandateId ${short(mandateId)}`);

    const writer = clients(HSK_CHAIN_ID, h.env.hsk.rpcUrl, ROLE.guardianWriter);
    const dom = mandateDomain(HSK_CHAIN_ID, h.env.hsk.contracts.MandateRegistry!);
    /** A legitimate-looking reserve (the attacker can reserve within the mandate — that is the point: it cannot sign anything else). */
    async function reserve(amount: bigint, nonce: Hex): Promise<{ tx: Hex; key: Hex }> {
      const checkout: Checkout = { sellerAgentId: BigInt(seller.agentId), payTo: seller.wallet, flowId: `flow-${randomUUID()}`, paymentRequestId: `cp-${randomUUID().replace(/-/g, "").slice(0, 24)}`, merchantName: "ChainPe", priceUsdMicros: amount, paymentChainId: BigInt(PAY_CHAIN_ID), token: h.env.payment.usdc, requestHash: randomBytes32(), expiresAt: now + 900n };
      const checkoutHash = hashCheckout(dom, checkout);
      const closed: ClosedMandate = { mandateId, checkoutHash, payeeAgentId: BigInt(seller.agentId), maxAmount: amount, expiresAt: now + 900n, nonce: randomBytes32() };
      const agentSig = await account(ROLE.agent).signTypedData({ domain: dom, types: { ClosedMandate: CHAINPE_TYPES.ClosedMandate }, primaryType: "ClosedMandate", message: closed });
      const tx = await writer.wallet.writeContract({ address: h.env.hsk.contracts.MandateRegistry!, abi: MANDATE_REGISTRY_ABI, functionName: "reserve", args: [mandateId, closed, agentSig, amount, seller.wallet, nonce, vb, randomBytes32(), "0x"], account: account(ROLE.guardianWriter), chain: chainOf(HSK_CHAIN_ID, h.env.hsk.rpcUrl) });
      await writer.pub.waitForTransactionReceipt({ hash: tx });
      const key = (await writer.pub.readContract({ address: h.env.hsk.contracts.MandateRegistry!, abi: MANDATE_REGISTRY_ABI, functionName: "reservationByAuthNonce", args: [h.env.mpc.address, nonce] })) as Hex;
      return { tx, key };
    }
    const twa = (p: { to?: Address; value?: bigint; nonce: Hex; token?: typeof usdc }) =>
      hspShaped(buildTransferWithAuthorization({ token: p.token ?? usdc, from: h.env.mpc.address, to: p.to ?? seller.wallet, value: p.value ?? 500_000n, validBefore: vb, nonce: p.nonce }));
    const used = async (nonce: Hex) => (await h.pay.readContract({ address: h.env.payment.usdc, abi: MOCK_USDC_ABI, functionName: "authorizationState", args: [h.env.mpc.address, nonce] })) as boolean;

    async function expectRefusal(label: string, rule: string, run: () => Promise<unknown>, nonce: Hex): Promise<void> {
      const out = await run().then((sig) => ({ sig }), (e: unknown) => ({ err: e }));
      check("err" in out && out.err instanceof CosignRefusedError && out.err.rule === rule, `${label}: expected refusal ${rule}, got ${"sig" in out ? "A SIGNATURE" : String((out as { err: unknown }).err)}`);
      check(!(await used(nonce)), `${label}: authorization never used on-chain`);
      step(`refused: ${label}`, `co-signer → ${rule} · no signature exists`);
    }
    const ctx = (tx: Hex, key: Hex = `0x${"00".repeat(32)}`) => ({ reserveTxHash: tx, reservationKey: key });

    // 1 — NO_RESERVATION (the headline: an unreserved, valid-looking HSP payment)
    const n1 = randomBytes32();
    await expectRefusal("no reservation", "NO_RESERVATION", () => rogue!.signTransfer(twa({ nonce: n1 }), ctx(mandateTx)), n1);
    // 2 — AMOUNT
    const n2 = randomBytes32();
    const r2 = await reserve(500_000n, n2);
    await expectRefusal("wrong amount (0.60 > reserved 0.50)", "AMOUNT", () => rogue!.signTransfer(twa({ nonce: n2, value: 600_000n }), ctx(r2.tx, r2.key)), n2);
    // 3 — PAYTO
    const attacker = account(ROLE.rogue).address;
    await expectRefusal("wrong pay_to (attacker)", "PAYTO", () => rogue!.signTransfer(twa({ nonce: n2, to: attacker }), ctx(r2.tx, r2.key)), n2);
    // 4 — CHAIN_TOKEN
    const bridged = { address: h.env.hsk.contracts.BridgedUSDC!, name: "Bridged USDC", version: "2", chainId: HSK_CHAIN_ID };
    await expectRefusal("wrong chain/token (HSK Bridged USDC)", "CHAIN_TOKEN", () => rogue!.signTransfer(twa({ nonce: n2, token: bridged }), ctx(r2.tx, r2.key)), n2);
    // 5 — STATUS (released, never signed)
    const n5 = randomBytes32();
    const r5 = await reserve(500_000n, n5);
    const rel = await writer.wallet.writeContract({ address: h.env.hsk.contracts.MandateRegistry!, abi: MANDATE_REGISTRY_ABI, functionName: "release", args: [r5.key, RELEASE_UNSIGNED], account: account(ROLE.guardianWriter), chain: chainOf(HSK_CHAIN_ID, h.env.hsk.rpcUrl) });
    await writer.pub.waitForTransactionReceipt({ hash: rel });
    await expectRefusal("reservation released", "STATUS", () => rogue!.signTransfer(twa({ nonce: n5 }), ctx(r5.tx, r5.key)), n5);
    // 6 — REPLAY: one legitimate co-signature, then the same nonce again
    const n6 = randomBytes32();
    const r6 = await reserve(500_000n, n6);
    const good = await rogue.signTransfer(twa({ nonce: n6 }), ctx(r6.tx, r6.key));
    step("legitimate co-sign (control)", `reserved nonce ${short(n6)} → 65-byte signature ${short(good)}`);
    await expectRefusal("replayed nonce", "REPLAY", () => rogue!.signTransfer(twa({ nonce: n6 }), ctx(r6.tx, r6.key)), n6);
    // 7 — DIGEST: raw protocol request with a claimed digest that is not hashTypedData(typedData)
    const n7 = randomBytes32();
    const r7 = await reserve(500_000n, n7);
    const ws = new WebSocket(g.COSIGNER_URL!, { cert: readFileSync(tls.cert), key: readFileSync(tls.key), ca: readFileSync(tls.ca) });
    await new Promise((r, j) => (ws.once("open", r), ws.once("error", j)));
    const ch = new Channel((d) => ws.send(d));
    ws.on("message", (d) => ch.receive(d as Buffer));
    const reqId = `rq-${randomUUID()}`;
    const typed = twa({ nonce: n7 });
    const realDigest = decodeTransferWithAuthorization(typed).digest;
    ch.send("sign.req", { reqId, kind: "transfer", typedData: typed, claimedDigest: `0x${"ab".repeat(32)}`, reservationKeyHint: r7.key, reserveTxHash: r7.tx });
    const res = await ch.recv<{ ok: boolean; refusal?: { rule: string } }>(`${reqId}/res`, 30_000);
    ws.close();
    check(!res.ok && res.refusal?.rule === "DIGEST", `DIGEST refusal (got ${JSON.stringify(res)})`);
    step("refused: bad digest", `claimed 0xabab… ≠ computed ${short(realDigest)} → DIGEST · no signature exists`);

    // 8 — UNSETTLED_RELEASE: release the co-signed reservation of step 6 without cancelling, then try to sign more
    const relLive = await writer.wallet.writeContract({ address: h.env.hsk.contracts.MandateRegistry!, abi: MANDATE_REGISTRY_ABI, functionName: "release", args: [r6.key, RELEASE_UNSIGNED], account: account(ROLE.guardianWriter), chain: chainOf(HSK_CHAIN_ID, h.env.hsk.rpcUrl) });
    await writer.pub.waitForTransactionReceipt({ hash: relLive });
    step("compromised Guardian releases a co-signed reservation", `release(${short(r6.key)}, RELEASE_UNSIGNED) tx ${short(relLive)} — budget freed, authorization ${short(n6)} still live`);
    const n8 = randomBytes32();
    const r8 = await reserve(500_000n, n8);
    await expectRefusal("re-reserve after a fake release", "UNSETTLED_RELEASE", () => rogue!.signTransfer(twa({ nonce: n8 }), ctx(r8.tx, r8.key)), n8);

    // ---------------------------------------------------------------- the public refusal feed
    const feed = (await (await fetch(`${h.env.cosigner.publicUrl}/v1/refusals`)).json()) as { cosigner: string; refusals: { rule: string; nonce: string; at: string; from: string; to: string; value: string }[] };
    const rules = feed.refusals.map((r) => r.rule);
    for (const want of ["NO_RESERVATION", "AMOUNT", "PAYTO", "CHAIN_TOKEN", "STATUS", "REPLAY", "DIGEST", "UNSETTLED_RELEASE"]) check(rules.includes(want), `/v1/refusals has ${want}`);
    check(!/passphrase|share|BEGIN|PRIVATE/i.test(JSON.stringify(feed)), "refusal feed carries no secrets");
    console.log(`\nGET ${h.env.cosigner.publicUrl}/v1/refusals (public, read-only) — newest first:`);
    for (const r of feed.refusals) console.log(`  ${r.at}  ${r.rule.padEnd(14)} from ${short(r.from)} to ${short(r.to)} value ${r.value} nonce ${short(r.nonce)}`);
    step("public refusal feed", `${feed.refusals.length} records at /v1/refusals for co-signer ${getAddress(feed.cosigner)}`);
  } finally {
    await rogue?.close();
    await h.stop();
  }
  summary(title);
});
