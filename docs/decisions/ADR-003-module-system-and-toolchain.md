# ADR-003 — Module system, TypeScript resolution, contracts toolchain pins, MCP server API

- **Status:** Accepted, 2026-11-24.
- **Protocol:** research only. No advocate debate was run, because the measured facts below rule out the alternatives. That is a deliberate deviation from the full protocol, noted in PROGRESS.md.
- **Docs touched:** PHASE-1 §3 allowed "bundler or nodenext"; this ADR picks NodeNext. ARCHITECTURE §5 is unchanged.

## Decisions
1. **Packages (`packages/*`) are ESM**, compiled with `module`/`moduleResolution: NodeNext`, use `.js` relative specifiers, and are built with `tsc -b` (project references) into `dist/`. Vitest runs tests from source through aliases (`vitest.config.ts`), and e2e scripts run through `tsx` against the built `dist`.
2. **`contracts/` is CommonJS** (Hardhat 2 + ts-node), with `"type":"commonjs"`. It does not import ESM workspace packages. Cross-language digest equality is checked through `contracts/test-vectors/eip712.json`: written and verified by the Hardhat test `Eip712Vectors.test.ts`, then read and checked by `packages/core` vitest.
3. **Hardhat 2.22.19 + toolbox 5.0.0, with peers pinned** to the last versions that accept 2.22.x:

   | Package | Version |
   |---|---|
   | `hardhat-ethers` | 3.0.8 |
   | `hardhat-chai-matchers` | 2.0.8 |
   | `hardhat-network-helpers` | 1.0.12 |
   | `hardhat-verify` | 2.0.13 |
   | `hardhat-ignition` / `-ethers` / `ignition-core` | 0.15.10 |
   | `@typechain/hardhat` | 9.1.0 |
   | `@typechain/ethers-v6` | 0.5.1 |
   | `typechain` | 8.3.2 |
   | `hardhat-gas-reporter` | 1.0.10 |
   | `solidity-coverage` | 0.8.16 |
   | `ethers` | 6.17.0 |

   Without these pins, plain `npm i` fails with ERESOLVE (current plugins need Hardhat ≥ 2.24 / 2.28).
4. **The HSP mock uses the low-level MCP `Server`** (`@modelcontextprotocol/sdk/server/index.js`) with `ListTools` / `CallTool` handlers, so it can advertise the live raw JSON Schemas verbatim. `McpServer.registerTool` only accepts zod schemas and rewrites them. Transport: `StreamableHTTPServerTransport`, stateless, JSON responses.

## Evidence (research agent, measured on tsc 5.9.3 / Node 24 / tsx 4.23.15 / vitest 3.2.7)

**Extensionless imports.** Bundler resolution compiles extensionless relative imports, which then fail under plain `node dist` with ERR_MODULE_NOT_FOUND. NodeNext rejects them at compile time (TS2835). NodeNext output works under node, tsx and vitest alike.

**Hardhat 2 under `"type":"module"`.** Each attempt fails:
- HH19 (config must be `.cjs`);
- `ESM_TYPESCRIPT_PROJECT_CREATION` "not supported yet";
- `.ts` tests are loaded by Node type-stripping rather than ts-node, named `ethers` import fails, typechain imports fail with ERR_MODULE_NOT_FOUND / ERR_UNSUPPORTED_DIR_IMPORT.

CommonJS works fully.

**MCP SDK `registerTool`.** It throws "inputSchema must be a Zod schema or raw shape" when given raw JSON Schema (`server/mcp.js:923`). The low-level `Server` returns schemas byte-for-byte.

**`require(esm)` caveat.** On by default only from Node 20.19 / 22.12. This is another reason not to `require` ESM from Hardhat.

## Consequences
- Every relative import in `packages/*` must end in `.js`.
- Contract ↔ core digest checks depend on the vectors file. Regenerate it with `UPDATE_VECTORS=1` after an intentional EIP-712 type change; the Hardhat test fails if the file is stale.
- Moving to Hardhat 3 (native ESM, viem) is possible later, but it is not worth the risk before the Nov 30 freeze.

## How to reverse
- Switching packages to Bundler resolution is a tsconfig change. Switching contracts to Hardhat 3 is a separate migration.
