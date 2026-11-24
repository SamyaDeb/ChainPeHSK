/** TLS material checks shared by the server and keygen (fail closed at boot, ADR-005 D3). */
import { X509Certificate } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

export interface TlsMaterial {
  cert: Buffer;
  key: Buffer;
  ca: Buffer;
  fingerprint: string;
  notAfter: Date;
}

export function loadTls(p: { cert: string; key: string; ca: string }, now = new Date()): TlsMaterial {
  for (const [k, f] of Object.entries(p)) if (!existsSync(f)) throw new Error(`TLS ${k} file missing: ${f}`);
  const cert = readFileSync(p.cert);
  const x = new X509Certificate(cert);
  const notAfter = new Date(x.validTo);
  if (notAfter <= now || new Date(x.validFrom) > now) throw new Error(`TLS certificate ${p.cert} is not valid now (valid ${x.validFrom} → ${x.validTo})`);
  const ca = readFileSync(p.ca);
  if (!x.verify(new X509Certificate(ca).publicKey)) throw new Error(`TLS certificate ${p.cert} is not signed by ${p.ca}`);
  return { cert, key: readFileSync(p.key), ca, fingerprint: x.fingerprint256.replace(/:/g, "").toLowerCase(), notAfter };
}

/** SHA-256 fingerprint of a DER certificate (from tls.TLSSocket#getPeerCertificate().raw). */
export function fingerprintOfRaw(raw: Buffer): string {
  return new X509Certificate(raw).fingerprint256.replace(/:/g, "").toLowerCase();
}
