/** Phase 3 tooling: the live-HSP gate line parser and the never-overwrite env-file writer. */
import { describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAllowlist } from "../preflight.js";
import { addMissing, parseEnvFile } from "../lib/envfile.js";

describe("live-HSP gate line", () => {
  it("only an exact line opens it (indented / quoted / placeholder text never does)", () => {
    expect(parseAllowlist("x\nALLOWLIST: CONFIRMED 189.72.154.215, 223.185.33.100; merchant_name=ChainPe\n")).toEqual({ ips: ["189.72.154.215", "223.185.33.100"], merchantName: "ChainPe" });
    expect(parseAllowlist("    `ALLOWLIST: CONFIRMED 1.2.3.4; merchant_name=ChainPe`")).toBeUndefined();
    expect(parseAllowlist("ALLOWLIST: CONFIRMED ; merchant_name=ChainPe")).toBeUndefined();
    expect(parseAllowlist("allowlist: confirmed 1.2.3.4; merchant_name=x")).toBeUndefined();
    // opened 2026-11-25 (HSP confirmed; IPv4 only, HSP_IP_FAMILY=4 — ADR-024). A change to the line must be deliberate.
    expect(parseAllowlist(readFileSync(new URL("../../docs/MANUAL-TASKS.md", import.meta.url), "utf8"))).toEqual({ ips: ["189.72.154.215", "223.185.33.100"], merchantName: "ChainPe" });
  });
});

describe("env files", () => {
  it("fills empty placeholders and appends missing keys, never overwrites a value, backs up first", () => {
    const d = mkdtempSync(join(tmpdir(), "envfile-"));
    const f = join(d, ".env");
    writeFileSync(f, "# keep\nDEPLOYER_PRIVATE_KEY=0xmine # comment\nAGENT_KEY=\nOTHER=1\n");
    const written = addMissing(f, { DEPLOYER_PRIVATE_KEY: "0xnew", AGENT_KEY: "0xagent", PRINCIPAL_KEY: "0xp" }, "test");
    expect(written.sort()).toEqual(["AGENT_KEY", "PRINCIPAL_KEY"]);
    const e = parseEnvFile(f);
    expect(e).toMatchObject({ DEPLOYER_PRIVATE_KEY: "0xmine", AGENT_KEY: "0xagent", PRINCIPAL_KEY: "0xp", OTHER: "1" });
    expect(readdirSync(d).some((x) => x.startsWith(".env.bak-"))).toBe(true);
    expect(addMissing(f, { DEPLOYER_PRIVATE_KEY: "0xnew" }, "test")).toEqual([]);
  });
});

describe("ADR-010 B18: dual-stack egress gate", () => {
  const line = ["189.72.154.215", "2a02:4780:63:daeb::1"];
  it("unpinned: every reachable family must be on the line", async () => {
    const { decideGate } = await import("../preflight.js");
    // ADR-010 review #3: one family probed is not enough unpinned (the other may still carry traffic)
    expect(decideGate(line, { v4: "189.72.154.215" }).ipMatch).toBe(false);
    expect(decideGate(line, { v4: "189.72.154.215" }).reason).toContain("HSP_IP_FAMILY=4");
    expect(decideGate(line, { v4: "189.72.154.215", v6: "2A02:4780:63:DAEB::1" }).ipMatch).toBe(true);
    const off = decideGate(line, { v4: "189.72.154.215", v6: "2001:db8::9" });
    expect(off.ipMatch).toBe(false); // the process could leave over v6 → HSP would see an unlisted IP
    expect(off.reason).toContain("v6 2001:db8::9");
    expect(decideGate(line, {}).ipMatch).toBe(false);
    expect(decideGate(["223.185.33.100"], { v6: "2a02:4780:63:daeb::1" }).ipMatch).toBe(false);
  });
  it("pinned: only that family counts, and it must exist", async () => {
    const { decideGate } = await import("../preflight.js");
    expect(decideGate(["189.72.154.215"], { v4: "189.72.154.215", v6: "2001:db8::9" }, 4).ipMatch).toBe(true);
    expect(decideGate(["189.72.154.215"], { v4: "189.72.154.215", v6: "2001:db8::9" }, 6).ipMatch).toBe(false);
    expect(decideGate(line, { v4: "189.72.154.215" }, 6).reason).toContain("no IPv6 egress");
  });
});
