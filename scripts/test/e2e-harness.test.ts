/** ADR-010 R4: an e2e script exits when its work is done, even with an abandoned request still pending. */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

describe("e2e harness main()", () => {
  it("exits promptly with the script's exit code despite a dangling timer", () => {
    const t = Date.now();
    const r = spawnSync(fileURLToPath(new URL("../../node_modules/.bin/tsx", import.meta.url)), [fileURLToPath(new URL("./fixtures/e2e-dangling.ts", import.meta.url))], { encoding: "utf8", timeout: 55_000 });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("done");
    expect(r.stdout).not.toContain("late");
    expect(Date.now() - t).toBeLessThan(55_000); // the dangling timer is 60 s: exiting before it is what this proves
  }, 60_000);
});
