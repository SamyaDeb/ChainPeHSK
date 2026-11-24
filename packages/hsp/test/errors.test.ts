import { describe, it, expect } from "vitest";
import { parseHspErrorCode, hspErrorFromToolResult, looksBlocked, isKnownHspCode } from "../src/index.js";

describe("parseHspErrorCode (ADR-002 ladder)", () => {
  it("JSON {code,msg} (mock default)", () => {
    expect(parseHspErrorCode('{"code":30043,"msg":"quote validation failed"}')).toEqual({ code: 30043, rawCode: 30043 });
    expect(parseHspErrorCode('{"code":"10003","msg":"x"}')).toEqual({ code: 10003, rawCode: 10003 });
  });
  it("the quoted live plain-text form", () => {
    expect(parseHspErrorCode("gateway status 404: code 10003: payment not found")).toEqual({ code: 10003, rawCode: 10003 });
  });
  it("nested error.code and JSON-RPC error.data.code", () => {
    expect(parseHspErrorCode({ error: { code: 30001 } }).code).toBe(30001);
    expect(parseHspErrorCode({ error: { code: -32602, data: { code: 30043 } } }).code).toBe(30043);
  });
  it("bare 5-digit number only when exactly one appears", () => {
    expect(parseHspErrorCode("quote 30043 failed").code).toBe(30043);
    expect(parseHspErrorCode("30043 then 10003").code).toBeUndefined();
  });
  it("does not pick up amounts, hex or chain ids", () => {
    expect(parseHspErrorCode("value 10003.5 to 0x14a34").code).toBeUndefined();
    expect(parseHspErrorCode("chain 84532 failed").rawCode).toBe(84532);
    expect(parseHspErrorCode("chain 84532 failed").code).toBeUndefined(); // not in the table → never acted on
  });
  it("unknown codes are kept as rawCode only; JSON-RPC -32602 is not a gateway code", () => {
    expect(parseHspErrorCode('{"code":31337,"msg":"new"}')).toEqual({ code: undefined, rawCode: 31337 });
    expect(parseHspErrorCode({ error: { code: -32602 } })).toEqual({ code: undefined, rawCode: undefined });
    expect(isKnownHspCode(30043)).toBe(true);
  });
  it("no keyword heuristics: 'quote expired' text without a code is not 30043", () => {
    expect(parseHspErrorCode("the quote has expired").code).toBeUndefined();
  });
  it("hspErrorFromToolResult extracts msg", () => {
    const e = hspErrorFromToolResult("submit_payment", { content: [{ type: "text", text: '{"code":30043,"msg":"quote validation failed"}' }] });
    expect(e.code).toBe(30043);
    expect(e.isQuoteExpired).toBe(true);
    expect(e.message).toContain("quote validation failed");
    expect(e.tool).toBe("submit_payment");
  });
  it("looksBlocked", () => {
    expect(looksBlocked(403, "")).toBe(true);
    expect(looksBlocked(undefined, "<title>Attention Required! | Cloudflare</title> Sorry, you have been blocked")).toBe(true);
    expect(looksBlocked(500, "oops")).toBe(false);
  });
});

describe("review fixes", () => {
  it("the envelope's JSON code wins over a code mentioned in msg", () => {
    expect(parseHspErrorCode('{"code":10003,"msg":"previous attempt failed with code 30043"}').code).toBe(10003);
  });
});
