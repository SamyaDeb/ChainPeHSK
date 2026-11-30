/**
 * `npm run vps:caddy [-- --out <file> | --stdout]` — renders ops/vps/caddy/Caddyfile.template with the hosts from
 * ops/vps/hosts.env (or $CHAINPE_HOSTS_ENV) into ops/vps/caddy/Caddyfile (git-ignored). Refuses (exit 1, nothing
 * written) when a host is missing or still an example value. G6/G9, ADR-029. Touches nothing but that one local file.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { relative } from "node:path";
import { RENDERED_FILE, TEMPLATE_FILE, hostsFilePath, readHosts, renderCaddyfile } from "./lib/hosts.js";

const args = process.argv.slice(2);
const oi = args.indexOf("--out");
const out = oi >= 0 ? args[oi + 1] : RENDERED_FILE;
const file = hostsFilePath();
const hosts = readHosts(file);
if (!hosts) {
  console.error(`vps:caddy REFUSED — ${relative(process.cwd(), file)} not found. cp ops/vps/hosts.env.example ops/vps/hosts.env and fill it in.`);
  process.exit(1);
}
let text: string;
try {
  text = renderCaddyfile(readFileSync(TEMPLATE_FILE, "utf8"), hosts);
} catch (e) {
  console.error(`vps:caddy REFUSED — ${(e as Error).message}`);
  process.exit(1);
}
if (args.includes("--stdout")) process.stdout.write(text);
else {
  if (!out) { console.error("vps:caddy: --out needs a path"); process.exit(1); }
  writeFileSync(out, text);
  console.log(`vps:caddy → ${relative(process.cwd(), out)} (from ${relative(process.cwd(), file)})`);
  console.log(`  explorer  https://${hosts.PROOF_HOST}/#/proof   (GUARDIAN_WEB_ORIGIN = SANDBOX_WEB_ORIGIN = https://${hosts.PROOF_HOST})`);
  console.log(`  landing   https://${hosts.LANDING_HOST}/`);
  console.log(`  /try API  https://${hosts.TRY_HOST}   sellers https://${hosts.SELLERS_HOST}   guardian https://${hosts.GUARDIAN_HOST}`);
  console.log("  check it on the VPS: caddy validate --config /etc/caddy/Caddyfile.chainpe --adapter caddyfile");
}
