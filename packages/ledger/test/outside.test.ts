/** P1-2: the outside-seller counter rule (ADR-020 D4). */
import { describe, expect, it } from "vitest";
import { outsideSellerCounts } from "../src/outside.js";

const W = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;

describe("outsideSellerCounts", () => {
  it("counts only bound, non-self-test registrations whose wallet is not one of our roles", () => {
    const rows = [
      { agentId: "10", agentWallet: W(1), status: "unbound" as const }, { agentId: "10", agentWallet: W(1), status: "bound" as const }, // real outside seller
      { agentId: "11", agentWallet: W(2), status: "unbound" as const, selfTest: true }, { agentId: "11", agentWallet: W(2), status: "bound" as const }, // self-test (label carried over)
      { agentId: "12", agentWallet: W(3), status: "unbound" as const }, // never bound → not counted
      { agentId: "13", agentWallet: W(4), status: "unbound" as const }, { agentId: "13", agentWallet: W(4).toUpperCase().replace("0X", "0x"), status: "bound" as const }, // one of OUR role wallets
      { agentWallet: W(5), status: "refused" as const },
      { agentId: "14", agentWallet: W(1), status: "bound" as const }, // same outside wallet twice → one seller
    ];
    expect(outsideSellerCounts(rows, [W(4)])).toEqual({ outside: 1, selfTest: 1, unbound: 1, ours: 1, outsideWallets: [W(1)] });
    expect(outsideSellerCounts([], []).outside).toBe(0);
  });
});
