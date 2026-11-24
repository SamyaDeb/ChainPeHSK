/**
 * Phase 6 e2e #3 — the open registry, proven end to end with a "self-test outside seller" (rehearsal or `--network
 * testnet`): a FRESH key we generate (never one of our roles) → `register:external --serve --self-test` (our registrar
 * pays the gas, caps + kill switch) → `npx chainpe register --open --registry <url> --data-uri` (signed RegisterRequest →
 * mint + unset → signed AgentWalletSet → bound) → `chainpe start` as its own process → discovered via ERC-8004 → hired
 * ONCE through the Guardian → receipt anchored. The /proof outside-seller counter stays 0: self-test registrations are
 * labelled "self-test outside seller" and never counted (outsideSellerCounts, tested). Re-runs reuse the bound identity.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { outsideSellerCounts } from "@chainpe/ledger";
import { BASE_SEPOLIA, HSK_TESTNET, ROLES, ROOT, rehearsal, roleAddress, rpcs } from "../scripts/lib/profile.js";
import { paths, ports, spawnDetached } from "../scripts/lib/stack.js";
import { currentRegistrations, readRegistrations } from "../scripts/lib/open-registry.js";
import { check, evidence, main, registerMandate, setup, short, step, summary } from "./lib/testnet.js";

const title = "PHASE 6 E2E — OPEN REGISTRY + SELF-TEST OUTSIDE SELLER (hired once)";
const S = "e2e/open-registry.ts";

function run(cmd: string, args: string[], env: Record<string, string>): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const ch = spawn(cmd, args, { cwd: ROOT, env: { PATH: process.env.PATH!, HOME: process.env.HOME!, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    ch.stdout.on("data", (d) => (out += String(d)));
    ch.stderr.on("data", (d) => (out += String(d)));
    ch.on("close", (code) => resolve({ code: code ?? 1, out }));
  });
}

await main(title, async () => {
  const c = await setup(["hspE2e"]);
  const p = paths();
  const P = ports();
  const dir = join(p.sellers, "selftest-outside");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // a FRESH wallet that is none of our roles (kept so a re-run reuses its one registration)
  const keyFile = join(dir, "seller.key");
  if (!existsSync(keyFile)) writeFileSync(keyFile, generatePrivateKey() + "\n", { mode: 0o600 });
  const key = readFileSync(keyFile, "utf8").trim() as Hex;
  const wallet = privateKeyToAccount(key).address;
  const ours = ROLES.map((r) => roleAddress(c.env, r)).filter((a): a is `0x${string}` => !!a).map((a) => a.toLowerCase());
  check(!ours.includes(wallet.toLowerCase()), `self-test seller wallet ${wallet} is none of our role keys`);

  const regPort = P.guardian + 26; // 8896 / 8996
  const sellerPort = P.seller["translate-en-kr"] + 20;
  const reg = await spawnDetached("open-registry", join(ROOT, "node_modules/.bin/tsx"), ["scripts/register-external.ts", "--serve", "--port", String(regPort), "--self-test"], { ...(rehearsal() ? { CHAINPE_REHEARSAL: "1" } : {}) }, /open registry listening/);
  try {
    const m = c.manifest.contracts;
    const sellerEnv: Record<string, string> = {
      SELLER_KEY: key, HSK_RPC_URL: rpcs(c.env).hsk[0]!, HSK_CHAIN_ID: String(HSK_TESTNET), IDENTITY_REGISTRY: m.IdentityRegistry!.address, MANDATE_REGISTRY: m.MandateRegistry!.address,
      RECEIPT_REGISTRY: m.ReceiptRegistry!.address, PAYMENT_RPC_URLS: `${BASE_SEPOLIA}=${rpcs(c.env).base[0]}`, HSP_MODE: c.stack.hspMode, HSP_MOCK_URL: c.stack.hspMockUrl ?? "", HSP_MERCHANT_NAME: c.env.HSP_MERCHANT_NAME || "ChainPe",
      SELLER_RETRY_WAIT_MS: "60000", ...(rehearsal() ? {} : { SESSION_SPEND_FILE: p.spendFile }),
    };
    const envFile = join(dir, "seller.env");
    writeFileSync(envFile, Object.entries(sellerEnv).map(([k, v]) => `${k}=${v}`).join("\n") + "\n", { mode: 0o600 });
    const cfgFile = join(dir, "chainpe.config.json");
    const prior = currentRegistrations(readRegistrations()).find((r) => r.agentWallet.toLowerCase() === wallet.toLowerCase() && r.status === "bound");
    if (!existsSync(cfgFile) || !prior) {
      writeFileSync(cfgFile, JSON.stringify({
        name: "Self-test outside seller (EN→KR glossary)", slug: "selftest-outside", description: "A ChainPe end-to-end check of the open registry: a fresh key registered through register:external, run as a separate process. Labelled self-test; never counted as an outside seller.",
        // testnet: the open registry accepts https endpoints only; this self-test runs on this machine, so it advertises a
        // reserved .invalid host (honestly NOT hosted) and the e2e hires it through its local URL
        ...(rehearsal() ? {} : { publicUrl: "https://selftest-outside.chainpe.invalid" }),
        port: sellerPort, host: "127.0.0.1", upstream: `http://127.0.0.1:${P.backend["translate-en-kr"]}`, settlement: "hsp", paymentChainId: BASE_SEPOLIA, tag: "selftest", routes: [{ method: "POST", path: "/translate", priceUsd: "0.10" }],
      }, null, 2) + "\n");
      const r = await run("node", [join(ROOT, "packages/seller/dist/cli.js"), "register", "--open", "--registry", `http://127.0.0.1:${regPort}`, "--data-uri", "--config", cfgFile, "--env", envFile], {});
      console.log(r.out.split("\n").filter(Boolean).slice(-4).map((l) => `     ${l.slice(0, 220)}`).join("\n"));
      check(r.code === 0, "chainpe register --open completed (signed request → mint → signed bind → bound)");
    } else console.log(`     re-run: reusing the bound self-test identity #${prior.agentId}`);
    const cfg = JSON.parse(readFileSync(cfgFile, "utf8")) as { agentId: string };
    const row = currentRegistrations(readRegistrations()).find((r) => r.agentId === cfg.agentId)!;
    check(row?.status === "bound" && row.selfTest === true, `registry log: #${cfg.agentId} bound, labelled self-test`);
    for (const [tx, what] of [[row.registerTx, "IdentityRegistry.register (open registry, our gas)"], [row.unsetTx, "IdentityRegistry.unsetAgentWallet (open registry)"], [row.bindTx, "IdentityRegistry.setAgentWallet (seller's signature)"]] as const) evidence(S, HSK_TESTNET, tx, what, "HSK testnet (no payment)");
    step("registered (open registry)", `agentId ${cfg.agentId} · wallet ${short(wallet)} · mint ${short(row.registerTx)} · bind ${short(row.bindTx)}`);

    // the seller runs as its OWN process (chainpe start)
    await spawnDetached("seller-selftest-outside", "node", [join(ROOT, "packages/seller/dist/cli.js"), "start", "--config", cfgFile, "--env", envFile, "--data-dir", join(dir, "state")], {}, /seller listening/);
    const { sellers } = await c.buyer.discover();
    const found = sellers.find((s) => s.agentId.toString() === cfg.agentId);
    check(found && getAddress(found.agentWallet) === wallet, "discovered via ERC-8004 with its own agentWallet");
    const { mandateId, txHash } = await registerMandate(c, { payer: getAddress(c.stack.mpcPayer), paymentChainId: BigInt(BASE_SEPOLIA), token: getAddress(c.stack.paymentUsdc), allowedPayeeAgentIds: [BigInt(cfg.agentId)], budget: 200_000n, maxPerPayment: 200_000n, approvalThreshold: 200_000n });
    evidence(S, HSK_TESTNET, txHash, "MandateRegistry.register (self-test outside seller)", "HSK testnet (no payment)");
    const base = `http://127.0.0.1:${sellerPort}`;
    const res = await c.buyer.hire({ seller: { ...found!, baseUrl: base, endpoint: base }, mandateId, path: "/translate", body: JSON.stringify({ text: "Thank you." }), waitMs: 600_000 });
    check(res.status === "delivered" && res.receipt, `hired once: ${res.status}`);
    const label = c.stack.hspMode === "live" ? "HSP live" : "HSP mock";
    evidence(S, BASE_SEPOLIA, String(res.payment.paymentTx ?? ""), `EIP-3009 transferWithAuthorization (self-test outside seller, ${label})`, label);
    evidence(S, HSK_TESTNET, res.receipt!.anchorTx, "ReceiptRegistry.anchor (self-test outside seller)", label);
    step("hired once", `receipt ${short(res.receipt!.receiptHash)} · anchor ${short(res.receipt!.anchorTx)} · ${label}`);

    const counts = outsideSellerCounts(readRegistrations(), ours);
    check(counts.selfTest >= 1 && counts.outside === counts.outsideWallets.length, `counter rule: self-test ${counts.selfTest} (not counted) · outside ${counts.outside}`);
    step("/proof counter", `outside sellers ${counts.outside} (self-test ${counts.selfTest}, unbound ${counts.unbound}) — recruit real ones: docs/runbooks/outside-seller.md`);
  } finally {
    reg.kill("SIGTERM");
  }
  summary(title);
});
