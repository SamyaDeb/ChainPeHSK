import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
// @ts-expect-error — plain .mjs generator
import { render } from "../../../scripts/gen-abis.mjs";

describe("generated ABIs", () => {
  it("packages/core/src/abi.ts is up to date with contracts/artifacts (run `npm run abis`)", () => {
    const current = readFileSync(fileURLToPath(new URL("../src/abi.ts", import.meta.url)), "utf8");
    expect(current).toBe(render());
  });
});
