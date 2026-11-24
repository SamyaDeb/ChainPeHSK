/**
 * Phase 5 Playwright suite (rehearsal stack, static build — run by `npm run e2e:phase5` after the dispute e2e and
 * ledger:cron): a Card opens and matches the ledger; the statement download is byte-equal to the cron's published file; a
 * disputed receipt shows on /proof and on the seller's profile with the lower score; the reviewer-set filter changes the
 * score; hostile registration strings render inert.
 */
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, decodeEventLog, encodeFunctionData, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { IDENTITY_REGISTRY_ABI } from "@chainpe/core";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const DATA = `${ROOT}/apps/web/public/data/rehearsal`;
const env = Object.fromEntries(readFileSync(`${ROOT}/.data/rehearsal/env`, "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
const net = JSON.parse(readFileSync(`${DATA}/network.json`, "utf8"));
const latest = JSON.parse(readFileSync(`${DATA}/latest.json`, "utf8"));
const kind = (k: string) => JSON.parse(readFileSync(`${DATA}/${latest.files[k].file}`, "utf8")).data;
const cards = kind("cards") as Record<string, { receiptHash: string; label: string; delivered: { disputed: boolean; sellerAgentId: string; disputeTx?: string }; authorized: { mandateId: string }; paid: { tx: string; amount: string }; reserved: { reserveTx: string }; anchored: { anchorTx: string }; verified: boolean }>;
const reputation = kind("reputation") as Record<string, { score: number | null; disputes: number; backed: number; raw: number }>;
const disputed = Object.values(cards).find((c) => c.delivered.disputed)!;

test("a Card opens from /proof and matches the ledger's Card", async ({ page }) => {
  const c = Object.values(cards).find((x) => x.verified && !x.delivered.disputed)!;
  await page.goto(`#/proof/${c.receiptHash}`);
  await page.locator(`[data-testid=row][data-receipt="${c.receiptHash}"]`).getByTestId("card-link").click();
  const card = page.getByTestId("card");
  await expect(card).toHaveAttribute("data-receipt", c.receiptHash);
  await expect(card).toHaveAttribute("data-verified", "true", { timeout: 60_000 });
  await expect(page.getByTestId("card-matches-ledger")).toHaveText("matches the ledger's Card for this receipt");
  for (const n of [1, 2, 3, 4, 5, 6, 7]) await expect(page.getByTestId(`stage-${n}`)).toBeVisible();
  const json = JSON.parse((await page.getByTestId("card-json").textContent())!);
  for (const k of ["authorized", "requested", "reserved", "paid", "delivered", "anchored"] as const) expect(json[k]).toEqual((cards[c.receiptHash] as unknown as Record<string, unknown>)[k]);
  // honest labels inside the Card: rehearsal + HSP mock (or direct), provenance badges per field
  await expect(page.getByTestId("card-labels")).toContainText("local rehearsal");
  await expect(page.getByTestId("liability")).toContainText("Local rehearsal (not a public chain)");
  expect(await page.locator("[data-testid=prov][data-source=chain-verified]").count()).toBeGreaterThan(3);
  if (json.paid.hsp) {
    await expect(page.getByTestId("card-hsp")).toContainText("HSP mock");
    await expect(page.locator('[data-field="paid.hsp"] [data-testid=prov]')).toHaveAttribute("data-source", "records");
  }
});

test("the statement download is byte-equal to the cron's published export", async ({ page }) => {
  const [mandateId, pub] = Object.entries(latest.exports as Record<string, { csv: { file: string; sha256: string }; json: { file: string; sha256: string }; fileBase: string }>).find(([m]) => m === disputed.authorized.mandateId.toLowerCase())!;
  await page.goto("#/proof");
  const panel = page.locator(`[data-testid=statement][data-mandate="${mandateId}"]`);
  await panel.getByTestId("statement-build").click();
  await expect(panel.getByTestId("statement-ready")).toBeVisible({ timeout: 90_000 });
  await expect(panel.getByTestId("statement-match")).toHaveText("byte-identical to the ledger's published statement");
  for (const [btn, f] of [["dl-csv", pub.csv], ["dl-json", pub.json]] as const) {
    const [dl] = await Promise.all([page.waitForEvent("download"), panel.getByTestId(btn).click()]);
    const got = readFileSync((await dl.path())!);
    const cron = readFileSync(`${DATA}/${f.file}`);
    expect(Buffer.compare(got, cron)).toBe(0);
    expect(dl.suggestedFilename()).toBe(`${pub.fileBase}.${btn === "dl-csv" ? "csv" : "json"}`);
  }
  // the mandate page shows the principal's own statement (budget / spent / remaining) without a wallet
  await page.goto(`#/mandate/${mandateId}`);
  await page.getByTestId("statement-build").click();
  await expect(page.getByTestId("statement-match")).toHaveText("byte-identical to the ledger's published statement", { timeout: 90_000 });
  await expect(page.getByTestId("st-budget")).toContainText("USDC");
});

test("a disputed receipt shows on /proof and on the seller's profile with the lower score", async ({ page }) => {
  await page.goto(`#/proof/${disputed.receiptHash}`);
  const row = page.locator(`[data-testid=row][data-receipt="${disputed.receiptHash}"]`);
  await expect(row.getByTestId("disputed-badge")).toBeVisible();
  await expect(row).toContainText("dispute");
  await page.goto(`#/proof/card/${disputed.receiptHash}`);
  await expect(page.getByTestId("card-disputed")).toHaveText("yes", { timeout: 60_000 });
  await expect(page.getByTestId("dispute-reason")).toContainText("hash matches chain");
  const id = disputed.delivered.sellerAgentId;
  const want = reputation[id]!;
  await page.goto(`#/agents/${id}`);
  await expect(page.getByTestId("rep-disputes")).toHaveText(String(want.disputes), { timeout: 90_000 });
  expect(want.disputes).toBeGreaterThanOrEqual(1);
  await expect(page.getByTestId("rep-score")).toHaveText(want.score === null ? "—" : String(want.score));
  expect(want.score === null || want.score < 100).toBe(true);
  await expect(page.getByTestId("disputes")).toContainText("hash matches chain");
  await expect(page.getByTestId("how")).toContainText("Payment-backed, not Sybil-proof");
});

test("the reviewer-set filter recomputes the score (and shows the raw on-chain getSummary)", async ({ page }) => {
  const id = disputed.delivered.sellerAgentId;
  await page.goto(`#/agents/${id}`);
  const boxes = page.getByTestId("reviewer");
  await expect(boxes.first()).toBeVisible({ timeout: 90_000 });
  const before = { score: await page.getByTestId("rep-score").textContent(), raw: await page.getByTestId("rep-raw").textContent() };
  const agent = privateKeyToAccount(env.AGENT_KEY as Hex).address;
  await page.locator(`[data-testid=reviewer][data-address="${agent}"]`).uncheck();
  await expect(page.getByTestId("rep-raw")).not.toHaveText(before.raw!);
  await expect(page.getByTestId("rep-backed")).toHaveText("0");
  await expect(page.getByTestId("rep-disputes")).toHaveText("0"); // the disputes were signed by the unselected agent key
  expect(await page.getByTestId("rep-score").textContent()).not.toBe(before.score);
  await expect(page.getByTestId("raw-onchain")).toContainText("getSummary");
  await page.locator(`[data-testid=reviewer][data-address="${agent}"]`).check();
  await expect(page.getByTestId("rep-score")).toHaveText(before.score!);
});

test("hostile registration strings render inert (text only, https links only)", async ({ page }) => {
  const HSK = net.hsk.rpcs[0] as string;
  const chain = { id: 133, name: "rehearsal-133", nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 }, rpcUrls: { default: { http: [HSK] } } };
  const who = privateKeyToAccount(env.PRINCIPAL_KEY as Hex); // any funded rehearsal key: ERC-8004 registration is open
  const pub = createPublicClient({ chain, transport: http(HSK) });
  const file = {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1", name: `<img src=x onerror="window.__pwned=1">‮Evil<script>window.__pwned=2</script>`,
    description: `<a href="javascript:window.__pwned=3">click</a> ${"x".repeat(500)}`, image: "javascript:alert(1)",
    services: [{ name: "web", endpoint: "javascript:window.__pwned=4" }, { name: "A2A", endpoint: "https://example.org/agent-card.json" }], "io.chainpe": { settlement: "<b>hsp</b>", priceUsd: "=1+1" },
  };
  const uri = `data:application/json;base64,${Buffer.from(JSON.stringify(file)).toString("base64")}`;
  const w = createWalletClient({ account: who, chain, transport: http(HSK) });
  const hash = await w.sendTransaction({ to: net.hsk.identity, data: encodeFunctionData({ abi: IDENTITY_REGISTRY_ABI, functionName: "register", args: [uri] }) });
  const rc = await pub.waitForTransactionReceipt({ hash });
  const ev = rc.logs.map((l) => { try { return decodeEventLog({ abi: IDENTITY_REGISTRY_ABI, data: l.data, topics: l.topics }); } catch { return undefined; } }).find((e) => e?.eventName === "Registered") as { args: { agentId: bigint } } | undefined;
  const id = ev!.args.agentId.toString();
  let dialog = false;
  page.on("dialog", (d) => { dialog = true; void d.dismiss(); });
  for (const path of ["#/agents", `#/agents/${id}`]) {
    await page.goto(path);
    await expect(page.locator(`[data-testid=agent-name]:has-text("#${id}")`).first()).toBeVisible({ timeout: 60_000 });
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    expect(await page.locator("main img, main script:not([src])").count()).toBe(0);
    for (const href of await page.locator("main a").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))) expect(href.startsWith("javascript:")).toBe(false);
  }
  await expect(page.getByTestId("agent-name")).toContainText("<img src=x");
  await expect(page.getByTestId("agent-name")).not.toContainText("‮");
  await expect(page.getByText("outside seller (identity not vetted)").first()).toBeVisible();
  await expect(page.getByTestId("agent-services")).toContainText("no https endpoint");
  await expect(page.locator('a[href="https://example.org/agent-card.json"]')).toHaveCount(1);
  expect(dialog).toBe(false);
});
