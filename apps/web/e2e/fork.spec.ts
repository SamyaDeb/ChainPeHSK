/**
 * The mainnet-fork rehearsal's browser check (run ONLY by `npm run fork:mainnet -- --services`, pinned as the "fork"
 * stage, ADR-025): the static build of the 177-fork data with /try → the real sandbox. A judge-style run from a clean
 * browser must end on a Card verified IN THE BROWSER against the fork's chain (through the counting proxy :8645), and
 * on its /proof row.
 */
import { test } from "@playwright/test";
import { judgeRun } from "./lib/judge-run";

test("mainnet fork: judge run from a clean context → Card verified in the browser + /proof row", async ({ browser }) => {
  await judgeRun(browser, "mainnet-fork");
});
