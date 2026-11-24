import { defineConfig } from "@playwright/test";

// Runs against the STATIC build (VITE_NETWORK=rehearsal) served by `vite preview`, with the rehearsal chains running
// (`npm run e2e:phase4` orchestrates: stack → attacks → ledger:cron → web build → this suite). No MetaMask extension:
// the mandate test injects an EIP-1193 provider backed by a Hardhat-funded rehearsal key.
export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://127.0.0.1:4174/", trace: "retain-on-failure", viewport: { width: 1440, height: 1000 } },
  webServer: { command: "npx vite preview --host 127.0.0.1 --port 4174 --strictPort", url: "http://127.0.0.1:4174/", reuseExistingServer: false, timeout: 60_000 },
});
