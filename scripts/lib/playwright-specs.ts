/**
 * ADR-016 A1: every Playwright stage runs exactly ONE spec file, pinned here (a bare `playwright test` would pick up
 * every spec under apps/web/e2e and count Phase 4 tests again inside Phase 5). scripts/test/regress.test.ts proves that
 * each spec file is mapped once, that the values are distinct, and that no runner calls Playwright without a pinned spec.
 */
export const PLAYWRIGHT_SPECS = {
  phase4: "e2e/proof.spec.ts",
  phase5: "e2e/phase5.spec.ts",
  phase6: "e2e/phase6.spec.ts",
  /** Part C1: clean browser profile against the testnet static build (run by scripts/clean-browser.ts) */
  clean: "e2e/clean-browser.spec.ts",
  /** Phase 7 A4: the judge run against the mainnet-fork build (run by scripts/fork-mainnet.ts --services, ADR-025) */
  fork: "e2e/fork.spec.ts",
} as const;

export type PlaywrightStage = keyof typeof PLAYWRIGHT_SPECS;

/** The argv for one pinned Playwright stage (cwd apps/web). */
export const playwrightArgs = (stage: PlaywrightStage): string[] => ["playwright", "test", PLAYWRIGHT_SPECS[stage]];
