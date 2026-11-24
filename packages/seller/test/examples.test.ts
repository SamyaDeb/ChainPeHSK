/** The three P0-8 example seller backends (ADR-007 D4): deterministic snapshot mode, honest labels, Korean output. */
import { afterAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import type { Server } from "node:http";
// @ts-ignore — plain .mjs example backends without types
import * as market from "../../../examples/sellers/kr-market-data/server.mjs";
// @ts-ignore — plain .mjs example backends without types
import * as sanctions from "../../../examples/sellers/sanctions-screen/server.mjs";
// @ts-ignore — plain .mjs example backends without types
import * as translate from "../../../examples/sellers/translate-en-kr/server.mjs";
// @ts-ignore — plain .mjs example backends without types
import { parseSdnEth } from "../../../examples/sellers/lib/sources.mjs";

const servers: Server[] = [];
afterAll(() => servers.forEach((s) => s.close()));
const post = async (port: number, path: string, body: unknown) => (await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>;

describe("example sellers (P0-8)", () => {
  it("KR market data: snapshot by default, labelled with asOf + sha256, Korean report, never KRX/BOK", async () => {
    servers.push(await market.startBackend(19411, "127.0.0.1", {}));
    const r = await post(19411, "/brief", { markets: ["KRW-BTC", "KRW-ETH"] });
    expect(r.source).toBe("snapshot");
    const raw = readFileSync(new URL("../../../examples/sellers/kr-market-data/snapshot.json", import.meta.url));
    expect(r.snapshotSha256).toBe(createHash("sha256").update(raw).digest("hex"));
    expect(String(r.reportKo)).toMatch(/비트코인/);
    expect(String(r.reportKo)).toMatch(/KRX·한국은행 데이터 아님/);
    expect((r.rows as unknown[]).length).toBe(2);
  });

  it("sanctions: a known SDN ETH address matches, a random one does not; the list version is in every answer", async () => {
    servers.push(await sanctions.startBackend(19412, "127.0.0.1", {}));
    const r = await post(19412, "/screen", { addresses: ["0x098B716B8Aaf21512996dC57EB0615e2383E2f96", "0x0000000000000000000000000000000000000001", "nope"] });
    const res = r.results as { match?: boolean; valid: boolean; entity?: string }[];
    expect(res[0]!.match).toBe(true);
    expect(res[0]!.entity).toBe("LAZARUS GROUP");
    expect(res[1]!.match).toBe(false);
    expect(res[2]!.valid).toBe(false);
    expect((r.list as { fullCsvSha256: string }).fullCsvSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(String(r.summaryKo)).toMatch(/OFAC SDN/);
    expect(parseSdnEth('1,"X CORP",-0- ,"CYBER2] [DPRK3",-0- ,"Digital Currency Address - ETH 0x' + "ab".repeat(20) + '"')).toEqual([{ address: "0x" + "ab".repeat(20), tag: "ETH", entNum: 1, name: "X CORP", program: "CYBER2, DPRK3" }]);
  });

  it("translation: glossary without a key (labelled), honest 'not in glossary' for unknown text", async () => {
    servers.push(await translate.startBackend(19413, "127.0.0.1", {}));
    const a = await post(19413, "/translate", { text: "Thank you." });
    expect(a).toMatchObject({ translation: "감사합니다", engine: "glossary (no LLM)", inGlossary: true });
    const b = await post(19413, "/translate", { text: "Quantum entanglement is fun" });
    expect(b.inGlossary).toBe(false);
    expect(String(b.translation)).toMatch(/용어집에 없는 문장/);
  });
});
