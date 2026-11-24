/**
 * Part C3: the Phase 7 mainnet unlock (ops/phase7/mainnet-unlock.patch) is prepared and reviewed, NOT applied. This test
 * applies it to a TEMP copy of the files it touches and runs the chain-id guard checks against the patched code: 177 is
 * then sendable (and capped at 50 HSK), every other mainnet still refused, the CJS twin agrees — while the working tree
 * stays locked (177 refused). If any target file changes, the patch stops applying and this test fails: regenerate it.
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SEND_ALLOWED_CHAIN_IDS } from "../../packages/node-kit/src/chain/guards.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PATCH = join(ROOT, "ops/phase7/mainnet-unlock.patch");

describe("Phase 7 mainnet unlock patch (prepared, not applied)", () => {
  it("is NOT applied to the working tree", () => {
    expect(SEND_ALLOWED_CHAIN_IDS.has(177)).toBe(false);
    expect(readFileSync(join(ROOT, "contracts/scripts/lib/guard.ts"), "utf8")).toContain("new Set([31337, 133, 84532, 11155111])");
  });

  it("applies cleanly to a temp copy, and the patched guards allow 177 (capped) and nothing else new", async () => {
    const files = [...readFileSync(PATCH, "utf8").matchAll(/^\+\+\+ b\/(\S+)/gm)].map((m) => m[1]!);
    expect(files.sort()).toEqual(["contracts/scripts/lib/guard.ts", "contracts/test/Guard.test.ts", "packages/node-kit/src/chain/guards.ts", "packages/node-kit/src/chain/spend.ts", "packages/node-kit/test/chain.test.ts", "packages/node-kit/test/fork-guard.test.ts"]);
    const tmp = mkdtempSync(join(tmpdir(), "unlock-"));
    for (const f of files) {
      mkdirSync(dirname(join(tmp, f)), { recursive: true });
      copyFileSync(join(ROOT, f), join(tmp, f));
    }
    execFileSync("patch", ["-p1", "-d", tmp, "-i", PATCH], { stdio: "pipe" });
    const g = (await import(join(tmp, "packages/node-kit/src/chain/guards.ts"))) as typeof import("../../packages/node-kit/src/chain/guards.js");
    expect([...g.SEND_ALLOWED_CHAIN_IDS].sort((a, b) => a - b)).toEqual([133, 177, 31337, 84532, 11155111]);
    expect(() => g.assertSendAllowed(177, 177)).not.toThrow();
    for (const id of [1, 10, 56, 137, 8453, 42161, 43114]) expect(() => g.assertSendAllowed(id, id), `mainnet ${id}`).toThrow(/allowlist/);
    expect(() => g.assertSendAllowed(133, 177)).toThrow(/RPC reports chainId 133/);
    const spend = readFileSync(join(tmp, "packages/node-kit/src/chain/spend.ts"), "utf8");
    expect(spend).toMatch(/177: 50n \* 10n \*\* 18n/);
    const hh = readFileSync(join(tmp, "contracts/scripts/lib/guard.ts"), "utf8");
    expect(hh).toContain("new Set([31337, 133, 177, 84532, 11155111])");
    expect(hh).toMatch(/177: 50n \* 10n \*\* 18n/);
    // the working tree is untouched by the test
    expect(SEND_ALLOWED_CHAIN_IDS.has(177)).toBe(false);
  });
});
