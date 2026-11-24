/**
 * Public, key-less data sources for the P0-8 example sellers (ADR-007 D4). No API keys, no sign-ups.
 *  - KR market data: Upbit public ticker (KRW market), Bithumb public ticker, ECB USD/KRW via Frankfurter (daily).
 *  - Sanctions: the US Treasury OFAC SDN list (public domain, 17 USC §105), digital-currency ETH addresses.
 * Every fetch has a timeout; callers fall back to the committed, dated, SHA-256-hashed snapshot and label it.
 */
import { createHash } from "node:crypto";

const UA = { "user-agent": "chainpe-example-seller/1.0" }; // generic client name (no personal / project contact data)
const sha256 = (b) => createHash("sha256").update(b).digest("hex");

async function getJson(url, ms = 5000) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms), redirect: "follow" });
  if (!r.ok) throw new Error(`${new URL(url).host}: HTTP ${r.status}`);
  return r.json();
}

export const MARKETS = ["KRW-BTC", "KRW-ETH", "KRW-USDT", "KRW-XRP", "KRW-SOL"];

/** Live market data: Upbit + Bithumb tickers and the ECB USD/KRW reference rate. */
export async function fetchMarket() {
  const [upbit, bithumb, fx] = await Promise.all([
    getJson(`https://api.upbit.com/v1/ticker?markets=${MARKETS.join(",")}`),
    getJson(`https://api.bithumb.com/v1/ticker?markets=${MARKETS.join(",")}`).catch(() => []),
    getJson("https://api.frankfurter.dev/v1/latest?base=USD&symbols=KRW"),
  ]);
  const pick = (t) => ({ market: t.market, tradePriceKrw: t.trade_price, changeRate: t.signed_change_rate ?? t.change_rate, accTradePrice24hKrw: t.acc_trade_price_24h, tradeTimestamp: t.trade_timestamp });
  return {
    capturedAt: new Date().toISOString(),
    sources: {
      upbit: "https://api.upbit.com/v1/ticker (public, no key)",
      bithumb: "https://api.bithumb.com/v1/ticker (public, no key)",
      usdKrw: "ECB reference rate via https://api.frankfurter.dev (daily)",
    },
    upbit: upbit.map(pick),
    bithumb: Array.isArray(bithumb) ? bithumb.map(pick) : [],
    usdKrw: { rate: fx.rates.KRW, date: fx.date },
  };
}

export const OFAC_SDN_CSV = "https://www.treasury.gov/ofac/downloads/sdn.csv";

/**
 * Parses the SDN CSV into one entry per (EVM address, entity, tag): every "Digital Currency Address - <TAG> 0x…" with a
 * 40-hex address (ETH, USDT, USDC, ETC, … — ADR-009 B9: not only ETH). An address can belong to several entities.
 */
export function parseSdnEth(csvText) {
  const out = [];
  for (const line of csvText.split(/\r?\n/)) {
    if (!/Digital Currency Address - \S+ 0x[0-9a-fA-F]{40}/.test(line)) continue;
    const cols = line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)?.map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"').trim()) ?? [];
    const [entNum, name, , program] = cols;
    for (const m of line.matchAll(/Digital Currency Address - (\S+) (0x[0-9a-fA-F]{40})/g)) {
      out.push({ address: m[2].toLowerCase(), tag: m[1], entNum: Number(entNum), name, program: program === "-0-" ? "" : String(program ?? "").split("] [").join(", ") });
    }
  }
  return out;
}

/** Live OFAC SDN list (≈ 5.8 MB). Returns the ETH subset + the full file's SHA-256 and Last-Modified. */
export async function fetchSdn() {
  const r = await fetch(OFAC_SDN_CSV, { headers: UA, signal: AbortSignal.timeout(60_000), redirect: "follow" });
  if (!r.ok) throw new Error(`OFAC: HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  return {
    capturedAt: new Date().toISOString(),
    source: `${OFAC_SDN_CSV} (US Treasury OFAC, public domain)`,
    lastModified: r.headers.get("last-modified"),
    fullCsvSha256: sha256(buf),
    fullCsvBytes: buf.length,
    eth: parseSdnEth(buf.toString("utf8")),
  };
}

export { sha256 };
