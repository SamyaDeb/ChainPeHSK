// 2-of-2 DKLs23 drivers. Each party runs the SAME function with its own party id;
// for N=2 every "broadcast" and every "P2P batch" is exactly one message to the peer.
//
// Keygen rounds (party i, peer j = 1-i):
//   K1 createFirstMessage()                       -> send (broadcast)       ; recv peer K1
//   K2 handleMessages([K1_j])                     -> send (P2P to j)        ; recv peer K2
//   KC calculateChainCodeCommitment()             -> send                   ; recv peer KC
//   K3 handleMessages([K2_j])                     -> send (P2P to j)        ; recv peer K3
//   K4 handleMessages([K3_j], [C_0, C_1])         -> send (broadcast)       ; recv peer K4
//      handleMessages([K4_j]) ; keyshare()
// Sign rounds:
//   S1 createFirstMessage()      -> send ; recv
//   S2 handleMessages([S1_j])    -> send ; recv
//   S3 handleMessages([S2_j])    -> send ; recv
//      handleMessages([S3_j])    -> pre-signature ready (message independent)
//   [beforeFinal hook: cosigner fsyncs the replay record here]
//   S4 lastMessage(digest32)     -> send ; recv
//      combine([S4_j])           -> [R(32), S(32)]
import { KeygenSession, Keyshare, SignSession } from "./dkls.js";
import { Peer, toWire, fromWire, type WireMsg } from "./wire.js";

type M = { m: WireMsg[] };

async function xchg(peer: Peer, sid: string, round: string, out: ReturnType<typeof toWire>, me: number) {
  peer.send(`${sid}/${round}`, { m: out });
  const f = await peer.recv<M>(`${sid}/${round}`);
  return fromWire(f.m, 1 - me, me);
}

export async function keygen2of2(peer: Peer, sid: string, me: 0 | 1): Promise<Uint8Array> {
  const s = new KeygenSession(2, 2, me);
  try {
    const in1 = await xchg(peer, sid, "K1", toWire([s.createFirstMessage()]), me);
    const out2 = s.handleMessages(in1);
    const in2 = await xchg(peer, sid, "K2", toWire(out2), me);
    const myC = s.calculateChainCodeCommitment();
    peer.send(`${sid}/KC`, { c: Buffer.from(myC).toString("base64") });
    const peerC = new Uint8Array(Buffer.from((await peer.recv<{ c: string }>(`${sid}/KC`)).c, "base64"));
    const commitments = me === 0 ? [myC, peerC] : [peerC, myC];
    const out3 = s.handleMessages(in2);
    const in3 = await xchg(peer, sid, "K3", toWire(out3), me);
    const out4 = s.handleMessages(in3, commitments);
    const in4 = await xchg(peer, sid, "K4", toWire(out4), me);
    s.handleMessages(in4);
  } catch (e) {
    try { s.free(); } catch {}
    throw e;
  }
  const ks = s.keyshare(); // consumes session
  const bytes = ks.toBytes();
  ks.free();
  return bytes;
}

/** Returns [R, S] (32 bytes each). `shareBytes` is re-parsed every time: SignSession consumes the Keyshare. */
export async function sign2of2(
  peer: Peer,
  sid: string,
  me: 0 | 1,
  shareBytes: Uint8Array,
  digest: Uint8Array,
  beforeFinal?: () => Promise<void> | void,
): Promise<[Uint8Array, Uint8Array]> {
  if (digest.length !== 32) throw new Error("digest must be 32 bytes");
  const s = new SignSession(Keyshare.fromBytes(shareBytes), "m"); // "m" = root key, no BIP32 derivation
  let combined = false;
  try {
    const in1 = await xchg(peer, sid, "S1", toWire([s.createFirstMessage()]), me);
    const in2 = await xchg(peer, sid, "S2", toWire(s.handleMessages(in1)), me);
    const in3 = await xchg(peer, sid, "S3", toWire(s.handleMessages(in2)), me);
    s.handleMessages(in3); // pre-signature now held in session; MUST NOT be reused
    if (beforeFinal) await beforeFinal();
    const in4 = await xchg(peer, sid, "S4", toWire([s.lastMessage(digest)]), me);
    combined = true;
    const [R, S] = s.combine(in4) as [Uint8Array, Uint8Array]; // consumes session
    return [R, S];
  } catch (e) {
    if (!combined) try { s.free(); } catch {}
    throw e;
  }
}
