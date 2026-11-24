/**
 * Part C1 — a CLEAN browser profile against the TESTNET static build (exactly what a judge's browser gets from a static
 * host: no backend, no wallet, public RPCs only): /, /try (no backend → the recorded run), /proof, a Card (verified in
 * this browser), a seller profile, the statement download, the mandate page — and axe accessibility (WCAG 2 A/AA) on
 * /, /try and /proof with NO serious or critical violation. Run by `npm run clean-browser` (scripts/clean-browser.ts).
 */
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const DATA = `${ROOT}/apps/web/public/data/testnet`;
const latest = JSON.parse(readFileSync(`${DATA}/latest.json`, "utf8")) as { files: Record<string, { file: string }>; exports?: Record<string, unknown> };
const cards = JSON.parse(readFileSync(`${DATA}/${latest.files.cards!.file}`, "utf8")).data as Record<string, { receiptHash: string; verified: boolean; delivered: { sellerAgentId: string } }>;
const results: { page: string; violations: { id: string; impact: string; nodes: number }[] }[] = [];

async function axe(page: Page, name: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const v = r.violations.map((x) => ({ id: x.id, impact: String(x.impact), nodes: x.nodes.length }));
  results.push({ page: name, violations: v });
  const serious = v.filter((x) => x.impact === "serious" || x.impact === "critical");
  expect(serious, `${name}: ${JSON.stringify(serious)}`).toEqual([]);
}

test.describe.configure({ mode: "serial" });

test("clean profile: landing + axe", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("http://127.0.0.1:4174/#/");
  await expect(page.getByRole("heading", { name: "HSP moves the money. ChainPe proves it." })).toBeVisible();
  await expect(page.getByTestId("roadmap")).toBeVisible();
  await axe(page, "/");
  await ctx.close();
});

test("clean profile: /try without a backend shows the recorded run + axe", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("http://127.0.0.1:4174/#/try");
  await expect(page.getByTestId("try-no-backend")).toBeVisible();
  await expect(page.getByTestId("try-recorded")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("try-timeline").locator("[data-done=yes]")).toHaveCount(7);
  await axe(page, "/try");
  await ctx.close();
});

test("clean profile: /proof rows load from public RPCs + axe", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("http://127.0.0.1:4174/#/proof");
  await expect(page.getByTestId("rows").getByTestId("row").first()).toBeVisible({ timeout: 90_000 });
  await axe(page, "/proof");
  await ctx.close();
});

test("clean profile: a Card verifies in this browser; a profile; the statement download; the mandate page", async ({ browser }) => {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const page = await ctx.newPage();
  const c = Object.values(cards).find((x) => x.verified)!;
  await page.goto(`http://127.0.0.1:4174/#/proof/card/${c.receiptHash}`);
  await expect(page.getByTestId("card")).toHaveAttribute("data-verified", "true", { timeout: 120_000 });
  await page.goto(`http://127.0.0.1:4174/#/agents/${c.delivered.sellerAgentId}`);
  await expect(page.getByRole("heading").first()).toBeVisible({ timeout: 60_000 });
  await page.goto("http://127.0.0.1:4174/#/proof");
  const statements = page.getByTestId("statements");
  await expect(statements).toBeVisible({ timeout: 90_000 });
  await statements.getByTestId("statement-build").first().click({ timeout: 90_000 });
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), statements.getByTestId("dl-json").first().click({ timeout: 120_000 })]);
  expect(dl.suggestedFilename()).toMatch(/^chainpe-export-0x[0-9a-f]{64}-b\d+\.(json|csv)$/);
  await page.goto("http://127.0.0.1:4174/#/mandate");
  await expect(page.locator("main")).toContainText(/mandate/i);
  await ctx.close();
  writeFileSync(`${ROOT}/.data/testnet/a11y.json`, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
});
