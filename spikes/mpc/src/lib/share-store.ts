// Encrypted-at-rest key share storage: scrypt(passphrase) -> AES-256-GCM.
// One file per party under spikes/mpc/.data/ (git-ignored). Shares and passphrases are never logged.
import { randomBytes, scryptSync, createCipheriv, createDecipheriv } from "node:crypto";
import { openSync, writeSync, fsyncSync, closeSync, readFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const BASE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".data");
/** Per-process data dir (run.ts gives each party its own: .data/<run>/<party>). Never shared between parties. */
export const DATA_DIR = process.env.MPC_DATA_DIR ?? BASE_DIR;
// scrypt N = 2^17 (OWASP 2025 floor); decrypt refuses weaker params from a file.
const KDF = { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

export function writeFileDurable(path: string, data: string | Uint8Array, mode = 0o600) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.tmp-${process.pid}`;
  const fd = openSync(tmp, "w", mode);
  try {
    writeSync(fd, typeof data === "string" ? Buffer.from(data) : data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
  const dfd = openSync(dirname(path), "r"); // fsync the directory so the rename is durable
  try { fsyncSync(dfd); } finally { closeSync(dfd); }
}

/** Passphrase ONLY from env MPC_PASSPHRASE_<PARTY> (fail closed). Never written to disk, never logged. */
export function getPassphrase(party: string): string {
  const env = process.env[`MPC_PASSPHRASE_${party.toUpperCase()}`];
  if (!env || env.length < 16) throw new Error(`MPC_PASSPHRASE_${party.toUpperCase()} (>= 16 chars) is required`);
  return env;
}

export type ShareMeta = { party: string; partyId: number; address: string; publicKey: string };

export function saveShare(party: string, share: Uint8Array, meta: ShareMeta): string {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(getPassphrase(party), salt, 32, KDF);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(JSON.stringify(meta)));
  const ct = Buffer.concat([c.update(share), c.final()]);
  const file = join(DATA_DIR, `${party}.share.enc.json`);
  writeFileDurable(
    file,
    JSON.stringify({
      v: 1, alg: "aes-256-gcm", kdf: "scrypt", kdfParams: { N: KDF.N, r: KDF.r, p: KDF.p },
      salt: salt.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"),
      ct: ct.toString("base64"), meta,
    }, null, 2),
  );
  key.fill(0);
  return file;
}

export function loadShare(party: string): { share: Uint8Array; meta: ShareMeta } {
  const file = join(DATA_DIR, `${party}.share.enc.json`);
  const j = JSON.parse(readFileSync(file, "utf8"));
  if (j.alg !== "aes-256-gcm" || j.kdf !== "scrypt" || !(j.kdfParams?.N >= KDF.N) || !(j.kdfParams?.r >= KDF.r)) {
    throw new Error("share file uses unsupported or too-weak crypto parameters");
  }
  const key = scryptSync(getPassphrase(party), Buffer.from(j.salt, "base64"), 32, { ...KDF, ...j.kdfParams });
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(j.iv, "base64"), { authTagLength: 16 });
  d.setAAD(Buffer.from(JSON.stringify(j.meta)));
  d.setAuthTag(Buffer.from(j.tag, "base64"));
  const share = new Uint8Array(Buffer.concat([d.update(Buffer.from(j.ct, "base64")), d.final()]));
  key.fill(0);
  return { share, meta: j.meta };
}

export function shareExists(party: string) {
  return existsSync(join(DATA_DIR, `${party}.share.enc.json`));
}
