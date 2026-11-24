#!/usr/bin/env node
/**
 * Example seller backend: KR market data (P0-8). Korean-language market brief from public, key-less sources:
 * Upbit + Bithumb KRW tickers and the ECB USD/KRW reference rate (Frankfurter). ADR-007 D4:
 *  - MARKET_SOURCE=snapshot (default for e2e/CI/recorded demo): the committed, dated, SHA-256-hashed snapshot.json;
 *  - MARKET_SOURCE=live (deployed seller): live fetch (5 s cache), automatic fallback to the snapshot on error / 429.
 * Every response carries source ("live" | "snapshot"), asOf and the snapshot's sha256. Not KRX / Bank of Korea data.
 *
 * Run: node server.mjs [port]   (default 9011)    POST /brief {"markets": ["KRW-BTC","KRW-ETH"]}
 */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fetchMarket, MARKETS, sha256 } from "../lib/sources.mjs";

const SNAP_RAW = readFileSync(new URL("snapshot.json", import.meta.url));
const SNAPSHOT = JSON.parse(SNAP_RAW.toString("utf8"));
export const SNAPSHOT_SHA256 = sha256(SNAP_RAW);

let cache = { at: 0, data: undefined };

async function marketData(env) {
  if ((env.MARKET_SOURCE ?? "snapshot") !== "live") return { data: SNAPSHOT, source: "snapshot" };
  if (cache.data && Date.now() - cache.at < 5000) return { data: cache.data, source: "live" };
  try {
    cache = { at: Date.now(), data: await fetchMarket() };
    return { data: cache.data, source: "live" };
  } catch (e) {
    return { data: SNAPSHOT, source: "snapshot", note: `live fetch failed (${String(e?.message ?? e).slice(0, 60)}); serving the committed snapshot` };
  }
}

const NAMES = { "KRW-BTC": "비트코인", "KRW-ETH": "이더리움", "KRW-USDT": "테더", "KRW-XRP": "리플", "KRW-SOL": "솔라나" };
const won = (n) => `${Math.round(n).toLocaleString("ko-KR")}원`;
const pct = (r) => (typeof r === "number" && Number.isFinite(r) ? `${r >= 0 ? "+" : ""}${(r * 100).toFixed(2)}%` : "변동률 없음");

export function brief(data, markets, source = "snapshot") {
  const wanted = (markets?.length ? markets : MARKETS).filter((m) => MARKETS.includes(m));
  const usdKrw = data.usdKrw.rate;
  const rows = wanted.map((m) => {
    const u = data.upbit.find((t) => t.market === m);
    const b = data.bithumb.find((t) => t.market === m);
    if (!u) return undefined;
    const spreadBps = b ? Math.round(((u.tradePriceKrw - b.tradePriceKrw) / b.tradePriceKrw) * 10_000) : null;
    // kimchi premium vs USDT/KRW parity with the ECB rate (USDT ≈ USD): how far the KRW USDT price is from the ECB rate
    return { market: m, nameKo: NAMES[m], upbitKrw: u.tradePriceKrw, bithumbKrw: b?.tradePriceKrw ?? null, change24h: u.changeRate, upbitVsBithumbBps: spreadBps, usdEquivalent: +(u.tradePriceKrw / usdKrw).toFixed(2) };
  }).filter(Boolean);
  const usdt = data.upbit.find((t) => t.market === "KRW-USDT");
  const kimchiPremium = usdt ? usdt.tradePriceKrw / usdKrw - 1 : null;
  const lines = [
    `■ 한국 가상자산 시장 브리핑 (기준: ${data.capturedAt.slice(0, 16).replace("T", " ")} UTC)`,
    `· 원/달러 환율(ECB 기준, ${data.usdKrw.date}): ${usdKrw.toLocaleString("ko-KR")}원`,
    ...rows.map((r) => `· ${r.nameKo}(${r.market.slice(4)}): 업비트 ${won(r.upbitKrw)} (${pct(r.change24h)})${r.bithumbKrw ? `, 빗썸 ${won(r.bithumbKrw)}` : ""}`),
    ...(kimchiPremium !== null ? [`· 김치 프리미엄(USDT 기준): ${pct(kimchiPremium)}`] : []),
    source === "snapshot" ? `※ 저장된 스냅샷 데이터입니다 (${data.capturedAt.slice(0, 10)} 기준, 실시간 아님).` : "※ 실시간 공개 시세입니다.",
    "※ 투자 조언이 아닙니다. 출처: 업비트·빗썸 공개 시세, ECB 환율 (KRX·한국은행 데이터 아님).",
  ];
  return { rows, kimchiPremium, usdKrw: data.usdKrw, reportKo: lines.join("\n") };
}

export function startBackend(port = 9011, host = "127.0.0.1", env = process.env) {
  const server = createServer(async (req, res) => {
    if (req.method === "POST" && req.url?.split("?")[0] === "/brief") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      } catch {
        res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "bad_json" }));
        return;
      }
      const { data, source, note } = await marketData(env);
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({
        ...brief(data, Array.isArray(body.markets) ? body.markets : undefined, source),
        source, asOf: data.capturedAt, ...(source === "snapshot" ? { snapshotSha256: SNAPSHOT_SHA256 } : {}), ...(note ? { note } : {}),
        sources: data.sources,
      }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "not_found" }));
  });
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] ?? process.env.PORT ?? 9011);
  await startBackend(port);
  console.log(`kr-market-data backend on http://127.0.0.1:${port}/brief (source: ${process.env.MARKET_SOURCE ?? "snapshot"})`);
}
