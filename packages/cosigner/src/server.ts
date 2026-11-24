/**
 * Co-signer service.
 *  - Signing channel: WSS with mutual TLS (ADR-005 D3/D4). The client certificate must chain to our CA AND match the
 *    pinned Guardian fingerprint. Only "sign.req" exists on this channel — keygen is a separate one-shot CLI.
 *  - Public, read-only HTTP: GET /health, GET /v1/refusals (no secrets in records).
 * Session protocol (DATA-FORMATS §11):
 *   G→C {tag:"sign.req", reqId, kind:"transfer"|"cancel", typedData, claimedDigest, reservationKeyHint, reserveTxHash}
 *   C→G {tag:"<reqId>/res", ok:true, sessionId, digest} | {ok:false, refusal} | {ok:false, error}
 *   then DKLs rounds tagged "<sessionId>/S1..S4". The co-signer fsyncs (kind, from, nonce) before releasing S4.
 */
import { createServer as createHttpServer, type Server as HttpServer } from "node:http";
import { createServer as createHttpsServer, type Server as HttpsServer } from "node:https";
import type { TLSSocket } from "node:tls";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { WebSocketServer, type WebSocket } from "ws";
import { getAddress, type Address } from "viem";
import { Channel, sign2of2, ShareHolder, KDF, type Frame } from "@chainpe/mpc";
import { createLogger, sendJson, writeFileDurable, type Logger } from "@chainpe/node-kit";
import { checkRules, type ReservationReader, type RequestKind } from "./rules.js";
import { approvalRecord, ApprovalLog, CosignedLedger, RefusalLog, RULESET_VERSION, SignedSet } from "./stores.js";
import { fingerprintOfRaw, loadTls } from "./tls.js";
import type { CosignerConfig } from "./config.js";

export interface RunningCosigner {
  address: Address;
  wssUrl: string;
  publicUrl: string;
  refusals: RefusalLog;
  approvals: ApprovalLog;
  signed: SignedSet;
  close(): Promise<void>;
}

async function isDevChain(url: string): Promise<boolean> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "web3_clientVersion", params: [] }), signal: AbortSignal.timeout(3000) });
    return /hardhat|anvil|ganache/i.test(String(((await r.json()) as { result?: string }).result ?? ""));
  } catch {
    return false;
  }
}

/**
 * ADR-007 D1: the replay set (rule 8) and the co-signed ledger (rule 10) ARE the S1 control. A share without its journal
 * (lost data dir, a restore of the share without the journal) must never serve: it would forget earlier signatures.
 * The journal marker is created by the keygen ceremony; `COSIGNER_ALLOW_FRESH_JOURNAL=yes` (dev/e2e on fresh chains only)
 * lets a fresh data dir start.
 */
/** Journal marker format: v2 = created together with signed.jsonl + cosigned.jsonl (ADR-009 A11 / ADR-010 R2). */
export const JOURNAL_VERSION = 2;

