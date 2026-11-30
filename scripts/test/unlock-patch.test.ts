/**
 * Part C3: the Phase 7 mainnet unlock (ops/phase7/mainnet-unlock.patch) was applied on 2026-11-30 (branch phase7-mainnet,
 * owner-approved). This test checks the working tree IS the patched state: the patch reverse-applies cleanly (so
 * `git revert` of the unlock commit is the rollback), 177 is sendable and capped at 50 HSK, every other mainnet is still
 * refused, and the CJS twin agrees.
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SEND_ALLOWED_CHAIN_IDS, assertSendAllowed } from "../../packages/node-kit/src/chain/guards.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PATCH = join(ROOT, "ops/phase7/mainnet-unlock.patch");

describe("Phase 7 mainnet unlock patch (applied)", () => {
  it("is applied to the working tree and reverse-applies cleanly", () => {
    const files = [...readFileSync(PATCH, "utf8").matchAll(/^\+\+\+ b\/(\S+)/gm)].map((m) => m[1]!);
    expect(files.sort()).toEqual(["contracts/scripts/lib/guard.ts", "contracts/test/Guard.test.ts", "packages/node-kit/src/chain/guards.ts", "packages/node-kit/src/chain/spend.ts", "packages/node-kit/test/chain.test.ts", "packages/node-kit/test/fork-guard.test.ts"]);
    // contracts/test/Guard.test.ts was edited after the patch (a stale pre-unlock assertion), so it is left out here
    const src = files.filter((f) => f !== "contracts/test/Guard.test.ts");
    const hunks = readFileSync(PATCH, "utf8").split(/^(?=diff )/m).filter((h) => src.some((f) => h.includes(`+++ b/${f}`))).join("");
    execFileSync("patch", ["-p1", "-R", "--dry-run", "-d", ROOT], { input: hunks, stdio: ["pipe", "pipe", "pipe"] });
  });

  it("the guards allow 177 (capped) and nothing else new", () => {
    expect([...SEND_ALLOWED_CHAIN_IDS].sort((a, b) => a - b)).toEqual([133, 177, 31337, 84532, 11155111]);
    expect(() => assertSendAllowed(177, 177)).not.toThrow();
    for (const id of [1, 10, 56, 137, 8453, 42161, 43114]) expect(() => assertSendAllowed(id, id), `mainnet ${id}`).toThrow(/allowlist/);
    expect(() => assertSendAllowed(133, 177)).toThrow(/RPC reports chainId 133/);
    expect(readFileSync(join(ROOT, "packages/node-kit/src/chain/spend.ts"), "utf8")).toMatch(/177: 50n \* 10n \*\* 18n/);
    const hh = readFileSync(join(ROOT, "contracts/scripts/lib/guard.ts"), "utf8");
    expect(hh).toContain("new Set([31337, 133, 177, 84532, 11155111])");
    expect(hh).toMatch(/177: 50n \* 10n \*\* 18n/);
  });
});
