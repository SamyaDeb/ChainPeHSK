// Party A (party id 0) — Guardian. WebSocket CLIENT of the co-signer.
// Holds share A; builds the session request, runs DKLs rounds, assembles + self-verifies the 65-byte signature.
// Control plane (spike only): Node IPC commands from run.ts.
import WebSocket from "ws";
import { randomUUID } from "node:crypto";
import { recoverTypedDataAddress, type Address, type Hex } from "viem";
import { Keyshare } from "./lib/dkls.js";
import { Peer } from "./lib/wire.js";
import { keygen2of2, sign2of2 } from "./lib/mpc.js";
import { addressFromCompressed, assembleSignature, digestOf, normalizeTypedData, type WireTypedData } from "./lib/eth.js";
import { saveShare, loadShare } from "./lib/share-store.js";

const PARTY = "guardian";
const ME = 0 as const;
const url = process.env.COSIGNER_URL ?? "ws://127.0.0.1:8548";
const log = (...a: unknown[]) => console.log("[guardian]", ...a);

let myAddress: Address | null = null;
let share: Uint8Array | null = null;

const ws = new WebSocket(url);
const peer = new Peer(ws);

async function keygen() {
  const sid = `kg-${randomUUID()}`;
  const t0 = performance.now();
  peer.send("keygen.req", { sid });
  const bytes = await keygen2of2(peer, sid, ME);
  const protocolMs = performance.now() - t0;
  const done = await peer.recv<{ address?: string; error?: string }>(`${sid}/done`);
  if (done.error) throw new Error(`cosigner keygen error: ${done.error}`);
  const ks = Keyshare.fromBytes(bytes);
  const pk = ks.publicKey;
  ks.free();
  myAddress = addressFromCompressed(pk);
  if (done.address?.toLowerCase() !== myAddress.toLowerCase()) throw new Error("parties disagree on joint public key");
  const t1 = performance.now();
  saveShare(PARTY, bytes, { party: PARTY, partyId: ME, address: myAddress, publicKey: Buffer.from(pk).toString("hex") });
  const persistMs = performance.now() - t1;
  bytes.fill(0);
  share = null;
  log(`keygen done; share A persisted encrypted; MPC address ${myAddress}`);
  return { address: myAddress, publicKey: Buffer.from(pk).toString("hex"), protocolMs, persistMs };
}

async function sign(typedData: WireTypedData, opts: { tamperClaimedDigest?: boolean; lieInFinalRound?: boolean } = {}) {
  if (!myAddress) throw new Error("no key");
  let decryptMs = 0;
  if (!share) {
    const t = performance.now();
    share = loadShare(PARTY).share;
    decryptMs = performance.now() - t;
  }
  const sessionId = `sg-${randomUUID()}`;
  const t0 = performance.now();
  const digest = digestOf(typedData);
  const claimedDigest = opts.tamperClaimedDigest ? (`0x${"ab".repeat(32)}` as Hex) : digest;
  peer.send("sign.req", {
    sessionId, typedData, claimedDigest, reservationKeyHint: null, reserveTxHash: null,
  });
  const res = await peer.recv<{ ok: boolean; refusal?: unknown; error?: string }>(`${sessionId}/res`);
  if (!res.ok) return { refused: res.refusal ?? res.error, ms: performance.now() - t0 };
  const myDigest = opts.lieInFinalRound ? Buffer.alloc(32, 0x42) : Buffer.from(digest.slice(2), "hex");
  const [R, S] = await sign2of2(peer, sessionId, ME, share, myDigest);
  const mpcMs = performance.now() - t0;
  const sig = await assembleSignature(R, S, digest, myAddress);
  const recovered = await recoverTypedDataAddress({ ...normalizeTypedData(typedData), signature: sig.signature });
  const ms = performance.now() - t0;
  return {
    signature: sig.signature, v: sig.v, highS: sig.highS, recovered, ok: recovered.toLowerCase() === myAddress.toLowerCase(),
    ms, mpcMs, decryptMs, sigBytes: (sig.signature.length - 2) / 2,
  };
}

process.on("message", async (msg: any) => {
  const reply = (body: Record<string, unknown>) => process.send!({ id: msg.id, ...body });
  try {
    if (msg.cmd === "keygen") reply({ result: await keygen() });
    else if (msg.cmd === "sign") reply({ result: await sign(msg.typedData, msg.opts) });
    else if (msg.cmd === "exit") { ws.close(); process.exit(0); }
  } catch (e) {
    reply({ error: (e as Error).message });
  }
});

ws.on("open", () => {
  log(`connected to ${url}`);
  process.send?.({ ready: true });
});
ws.on("error", (e) => {
  log("ws error", e.message);
  process.exit(1);
});
