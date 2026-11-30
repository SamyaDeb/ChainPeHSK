/** ADR-012 B5 / G7: the public-data secret scan shared by web:build and the committed ledger snapshot. */
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectSecretValues, findSecrets, keyedUrl } from "../lib/secret-scan.js";

const KEY = `0x${"ab".repeat(32)}`;
const TOKEN = "tok_0123456789abcdefXYZ";

function fixtureRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "secret-scan-"));
  mkdirSync(join(root, "apps/web"), { recursive: true });
  mkdirSync(join(root, ".data/testnet"), { recursive: true });
  writeFileSync(join(root, ".env"), [
    `GUARDIAN_HSK_WRITER_KEY=${KEY}`,
    "HSK_RPC_URL=https://rpc.example/v1?apikey=keyedkeyedkeyed",
    "PUBLIC_RPC_URL=https://rpc.example/public",
    "SHORT_KEY=short",
    "PAYER_ADDRESS=0x1111111111111111111111111111111111111111",
  ].join("\n"));
  writeFileSync(join(root, ".env.bak-20261130"), "OLD_API_KEY=old-secret-value-123\n");
  writeFileSync(join(root, "apps/web/.env.local"), "VITE_SECRET_THING=web-secret-value-456\n");
  writeFileSync(join(root, ".data/testnet/stack.json"), JSON.stringify({ guardian: { apiToken: TOKEN } }));
  return root;
}

describe("secret scan", () => {
  it("collects secret-named values, keyed URLs, backups, web env files and the stack token — not public values", () => {
    const { raw, forms } = collectSecretValues(fixtureRoot());
    expect(raw).toEqual(expect.arrayContaining([KEY, "https://rpc.example/v1?apikey=keyedkeyedkeyed", "old-secret-value-123", "web-secret-value-456", TOKEN]));
    expect(raw).not.toContain("short");
    expect(raw).not.toContain("https://rpc.example/public");
    expect(raw.some((v) => v.startsWith("0x1111"))).toBe(false);
    expect(forms).toContain(KEY.slice(2));
    expect(forms).toContain(Buffer.from(KEY).toString("base64"));
  });
  it("finds a secret in any form, and an apiToken field, in nested files; a clean tree passes", () => {
    const root = fixtureRoot();
    const { forms } = collectSecretValues(root);
    const out = mkdtempSync(join(tmpdir(), "secret-scan-out-"));
    mkdirSync(join(out, "export"));
    writeFileSync(join(out, "clean.json"), JSON.stringify({ receiptHash: `0x${"cd".repeat(32)}` }));
    expect(findSecrets(out, [...new Set(forms)])).toEqual([]);
    writeFileSync(join(out, "export/leak.csv"), `x,${KEY.slice(2)}`);
    writeFileSync(join(out, "tok.json"), `{"apiToken": "x"}`);
    const hits = findSecrets(out, [...new Set(forms)]);
    expect(hits.some((h) => h.includes("leak.csv") && h.includes("abab…"))).toBe(true);
    expect(hits.some((h) => h.includes("tok.json") && h.includes("apiToken"))).toBe(true);
    expect(hits.join("\n")).not.toContain(KEY.slice(2));
  });
  it("keyedUrl flags credentials and query strings only", () => {
    expect(keyedUrl("https://u:p@rpc.example")).toBe(true);
    expect(keyedUrl("https://rpc.example/?k=1")).toBe(true);
    expect(keyedUrl("https://rpc.example/v1")).toBe(false);
    expect(keyedUrl("not a url")).toBe(false);
  });
});