export function ensureJournal(dataDir: string, address: string, allowFresh: boolean, log?: Logger, upgrade = false): void {
  const marker = join(dataDir, "journal.json");
  if (existsSync(marker)) {
    const m = JSON.parse(readFileSync(marker, "utf8")) as { address?: string; v?: number };
    if (!m.address || m.address.toLowerCase() !== address.toLowerCase()) throw new Error(`${marker} belongs to ${m.address}, not this share (${address}) — refusing to start`);
    const missing = ["signed.jsonl", "cosigned.jsonl"].filter((f) => !existsSync(join(dataDir, f)));
    // ADR-010 review #6: legacy builds created BOTH files on the first co-sign — exactly one missing means a lossy restore
    if (missing.length === 2 && m.v === undefined && upgrade) {
      // ADR-010 R2: a LEGACY (unversioned, pre-ADR-009) marker — those builds created the files lazily on the first
      // co-sign, so a legacy journal without them may simply never have signed. Only the operator can attest that
      // (e.g. the payer has no AuthorizationUsed on any chain): COSIGNER_JOURNAL_UPGRADE=yes, once.
      for (const f of missing) writeFileDurable(join(dataDir, f), "");
      writeFileDurable(marker, JSON.stringify({ ...m, v: JOURNAL_VERSION, upgradedAt: new Date().toISOString(), upgraded: "COSIGNER_JOURNAL_UPGRADE" }));
      log?.warn("legacy co-signer journal upgraded (operator attested: never co-signed)", { dataDir, created: missing });
      return;
    }
    for (const f of missing) throw new Error(`journal incomplete: ${f} missing in ${dataDir} — restore the whole journal from backup (ADR-009 A13)${m.v === undefined ? "; a legacy (pre-ADR-009) journal whose share never co-signed can be upgraded once with COSIGNER_JOURNAL_UPGRADE=yes (ADR-010 R2)" : ""}`);
    return;
  }
  if (!allowFresh) throw new Error(`journal missing in ${dataDir} while share B exists — refusing to start (restore signed.jsonl + cosigned.jsonl + journal.json from backup; ADR-007 D1)`);
  // the journal files exist from the start, so a later restore missing one of them is detectable (ADR-009 A13)
  for (const f of ["signed.jsonl", "cosigned.jsonl"]) if (!existsSync(join(dataDir, f))) writeFileDurable(join(dataDir, f), "");
  writeFileDurable(marker, JSON.stringify({ address, v: JOURNAL_VERSION, createdAt: new Date().toISOString(), fresh: "COSIGNER_ALLOW_FRESH_JOURNAL" }));
  log?.warn("fresh co-signer journal created (COSIGNER_ALLOW_FRESH_JOURNAL=yes — dev/e2e only)", { dataDir });
}

