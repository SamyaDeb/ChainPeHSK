import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const src = (p: string) => fileURLToPath(new URL(`./packages/${p}/src/index.ts`, import.meta.url));

// Tests import workspace packages from source (no build needed); `npm run build` checks the dist path.
export default defineConfig({
  resolve: {
    alias: {
      // subpath entries first (aliases match by prefix)
      "@chainpe/ledger/node": fileURLToPath(new URL("./packages/ledger/src/node.ts", import.meta.url)),
      "@chainpe/core": src("core"),
      "@chainpe/hsp": src("hsp"),
      "@chainpe/hsp-mock": src("hsp-mock"),
      "@chainpe/node-kit": src("node-kit"),
      "@chainpe/mpc": src("mpc"),
      "@chainpe/cosigner": src("cosigner"),
      "@chainpe/guardian": src("guardian"),
      "@chainpe/seller": src("seller"),
      "@chainpe/buyer": src("buyer"),
      "@chainpe/sandbox": src("sandbox"),
      "@chainpe/mcp": src("mcp"),
      "@chainpe/ledger": src("ledger"),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.ts", "scripts/test/**/*.test.ts", "apps/web/test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
