/**
 * `npm run landing:refresh -- --network testnet|mainnet` — writes apps/landing/lib/live-data.json (the landing page's
 * numbers and LIVE_RECEIPT) from that network's PUBLISHED snapshot: apps/web/public/data/<net>/latest.json and the
 * counters / payments files it names (sha256-checked), plus network.json. Refuses a stale or inconsistent snapshot.
 * Then `npm run landing:build`. G9 — Dec 1 is one command, not hand edits.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { landingData, type Counters, type NetworkFile, type PaymentRow } from "./lib/landing-data.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const LIVE_DATA_FILE = join(ROOT, "apps/landing/lib/live-data.json");

type Latest = { generationId: string; generatedAt: string; network: string; labels?: string[]; files: Record<string, { file: string; sha256: string }> };

export function readSnapshot(dataDir: string, network: string) {
  const dir = join(dataDir, network);
  const latestPath = join(dir, "latest.json");
  if (!existsSync(latestPath)) throw new Error(`${latestPath} not found — run ledger:cron (and publish) for ${network} first`);
  const latest = JSON.parse(readFileSync(latestPath, "utf8")) as Latest;
  const load = <T>(kind: string): T => {
    const ref = latest.files?.[kind];
    if (!ref) throw new Error(`latest.json names no "${kind}" file`);
    const buf = readFileSync(join(dir, ref.file));
    const sha = createHash("sha256").update(buf).digest("hex");
    if (sha !== ref.sha256) throw new Error(`${ref.file}: sha256 mismatch (latest.json says ${ref.sha256.slice(0, 12)}…)`);
    const doc = JSON.parse(buf.toString("utf8")) as { generationId: string; data: T };
    if (doc.generationId !== latest.generationId) throw new Error(`${ref.file} is from generation ${doc.generationId}, not ${latest.generationId}`);
    return doc.data;
  };
  const net = JSON.parse(readFileSync(join(dir, "network.json"), "utf8")) as NetworkFile;
  return { latest, counters: load<Counters>("counters"), payments: load<PaymentRow[]>("payments"), net };
}

export function refresh(network: string, dataDir = join(ROOT, "apps/web/public/data")) {
  return landingData({ network, ...readSnapshot(dataDir, network) });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const i = process.argv.indexOf("--network");
  const network = i > 0 ? process.argv[i + 1] : undefined;
  if (network !== "testnet" && network !== "mainnet") {
    console.error("usage: npm run landing:refresh -- --network testnet|mainnet");
    process.exit(1);
  }
  try {
    const d = refresh(network);
    writeFileSync(LIVE_DATA_FILE, `${JSON.stringify(d, null, 2)}\n`);
    const c = d.counts;
    console.log(`landing:refresh (${d.networkLabel}, generation ${d.generationId}) → apps/landing/lib/live-data.json`);
    console.log(`  ${c.receipts} receipts (${c.verified} verified) · HSP live ${c.hspLive} (${c.hspLiveChains}) · HSP mock ${c.hspMock} (not counted as HSP) · direct HSK rail ${c.directHsk} (not HSP)`);
    console.log(`  featured receipt: ${d.liveReceipt ? `${d.liveReceipt.short} · ${d.liveReceipt.railLabel} · ${d.liveReceipt.amount} ${d.liveReceipt.unit} on ${d.liveReceipt.chainName}` : "none (no verified live-HSP or direct row) — the card link falls back to /proof"}`);
    console.log("  next: npm run landing:build");
  } catch (e) {
    console.error(`landing:refresh REFUSED — ${(e as Error).message}`);
    process.exit(1);
  }
}
