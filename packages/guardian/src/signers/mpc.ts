/**
 * `mpc` backend (Prevention mode, ADR-001): Guardian holds share A; every signature needs the Reservation Co-signer.
 * Flow (ADR-001 "What Phase 2 copies"): compute digest → send {reqId, kind, typedData, claimedDigest, reservationKeyHint,
 * reserveTxHash} → accept (co-signer-issued sessionId) or refusal → DKLs rounds → low-s + v trial → verify recovery.
 * Channel: WSS with mutual TLS; the server certificate must chain to our CA (and match the pinned fingerprint if set).
 */
import { readFileSync } from "node:fs";
import { randomUUID, X509Certificate } from "node:crypto";
import WebSocket from "ws";
import type { TLSSocket } from "node:tls";
import { getAddress, type Address, type Hex } from "viem";
import { Channel, ShareHolder, KDF, assembleSignature, sign2of2, keygen2of2, sharePublicKey, addressFromCompressed, saveShare } from "@chainpe/mpc";
import type { Logger } from "@chainpe/node-kit";
import { CosignRefusedError, type PayerSigner, type SignContext } from "./types.js";
import { assertRecovers, viemTyped } from "./verify.js";

export interface MpcTls {
  cert: string;
  key: string;
  ca: string;
  /** Optional SHA-256 pin of the co-signer's server certificate. */
  serverFingerprint?: string;
}

const FAST_KDF = { N: 1 << 10, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function connect(url: string, tls: MpcTls, timeoutMs = 10_000): Promise<{ ws: WebSocket; ch: Channel }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, {
      cert: readFileSync(tls.cert),
      key: readFileSync(tls.key),
      ca: readFileSync(tls.ca),
      minVersion: "TLSv1.3",
      handshakeTimeout: timeoutMs,
      maxPayload: 1024 * 1024,
    });
    const ch = new Channel((d) => ws.send(d));
    let pinned = !tls.serverFingerprint;
    ws.on("upgrade", (res) => {
      const raw = (res.socket as TLSSocket).getPeerCertificate?.()?.raw;
      const fp = raw ? new X509Certificate(raw).fingerprint256.replace(/:/g, "").toLowerCase() : "";
      pinned = pinned || fp === tls.serverFingerprint!.replace(/:/g, "").toLowerCase();
    });
    ws.on("message", (d) => ch.receive(d as Buffer));
    ws.on("close", () => ch.close("socket closed"));
    ws.once("open", () => {
      if (!pinned) {
        ws.terminate();
        return reject(new Error("co-signer certificate does not match the pinned fingerprint"));
      }
      resolve({ ws, ch });
    });
    ws.once("error", (e) => {
      ch.close("socket error");
      reject(e);
    });
  });
}

export async function mpcSigner(opts: {
  cosignerUrl: string;
  tls: MpcTls;
  sharePath: string;
  passphrase: () => string;
  shareIdleMs?: number;
  weakKdf?: boolean;
  log?: Logger;
  requestTimeoutMs?: number;
}): Promise<PayerSigner> {
  const holder = new ShareHolder(opts.sharePath, opts.passphrase, opts.shareIdleMs ?? 60_000, opts.weakKdf ? FAST_KDF : KDF);
  if (holder.meta.party !== "guardian" || holder.meta.partyId !== 0) throw new Error(`${opts.sharePath} is not a Guardian (party 0) share`);
  holder.verify();
  const address = getAddress(holder.meta.address) as Address;
  let conn: { ws: WebSocket; ch: Channel } | undefined;

  async function channel(): Promise<Channel> {
    if (conn && !conn.ch.closed && conn.ws.readyState === WebSocket.OPEN) return conn.ch;
    conn = await connect(opts.cosignerUrl, opts.tls);
    return conn.ch;
  }

  async function run(kind: "transfer" | "cancel", typed: unknown, ctx: SignContext): Promise<Hex> {
    const v = viemTyped(typed); // our own decode + digest
    if (v.signer !== address) throw new Error(`typed data is for ${v.signer}, MPC payer is ${address}`);
    const ch = await channel();
    const reqId = `rq-${randomUUID()}`;
    ch.send("sign.req", { reqId, kind, typedData: typed, claimedDigest: v.digest, reservationKeyHint: ctx.reservationKey, reserveTxHash: ctx.reserveTxHash });
    const res = await ch.recv<{ ok: boolean; sessionId?: string; digest?: string; refusal?: { rule: string }; error?: string }>(`${reqId}/res`, opts.requestTimeoutMs ?? 60_000);
    if (!res.ok) {
      if (res.refusal) throw new CosignRefusedError(res.refusal.rule, res.refusal as unknown as Record<string, unknown>);
      throw new Error(`co-signer error: ${res.error ?? "unknown"}`);
    }
    if (typeof res.sessionId !== "string" || !/^cs-[0-9a-f-]{36}$/.test(res.sessionId)) throw new Error("co-signer returned a bad session id");
    if (res.digest?.toLowerCase() !== v.digest.toLowerCase()) throw new Error("co-signer digest differs from ours");
    const digest = Buffer.from(v.digest.slice(2), "hex");
    const [R, S] = await holder.use((share) => sign2of2(ch, res.sessionId!, 0, share, digest));
    const { signature } = await assembleSignature(R, S, v.digest, address);
    await assertRecovers(typed, signature, address);
    return signature;
  }

  return {
    kind: "mpc",
    address,
    prevention: true,
    signTransfer: (t, c) => run("transfer", t, c),
    signCancel: (t, c) => run("cancel", t, c),
    close: async () => {
      conn?.ws.close();
      conn = undefined;
      holder.zero();
    },
  };
}

/** Guardian side of the one-shot keygen ceremony (connects to `chainpe-cosigner keygen`). Writes share A only. */
export async function guardianKeygen(opts: { url: string; tls: MpcTls; sharePath: string; passphrase: string; weakKdf?: boolean }): Promise<{ address: Address }> {
  const { ws, ch } = await connect(opts.url, opts.tls);
  try {
    const sid = `kg-${randomUUID()}`;
    ch.send("keygen.start", { sid });
    const bytes = await keygen2of2(ch, sid, 0);
    const done = await ch.recv<{ address?: string }>(`${sid}/done`, 30_000);
    const pk = sharePublicKey(bytes);
    const address = addressFromCompressed(pk);
    if (done.address?.toLowerCase() !== address.toLowerCase()) throw new Error("parties disagree on the joint public key");
    saveShare(opts.sharePath, bytes, { party: "guardian", partyId: 0, address, publicKey: Buffer.from(pk).toString("hex"), createdAt: new Date().toISOString() }, opts.passphrase, opts.weakKdf ? FAST_KDF : KDF);
    bytes.fill(0);
    return { address };
  } finally {
    ws.close();
  }
}
