/**
 * ADR-018 contract freeze: the current contract sources and compiled bytecode equal contracts/FROZEN.json. FAILS on any
 * changed source file, new dependency, compiler setting, creation or runtime bytecode (npm test compiles the contracts
 * first). The on-chain comparison with HSK testnet 133 is `npm run freeze:check -- --onchain` (network, not in CI).
 */
import { describe, expect, it } from "vitest";
import { freezeDiff, readFrozen, zeroRanges, FROZEN_CONTRACTS, type Frozen } from "../lib/freeze.js";

describe("contract freeze (FROZEN.json)", () => {
  const f = readFrozen()!;
  it("FROZEN.json exists, lists every deployable contract and its testnet deployments matched at freeze time", () => {
    expect(f).toBeTruthy();
    expect(Object.keys(f.contracts).sort()).toEqual([...FROZEN_CONTRACTS].sort());
    expect(f.testnet?.deployments.length).toBeGreaterThanOrEqual(7);
    expect(f.testnet?.deployments.every((d) => d.matches)).toBe(true);
  });

  it("the current sources + artifacts are exactly the frozen ones", () => {
    expect(freezeDiff(f)).toEqual([]);
  });

  it("detects a changed source, compiler setting, creation or runtime bytecode (tampered FROZEN copies)", () => {
    const fq = FROZEN_CONTRACTS[0];
    const clone = () => JSON.parse(JSON.stringify(f)) as Frozen;
    const a = clone();
    const s0 = Object.keys(a.contracts[fq]!.sources)[0]!;
    a.contracts[fq]!.sources[s0] = "0".repeat(64);
    expect(freezeDiff(a).join("\n")).toMatch(/changed on disk/);
    const b = clone();
    b.compiler.evmVersion = "paris";
    expect(freezeDiff(b).join("\n")).toMatch(/compiler settings differ/);
    const c = clone();
    c.contracts[fq]!.creationKeccak = `0x${"1".repeat(64)}`;
    c.contracts[fq]!.runtimeKeccakZeroed = `0x${"2".repeat(64)}`;
    expect(freezeDiff(c).join("\n")).toMatch(/creation bytecode differs[\s\S]*runtime bytecode differs/);
    const d = clone();
    delete d.contracts[fq];
    expect(freezeDiff(d).join("\n")).toMatch(/not in FROZEN.json/);
  });

  it("zeroRanges zeroes exactly the immutable byte ranges", () => {
    expect(zeroRanges("0xaabbccddeeff", [[1, 2], [5, 1]])).toBe("0xaa0000dd ee00".replace(" ", ""));
  });
});
