#!/usr/bin/env node
/**
 * Example seller backend: sanctions screening (P0-8). Screens EVM addresses against the US Treasury OFAC SDN list
 * (digital-currency ETH addresses; public domain). ADR-007 D4:
 *  - the committed snapshot (sdn-eth-snapshot.json: dated, the full CSV's SHA-256 + Last-Modified) is ALWAYS loaded at
 *    start, so screening never runs without a list;
 *  - SDN_SOURCE=live (deployed seller): refreshes from treasury.gov at start and once a day; keeps the last good list.
 * Every answer names the list date and hash. A "clear" result means "not on this list version" — never more.
 *
 * Run: node server.mjs [port]   (default 9021)    POST /screen {"addresses": ["0x…"]}
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fetchSdn } from "../lib/sources.mjs";

const SNAPSHOT = JSON.parse(readFileSync(new URL("sdn-eth-snapshot.json", import.meta.url), "utf8"));
const STALE_DAYS = 7;

let list = { ...SNAPSHOT, source: "snapshot" };
const indexOf = (entries) => {
  const m = new Map();
  for (const e of entries) m.set(e.address, [...(m.get(e.address) ?? []), e]);
  return m;
};
let index = indexOf(list.eth);

async function refresh(log = () => undefined) {
  try {
    const fresh = await fetchSdn();
    if (fresh.eth.length < 10) throw new Error(`suspiciously small list (${fresh.eth.length})`);
    list = { ...fresh, source: "live" };
    index = indexOf(list.eth);
    log(`OFAC SDN refreshed: ${list.eth.length} ETH addresses, ${list.lastModified}`);
  } catch (e) {
    log(`OFAC refresh failed (${String(e?.message ?? e).slice(0, 80)}); keeping ${list.source} list from ${list.lastModified}`);
  }
}

export function screen(addresses) {
  const modified = Date.parse(list.lastModified ?? list.capturedAt);
  const ageDays = Number.isFinite(modified) ? (Date.now() - modified) / 86_400_000 : Infinity; // unknown date ⇒ stale
  const results = addresses.map((raw) => {
    const a = String(raw).trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(a)) return { address: raw, valid: false, resultKo: "잘못된 주소 형식" };
    const hits = index.get(a);
    const hit = hits?.[0];
    return hit
      ? { address: a, valid: true, match: true, entity: hit.name, program: hit.program, sdnEntNum: hit.entNum, tags: [...new Set(hits.map((h) => h.tag))], entities: hits.map((h) => ({ name: h.name, sdnEntNum: h.entNum, program: h.program })), resultKo: `제재 대상 일치: ${[...new Set(hits.map((h) => h.name))].join(", ")} (프로그램 ${hit.program || "-"})` }
      : { address: a, valid: true, match: false, resultKo: "이 목록 버전에서는 일치 항목 없음" };
  });
  const hits = results.filter((r) => r.match).length;
  return {
    results,
    summaryKo: `OFAC SDN 제재 목록 검사: ${results.length}개 주소 중 ${hits}개 일치. 목록 기준일 ${list.lastModified}${ageDays > STALE_DAYS ? ` (경고: ${Math.floor(ageDays)}일 경과한 목록)` : ""}. 법률 자문이 아닙니다.`,
    list: { source: list.source, lastModified: list.lastModified, fullCsvSha256: list.fullCsvSha256, evmAddresses: index.size, coveredTags: [...new Set(list.eth.map((e) => e.tag ?? "ETH"))], stale: ageDays > STALE_DAYS, origin: list.source === "live" ? "https://www.treasury.gov/ofac/downloads/sdn.csv (live)" : SNAPSHOT.source },
  };
}

export async function startBackend(port = 9021, host = "127.0.0.1", env = process.env, log = () => undefined) {
  if (env.SDN_SOURCE === "live") {
    await refresh(log);
    setInterval(() => void refresh(log), 86_400_000).unref();
  }
  const server = createServer(async (req, res) => {
    if (req.method === "POST" && req.url?.split("?")[0] === "/screen") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      } catch {
        res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "bad_json" }));
        return;
      }
      const addrs = Array.isArray(body.addresses) ? body.addresses : body.address ? [body.address] : [];
      if (!addrs.length || addrs.length > 50) {
        res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "addresses: 1–50 EVM addresses" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(screen(addrs)));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "not_found" }));
  });
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] ?? process.env.PORT ?? 9021);
  await startBackend(port, "127.0.0.1", process.env, console.log);
  console.log(`sanctions-screen backend on http://127.0.0.1:${port}/screen (list: ${list.source}, ${list.lastModified})`);
}
