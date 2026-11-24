#!/usr/bin/env node
// A recorded-contract stand-in for the `onchainos` CLI (tests only): answers exactly the recorded shapes and logs argv.
import { appendFileSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
const argv = process.argv.slice(2);
if (process.env.FAKE_OKX_ARGV_LOG) appendFileSync(process.env.FAKE_OKX_ARGV_LOG, JSON.stringify(argv) + "\n");
const acct = privateKeyToAccount(process.env.FAKE_OKX_KEY);
if (argv[0] === "--version") { console.log("onchainos 2.3.1"); process.exit(0); }
if (argv[0] === "wallet" && argv[1] === "status") { console.log(JSON.stringify({ ok: true, data: { addresses: [{ address: acct.address, chainIndex: "11155111" }] } })); process.exit(0); }
if (argv[0] === "wallet" && argv[1] === "sign-message") {
  if (process.env.FAKE_OKX_EXPIRED) { console.log(JSON.stringify({ ok: false, error: "session expired, please login again" })); process.exit(0); }
  const t = JSON.parse(argv[argv.indexOf("--message") + 1]);
  const msg = Object.fromEntries(Object.entries(t.message).map(([k, v]) => [k, typeof v === "string" && /^\d+$/.test(v) ? BigInt(v) : v]));
  const sig = await acct.signTypedData({ ...t, message: msg });
  console.log(JSON.stringify({ ok: true, data: [{ signature: sig }] }));
  process.exit(0);
}
console.error("unknown command"); process.exit(2);
