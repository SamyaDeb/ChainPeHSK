/**
 * Writes the Phase 5 evidence page from the CURRENT ledger snapshot generation (cards, exports, disputes): testnet →
 * docs/evidence/phase5.md; rehearsal → .data/rehearsal/phase5-evidence.md. Labels come from the Cards themselves
 * (HSP mock / direct HSK rail (not HSP) / local rehearsal). Read-only on chain (one read: the dispute tx's receipt).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AccountabilityCard, LatestPointer, LedgerNetwork } from "@chainpe/ledger";
import { ROOT, rehearsal } from "./lib/profile.js";
import { paths } from "./lib/stack.js";

const network = rehearsal() ? "rehearsal" : "testnet";
const dir = join(process.env.LEDGER_OUT_DIR || join(ROOT, "apps/web/public/data"), network);
const latest = JSON.parse(readFileSync(join(dir, "latest.json"), "utf8")) as LatestPointer;
const net = JSON.parse(readFileSync(join(dir, "network.json"), "utf8")) as LedgerNetwork;
const kind = <T>(k: keyof LatestPointer["files"]): T | undefined => (latest.files[k] ? (JSON.parse(readFileSync(join(dir, latest.files[k]!.file), "utf8")) as { data: T }).data : undefined);
const cards = kind<Record<string, AccountabilityCard>>("cards") ?? {};
const disputes = kind<{ receiptHash: string; reasonHash: string; reasonJson: string; disputeTx: string }[]>("disputes") ?? [];
const rep = kind<Record<string, { raw?: number; backed?: number; disputes?: number; score?: number | null }>>("reputation") ?? {};
const tx = (h?: string) => (h ? (net.hsk.explorer ? `[${h.slice(0, 12)}…](${net.hsk.explorer}/tx/${h})` : `\`${h}\` (local)`) : "—");
const disputed = Object.values(cards).filter((c) => c.delivered.disputed);
const example = disputed.find((c) => c.verified) ?? disputed[0] ?? Object.values(cards)[0];
const lines: string[] = [];
lines.push(`# Phase 5 evidence — Accountability Card, audit export, disputes (${net.label})`, "");
lines.push(`Generated from ledger snapshot generation \`${latest.generationId}\` (HSK block ${latest.headBlocks[String(net.hsk.chainId)]}, ${latest.generatedAt}). Mode: **HSP ${latest.mode}** — every HSP-rail row below is labelled "HSP mock" and is not an HSP payment.${network === "rehearsal" ? " **Local rehearsal** (test chains on this machine)." : ""}`, "");
lines.push("## Disputes (on chain)", "", "| Receipt | Dispute tx | Reason (hash-checked) | Card label |", "|---|---|---|---|");
for (const c of disputed) {
  const d = disputes.find((x) => x.receiptHash.toLowerCase() === c.receiptHash.toLowerCase());
  const code = d ? (JSON.parse(d.reasonJson) as { code?: string }).code ?? "?" : "not published";
  lines.push(`| \`${c.receiptHash.slice(0, 18)}…\` | ${tx(c.delivered.disputeTx)} | ${code} | ${c.label} |`);
}
lines.push("", "## Reputation after disputes (payment-backed, not Sybil-proof)", "", "| Agent | Raw | Backed | Disputes | Score |", "|---|---|---|---|---|");
for (const [id, r] of Object.entries(rep)) if (r && typeof r === "object" && "raw" in r) lines.push(`| #${id} | ${r.raw} | ${r.backed} | ${r.disputes} | ${r.score ?? "—"} |`);
lines.push("", "## Audit exports (this generation; byte-identical to the in-browser download)", "", "| Mandate | Rows | CSV | JSON |", "|---|---|---|---|");
for (const [m, e] of Object.entries(latest.exports ?? {})) lines.push(`| \`${m.slice(0, 18)}…\` | ${e.rows} | \`apps/web/public/data/${network}/${e.csv.file}\` (sha256 \`${e.csv.sha256.slice(0, 16)}…\`) | \`${e.json.file}\` (sha256 \`${e.json.sha256.slice(0, 16)}…\`) |`);
lines.push("", "Re-verify every row: `npm run verify-export -- --latest" + (network === "testnet" ? "" : " --network rehearsal") + "`.", "");
if (example) {
  lines.push(`## Example Accountability Card (${example.label}${example.verified ? ", 5 steps verified by the cron" : ""})`, "", "```json", JSON.stringify(example, null, 2), "```", "");
}
const spendFile = paths().spendFile;
if (existsSync(spendFile)) lines.push(`Spend ledger: \`${spendFile.replace(ROOT, "")}\` (session caps: ≤ 25 test-USDC, ≤ 1 per payment, ≤ 5 testnet HSK).`, "");
const out = rehearsal() ? join(ROOT, ".data/rehearsal/phase5-evidence.md") : join(ROOT, "docs/evidence/phase5.md");
writeFileSync(out, lines.join("\n"));
console.log(`phase5 evidence → ${out} (${disputed.length} disputed, ${Object.keys(latest.exports ?? {}).length} exports, ${Object.keys(cards).length} cards)`);
