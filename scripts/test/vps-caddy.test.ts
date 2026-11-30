/** G6/G9 (ADR-029): the Caddyfile rendered from ops/vps/hosts.env — the `caddy validate` stand-in (caddy is not on the Mac). */
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOSTS_KEYS, TEMPLATE_FILE, buildEnvFromHosts, hostProblems, renderCaddyfile, type Hosts } from "../lib/hosts.js";
import { parseEnvFile } from "../lib/envfile.js";

const HOSTS: Hosts = {
  PROOF_HOST: "proof.chainpe-ci.dev",
  TRY_HOST: "try.chainpe-ci.dev",
  SELLERS_HOST: "sellers.chainpe-ci.dev",
  GUARDIAN_HOST: "guardian.chainpe-ci.dev",
  LANDING_HOST: "chainpe-ci.dev",
  ACME_EMAIL: "ops@chainpe-ci.dev",
};
const template = readFileSync(TEMPLATE_FILE, "utf8");
const rendered = renderCaddyfile(template, HOSTS);

/** Top-level site blocks: `<address> {` at column 0 → the body up to the matching `}`. */
function siteBlocks(text: string): Map<string, string> {
  const lines = text.split("\n").map((l) => l.replace(/\s+#.*$/, "").replace(/^#.*$/, ""));
  const out = new Map<string, string>();
  let depth = 0, cur: string | null = null, body: string[] = [];
  for (const l of lines) {
    const open = (l.match(/\{/g) ?? []).length, close = (l.match(/\}/g) ?? []).length;
    if (depth === 0 && /^(\S.*)?\{\s*$/.test(l)) { cur = l.replace(/\{\s*$/, "").trim(); body = []; }
    else if (cur !== null) body.push(l);
    depth += open - close;
    expect(depth).toBeGreaterThanOrEqual(0);
    if (depth === 0 && cur !== null) { out.set(cur, body.join("\n")); cur = null; }
  }
  return out;
}

describe("vps:caddy — rendered Caddyfile", () => {
  it("names no example.* host and leaves no placeholder", () => {
    expect(rendered).not.toMatch(/example\.(org|com|net)/i);
    expect(rendered).not.toMatch(/\{\{|\}\}/);
    expect(template).toMatch(/\{\{PROOF_HOST\}\}/);
  });

  it("has balanced braces", () => {
    const strip = rendered.split("\n").map((l) => l.replace(/(^|\s)#.*$/, "")).join("\n");
    expect((strip.match(/\{/g) ?? []).length).toBe((strip.match(/\}/g) ?? []).length);
    let depth = 0;
    for (const ch of strip) { depth += ch === "{" ? 1 : ch === "}" ? -1 : 0; expect(depth).toBeGreaterThanOrEqual(0); }
    expect(depth).toBe(0);
  });

  it("has one site block per host + the global ACME email", () => {
    const blocks = siteBlocks(rendered);
    expect([...blocks.keys()].sort()).toEqual(["", ...[HOSTS.PROOF_HOST, HOSTS.TRY_HOST, HOSTS.SELLERS_HOST, HOSTS.GUARDIAN_HOST, HOSTS.LANDING_HOST]].sort());
    expect(blocks.get("")).toContain(`email ${HOSTS.ACME_EMAIL}`);
  });

  it("keeps the explorer at the proof host ROOT (judge links #/proof, #/proof/card/<hash>, #/try) + public /api", () => {
    const proof = siteBlocks(rendered).get(HOSTS.PROOF_HOST)!;
    expect(proof).toMatch(/handle \{\s*\n\s*root \* \/var\/lib\/chainpe\/web\n/);
    expect(proof).toContain("file_server");
    expect(proof).not.toMatch(/landing/);
    expect(proof).toMatch(/handle_path \/api\/\* \{[\s\S]*?@public path \/v1\/public\/\*[\s\S]*?reverse_proxy @public 127\.0\.0\.1:8870[\s\S]*?respond 404/);
    expect(proof).toMatch(/@snapshot path \/data\/\*\/latest\.json/);
  });

  it("serves the landing on its own host from /var/lib/chainpe/landing", () => {
    const landing = siteBlocks(rendered).get(HOSTS.LANDING_HOST)!;
    expect(landing).toContain("root * /var/lib/chainpe/landing");
    expect(landing).toContain("file_server");
    expect(landing).toMatch(/try_files \{path\} \{path\}\.html \{path\}\/index\.html/);
    expect(landing).not.toMatch(/reverse_proxy/);
  });

  it("keeps the /try sandbox, guardian and seller routes", () => {
    const b = siteBlocks(rendered);
    expect(b.get(HOSTS.TRY_HOST)).toMatch(/reverse_proxy 127\.0\.0\.1:8890 \{\s*header_up X-Forwarded-For \{remote_host\}/);
    expect(b.get(HOSTS.GUARDIAN_HOST)).toContain("reverse_proxy 127.0.0.1:8870");
    const sellers = b.get(HOSTS.SELLERS_HOST)!;
    for (const [slug, port] of [["kr-market-data", 8811], ["translate-en-kr", 8812], ["sanctions-screen", 8813], ["translate-en-kr-direct", 8814], ["kr-market-data-direct", 8818], ["sanctions-screen-direct", 8819]] as const)
      expect(sellers).toMatch(new RegExp(`handle_path /${slug}/\\* \\{\\s*reverse_proxy 127\\.0\\.0\\.1:${port}`));
  });

  it("refuses a missing, example or malformed host", () => {
    for (const k of HOSTS_KEYS) {
      expect(() => renderCaddyfile(template, { ...HOSTS, [k]: "" })).toThrow(new RegExp(`${k} is missing`));
    }
    expect(() => renderCaddyfile(template, { ...HOSTS, PROOF_HOST: "proof.example.org" })).toThrow(/PROOF_HOST is still an example value/);
    expect(() => renderCaddyfile(template, { ...HOSTS, ACME_EMAIL: "admin@example.org" })).toThrow(/ACME_EMAIL is still an example value/);
    expect(() => renderCaddyfile(template, { ...HOSTS, TRY_HOST: "https://try.chainpe-ci.dev/" })).toThrow(/bare DNS name/);
    expect(() => renderCaddyfile(template, { ...HOSTS, TRY_HOST: HOSTS.PROOF_HOST })).toThrow(/repeated/);
    expect(hostProblems(HOSTS)).toEqual([]);
  });

  it("the example hosts file lists every key and is refused as-is", () => {
    const ex = parseEnvFile(join(TEMPLATE_FILE, "../../hosts.env.example"));
    for (const k of HOSTS_KEYS) expect(ex[k], k).toBeTruthy();
    expect(() => renderCaddyfile(template, ex)).toThrow(/refusing to render/);
  });
});

describe("hosts → build env", () => {
  const file = (text: string) => { const p = join(mkdtempSync(join(tmpdir(), "hosts-")), "hosts.env"); writeFileSync(p, text); return p; };

  it("no hosts file → no vars (builds unchanged)", () => {
    expect(buildEnvFromHosts({}, "/nonexistent/hosts.env")).toEqual({ vars: {}, source: null });
  });
  it("derives NEXT_PUBLIC_APP_URL and VITE_SANDBOX_API_URL; an explicit env var wins", () => {
    const p = file(Object.entries(HOSTS).map(([k, v]) => `${k}=${v}`).join("\n"));
    expect(buildEnvFromHosts({}, p).vars).toEqual({ NEXT_PUBLIC_APP_URL: "https://proof.chainpe-ci.dev", VITE_SANDBOX_API_URL: "https://try.chainpe-ci.dev" });
    expect(buildEnvFromHosts({ VITE_SANDBOX_API_URL: "https://x.dev" }, p).vars).toEqual({ NEXT_PUBLIC_APP_URL: "https://proof.chainpe-ci.dev" });
  });
  it("refuses a hosts file that still has example values", () => {
    expect(() => buildEnvFromHosts({}, file("PROOF_HOST=proof.example.org\nTRY_HOST=try.example.org\n"))).toThrow(/example value/);
  });
});
