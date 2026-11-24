/**
 * Phase 4 Playwright suite (rehearsal stack, static build): /proof loads and verifies from chain, counters match the
 * ledger snapshot, Verify passes on a good receipt and fails at step 1 on a tampered one (A4), the rogue banner appears
 * within 10 s of a single-key payment, and the mandate page signs + registers + revokes through an injected provider.
 */
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, encodeFunctionData, getAddress, http, parseSignature, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { buildTransferWithAuthorization, MOCK_USDC_ABI, randomBytes32 } from "@chainpe/core";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const env = Object.fromEntries(readFileSync(`${ROOT}/.data/rehearsal/env`, "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
const net = JSON.parse(readFileSync(`${ROOT}/apps/web/public/data/rehearsal/network.json`, "utf8"));
const latest = JSON.parse(readFileSync(`${ROOT}/apps/web/public/data/rehearsal/latest.json`, "utf8"));
const snapCounters = JSON.parse(readFileSync(`${ROOT}/apps/web/public/data/rehearsal/${latest.files.counters.file}`, "utf8")).data;
const HSK = net.hsk.rpcs[0] as string;
const PAY = net.paymentChains[0].rpcs[0] as string;

test("/proof loads, verifies every row from chain, counters match the ledger", async ({ page }) => {
  await page.goto("#/proof");
  await expect(page.getByTestId("mode-badges")).toContainText("local rehearsal");
  await expect(page.getByTestId("mode-badges")).toContainText("HSP mock");
  const rows = page.getByTestId("row");
  await expect(rows.first()).toBeVisible();
  await expect(rows).toHaveCount(snapCounters.rows);
  // every anchored row turns "verified here" in this browser
  await expect(page.getByText("verified here")).toHaveCount(await rows.count());
  // ADR-012 C1: the HSP status snapshot store reaches /proof (the cron reads the path the Guardian writes)
  await expect(rows.filter({ hasText: "HSP request" })).toHaveCount(await rows.filter({ hasText: "HSP mock" }).count());
  expect(await rows.filter({ hasText: "HSP request" }).count()).toBeGreaterThan(0);
  // a mock / rehearsal row NEVER counts as an HSP payment
  await expect(page.getByTestId("c-hsp")).toHaveText("0");
  await expect(page.getByTestId("c-direct")).toHaveText(String(snapCounters.directHsk));
  await expect(page.getByTestId("c-attacks")).toHaveText(String(snapCounters.attacksRefused));
  await expect(page.getByTestId("c-refusals")).toHaveText(String(snapCounters.cosignerRefusals));
  await expect(page.getByTestId("c-mock")).toContainText(String(snapCounters.mockRehearsal));
  expect(Number(await page.getByTestId("c-violations").textContent())).toBeGreaterThanOrEqual(snapCounters.violations);
  await expect(page.getByTestId("attack-panel").locator("[data-passed=true]")).toHaveCount(7);
});

test("Verify passes on a genuine receipt and fails at step 1 on a tampered copy (A4)", async ({ page }) => {
  await page.goto("#/proof");
  const row = page.getByTestId("row").first();
  await row.getByTestId("verify").click();
  const trail = row.getByTestId("trail");
  await expect(trail).toHaveAttribute("data-ok", "true");
  for (const n of [1, 2, 3, 4]) await expect(trail.getByTestId(`step-${n}`)).toHaveAttribute("data-status", "pass");
  await row.getByTestId("tamper").click();
  await expect(trail).toHaveAttribute("data-ok", "false");
  await expect(trail).toHaveAttribute("data-failed", "1");
  await expect(trail.getByTestId("step-1")).toHaveAttribute("data-status", "fail");
  await expect(trail.getByTestId("step-2")).toHaveAttribute("data-status", "skip");
});

test("the rogue banner appears within 10 s of a single-key payment with no reservation", async ({ page }) => {
  await page.goto("#/proof");
  await expect(page.getByTestId("rows")).toBeVisible();
  await page.waitForTimeout(4500); // let the in-page alarm index HSK and set its payment-chain cursor at head
  const before = await page.getByTestId("rogue-banner").count() ? await page.getByTestId("rogue-banner").textContent() : "";
  const payer = privateKeyToAccount(env.PAYER_PRIVATE_KEY as Hex);
  const submitter = privateKeyToAccount(env.GUARDIAN_PAYMENT_WRITER_KEY as Hex);
  const usdc = getAddress(net.paymentChains[0].token);
  const t = buildTransferWithAuthorization({ token: { address: usdc, name: "USDC", version: "2", chainId: 84532 }, from: payer.address, to: getAddress("0x000000000000000000000000000000000000dEaD"), value: 1_000n, validBefore: BigInt(Math.floor(Date.now() / 1000) + 3600), nonce: randomBytes32() });
  const sig = parseSignature(await payer.signTypedData(t as never));
  const chain = { id: 84532, name: "rehearsal-84532", nativeCurrency: { name: "E", symbol: "E", decimals: 18 }, rpcUrls: { default: { http: [PAY] } } };
  const w = createWalletClient({ account: submitter, chain, transport: http(PAY) });
  const m = t.message;
  const hash = await w.sendTransaction({ to: usdc, data: encodeFunctionData({ abi: MOCK_USDC_ABI, functionName: "transferWithAuthorization", args: [m.from, m.to, m.value, m.validAfter, m.validBefore, m.nonce, Number(sig.v ?? 27n), sig.r, sig.s] }) });
  await createPublicClient({ chain, transport: http(PAY) }).waitForTransactionReceipt({ hash });
  const landed = Date.now();
  const banner = page.getByTestId("rogue-banner");
  await expect(banner).toContainText(hash.slice(0, 8), { timeout: 10_000 });
  const latency = Date.now() - landed;
  expect(latency).toBeLessThan(10_000);
  expect(await banner.textContent()).not.toBe(before);
  await expect(banner).toContainText("violation");
  console.log(`rogue banner latency: ${latency} ms`);
});

test("mandate page: connect, sign, register, revoke (injected EIP-1193 provider, Hardhat key)", async ({ page }) => {
  const principal = privateKeyToAccount(env.PRINCIPAL_KEY as Hex);
  const chain = { id: 133, name: "rehearsal-133", nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 }, rpcUrls: { default: { http: [HSK] } } };
  const wallet = createWalletClient({ account: principal, chain, transport: http(HSK) });
  const pub = createPublicClient({ chain, transport: http(HSK) });
  const signed: string[] = [];
  await page.exposeFunction("__eip1193", async (method: string, paramsJson: string) => {
    const params = JSON.parse(paramsJson) as unknown[];
    if (method === "eth_requestAccounts" || method === "eth_accounts") return [principal.address];
    if (method === "eth_chainId") return "0x85";
    if (method === "wallet_switchEthereumChain") return null;
    if (method === "eth_signTypedData_v4") {
      const td = JSON.parse(params[1] as string);
      signed.push(td.primaryType);
      const types = { ...td.types };
      delete types.EIP712Domain;
      return principal.signTypedData({ domain: td.domain, types, primaryType: td.primaryType, message: td.message });
    }
    if (method === "eth_sendTransaction") {
      const tx = params[0] as { to: Hex; data: Hex };
      return wallet.sendTransaction({ to: tx.to, data: tx.data });
    }
    return pub.request({ method: method as never, params: params as never });
  });
  await page.addInitScript(() => {
    (window as unknown as { ethereum: unknown }).ethereum = {
      isMetaMask: true,
      request: async ({ method, params }: { method: string; params?: unknown[] }) => (window as unknown as { __eip1193: (m: string, p: string) => Promise<unknown> }).__eip1193(method, JSON.stringify(params ?? [], (_k, v) => (typeof v === "bigint" ? v.toString() : v))),
      on: () => undefined, removeListener: () => undefined,
    };
  });
  await page.goto("#/mandate");
  await page.getByTestId("connect").click();
  await expect(page.getByTestId("account")).toContainText(principal.address.slice(0, 8));
  await page.getByTestId("f-agent").fill(privateKeyToAccount(env.AGENT_KEY as Hex).address);
  await page.getByTestId("review").click();
  await expect(page.getByTestId("preview")).toContainText("5.00 USDC");
  await page.getByTestId("sign").click();
  await expect(page.getByTestId("registered")).toContainText("registered");
  expect(signed).toEqual(["OpenMandate"]);
  const mandateId = (await page.getByTestId("registered").locator("button.hash").first().getAttribute("title"))!.split(" ")[0]!;
  await page.getByTestId("m-id").fill(mandateId);
  await page.getByTestId("m-load").click();
  await expect(page.getByTestId("m-view")).toContainText("active");
  await page.getByTestId("revoke").click();
  await expect(page.getByTestId("revoked")).toBeVisible();
  await expect(page.getByTestId("m-view")).toContainText("revoked");
  // threshold approval: the card shows exactly pay_to, payer, amount; the signature is EIP-712 Approval
  const mandatePayer = net.payers.find((p: { mode: string }) => p.mode === "mpc").address as string;
  // ADR-012 B6: a card naming another payer than the mandate's is refused before anything is signed
  await page.getByTestId("a-json").fill(JSON.stringify({ mandateId, checkoutHash: `0x${"ab".repeat(32)}`, payTo: "0x000000000000000000000000000000000000bEEF", payer: principal.address, amount: "1500000", authNonce: `0x${"cd".repeat(32)}` }));
  await page.getByTestId("a-review").click();
  await expect(page.getByTestId("wallet-error")).toContainText("is not this mandate's payer");
  const card = { mandateId, checkoutHash: `0x${"ab".repeat(32)}`, payTo: "0x000000000000000000000000000000000000bEEF", payer: mandatePayer, amount: "1500000", authNonce: `0x${"cd".repeat(32)}` };
  await page.getByTestId("a-json").fill(JSON.stringify(card));
  await page.getByTestId("a-review").click();
  await expect(page.getByTestId("a-card")).toContainText("1.50 USDC");
  await expect(page.getByTestId("a-card")).toContainText(card.checkoutHash);
  await page.getByTestId("a-sign").click();
  await expect(page.getByTestId("a-sig")).toContainText("0x");
  expect(signed).toEqual(["OpenMandate", "Approval"]);
});

test("a bad receipt hash shows a not-found page, never a blank screen", async ({ page }) => {
  await page.goto("#/proof/0x1234");
  await expect(page.getByTestId("notfound")).toContainText("not a receipt hash");
});
