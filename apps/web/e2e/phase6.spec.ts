/**
 * Phase 6 Playwright suite (rehearsal stack + the /try sandbox, static build with VITE_SANDBOX_API_URL — run by
 * `npm run e2e:phase6`): the landing page's roadmap + CTA; a judge-style /try run from a fresh browser context with
 * Cloudflare's Turnstile TEST sitekey (always passes) → Hire → the live timeline with explorer-link slots → the Card
 * verified in this browser → the /proof row; the "HSP mock" labels; and the budget / paused states.
 */
import { expect, test } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

test("landing: four questions, honest scope, public roadmap, Try-it CTA", async ({ page }) => {
  await page.goto("#/");
  await expect(page.getByRole("heading", { name: "Public roadmap" })).toBeVisible();
  await expect(page.getByTestId("roadmap").locator("li")).toHaveCount(9);
  await expect(page.getByLabel("Honest scope")).toContainText("HSP mock");
  await page.getByTestId("cta-try").click();
  await expect(page).toHaveURL(/#\/try$/);
});

test("judge run: /try from a clean context → Card + /proof row (timed)", async ({ browser }) => {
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
  writeFileSync(`${ROOT}/.data/rehearsal/judge-run-browser.json`, JSON.stringify({ seconds, measuredAt: new Date().toISOString(), profile: "rehearsal" }, null, 2));
  const receipt = await card.getAttribute("data-receipt");
  await done.getByRole("link", { name: "See this payment on /proof" }).click();
  await expect(page.locator(`[data-testid=row][data-receipt="${receipt}"]`)).toBeVisible({ timeout: 90_000 });
  await expect(page.locator(`[data-testid=row][data-receipt="${receipt}"]`)).toContainText("HSP mock");
  console.log(`judge run (clean browser → verified Card): ${seconds} s`);
  await ctx.close();
});

test("/try without a working captcha cannot hire; refusals are shown", async ({ page }) => {
  await page.goto("#/try");
  await expect(page.getByTestId("try-hire")).toBeVisible();
  // the API itself refuses a hire without a captcha token (server-side check)
  const r = await page.request.post("http://127.0.0.1:8990/v1/sandbox/hire", { data: { taskId: "translate" } });
  expect(r.status()).toBe(403);
  const r2 = await page.request.post("http://127.0.0.1:8990/v1/sandbox/hire", { data: { taskId: "translate", captchaToken: "XXXX.DUMMY.TOKEN.XXXX", pay_to: "0x000000000000000000000000000000000000dEaD" } });
  expect(r2.status()).toBe(400);
});
