/** Phase 4 §3.6: the mainnet smoke guard refuses anything but the one SmokeTest creation on 177 within 0.5 HSK. */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { Address, Hex } from "viem";
import { assertDedicatedKey, assertSmokeTx, smokeApproved, smokeSpent, SMOKE_CAP_WEI, SmokeGuardError, type SmokeTx } from "../lib/smoke-guard.js";
import { SEND_ALLOWED_CHAIN_IDS } from "@chainpe/node-kit";

const artifact = JSON.parse(readFileSync(new URL("../../contracts/artifacts/contracts/smoke/SmokeTest.sol/SmokeTest.json", import.meta.url), "utf8")) as { bytecode: Hex };
const gwei = 10n ** 9n;
const ok: SmokeTx = { chainId: 177, data: artifact.bytecode, value: 0n, gas: 250_000n, maxFeePerGas: 1000n * gwei };
const good = { rpcChainId: 177, tx: ok, artifactBytecode: artifact.bytecode, spentWei: 0n };

describe("mainnet smoke guard", () => {
  it("accepts exactly the SmokeTest creation on 177 within the cap", () => {
    expect(() => assertSmokeTx(good)).not.toThrow();
  });
  it("refuses other chains (RPC or tx), including testnet and local", () => {
    for (const id of [133, 31337, 84532, 1]) {
      expect(() => assertSmokeTx({ ...good, rpcChainId: id })).toThrow(SmokeGuardError);
      expect(() => assertSmokeTx({ ...good, tx: { ...ok, chainId: id } })).toThrow(/chainId/);
    }
  });
  it("refuses other bytecode (a real contract, a tweaked artifact, appended constructor args)", () => {
    const mandate = JSON.parse(readFileSync(new URL("../../contracts/artifacts/contracts/MandateRegistry.sol/MandateRegistry.json", import.meta.url), "utf8")) as { bytecode: Hex };
    expect(() => assertSmokeTx({ ...good, tx: { ...ok, data: mandate.bytecode } })).toThrow(/not the SmokeTest/);
    const flipped = (artifact.bytecode.slice(0, -2) + (artifact.bytecode.endsWith("00") ? "01" : "00")) as Hex;
    expect(() => assertSmokeTx({ ...good, tx: { ...ok, data: flipped } })).toThrow(/not the SmokeTest/);
    expect(() => assertSmokeTx({ ...good, tx: { ...ok, data: `${artifact.bytecode}${"00".repeat(32)}` as Hex } })).toThrow(/not the SmokeTest/);
    expect(() => assertSmokeTx({ ...good, artifactBytecode: "0x" })).toThrow(/artifact/);
  });
  it("refuses a call (to set), value, absurd gas and anything over the 0.5 HSK cap (including earlier attempts)", () => {
    expect(() => assertSmokeTx({ ...good, tx: { ...ok, to: "0x0000000000000000000000000000000000000001" as Address } })).toThrow(/contract creation/);
    expect(() => assertSmokeTx({ ...good, tx: { ...ok, value: 1n } })).toThrow(/value/);
    expect(() => assertSmokeTx({ ...good, tx: { ...ok, gas: 5_000_000n } })).toThrow(/gas/);
    // 250k gas × 2001 gwei = 0.50025 HSK > 0.5
    expect(() => assertSmokeTx({ ...good, tx: { ...ok, maxFeePerGas: 2001n * gwei } })).toThrow(/cap/);
    expect(() => assertSmokeTx({ ...good, spentWei: SMOKE_CAP_WEI - 1n })).toThrow(/cap/);
    expect(() => assertSmokeTx({ ...good, capWei: SMOKE_CAP_WEI + 1n })).toThrow(/hard cap/);
  });
  it("approval is an exact line only; the smoke key must be dedicated; spend sums the latest record per tx", () => {
    expect(smokeApproved("x\nMAINNET_SMOKE: APPROVED\n")).toBe(true);
    expect(smokeApproved("Add `MAINNET_SMOKE: APPROVED` (and fund …)")).toBe(false);
    expect(smokeApproved("  MAINNET_SMOKE: APPROVED")).toBe(false);
    expect(smokeApproved(readFileSync(new URL("../../docs/MANUAL-TASKS.md", import.meta.url), "utf8"))).toBe(true); // owner approved 2026-11-30
    expect(() => assertDedicatedKey("0x00000000000000000000000000000000000000aa", ["0x00000000000000000000000000000000000000AA"])).toThrow(/dedicated/);
    expect(smokeSpent([{ id: "a", wei: "100", phase: "hold" }, { id: "a", wei: "40", phase: "actual" }, { id: "b", wei: "9", phase: "hold" }, { id: "b", wei: "0", phase: "void" }])).toBe(40n);
  });
  it("177 is in the general send allowlist since the Phase 7 unlock (2026-11-30)", () => {
    expect(SEND_ALLOWED_CHAIN_IDS.has(177)).toBe(true);
  });
});
