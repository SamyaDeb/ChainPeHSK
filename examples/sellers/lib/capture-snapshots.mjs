#!/usr/bin/env node
/** Re-captures the committed snapshots (ADR-007 D4): node examples/sellers/lib/capture-snapshots.mjs */
import { writeFileSync } from "node:fs";
import { fetchMarket, fetchSdn } from "./sources.mjs";

const here = new URL("..", import.meta.url);
const m = await fetchMarket();
writeFileSync(new URL("kr-market-data/snapshot.json", here), JSON.stringify(m, null, 2) + "\n");
console.log(`market snapshot: ${m.upbit.length} Upbit + ${m.bithumb.length} Bithumb tickers, USD/KRW ${m.usdKrw.rate} (${m.usdKrw.date})`);
const s = await fetchSdn();
writeFileSync(new URL("sanctions-screen/sdn-eth-snapshot.json", here), JSON.stringify(s, null, 2) + "\n");
console.log(`OFAC snapshot: ${s.eth.length} EVM entries (${new Set(s.eth.map((e) => e.address)).size} addresses; ETH/USDT/USDC/ETC tags), Last-Modified ${s.lastModified}, sha256 ${s.fullCsvSha256}`);
