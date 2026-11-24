/** ADR-021 F1: the ADR-007 D7 mainnet gate ("the co-signer on a separate host") must see EVERY spelling of this machine. */
import { describe, expect, it } from "vitest";
import { isLoopbackHost, loadGuardianConfig } from "../src/config.js";

describe("ADR-021 F1 — loopback detection for the D7 mainnet co-signer gate", () => {
  it("classifies every spelling of this machine as loopback, real hosts as not", () => {
    const url = (h: string) => new URL(`wss://${h}:8548`).hostname; // the WHATWG-normalised form the config sees
    for (const h of ["127.0.0.1", "127.0.0.2", "127.255.255.254", "localhost", "LOCALHOST", "co.localhost", "localhost.", "0.0.0.0", "[::1]", "[0:0:0:0:0:0:0:1]", "[::ffff:127.0.0.1]", "[::ffff:7f00:2]", "[::]"]) {
      expect(isLoopbackHost(url(h)), h).toBe(true);
    }
    for (const h of ["189.72.154.215", "10.0.0.7", "192.168.1.20", "[2a02:4780:63:daeb::1]", "cosigner.example.org", "128.0.0.1", "[::ffff:10.0.0.1]"]) {
      expect(isLoopbackHost(url(h)), h).toBe(false);
    }
  });

  const base = {
    GUARDIAN_API_TOKEN: "t".repeat(40), HSK_RPC_URL: "http://127.0.0.1:8545", MANDATE_REGISTRY: `0x${"1".repeat(40)}`, RECEIPT_REGISTRY: `0x${"2".repeat(40)}`, IDENTITY_REGISTRY: `0x${"3".repeat(40)}`,
    GUARDIAN_HSK_WRITER_KEY: `0x${"4".repeat(64)}`, GUARDIAN_DB_PATH: ":memory:", SIGNER_BACKEND: "mpc", MPC_SHARE_A_PATH: "/x/guardian/share-a.enc.json", MPC_SHARE_A_PASSPHRASE: "p".repeat(40),
    GUARDIAN_TLS_CERT: "/x/c", GUARDIAN_TLS_KEY: "/x/k", GUARDIAN_TLS_CA: "/x/ca", COSIGNER_CERT_SHA256: "ab".repeat(32),
  };
  it("HSK mainnet 177 refuses a co-signer on ANY loopback spelling; a separate host passes; testnet keeps the local process", () => {
    for (const h of ["127.0.0.1", "127.0.0.2", "0.0.0.0", "[::ffff:127.0.0.1]", "co.localhost"]) {
      expect(() => loadGuardianConfig({ ...base, HSK_CHAIN_ID: "177", COSIGNER_URL: `wss://${h}:8548` }), h).toThrow(/separate host/);
    }
    expect(loadGuardianConfig({ ...base, HSK_CHAIN_ID: "177", COSIGNER_URL: "wss://10.20.30.40:8548" }).COSIGNER_URL).toBe("wss://10.20.30.40:8548");
    expect(loadGuardianConfig({ ...base, HSK_CHAIN_ID: "133", COSIGNER_URL: "wss://127.0.0.1:8848" }).SIGNER_BACKEND).toBe("mpc");
  });
});
