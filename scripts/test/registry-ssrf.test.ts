/** ADR-019 a-M1: the open registry fetches registration files only from PUBLIC addresses. */
import { describe, expect, it } from "vitest";
import { isPrivateAddress } from "../lib/open-registry.js";

describe("open registry SSRF guard", () => {
  it("refuses loopback, private, link-local, CGNAT, unspecified, ULA, multicast and mapped forms", () => {
    for (const a of ["127.0.0.2", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fc00::1", "fd12::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "[::1]", "not-an-ip"]) expect(isPrivateAddress(a), a).toBe(true);
  });
  it("accepts public addresses", () => {
    for (const a of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) expect(isPrivateAddress(a), a).toBe(false);
  });
});
