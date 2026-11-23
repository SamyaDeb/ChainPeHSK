// Party B (party id 1) — Reservation Co-signer. WebSocket SERVER.
// Holds share B, enforces the §11 rule gate, and only then participates in DKLs signing.
// Control plane (spike only): Node IPC from run.ts to inject the in-memory reservation stub.
import { WebSocketServer } from "ws";
import { join } from "node:path";
import { getAddress, type Address } from "viem";
import { Keyshare } from "./lib/dkls.js";
import { Peer } from "./lib/wire.js";
import { keygen2of2, sign2of2 } from "./lib/mpc.js";
import { addressFromCompressed } from "./lib/eth.js";
import { saveShare, loadShare, shareExists, DATA_DIR } from "./lib/share-store.js";
import { checkRules, SignedSet, type Reservation, type Refusal } from "./lib/rules.js";

const PARTY = "cosigner";
const ME = 1 as const;
const port = Number(process.env.COSIGNER_PORT ?? 8548);

let myAddress: Address | null = null;
let share: Uint8Array | null = null; // decrypted lazily from .data on first sign
// Restart: load (and authenticate, via AES-GCM AAD) the existing share so the co-signer keeps working.
if (shareExists(PARTY)) {
  const loaded = loadShare(PARTY);
  myAddress = getAddress(loaded.meta.address);
  share = loaded.share;
}
const reservations = new Map<string, Reservation>(); // stub of MandateRegistry.reservationOf(from, nonce)
const signed = new SignedSet(join(DATA_DIR, "cosigner.signed.jsonl"));
const inFlight = new Set<string>();
const refusals: Refusal[] = [];
const log = (...a: unknown[]) => console.log("[cosigner]", ...a);

const wss = new WebSocketServer({ host: "127.0.0.1", port });
wss.on("connection", (ws) => {
  const peer = new Peer(ws);

  peer.on("keygen.req", async (f) => {
    const sid = String(f.sid);
    // Keygen is a one-time ceremony: never overwrite an existing share B (a peer could otherwise destroy the key).
    if (myAddress || shareExists(PARTY)) return peer.send(`${sid}/done`, { error: "share already exists; keygen refused" });
    try {
      const bytes = await keygen2of2(peer, sid, ME);
      const ks = Keyshare.fromBytes(bytes);
      const pk = ks.publicKey;
      ks.free();
      myAddress = addressFromCompressed(pk);
      saveShare(PARTY, bytes, { party: PARTY, partyId: ME, address: myAddress, publicKey: Buffer.from(pk).toString("hex") });
      bytes.fill(0);
      share = null; // force a decrypt-from-disk round trip on first sign
      log(`keygen done; share B persisted encrypted; MPC address ${myAddress}`);
      peer.send(`${sid}/done`, { address: myAddress });
    } catch (e) {
      log("keygen failed:", (e as Error).message);
      peer.send(`${sid}/done`, { error: (e as Error).message });
    }
  });

  peer.on("sign.req", async (f) => {
    const sid = String(f.sessionId);
    if (!myAddress) return peer.send(`${sid}/res`, { ok: false, error: "no key" });
    let gate: ReturnType<typeof checkRules>;
    try {
      gate = checkRules({
      sessionId: sid, typedData: f.typedData as any, claimedDigest: String(f.claimedDigest), myAddress,
      reservations, signed, inFlight,
      });
    } catch (e) {
      log(`session ${sid} rejected: ${(e as Error).message}`);
      return peer.send(`${sid}/res`, { ok: false, error: "malformed request" });
    }
    if (!gate.ok) {
      refusals.push(gate.refusal);
      log("REFUSED", JSON.stringify(gate.refusal));
      return peer.send(`${sid}/res`, { ok: false, refusal: gate.refusal });
    }
    inFlight.add(gate.key);
    peer.send(`${sid}/res`, { ok: true, digest: gate.digest });
    try {
      if (!share) share = loadShare(PARTY).share;
      // Sign the digest WE computed (rule 9), never one handed to us.
      await sign2of2(peer, sid, ME, share, Buffer.from(gate.digest.slice(2), "hex"), () => {
        signed.record(gate.key, sid); // rule 8: fsync before releasing the final round
      });
      log(`co-signed session ${sid} nonce ${(f.typedData as any).message.nonce.slice(0, 10)}…`);
    } catch (e) {
      log(`signing session ${sid} aborted:`, (e as Error).message);
    } finally {
      inFlight.delete(gate.key);
    }
  });
});

// ---- IPC control plane (spike harness only) ----
process.on("message", (msg: any) => {
  const reply = (result: unknown) => process.send!({ id: msg.id, result });
  if (msg.cmd === "setReservation") {
    reservations.set(SignedSet.key(String(msg.from), String(msg.nonce)), {
      payTo: getAddress(msg.payTo), amount: BigInt(msg.amount), validBefore: BigInt(msg.validBefore), status: "Reserved",
    });
    reply({ ok: true });
  } else if (msg.cmd === "info") {
    reply({ address: myAddress, refusals: refusals.length });
  } else if (msg.cmd === "exit") {
    wss.close();
    process.exit(0);
  }
});

wss.on("listening", () => {
  log(`listening ws://127.0.0.1:${port}`);
  process.send?.({ ready: true });
});
