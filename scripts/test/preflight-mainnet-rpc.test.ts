/** ADR-028 (G11): on HSK mainnet neither the Guardian nor the co-signer may read 177 from public RPCs only (ADR-025 O7). */
import { describe, expect, it } from "vitest";
import { checkMainnetRpcs, publicHskRpc } from "../preflight.js";

const OFFICIAL = "https://mainnet.hsk.xyz";
const DRPC = "https://hashkey.drpc.org"; // the profile's default Guardian fallback (shared free tier)
const KEYED = "https://hsk-mainnet.example-provider.io/v1/SECRETKEY123";
const KEYED_2 = "https://rpc.other-provider.example/hashkey?apikey=SECRET456";
const base = { guardianSource: "g", cosignerSource: "c" };

describe("publicHskRpc", () => {
  it("classifies the official RPC, the bare drpc default, and keyed URLs", () => {
    expect(publicHskRpc(OFFICIAL)).toBe("official");
    expect(publicHskRpc("https://MAINNET.hsk.xyz/")).toBe("official");
    expect(publicHskRpc(DRPC)).toBe("public");
    expect(publicHskRpc(`${DRPC}/`)).toBe("public");
    expect(publicHskRpc(`${DRPC}/abcKEY`)).toBeUndefined(); // a key in the path = keyed
    expect(publicHskRpc(KEYED)).toBeUndefined();
    expect(publicHskRpc("not a url")).toBe("invalid");
  });
});

describe("checkMainnetRpcs (ADR-028)", () => {
  it("keyed primaries on both sides → GO (official as the co-signer's _2, drpc as the Guardian's fallback)", () => {
    const r = checkMainnetRpcs({ ...base, network: "mainnet", guardian: [KEYED, DRPC], cosigner: [KEYED_2, OFFICIAL] });
    expect(r.applicable).toBe(true);
    expect(r.ok).toBe(true);
    expect(r.sides.map((x) => x.ok)).toEqual([true, true]);
    expect(r.sides[1]!.reason).not.toContain("note");
    // hosts only: a key in the path or query is never reported
    expect(JSON.stringify(r)).not.toMatch(/SECRET/);
  });

  it("only the official RPC for the Guardian → NO-GO for the guardian side", () => {
    const r = checkMainnetRpcs({ ...base, network: "mainnet", guardian: [OFFICIAL], cosigner: [KEYED, OFFICIAL] });
    expect(r.ok).toBe(false);
    const g = r.sides.find((x) => x.side === "guardian")!;
    expect(g.ok).toBe(false);
    expect(g.reason).toContain("only public 177 RPCs");
    expect(g.reason).toContain("HSK_MAINNET_RPC_URL");
    expect(r.sides.find((x) => x.side === "cosigner")!.ok).toBe(true);
  });

  it("the profile default (official + public drpc, no keyed RPC) → NO-GO for the guardian", () => {
    const r = checkMainnetRpcs({ ...base, network: "mainnet", guardian: [OFFICIAL, DRPC], cosigner: [KEYED, OFFICIAL] });
    expect(r.ok).toBe(false);
    expect(r.sides[0]!.reason).toContain("only public");
  });

  it("a keyed RPC only as the Guardian's SECOND entry is still NO-GO (the primary takes the load)", () => {
    const r = checkMainnetRpcs({ ...base, network: "mainnet", guardian: [OFFICIAL, KEYED], cosigner: [KEYED, OFFICIAL] });
    expect(r.sides[0]!.ok).toBe(false);
    expect(r.sides[0]!.reason).toContain("the primary 177 RPC is public");
  });

  it("only the official RPC for the co-signer → NO-GO for the co-signer side", () => {
    const r = checkMainnetRpcs({ ...base, network: "mainnet", guardian: [KEYED, DRPC], cosigner: [OFFICIAL, ""] });
    expect(r.ok).toBe(false);
    const c = r.sides.find((x) => x.side === "cosigner")!;
    expect(c.ok).toBe(false);
    expect(c.reason).toContain("COSIGNER_HSK_RPC_URL");
    expect(r.sides.find((x) => x.side === "guardian")!.ok).toBe(true);
  });

  it("an empty co-signer list → NO-GO; a keyed co-signer without the official _2 → GO with a note", () => {
    expect(checkMainnetRpcs({ ...base, network: "mainnet", guardian: [KEYED], cosigner: [] }).sides[1]!.ok).toBe(false);
    const r = checkMainnetRpcs({ ...base, network: "mainnet", guardian: [KEYED], cosigner: [KEYED_2] });
    expect(r.ok).toBe(true);
    expect(r.sides[1]!.reason).toContain(`COSIGNER_HSK_RPC_URL_2=${OFFICIAL}`);
  });

  it("no co-signer in use (CHAINPE_SIGNER=local) → the co-signer side is n/a", () => {
    const r = checkMainnetRpcs({ ...base, network: "mainnet", guardian: [KEYED, DRPC] });
    expect(r.ok).toBe(true);
    expect(r.sides[1]!.applicable).toBe(false);
  });

  it("testnet / rehearsal → not applicable (always ok), even with only public RPCs", () => {
    for (const network of ["testnet", "rehearsal"] as const) {
      const r = checkMainnetRpcs({ ...base, network, guardian: [OFFICIAL], cosigner: [OFFICIAL] });
      expect(r.applicable).toBe(false);
      expect(r.ok).toBe(true);
      expect(r.sides.every((x) => !x.applicable && x.ok)).toBe(true);
    }
  });
});
