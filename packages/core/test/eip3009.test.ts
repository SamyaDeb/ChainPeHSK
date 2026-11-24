import { describe, it, expect } from "vitest";
import { hashTypedData, recoverTypedDataAddress } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import {
  decodeTransferWithAuthorization, normalizeChainId, buildTransferWithAuthorization, TypedDataDecodeError, randomBytes32,
} from "../src/index.js";

// Shape of a live HSP prepare_payment.eip712 (hsk-meter live fixture, 2026-11-01): chainId hex string, values strings,
// EIP712Domain included in types.
const live = () => ({
  domain: { chainId: "0x14a34", name: "USDC", verifyingContract: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", version: "2" },
  primaryType: "TransferWithAuthorization",
  types: {
    EIP712Domain: [
      { name: "name", type: "string" }, { name: "version", type: "string" },
      { name: "chainId", type: "uint256" }, { name: "verifyingContract", type: "address" },
    ],
    TransferWithAuthorization: [
      { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
    ],
  },
  message: {
    from: "0x97ec0000000000000000000000000000000086bA".toLowerCase(),
    nonce: "0x" + "dc".repeat(32),
    to: "0x5823000000000000000000000000000000006 4A6".replace(" ", ""),
    validAfter: "0",
    validBefore: "1793535406",
    value: "10002",
  },
});

describe("normalizeChainId", () => {
  it("accepts hex string, decimal string, number, bigint", () => {
    expect(normalizeChainId("0x14a34")).toBe(84532);
    expect(normalizeChainId("84532")).toBe(84532);
    expect(normalizeChainId(84532)).toBe(84532);
    expect(normalizeChainId(84532n)).toBe(84532);
  });
  it("rejects garbage", () => {
    for (const v of ["0x", "abc", -1, 0, 1.5, null, undefined, "0x-1"]) expect(() => normalizeChainId(v)).toThrow(TypedDataDecodeError);
  });
});

describe("decodeTransferWithAuthorization", () => {
  it("decodes the live HSP shape (hex chainId) and computes the digest itself", () => {
    const d = decodeTransferWithAuthorization(live());
    expect(d.domain.chainId).toBe(84532);
    expect(d.value).toBe(10002n);
    expect(d.validBefore).toBe(1793535406n);
    const expected = hashTypedData({
      domain: { ...d.domain },
      types: { TransferWithAuthorization: live().types.TransferWithAuthorization },
      primaryType: "TransferWithAuthorization",
      message: { from: d.from, to: d.to, value: d.value, validAfter: d.validAfter, validBefore: d.validBefore, nonce: d.nonce },
    });
    expect(d.digest).toBe(expected);
  });
  it("digest == viem hashTypedData over the raw live object (declared EIP712Domain, hex chainId)", () => {
    const raw = live() as any;
    const viemDigest = hashTypedData({ ...raw, domain: { ...raw.domain, chainId: BigInt(raw.domain.chainId) } });
    expect(decodeTransferWithAuthorization(raw).digest).toBe(viemDigest);
  });
  it("hex and numeric chainId give the same digest", () => {
    const a = live();
    const b = { ...live(), domain: { ...live().domain, chainId: 84532 } };
    expect(decodeTransferWithAuthorization(a).digest).toBe(decodeTransferWithAuthorization(b).digest);
  });
  it("a wallet signature over the decoded data recovers to the signer", async () => {
    const acct = privateKeyToAccount(generatePrivateKey());
    const td = buildTransferWithAuthorization({
      token: { address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", name: "USDC", version: "2", chainId: 84532 },
      from: acct.address, to: "0x0000000000000000000000000000000000000077", value: 10003n, validBefore: 1793535406n, nonce: randomBytes32(),
    });
    const sig = await acct.signTypedData(td);
    const d = decodeTransferWithAuthorization({ ...td, domain: { ...td.domain, chainId: "0x14a34" } });
    expect(await recoverTypedDataAddress({ ...td, signature: sig })).toBe(acct.address);
    expect(d.digest).toBe(hashTypedData(td));
  });
  it("rejects wrong primaryType, altered struct types, bad fields", () => {
    expect(() => decodeTransferWithAuthorization({ ...live(), primaryType: "PermitTransferFrom" })).toThrow(/primaryType/);
    const t = live();
    t.types.TransferWithAuthorization[2] = { name: "value", type: "uint128" };
    expect(() => decodeTransferWithAuthorization(t)).toThrow(/EIP-3009/);
    const m = live();
    m.message.nonce = "0x1234";
    expect(() => decodeTransferWithAuthorization(m)).toThrow(/nonce/);
    const v = live();
    v.message.value = "-5";
    expect(() => decodeTransferWithAuthorization(v)).toThrow(/value/);
    const dc = live();
    dc.domain.verifyingContract = "0x123";
    expect(() => decodeTransferWithAuthorization(dc)).toThrow(/verifyingContract/);
    expect(() => decodeTransferWithAuthorization(null)).toThrow();
    // > uint256 must be a decode error, never an exception from inside the hashing code
    for (const big of [(1n << 256n).toString(), "0x1" + "0".repeat(64), "9".repeat(79)]) {
      const o = live();
      o.message.validAfter = big;
      expect(() => decodeTransferWithAuthorization(o)).toThrow(TypedDataDecodeError);
    }
    // review fix: anything that would make our digest differ from what a wallet signs is rejected
    const noVersion = live() as any;
    noVersion.types.EIP712Domain = noVersion.types.EIP712Domain.filter((f: any) => f.name !== "version");
    expect(() => decodeTransferWithAuthorization(noVersion)).toThrow(/EIP712Domain/);
    const salted = live() as any;
    salted.domain.salt = "0x" + "11".repeat(32);
    expect(() => decodeTransferWithAuthorization(salted)).toThrow(/domain must have exactly/);
    const extraType = live() as any;
    extraType.types.Other = [{ name: "x", type: "uint256" }];
    expect(() => decodeTransferWithAuthorization(extraType)).toThrow(/extra types/);
    const noDomainType = live() as any;
    delete noDomainType.types.EIP712Domain;
    expect(decodeTransferWithAuthorization(noDomainType).digest).toBe(decodeTransferWithAuthorization(live()).digest);
    const max = live();
    max.message.validBefore = ((1n << 256n) - 1n).toString();
    expect(decodeTransferWithAuthorization(max).validBefore).toBe((1n << 256n) - 1n);
  });
});
