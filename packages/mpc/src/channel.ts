/**
 * Tag-addressed message channel for the DKLs rounds (ported from spikes/mpc/src/lib/wire.ts with the ADR-001
 * "Must fix in Phase 2" items applied):
 *  - bounded per-tag queues and a bounded number of tags (a peer cannot grow memory without limit);
 *  - a waiter is removed when it times out (no leaked resolvers that would swallow a later frame);
 *  - `close()` / transport close rejects every pending waiter immediately (sessions abort on socket close);
 *  - frames are size-limited and must be JSON objects with a string tag; anything else is dropped.
 * The channel is transport-agnostic: `attach` takes a `send` function and is fed incoming frames.
 */
export type Frame = { tag: string; [k: string]: unknown };

export interface ChannelLimits {
  maxFrameBytes: number;
  maxQueuedPerTag: number;
  maxTags: number;
}

export const DEFAULT_LIMITS: ChannelLimits = { maxFrameBytes: 1024 * 1024, maxQueuedPerTag: 4, maxTags: 64 };

export class ChannelClosedError extends Error {
  constructor(reason: string) {
    super(`channel closed: ${reason}`);
    this.name = "ChannelClosedError";
  }
}

interface Waiter {
  resolve: (f: Frame) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class Channel {
  private readonly queues = new Map<string, Frame[]>();
  private readonly waiters = new Map<string, Waiter[]>();
  private readonly handlers = new Map<string, (f: Frame) => void>();
  private closedReason: string | undefined;
  private readonly closeListeners: ((reason: string) => void)[] = [];
  dropped = 0;

  constructor(
    private readonly sendRaw: (data: string) => void,
    private readonly limits: ChannelLimits = DEFAULT_LIMITS,
  ) {}

  get closed(): boolean {
    return this.closedReason !== undefined;
  }

  /** Feed an incoming raw frame. Malformed, oversized or over-quota frames are dropped (never throw). */
  receive(data: string | Buffer): void {
    if (this.closed) return;
    const len = typeof data === "string" ? Buffer.byteLength(data) : data.length;
    if (len > this.limits.maxFrameBytes) return void this.dropped++;
    let f: Frame;
    try {
      f = JSON.parse(data.toString()) as Frame;
      if (!f || typeof f !== "object" || Array.isArray(f) || typeof f.tag !== "string" || f.tag.length > 200) throw new Error("bad frame");
    } catch {
      return void this.dropped++;
    }
    const h = this.handlers.get(f.tag);
    if (h) {
      try {
        h(f);
      } catch {
        this.dropped++;
      }
      return;
    }
    const w = this.waiters.get(f.tag);
    if (w && w.length) {
      const first = w.shift()!;
      if (!w.length) this.waiters.delete(f.tag);
      clearTimeout(first.timer);
      return first.resolve(f);
    }
    let q = this.queues.get(f.tag);
    if (!q) {
      if (this.queues.size >= this.limits.maxTags) return void this.dropped++;
      q = [];
      this.queues.set(f.tag, q);
    }
    if (q.length >= this.limits.maxQueuedPerTag) return void this.dropped++;
    q.push(f);
  }

  /** Persistent handler for a tag (e.g. "sign.req" on the co-signer). */
  on(tag: string, h: (f: Frame) => void): void {
    this.handlers.set(tag, h);
  }

  onClose(fn: (reason: string) => void): void {
    if (this.closedReason !== undefined) fn(this.closedReason);
    else this.closeListeners.push(fn);
  }

  send(tag: string, body: Record<string, unknown> = {}): void {
    if (this.closed) throw new ChannelClosedError(this.closedReason!);
    this.sendRaw(JSON.stringify({ ...body, tag }, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
  }

  recv<T = Frame>(tag: string, timeoutMs = 30_000): Promise<T> {
    if (this.closed) return Promise.reject(new ChannelClosedError(this.closedReason!));
    const q = this.queues.get(tag);
    if (q && q.length) {
      const f = q.shift()!;
      if (!q.length) this.queues.delete(tag);
      return Promise.resolve(f as T);
    }
    return new Promise<T>((resolve, reject) => {
      const list = this.waiters.get(tag) ?? [];
      const waiter: Waiter = {
        resolve: resolve as (f: Frame) => void,
        reject,
        timer: setTimeout(() => {
          const l = this.waiters.get(tag);
          if (l) {
            const i = l.indexOf(waiter);
            if (i >= 0) l.splice(i, 1);
            if (!l.length) this.waiters.delete(tag);
          }
          reject(new Error(`timeout waiting for ${tag}`));
        }, timeoutMs),
      };
      list.push(waiter);
      this.waiters.set(tag, list);
    });
  }

  /** Drops every queued frame whose tag starts with `prefix` (end of a session). */
  purge(prefix: string): void {
    for (const k of [...this.queues.keys()]) if (k.startsWith(prefix)) this.queues.delete(k);
  }

  /** Rejects all pending waiters and refuses further traffic. */
  close(reason = "closed"): void {
    if (this.closed) return;
    this.closedReason = reason;
    for (const [, list] of this.waiters) for (const w of list) {
      clearTimeout(w.timer);
      w.reject(new ChannelClosedError(reason));
    }
    this.waiters.clear();
    this.queues.clear();
    for (const fn of this.closeListeners.splice(0)) fn(reason);
  }

  /** Diagnostics (tests). */
  get stats(): { queuedTags: number; waiting: number; dropped: number } {
    let waiting = 0;
    for (const l of this.waiters.values()) waiting += l.length;
    return { queuedTags: this.queues.size, waiting, dropped: this.dropped };
  }
}

/** A pair of in-process channels wired to each other (tests, and the in-process e2e helpers). */
export function channelPair(limits?: ChannelLimits): [Channel, Channel] {
  let a!: Channel;
  let b!: Channel;
  a = new Channel((d) => queueMicrotask(() => b.receive(d)), limits);
  b = new Channel((d) => queueMicrotask(() => a.receive(d)), limits);
  a.onClose((r) => b.close(`peer: ${r}`));
  b.onClose((r) => a.close(`peer: ${r}`));
  return [a, b];
}
