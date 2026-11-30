/**
 * G7: the ledger snapshots committed under apps/web/public/data/<network>/ (testnet now, mainnet from Dec 1) are what a
 * fresh clone's /proof starts from. Every file the pointer names must exist and pass the browser's own acceptance check
 * (hash + generation), the payment rows must match the counters, and no file may carry an "apiToken" field.
 */
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { acceptSnapshotFile, type LatestPointer } from "@chainpe/ledger";
import { findSecrets } from "../../../scripts/lib/secret-scan.js";

const dataRoot = fileURLToPath(new URL("../public/data", import.meta.url));
const nets = ["testnet", "mainnet"].filter((n) => existsSync(join(dataRoot, n, "latest.json")));

describe("committed ledger snapshots", () => {
  it("testnet is committed", () => {
    expect(nets).toContain("testnet");
  });
  for (const n of nets) {
    it(`${n}: every pointed-to file exists and is accepted; rows match the counters; no apiToken`, () => {
      const dir = join(dataRoot, n);
      expect(existsSync(join(dir, "network.json"))).toBe(true);
      const latest = JSON.parse(readFileSync(join(dir, "latest.json"), "utf8")) as LatestPointer & { exports?: Record<string, Record<string, { file: string; sha256: string }>> };
      expect(latest.network).toBe(n);
      const data: Record<string, unknown> = {};
      for (const [kind, f] of Object.entries(latest.files)) {
        const a = acceptSnapshotFile<unknown>(latest, kind as never, readFileSync(join(dir, f!.file), "utf8"));
        expect(a.ok, `${kind}: ${a.ok ? "" : a.reason}`).toBe(true);
        if (a.ok) data[kind] = a.data;
      }
      for (const e of Object.values(latest.exports ?? {}))
        for (const k of ["json", "csv"] as const)
          if (e[k]) expect(createHash("sha256").update(readFileSync(join(dir, e[k].file))).digest("hex")).toBe(e[k].sha256);
      const rows = data.payments as unknown[];
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.length).toBe((data.counters as { rows: number }).rows);
      expect(findSecrets(dir, [])).toEqual([]);
    });
  }
});
