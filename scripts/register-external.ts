/**
 * `npm run register:external -- <mode>` — the open registry for outside sellers (P1-2; ADR-020 D4; HSK testnet 133 only).
 *   --request <file.json> [--self-test]     verify a seller's signed RegisterRequest → mint + unset wallet → print the bind
 *                                           request (the seller signs it with `chainpe register --open --bind <file>`)
 *   --bind <file.json>                      submit the seller's AgentWalletSet signature (within 5 minutes)
 *   --serve [--port 8896] [--self-test]     HTTP: POST /v1/registry/request, POST /v1/registry/bind, GET /v1/registry/list
 *                                           — `npx chainpe register --open --registry <url>` completes both steps in seconds
 *   --list                                  the log (.data/<profile>/external-registrations.jsonl)
 * Caps: one per agentWallet per network · 10 / 24 h · 1.5 M gas per tx · kill switch REGISTRY_PAUSED=yes or
 * .data/<profile>/registry.PAUSED. Never sends value. Phase 7: re-run against the mainnet registrar (sellers re-sign).
 */
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import type { Hex } from "viem";
import { HttpError, readJson, sendJson } from "@chainpe/node-kit";
import { RegistryInputError } from "@chainpe/seller";
import { currentRegistrations, OpenRegistry, readRegistrations, registrationsFile } from "./lib/open-registry.js";

const argv = process.argv.slice(2);
const opt = (n: string) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : undefined);
const selfTest = argv.includes("--self-test");

async function main(): Promise<void> {
  if (argv.includes("--list")) {
    const rows = currentRegistrations(readRegistrations());
    console.log(`${registrationsFile()} — ${rows.length} registration(s)`);
    for (const r of rows) console.log(`  #${r.agentId ?? "?"} ${r.status.padEnd(8)} ${r.agentWallet} ${r.selfTest ? "[self-test outside seller]" : "[outside seller (identity not vetted)]"} ${r.name ?? ""}`);
    return;
  }
  const reg = new OpenRegistry();
  if (opt("request")) {
    const raw = JSON.parse(readFileSync(opt("request")!, "utf8")) as unknown;
    const r = await reg.request(raw, { selfTest });
    const out = opt("request")!.replace(/\.json$/, "") + `.bind-${r.agentId}.json`;
    writeFileSync(out, JSON.stringify(r.bind, null, 2) + "\n");
    console.log(`minted agentId ${r.agentId} (tx ${r.registerTx}); agentWallet unset (tx ${r.unsetTx}) → UNBOUND until the seller signs the bind:\n  ${out}\n  seller: npx chainpe register --open --bind ${out.split("/").pop()}   (sign within ${Number(r.bind.deadline) - Math.floor(Date.now() / 1000)} s)\n  then:   npm run register:external -- --bind <signed-bind.json>`);
    return;
  }
  if (opt("bind")) {
    const b = JSON.parse(readFileSync(opt("bind")!, "utf8")) as { agentId: string; deadline: string; signature: Hex };
    const tx = await reg.bind(b);
    console.log(`bound agentId ${b.agentId} (setAgentWallet tx ${tx})`);
    return;
  }
  if (argv.includes("--serve")) {
    const port = Number(opt("port") ?? 8896);
    const server = createServer((req, res) => {
      (async () => {
        const u = new URL(req.url ?? "/", "http://x");
        if (req.method === "GET" && u.pathname === "/health") return sendJson(res, 200, { status: "ok", paused: reg.paused() });
        if (req.method === "GET" && u.pathname === "/v1/registry/list") return sendJson(res, 200, { registrations: currentRegistrations(readRegistrations()) });
        if (req.method === "POST" && u.pathname === "/v1/registry/request") {
          const body = await readJson<unknown>(req, 16 * 1024);
          try {
            const r = await reg.request(body, { selfTest });
            return sendJson(res, 200, { agentId: r.agentId, registerTx: r.registerTx, unsetTx: r.unsetTx, bind: r.bind });
          } catch (e) {
            // ADR-019 a-minor: refusals are not logged per request (an attacker could fill the log); the caller gets the reason
            if (e instanceof RegistryInputError) return sendJson(res, 400, { error: "refused", detail: e.message });
            throw e;
          }
        }
        if (req.method === "POST" && u.pathname === "/v1/registry/bind") {
          const b = await readJson<{ agentId: string; deadline: string; signature: Hex }>(req, 4096);
          try {
            return sendJson(res, 200, { agentId: b.agentId, bindTx: await reg.bind(b) });
          } catch (e) {
            if (e instanceof RegistryInputError) return sendJson(res, 400, { error: "refused", detail: e.message });
            throw e;
          }
        }
        throw new HttpError(404, "not_found");
      })().catch((e: unknown) => {
        if (e instanceof HttpError) return sendJson(res, e.status, { error: e.code });
        console.error(`registry error: ${(e as Error).message.slice(0, 200)}`);
        sendJson(res, 500, { error: "internal" });
      });
    });
    server.listen(port, "127.0.0.1", () => console.log(`open registry listening http://127.0.0.1:${port} (registrar ${reg.registrar}, IdentityRegistry ${reg.identity}, chain ${reg.chainId}${selfTest ? ", SELF-TEST mode" : ""})`));
    const stop = () => server.close(() => process.exit(0));
    process.on("SIGTERM", stop);
    process.on("SIGINT", stop);
    return;
  }
  console.error("usage: npm run register:external -- --request <file> [--self-test] | --bind <file> | --serve [--port 8896] [--self-test] | --list");
  process.exit(2);
}

main().catch((e) => {
  console.error(`register:external failed: ${(e as Error).message}`);
  process.exit(1);
});
