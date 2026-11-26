/**
 * The judge-style /try run, shared by phase6.spec.ts (rehearsal chains) and fork.spec.ts (the mainnet-fork rehearsal,
 * `npm run fork:mainnet -- --services`): a fresh browser context with Cloudflare's Turnstile TEST sitekey (always passes)
 * → Hire → the live timeline → the Card verified in THIS browser → the /proof row. Writes the measured time to
 * .data/rehearsal/judge-run-browser.json under the given profile name.
 */
import { expect, type Browser } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../..", import.meta.url));

export async function judgeRun(browser: Browser, profile: string): Promise<number> {
  const ctx = await browser.newContext(); // clean profile: no storage, no wallet
  const page = await ctx.newPage();
  const t0 = Date.now();
  await page.goto("http://127.0.0.1:4174/#/try");
  await expect(page.getByText("HSP mock").first()).toBeVisible();
  await expect(page.getByTestId("try-budget")).toContainText("test-USDC");
  await page.getByTestId("try-task-market-brief").check(); // 0.20: the 1.00 sandbox budget covers several runs
  await page.getByTestId("try-input").fill("KRW-BTC, KRW-ETH");
  // Turnstile TEST sitekey 1x00000000000000000000AA passes without interaction; the token is verified server-side
  await expect(page.getByTestId("try-hire")).toBeEnabled({ timeout: 60_000 });
  await page.getByTestId("try-hire").click();
  await expect(page.getByTestId("try-step-reserve")).toHaveAttribute("data-done", "yes", { timeout: 120_000 });
  await expect(page.getByTestId("try-step-anchor")).toHaveAttribute("data-done", "yes", { timeout: 240_000 });
  const done = page.getByTestId("try-done");
  await expect(done).toBeVisible();
  const card = page.getByTestId("card");
  await expect(card).toHaveAttribute("data-verified", "true", { timeout: 90_000 });
  const seconds = Math.round((Date.now() - t0) / 1000);
  writeFileSync(`${ROOT}/.data/rehearsal/judge-run-browser.json`, JSON.stringify({ seconds, measuredAt: new Date().toISOString(), profile }, null, 2));
  const receipt = await card.getAttribute("data-receipt");
  await done.getByRole("link", { name: "See this payment on /proof" }).click();
  await expect(page.locator(`[data-testid=row][data-receipt="${receipt}"]`)).toBeVisible({ timeout: 90_000 });
  await expect(page.locator(`[data-testid=row][data-receipt="${receipt}"]`)).toContainText("HSP mock");
  console.log(`judge run [${profile}] (clean browser → verified Card): ${seconds} s`);
  await ctx.close();
  return seconds;
}
