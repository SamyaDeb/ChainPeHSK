#!/usr/bin/env node
// A recorded-contract stand-in for the `onchainos` CLI (tests only): answers exactly the recorded shapes and logs argv.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
const argv = process.argv.slice(2);
if (process.env.FAKE_OKX_ARGV_LOG) appendFileSync(process.env.FAKE_OKX_ARGV_LOG, JSON.stringify(argv) + "\n");
const acct = privateKeyToAccount(process.env.FAKE_OKX_KEY);
if (argv[0] === "--version") { console.log("onchainos 2.3.1"); process.exit(0); }
// onchainos 4.6.13 (live probe 2026-12-01): `wallet status` takes no --format and lists no addresses; `wallet addresses` does
if (argv[0] === "wallet" && argv[1] === "status") {
  if (argv.includes("--format")) { console.error("error: unexpected argument '--format' found"); process.exit(2); }
  console.log(JSON.stringify({ ok: true, data: { accountCount: 1, loggedIn: true } })); process.exit(0);
}
if (argv[0] === "wallet" && argv[1] === "addresses") {
  const c = argv.indexOf("--chain") >= 0 ? argv[argv.indexOf("--chain") + 1] : "11155111";
  console.log(JSON.stringify({ ok: true, data: { accountId: "<id>", accountName: "Account 1", bitcoin: [], evm: [{ address: acct.address, chainIndex: c, chainName: "sepolia_eth" }], solana: [], sui: [], xlayer: [] } }));
  process.exit(0);
}
if (argv[0] === "wallet" && argv[1] === "sign-message") {
  if (process.env.FAKE_OKX_EXPIRED) { console.log(JSON.stringify({ ok: false, error: "session expired, please login again" })); process.exit(0); }
  // K3: answer `confirming` / approval_code_sent FAKE_OKX_CONFIRM times (counter in FAKE_OKX_CONFIRM_STATE), then sign
  if (process.env.FAKE_OKX_CONFIRM) {
    const f = process.env.FAKE_OKX_CONFIRM_STATE;
    const n = f && existsSync(f) ? Number(readFileSync(f, "utf8")) : 0;
    if (n < Number(process.env.FAKE_OKX_CONFIRM)) {
      if (f) writeFileSync(f, String(n + 1));
      console.log(JSON.stringify({ ok: true, data: { status: "confirming", scene: "approval_code_sent" } }));
      process.exit(0);
    }
  }
  const t = JSON.parse(argv[argv.indexOf("--message") + 1]);
  // onchainos 4.6.13 (live probe 2026-12-01): eth_signTypedData_v4 JSON only; without types.EIP712Domain the backend has no hash
  if (argv.includes("eip712") && !t.types?.EIP712Domain) { console.log(JSON.stringify({ ok: false, error: "missing msgHash in gen-msg-hash response" })); process.exit(1); }
  const msg = Object.fromEntries(Object.entries(t.message).map(([k, v]) => [k, typeof v === "string" && /^\d+$/.test(v) ? BigInt(v) : v]));
  const sig = await acct.signTypedData({ ...t, message: msg });
  console.log(JSON.stringify({ ok: true, data: [{ signature: sig }] }));
  process.exit(0);
}
console.error("unknown command"); process.exit(2);
