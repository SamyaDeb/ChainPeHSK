/**
 * Phase 6 Playwright suite (rehearsal stack + the /try sandbox, static build with VITE_SANDBOX_API_URL — run by
 * `npm run e2e:phase6`): the landing page's roadmap + CTA; a judge-style /try run from a fresh browser context with
 * Cloudflare's Turnstile TEST sitekey (always passes) → Hire → the live timeline with explorer-link slots → the Card
 * verified in this browser → the /proof row; the "HSP mock" labels; and the budget / paused states.
 */
import { expect, test } from "@playwright/test";
import { judgeRun } from "./lib/judge-run";

test("landing: four questions, honest scope, public roadmap, Try-it CTA", async ({ page }) => {
  await page.goto("#/");
  await expect(page.getByRole("heading", { name: "Public roadmap" })).toBeVisible();
  await expect(page.getByTestId("roadmap").locator("li")).toHaveCount(9);
  await expect(page.getByLabel("Honest scope")).toContainText("HSP mock");
  await page.getByTestId("cta-try").click();
  await expect(page).toHaveURL(/#\/try$/);
});

test("judge run: /try from a clean context → Card + /proof row (timed)", async ({ browser }) => {
  await judgeRun(browser, "rehearsal");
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
