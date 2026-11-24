/**
 * `npm run ledger:alarm` — the node rogue-signer alarm service (ops / VPS). Runs the same `AlarmWatcher` as /proof,
 * appends every new finding to .data/<profile>/alarms.jsonl and serves a long-poll for ops:
 *   GET /alarms?since=<id>&timeoutMs=25000   → { events: [...] } (returns as soon as there is something newer)
 *   GET /health
 * /proof NEVER depends on it (ADR-011 D3): the browser detects violations itself from public RPCs.
 * Read-only on every chain. Listens on 127.0.0.1 by default (LEDGER_ALARM_HOST / LEDGER_ALARM_PORT).
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { AlarmWatcher, type AlarmEvent } from "@chainpe/ledger";
import { paths, profileName } from "./lib/stack.js";
import { buildLedgerNetwork } from "./lib/ledger-net.js";

const net = buildLedgerNetwork();
const file = join(paths().shared, "alarms.jsonl");
mkdirSync(paths().shared, { recursive: true });
const waiters = new Set<() => void>();
const w = new AlarmWatcher({
  // D3 (ADR-023): 5 s on mainnet (the rogue demo still turns red within seconds), 2 s elsewhere
  net, intervalMs: Number(process.env.LEDGER_ALARM_INTERVAL_MS ?? (net.name === "mainnet" ? 5000 : 2000)),
  onEvent: (e: AlarmEvent) => {
    appendFileSync(file, JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) + "\n");
    console.log(`${e.at} ${e.finding.kind} ${e.finding.message}`);
    for (const f of waiters) f();
  },
  onError: (chainId, e) => console.warn(`alarm: chain ${chainId}: ${e.message.split("\n")[0]}`),
});
w.start();

const host = process.env.LEDGER_ALARM_HOST ?? "127.0.0.1";
const port = Number(process.env.LEDGER_ALARM_PORT ?? (profileName() === "rehearsal" ? 8960 : 8860));
createServer((req, res) => {
  const u = new URL(req.url ?? "/", "http://x");
  const send = (s: number, b: unknown) => {
    res.writeHead(s, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(b, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
  };
  if (u.pathname === "/health") return send(200, { status: "ok", network: net.name, lastTickAt: w.lastTickAt, heads: w.lastHeads });
  if (u.pathname !== "/alarms" || req.method !== "GET") return send(404, { error: "not_found" });
  const since = Number(u.searchParams.get("since") ?? 0);
  const newer = () => w.events.filter((e) => e.id > since);
  if (newer().length) return send(200, { events: newer() });
  const t = setTimeout(done, Math.min(Number(u.searchParams.get("timeoutMs") ?? 25_000), 60_000));
  function done() {
    clearTimeout(t);
    waiters.delete(done);
    send(200, { events: newer() });
  }
  waiters.add(done);
  req.on("close", () => waiters.delete(done));
}).listen(port, host, () => console.log(`ledger:alarm (${profileName()}) watching ${net.paymentChains.map((c) => c.name).join(", ")} + HSK ${net.hsk.chainId} · http://${host}:${port}/alarms`));