const FAST_KDF = { N: 1 << 10, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function startCosigner(cfg: CosignerConfig, deps: { reader: ReservationReader; log?: Logger }): Promise<RunningCosigner> {
  const log = deps.log ?? createLogger("cosigner");
  const tls = loadTls(cfg.tls);
  const holder = new ShareHolder(cfg.sharePath, () => cfg.passphrase, cfg.shareIdleMs, cfg.weakKdf ? FAST_KDF : KDF);
  if (holder.meta.party !== "cosigner" || holder.meta.partyId !== 1) throw new Error(`${cfg.sharePath} is not a co-signer (party 1) share`);
  holder.verify(); // passphrase + file integrity checked at boot; plaintext zeroed immediately
  const myAddress = getAddress(holder.meta.address);
  // ADR-009 A5: COSIGNER_ALLOW_FRESH_JOURNAL only on a real dev chain (a loopback tunnel to 133 must not qualify)
  const fresh = cfg.allowFreshJournal && (await isDevChain(cfg.rpcUrls[0]!));
  if (cfg.allowFreshJournal && !fresh) log.warn("COSIGNER_ALLOW_FRESH_JOURNAL ignored: the HSK RPC is not a dev chain");
  ensureJournal(cfg.dataDir, myAddress, fresh, log, cfg.journalUpgrade === true);
  const signed = new SignedSet(join(cfg.dataDir, "signed.jsonl"));
  const refusals = new RefusalLog(join(cfg.dataDir, "refusals.jsonl"));
  const approvals = new ApprovalLog(join(cfg.dataDir, "approvals.jsonl")); // ADR-014 D1: public, not security state
  const ledger = new CosignedLedger(join(cfg.dataDir, "cosigned.jsonl"));
  const inFlight = new Set<string>();
  let transferLock: Promise<void> = Promise.resolve();
  if (deps.reader.assertChains) await deps.reader.assertChains(); // ADR-009 A8: every RPC is the chain it claims to be
  let activeSessions = 0;

  // ---------------------------------------------------------------- public read-only HTTP
  const pub: HttpServer = createHttpServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    if (req.method !== "GET") return sendJson(res, 405, { error: "method_not_allowed" });
    if (u.pathname === "/health") return sendJson(res, 200, { status: "ok", address: myAddress, signed: signed.size, activeSessions });
    if (u.pathname === "/v1/refusals") {
      const limit = Math.max(1, Math.min(500, Number(u.searchParams.get("limit") ?? 100) || 100));
      return sendJson(res, 200, { cosigner: myAddress, refusals: refusals.list(limit) }, { "access-control-allow-origin": "*" });
    }
    if (u.pathname === "/v1/approvals") {
      const limit = Math.max(1, Math.min(500, Number(u.searchParams.get("limit") ?? 100) || 100));
      return sendJson(res, 200, { cosigner: myAddress, rulesetVersion: RULESET_VERSION, approvals: approvals.list(limit) }, { "access-control-allow-origin": "*" });
    }
    sendJson(res, 404, { error: "not_found" });
  });

  // ---------------------------------------------------------------- mTLS signing channel
  const https: HttpsServer = createHttpsServer({ cert: tls.cert, key: tls.key, ca: tls.ca, requestCert: true, rejectUnauthorized: true, minVersion: "TLSv1.3" });
  https.on("request", (_req, res) => sendJson(res, 404, { error: "websocket_only" }));
  const wss = new WebSocketServer({
    server: https,
    maxPayload: 1024 * 1024,
    verifyClient: (info: { req: { socket: unknown } }, cb: (ok: boolean, code?: number) => void) => {
      const sock = info.req.socket as TLSSocket;
      const peer = sock.getPeerCertificate?.();
      if (!sock.authorized || !peer?.raw) return cb(false, 401);
      const fp = fingerprintOfRaw(peer.raw);
      if (fp !== cfg.guardianFingerprint) {
        log.warn("rejected client certificate (not the pinned Guardian)", { fingerprint: fp });
        return cb(false, 403);
      }
      cb(true);
    },
  });

  wss.on("connection", (ws: WebSocket) => {
    // one Guardian connection at a time: a new one (e.g. after a Guardian restart) replaces the old
    for (const other of wss.clients) if (other !== ws) other.terminate();
    const ch = new Channel((d) => ws.send(d));
    ws.on("message", (d) => ch.receive(d as Buffer));
    ws.on("close", () => ch.close("socket closed"));
    ws.on("error", () => ch.close("socket error"));
    const reqIds = new Set<string>();
    ch.on("sign.req", (f: Frame) => void handle(ch, f, reqIds));
  });

  async function handle(ch: Channel, f: Frame, reqIds: Set<string>): Promise<void> {
    const reqId = typeof f.reqId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(f.reqId) ? f.reqId : undefined;
    if (!reqId || reqIds.has(reqId)) return; // duplicate or malformed request id: ignore
    reqIds.add(reqId);
    if (reqIds.size > 10_000) reqIds.delete(reqIds.values().next().value!); // bounded per connection
    const reply = (body: Record<string, unknown>) => {
      try {
        ch.send(`${reqId}/res`, body);
      } catch {
        /* channel closed */
      }
    };
    if (activeSessions >= cfg.maxSessions) return reply({ ok: false, error: "busy" });
    const sessionId = `cs-${randomUUID()}`; // issued by the co-signer, never chosen by the Guardian
    activeSessions++;
    let replayKey: string | undefined;
    const kind = f.kind === "cancel" ? "cancel" : f.kind === "transfer" || f.kind === undefined ? "transfer" : (String(f.kind) as RequestKind);
    // ADR-009 A4: transfer co-signs are SERIALISED (rules → S4) so rule 10 always sees every earlier co-signed transfer
    let unlock: (() => void) | undefined;
    if (kind === "transfer") {
      const prev = transferLock;
      let done!: () => void;
      transferLock = new Promise<void>((r) => (done = r));
      unlock = done;
      await prev;
    }
    try {
      const gate = await checkRules({
        sessionId, kind, typedData: f.typedData, claimedDigest: f.claimedDigest, reserveTxHash: f.reserveTxHash, myAddress,
        reader: deps.reader, signed, inFlight, minConfirmations: cfg.minConfirmations, confirmTimeoutMs: cfg.confirmTimeoutMs, ledger, allowedPrincipals: cfg.allowedPrincipals,
      });
      if (!gate.ok) {
        refusals.add(gate.refusal);
        log.warn("REFUSED", { ...gate.refusal });
        return reply({ ok: false, refusal: gate.refusal });
      }
      if (inFlight.has(gate.replayKey) || signed.has(gate.replayKey)) {
        // re-check after the async RPC read (two concurrent requests for one nonce)
        const r = { at: new Date().toISOString(), sessionId, kind, rule: "REPLAY" as const, from: gate.from, to: null, value: null, nonce: gate.nonce, chainId: null };
        refusals.add(r);
        return reply({ ok: false, refusal: r });
      }
      replayKey = gate.replayKey;
      inFlight.add(replayKey);
      reply({ ok: true, sessionId, digest: gate.digest, rulesPassed: gate.rulesPassed });
      const digest = Buffer.from(gate.digest.slice(2), "hex");
      // A timeout CLOSES the channel, which rejects the session's pending rounds — the session really ends, and the
      // in-flight guard is only cleared after sign2of2 has returned (ADR-006).
      const timer = setTimeout(() => ch.close("session timeout"), cfg.sessionTimeoutMs);
      timer.unref?.();
      try {
        await holder.use((share) =>
          // Sign the digest WE computed (rule 9). Rules 8 + 10: fsync the replay record and the co-signed-transfer record
          // BEFORE releasing the final round (record() throws if the key was recorded meanwhile → no S4).
          sign2of2(ch, sessionId, 1, share, digest, () => {
            signed.record(gate.replayKey, sessionId);
            if (gate.cosigned) ledger.add(gate.cosigned);
          }),
        );
      } finally {
        clearTimeout(timer);
      }
      log.info("co-signed", { sessionId, kind, from: gate.from, nonce: gate.nonce });
      // ADR-014 D1: the public approval record, AFTER the 2-of-2 completed; a failed write never fails the session
      try {
        approvals.add(approvalRecord({ kind, from: gate.from, nonce: gate.nonce, digest: gate.digest, rulesPassed: gate.rulesPassed, ...(gate.cosigned ? { cosigned: gate.cosigned } : {}) }));
      } catch (e) {
        log.warn("approval record not written (public feed only)", { error: (e as Error).message });
      }
    } catch (e) {
      log.warn("session aborted", { sessionId, error: (e as Error).message });
      ch.purge(`${sessionId}/`);
    } finally {
      if (replayKey) inFlight.delete(replayKey);
      activeSessions--;
      unlock?.();
    }
  }

  await new Promise<void>((r) => https.listen(cfg.port, cfg.host, r));
  await new Promise<void>((r) => pub.listen(cfg.publicPort, cfg.publicHost, r));
  const wssUrl = `wss://${cfg.host}:${(https.address() as AddressInfo).port}`;
  const publicUrl = `http://${cfg.publicHost}:${(pub.address() as AddressInfo).port}`;
  log.info("co-signer listening", { address: myAddress, wss: wssUrl, public: publicUrl, pinnedGuardian: cfg.guardianFingerprint, certNotAfter: tls.notAfter.toISOString() });

  return {
    address: myAddress,
    wssUrl,
    publicUrl,
    refusals,
    approvals,
    signed,
    close: async () => {
      for (const c of wss.clients) c.terminate();
      wss.close();
      https.closeAllConnections?.();
      pub.closeAllConnections?.();
      await Promise.all([new Promise((r) => https.close(r)), new Promise((r) => pub.close(r))]);
      holder.zero();
    },
  };
}
