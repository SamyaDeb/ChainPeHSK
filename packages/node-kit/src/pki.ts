/**
 * Local development PKI (ADR-005 D3) via the `openssl` CLI: one CA, a co-signer server certificate and a Guardian
 * client certificate. Each party's key is written into ITS OWN directory (0700 dir, 0600 key); the CA key stays in
 * the CA directory. Production certificates are issued on the real hosts (ops/cosigner/README.md).
 */
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureDir } from "./durable.js";

export interface PkiPaths {
  ca: { dir: string; cert: string; key: string };
  server: { dir: string; cert: string; key: string; ca: string };
  client: { dir: string; cert: string; key: string; ca: string };
  clientFingerprint: string;
  serverFingerprint: string;
}

const fp = (certFile: string) => new X509Certificate(readFileSync(certFile)).fingerprint256.replace(/:/g, "").toLowerCase();

function ossl(args: string[], cwd: string): void {
  execFileSync("openssl", args, { cwd, stdio: ["ignore", "ignore", "pipe"] });
}

/** Idempotent: reuses existing material that is still valid for ≥ 1 day. */
export function ensureDevPki(p: { caDir: string; serverDir: string; clientDir: string; serverHosts?: string[]; days?: number }): PkiPaths {
  const days = String(p.days ?? 365);
  for (const d of [p.caDir, p.serverDir, p.clientDir]) ensureDir(d);
  const ca = { dir: p.caDir, cert: join(p.caDir, "ca.crt"), key: join(p.caDir, "ca.key") };
  const server = { dir: p.serverDir, cert: join(p.serverDir, "server.crt"), key: join(p.serverDir, "server.key"), ca: join(p.serverDir, "ca.crt") };
  const client = { dir: p.clientDir, cert: join(p.clientDir, "client.crt"), key: join(p.clientDir, "client.key"), ca: join(p.clientDir, "ca.crt") };
  const valid = (f: string) => existsSync(f) && new Date(new X509Certificate(readFileSync(f)).validTo).getTime() > Date.now() + 86_400_000;

  if (!valid(ca.cert) || !existsSync(ca.key)) {
    ossl(["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", ca.key, "-out", ca.cert, "-days", days, "-subj", "/CN=ChainPe dev CA"], p.caDir);
    chmodSync(ca.key, 0o600);
  }
  const issue = (dir: string, name: string, cn: string, ext: string) => {
    const key = join(dir, `${name}.key`);
    const csr = join(dir, `${name}.csr`);
    const crt = join(dir, `${name}.crt`);
    const extFile = join(dir, `${name}.ext`);
    writeFileSync(extFile, ext);
    ossl(["req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", key, "-out", csr, "-subj", `/CN=${cn}`], dir);
    ossl(["x509", "-req", "-in", csr, "-CA", ca.cert, "-CAkey", ca.key, "-CAcreateserial", "-out", crt, "-days", days, "-extfile", extFile], dir);
    chmodSync(key, 0o600);
  };
  const hosts = p.serverHosts ?? ["127.0.0.1", "localhost"];
  const san = hosts.map((h) => (/^[0-9.]+$/.test(h) || h.includes(":") ? `IP:${h}` : `DNS:${h}`)).join(",");
  if (!valid(server.cert)) issue(p.serverDir, "server", "chainpe-cosigner", `subjectAltName=${san}\nextendedKeyUsage=serverAuth\n`);
  if (!valid(client.cert)) issue(p.clientDir, "client", "chainpe-guardian", `extendedKeyUsage=clientAuth\n`);
  copyFileSync(ca.cert, server.ca);
  copyFileSync(ca.cert, client.ca);
  return { ca, server, client, clientFingerprint: fp(client.cert), serverFingerprint: fp(server.cert) };
}
