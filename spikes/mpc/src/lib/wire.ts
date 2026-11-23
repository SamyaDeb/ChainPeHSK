// WebSocket peer + DKLs Message (de)serialization.
//
// DKLs `Message` objects live in the WASM heap: { payload: Uint8Array, from_id, to_id? }.
// On the wire we send { from, to|null, p: base64(payload) } and rebuild with
// `new Message(payload, from, to ?? undefined)` (to undefined = broadcast).
// NOTE: the library does NOT provide transport security. Phase 2 must wrap this
// channel in mTLS / authenticated encryption (see README).
import type WebSocket from "ws";
import { Message } from "./dkls.js";

export type WireMsg = { from: number; to: number | null; p: string };

/** Serialize and FREE outgoing WASM messages. */
export function toWire(msgs: Message[]): WireMsg[] {
  return msgs.map((m) => {
    const w: WireMsg = { from: m.from_id, to: m.to_id ?? null, p: Buffer.from(m.payload).toString("base64") };
    m.free();
    return w;
  });
}

/** Rebuild WASM messages (consumed by handleMessages/combine). Enforces routing. */
export function fromWire(ws: WireMsg[], expectFrom: number, me: number): Message[] {
  return ws.map((w) => {
    if (w.from !== expectFrom) throw new Error(`unexpected from_id ${w.from}`);
    if (w.to !== null && w.to !== me) throw new Error(`message not addressed to party ${me}`);
    return new Message(new Uint8Array(Buffer.from(w.p, "base64")), w.from, w.to ?? undefined);
  });
}

type Frame = { tag: string; [k: string]: unknown };

/** Tag-addressed request/response over one WebSocket. */
export class Peer {
  private queues = new Map<string, Frame[]>();
  private waiters = new Map<string, ((f: Frame) => void)[]>();
  private handlers = new Map<string, (f: Frame) => void>();
  constructor(private ws: WebSocket) {
    ws.on("message", (data) => {
      let f: Frame;
      try {
        f = JSON.parse(data.toString()) as Frame;
        if (!f || typeof f.tag !== "string") throw new Error("no tag");
      } catch {
        return; // malformed frame: drop it, never crash the process
      }
      const h = this.handlers.get(f.tag);
      if (h) return h(f);
      const w = this.waiters.get(f.tag);
      if (w && w.length) return w.shift()!(f);
      if (!this.queues.has(f.tag)) this.queues.set(f.tag, []);
      this.queues.get(f.tag)!.push(f);
    });
  }
  on(tag: string, h: (f: Frame) => void) {
    this.handlers.set(tag, h);
  }
  send(tag: string, body: Record<string, unknown> = {}) {
    this.ws.send(JSON.stringify({ ...body, tag }));
  }
  recv<T = Frame>(tag: string, timeoutMs = 30_000): Promise<T> {
    const q = this.queues.get(tag);
    if (q && q.length) return Promise.resolve(q.shift() as T);
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timeout waiting for ${tag}`)), timeoutMs);
      if (!this.waiters.has(tag)) this.waiters.set(tag, []);
      this.waiters.get(tag)!.push((f) => {
        clearTimeout(t);
        resolve(f as T);
      });
    });
  }
}
