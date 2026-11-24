/**
 * One-shot keygen ceremony (ADR-001 must-fix: keygen is NOT reachable over the signing channel). The operator runs
 * `chainpe-cosigner keygen`; it opens a separate mTLS WSS listener, accepts exactly one connection from the pinned
 * Guardian certificate, runs DKLs keygen as party 1, writes share B encrypted, and exits. It refuses if a share exists.
 */
import { createServer } from "node:https";
import type { TLSSocket } from "node:tls";
import type { AddressInfo } from "node:net";
import { existsSync } from "node:fs";
import { ensureJournal } from "./server.js";
import { WebSocketServer } from "ws";
import { Channel, keygen2of2, sharePublicKey, addressFromCompressed, saveShare, KDF } from "@chainpe/mpc";
import { createLogger, type Logger } from "@chainpe/node-kit";
import { fingerprintOfRaw, loadTls } from "./tls.js";
import type { CosignerConfig } from "./config.js";

export async function runKeygenCeremony(
  cfg: CosignerConfig,
  opts: { port: number; host?: string; timeoutMs?: number; log?: Logger; onListening?: (url: string) => void },
): Promise<{ address: string }> {
  const log = opts.log ?? createLogger("cosigner-keygen");
  if (existsSync(cfg.sharePath)) throw new Error(`share B already exists at ${cfg.sharePath}; keygen is a one-time ceremony (refused)`);
  const tls = loadTls(cfg.tls);
  const https = createServer({ cert: tls.cert, key: tls.key, ca: tls.ca, requestCert: true, rejectUnauthorized: true, minVersion: "TLSv1.3" });
  let accepted = false;
  const wss = new WebSocketServer({
    server: https,
    verifyClient: (info: { req: { socket: unknown } }, cb: (ok: boolean, code?: number) => void) => {
      const s = info.req.socket as TLSSocket;
      const raw = s.getPeerCertificate?.()?.raw;
      if (accepted || !s.authorized || !raw || fingerprintOfRaw(raw) !== cfg.guardianFingerprint) return cb(false, 403);
      accepted = true;
      cb(true);
    },
  });
  await new Promise<void>((r) => https.listen(opts.port, opts.host ?? cfg.host, r));
  const url = `wss://${opts.host ?? cfg.host}:${(https.address() as AddressInfo).port}`;
  log.info("keygen ceremony waiting for the Guardian", { url });
  opts.onListening?.(url);
  try {
    return await new Promise<{ address: string }>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("keygen ceremony timed out")), opts.timeoutMs ?? 120_000);
      wss.on("connection", (ws) => {
        const ch = new Channel((d) => ws.send(d));
        ws.on("message", (d) => ch.receive(d as Buffer));
        ws.on("close", () => ch.close("socket closed"));
        ch.recv<{ sid?: unknown }>("keygen.start", 30_000)
          .then(async (f) => {
            const sid = typeof f.sid === "string" && /^kg-[A-Za-z0-9-]{1,64}$/.test(f.sid) ? f.sid : undefined;
            if (!sid) throw new Error("bad keygen session id");
            const bytes = await keygen2of2(ch, sid, 1);
            const address = addressFromCompressed(sharePublicKey(bytes));
            const pk = Buffer.from(sharePublicKey(bytes)).toString("hex");
            ensureJournal(cfg.dataDir, address, true); // a fresh ceremony starts a fresh, bound journal
            saveShare(cfg.sharePath, bytes, { party: "cosigner", partyId: 1, address, publicKey: pk, createdAt: new Date().toISOString() }, cfg.passphrase, cfg.weakKdf ? { N: 1 << 10, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } : KDF);
            bytes.fill(0);
            ch.send(`${sid}/done`, { address });
            clearTimeout(t);
            log.info("share B written (encrypted)", { address, file: cfg.sharePath });
            resolve({ address });
          })
          .catch((e) => {
            clearTimeout(t);
            reject(e);
          });
      });
    });
  } finally {
    for (const c of wss.clients) c.close();
    wss.close();
    https.closeAllConnections?.();
    await new Promise((r) => https.close(r));
  }
}
