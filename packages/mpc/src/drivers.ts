/**
 * 2-of-2 DKLs23 drivers (ported from spikes/mpc/src/lib/mpc.ts). Each party runs the SAME function with its own
 * party id; for N=2 every "broadcast" and every "P2P batch" is exactly one message to the peer. See ADR-001 "Exact API".
 *
 * Sign rounds: S1 createFirstMessage → S2 handleMessages(S1) → S3 handleMessages(S2) → handleMessages(S3)
 * (pre-signature) → [beforeFinal: the co-signer fsyncs its replay record, rule 8] → S4 lastMessage(digest) → combine.
 */
import { KeygenSession, Keyshare, Message, SignSession } from "./dkls.js";
import type { Channel } from "./channel.js";

export type WireMsg = { from: number; to: number | null; p: string };

/** Serialize and FREE outgoing WASM messages. */
export function toWire(msgs: Message[]): WireMsg[] {
  return msgs.map((m) => {
    const w: WireMsg = { from: m.from_id, to: m.to_id ?? null, p: Buffer.from(m.payload).toString("base64") };
    m.free();
    return w;
  });
}

/** Rebuild WASM messages (consumed by handleMessages/combine). Enforces routing and shape. */
export function fromWire(ws: unknown, expectFrom: number, me: number): Message[] {
  if (!Array.isArray(ws) || ws.length !== 1) throw new Error("expected exactly one message from the peer");
  return ws.map((w: WireMsg) => {
    if (!w || typeof w !== "object" || typeof w.p !== "string") throw new Error("bad wire message");
    if (w.from !== expectFrom) throw new Error(`unexpected from_id ${String(w.from)}`);
    if (w.to !== null && w.to !== me) throw new Error(`message not addressed to party ${me}`);
    return new Message(new Uint8Array(Buffer.from(w.p, "base64")), w.from, w.to ?? undefined);
  });
}

const ROUND_TIMEOUT_MS = 20_000;

async function xchg(ch: Channel, sid: string, round: string, out: WireMsg[], me: number): Promise<Message[]> {
  ch.send(`${sid}/${round}`, { m: out });
  const f = await ch.recv<{ m: unknown }>(`${sid}/${round}`, ROUND_TIMEOUT_MS);
  return fromWire(f.m, 1 - me, me);
}

export async function keygen2of2(ch: Channel, sid: string, me: 0 | 1): Promise<Uint8Array> {
  const s = new KeygenSession(2, 2, me);
  try {
    const in1 = await xchg(ch, sid, "K1", toWire([s.createFirstMessage()]), me);
    const out2 = s.handleMessages(in1);
    const in2 = await xchg(ch, sid, "K2", toWire(out2), me);
    const myC = s.calculateChainCodeCommitment();
    ch.send(`${sid}/KC`, { c: Buffer.from(myC).toString("base64") });
    const kc = await ch.recv<{ c: unknown }>(`${sid}/KC`, ROUND_TIMEOUT_MS);
    if (typeof kc.c !== "string") throw new Error("bad chain-code commitment");
    const peerC = new Uint8Array(Buffer.from(kc.c, "base64"));
    const commitments = me === 0 ? [myC, peerC] : [peerC, myC];
    const out3 = s.handleMessages(in2);
    const in3 = await xchg(ch, sid, "K3", toWire(out3), me);
    const out4 = s.handleMessages(in3, commitments);
    const in4 = await xchg(ch, sid, "K4", toWire(out4), me);
    s.handleMessages(in4);
  } catch (e) {
    try {
      s.free();
    } catch {
      /* already consumed */
    }
    throw e;
  } finally {
    ch.purge(`${sid}/`);
  }
  const ks = s.keyshare(); // consumes the session
  const bytes = ks.toBytes();
  ks.free();
  return bytes;
}

/**
 * Returns [R, S] (32 bytes each). `shareBytes` is re-parsed for every signature: SignSession consumes the Keyshare,
 * and a pre-signature is never reused.
 */
export async function sign2of2(
  ch: Channel,
  sid: string,
  me: 0 | 1,
  shareBytes: Uint8Array,
  digest: Uint8Array,
  beforeFinal?: () => Promise<void> | void,
): Promise<[Uint8Array, Uint8Array]> {
  if (digest.length !== 32) throw new Error("digest must be 32 bytes");
  const s = new SignSession(Keyshare.fromBytes(shareBytes), "m"); // "m" = root key, no BIP32 derivation
  let consumed = false;
  try {
    const in1 = await xchg(ch, sid, "S1", toWire([s.createFirstMessage()]), me);
    const in2 = await xchg(ch, sid, "S2", toWire(s.handleMessages(in1)), me);
    const in3 = await xchg(ch, sid, "S3", toWire(s.handleMessages(in2)), me);
    s.handleMessages(in3); // pre-signature now held in the session; MUST NOT be reused
    if (beforeFinal) await beforeFinal();
    const last = toWire([s.lastMessage(digest)]);
    const in4 = await xchg(ch, sid, "S4", last, me);
    consumed = true;
    const [R, S] = s.combine(in4) as [Uint8Array, Uint8Array]; // consumes the session
    return [R, S];
  } catch (e) {
    if (!consumed) {
      try {
        s.free();
      } catch {
        /* already consumed */
      }
    }
    throw e;
  } finally {
    ch.purge(`${sid}/`);
  }
}

/** 33-byte compressed public key of a share (the share bytes are parsed and freed). */
export function sharePublicKey(shareBytes: Uint8Array): Uint8Array {
  const ks = Keyshare.fromBytes(shareBytes);
  try {
    return ks.publicKey;
  } finally {
    ks.free();
  }
}
