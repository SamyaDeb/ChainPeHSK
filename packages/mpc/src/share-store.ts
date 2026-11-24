/**
 * Encrypted-at-rest key share: scrypt(passphrase) → AES-256-GCM (16-byte tag), metadata bound as AAD.
 * Ported from spikes/mpc/src/lib/share-store.ts. The passphrase is passed in by the caller (each service reads it from
 * its OWN env file); it is never written to disk or logged. Weaker KDF parameters in a file are refused.
 */
import { createCipheriv, createDecipheriv, randomBytes, scrypt, scryptSync, type ScryptOptions } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { writeFileDurable } from "@chainpe/node-kit";

export const KDF = { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
export const MIN_PASSPHRASE = 16;

export interface ShareMeta {
  party: "guardian" | "cosigner";
  partyId: 0 | 1;
  address: string;
  publicKey: string;
  createdAt: string;
}

function checkPass(p: string): void {
  if (typeof p !== "string" || p.length < MIN_PASSPHRASE) throw new Error(`share passphrase must be >= ${MIN_PASSPHRASE} characters`);
}

export function saveShare(file: string, share: Uint8Array, meta: ShareMeta, passphrase: string, kdf = KDF): void {
  checkPass(passphrase);
  if (existsSync(file)) throw new Error(`refusing to overwrite an existing share at ${file}`);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32, kdf);
  try {
    const c = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
    c.setAAD(Buffer.from(JSON.stringify(meta)));
    const ct = Buffer.concat([c.update(share), c.final()]);
    writeFileDurable(
      file,
      JSON.stringify({
        v: 1,
        alg: "aes-256-gcm",
        kdf: "scrypt",
        kdfParams: { N: kdf.N, r: kdf.r, p: kdf.p },
        salt: salt.toString("base64"),
        iv: iv.toString("base64"),
        tag: c.getAuthTag().toString("base64"),
        ct: ct.toString("base64"),
        meta,
      }),
    );
  } finally {
    key.fill(0);
  }
}

/** Reads only the (authenticated-on-decrypt) metadata, without decrypting. */
export function readShareMeta(file: string): ShareMeta {
  return (JSON.parse(readFileSync(file, "utf8")) as { meta: ShareMeta }).meta;
}

export function loadShare(file: string, passphrase: string, minKdf = KDF): { share: Uint8Array; meta: ShareMeta } {
  checkPass(passphrase);
  const j = JSON.parse(readFileSync(file, "utf8"));
  if (j.v !== 1 || j.alg !== "aes-256-gcm" || j.kdf !== "scrypt" || !(j.kdfParams?.N >= minKdf.N) || !(j.kdfParams?.r >= minKdf.r)) {
    throw new Error("share file uses unsupported or too-weak crypto parameters");
  }
  const key = scryptSync(passphrase, Buffer.from(j.salt, "base64"), 32, { ...minKdf, ...j.kdfParams });
  try {
    const d = createDecipheriv("aes-256-gcm", key, Buffer.from(j.iv, "base64"), { authTagLength: 16 });
    d.setAAD(Buffer.from(JSON.stringify(j.meta)));
    d.setAuthTag(Buffer.from(j.tag, "base64"));
    const share = new Uint8Array(Buffer.concat([d.update(Buffer.from(j.ct, "base64")), d.final()]));
    return { share, meta: j.meta as ShareMeta };
  } catch {
    throw new Error("share decryption failed (wrong passphrase or tampered file)");
  } finally {
    key.fill(0);
  }
}

const scryptAsync = (pass: string, salt: Buffer, len: number, o: ScryptOptions) =>
  new Promise<Buffer>((res, rej) => scrypt(pass, salt, len, o, (e, k) => (e ? rej(e) : res(k))));

/** Async variant of loadShare (scrypt off the event loop — the co-signer keeps serving while it re-decrypts). */
export async function loadShareAsync(file: string, passphrase: string, minKdf = KDF): Promise<{ share: Uint8Array; meta: ShareMeta }> {
  checkPass(passphrase);
  const j = JSON.parse(readFileSync(file, "utf8"));
  if (j.v !== 1 || j.alg !== "aes-256-gcm" || j.kdf !== "scrypt" || !(j.kdfParams?.N >= minKdf.N) || !(j.kdfParams?.r >= minKdf.r)) {
    throw new Error("share file uses unsupported or too-weak crypto parameters");
  }
  const key = await scryptAsync(passphrase, Buffer.from(j.salt, "base64"), 32, { ...minKdf, ...j.kdfParams });
  try {
    const d = createDecipheriv("aes-256-gcm", key, Buffer.from(j.iv, "base64"), { authTagLength: 16 });
    d.setAAD(Buffer.from(JSON.stringify(j.meta)));
    d.setAuthTag(Buffer.from(j.tag, "base64"));
    return { share: new Uint8Array(Buffer.concat([d.update(Buffer.from(j.ct, "base64")), d.final()])), meta: j.meta as ShareMeta };
  } catch {
    throw new Error("share decryption failed (wrong passphrase or tampered file)");
  } finally {
    key.fill(0);
  }
}

/**
 * Holds the decrypted share only while sessions use it, and zeroes it after `idleMs` without use (ADR-001 must-fix:
 * "zero the decrypted share when idle"). The scrypt cost (~1 s) is paid again after an idle period.
 */
export class ShareHolder {
  private bytes: Uint8Array | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private users = 0;
  readonly meta: ShareMeta;

  constructor(
    private readonly file: string,
    private readonly passphrase: () => string,
    private readonly idleMs = 60_000,
    private readonly minKdf = KDF,
  ) {
    this.meta = readShareMeta(file);
  }

  /** Runs `fn` with the decrypted share; the share stays in memory for `idleMs` after the last user. */
  async use<T>(fn: (share: Uint8Array) => Promise<T>): Promise<T> {
    if (!this.bytes) {
      const loaded = (await loadShareAsync(this.file, this.passphrase(), this.minKdf)).share;
      if (this.bytes) loaded.fill(0); // another session decrypted it meanwhile
      else this.bytes = loaded;
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.users++;
    try {
      return await fn(this.bytes);
    } finally {
      this.users--;
      if (this.users === 0) this.arm();
    }
  }

  /** Verifies the passphrase at boot (decrypts once, then zeroes). */
  verify(): void {
    const { share } = loadShare(this.file, this.passphrase(), this.minKdf);
    share.fill(0);
  }

  get held(): boolean {
    return this.bytes !== undefined;
  }

  private arm(): void {
    this.timer = setTimeout(() => this.zero(), this.idleMs);
    this.timer.unref?.();
  }

  zero(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.users > 0) return;
    this.bytes?.fill(0);
    this.bytes = undefined;
  }
}
