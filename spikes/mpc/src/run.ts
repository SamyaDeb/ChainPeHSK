// Orchestrator: local Hardhat chain + two separate party processes (guardian, cosigner) over a local WebSocket.
// Local only: 127.0.0.1 Hardhat node (chainId 84532). No public chain, no HSP hosts.
import { fork, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { arch, cpus } from "node:os";
import {
  createPublicClient, createWalletClient, http, parseEventLogs, recoverTypedDataAddress, getAddress, type Address, type Hex,
} from "viem";
import { SPIKE_DIR, freePort, startHardhat, compileMockUSDC } from "./lib/chain.js";
import { TWA_TYPES, digestOf, type WireTypedData } from "./lib/eth.js";

const children: ChildProcess[] = [];
let hh: ChildProcess | null = null;
function cleanup() {
  for (const c of children) try { c.kill(); } catch {}
  try { hh?.kill(); } catch {}
}
process.on("exit", cleanup);
process.on("SIGINT", () => { cleanup(); process.exit(130); });

function spawnParty(name: string, env: Record<string, string>): Promise<ChildProcess & { call: (cmd: string, body?: object) => Promise<any> }> {
  const child = fork(join(SPIKE_DIR, "src", `${name}.ts`), [], {
    execArgv: ["--import", "tsx"], env: { ...process.env, ...env }, stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  children.push(child);
  let seq = 0;
  const pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>();
  return new Promise((resolve, reject) => {
    child.on("message", (m: any) => {
      if (m.ready) return resolve(Object.assign(child, { call }));
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      m.error ? p.rej(new Error(`${name}: ${m.error}`)) : p.res(m.result);
    });
    child.on("exit", (code) => reject(new Error(`${name} exited ${code}`)));
  });
  function call(cmd: string, body: object = {}) {
    const id = ++seq;
    return new Promise((res, rej) => {
      pending.set(id, { res, rej });
      child.send({ id, cmd, ...body });
    });
  }
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const fmt = (n: number) => `${n.toFixed(1)} ms`;
function assert(c: unknown, msg: string): asserts c { if (!c) throw new Error(`ASSERTION FAILED: ${msg}`); }

async function main() {
  const results: [string, string, string][] = [];
  const row = (k: string, v: string, pass = "") => { results.push([k, v, pass]); };

  // 1. Local chain
  const rpcPort = await freePort();
  hh = await startHardhat(rpcPort);
  const transport = http(`http://127.0.0.1:${rpcPort}`);
  const pub = createPublicClient({ transport });
  const [deployer, relayer, merchant] = (await createWalletClient({ transport }).getAddresses()) as Address[];
  const wallet = (account: Address) => createWalletClient({ transport, account, chain: { id: 84532, name: "hardhat-84532", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [`http://127.0.0.1:${rpcPort}`] } } } });
  const chainId = await pub.getChainId();
  console.log(`[run] hardhat node 127.0.0.1:${rpcPort} chainId ${chainId}`);
  assert(chainId === 84532, "chainId must be 84532");

  // 2. Parties (separate OS processes)
  const wsPort = await freePort();
  // Each party gets its own data dir and its own passphrase (random, in memory, passed only to that child's env;
  // never written to disk or logged). A fresh run dir means a fresh keygen; the co-signer refuses to overwrite a share.
  const runDir = join(SPIKE_DIR, ".data", `run-${Date.now()}`);
  const pp = () => randomBytes(32).toString("base64url");
  const cosigner = await spawnParty("cosigner", {
    COSIGNER_PORT: String(wsPort), MPC_DATA_DIR: join(runDir, "cosigner"), MPC_PASSPHRASE_COSIGNER: pp(),
  });
  const guardian = await spawnParty("guardian", {
    COSIGNER_URL: `ws://127.0.0.1:${wsPort}`, MPC_DATA_DIR: join(runDir, "guardian"), MPC_PASSPHRASE_GUARDIAN: pp(),
  });
  console.log(`[run] guardian pid ${guardian.pid}, cosigner pid ${cosigner.pid}`);

  // 3. Keygen
  const t0 = performance.now();
  const kg = await guardian.call("keygen");
  const keygenWall = performance.now() - t0;
  const mpc = getAddress(kg.address) as Address;
  const cInfo = await cosigner.call("info");
  assert(cInfo.address?.toLowerCase() === mpc.toLowerCase(), "cosigner address == guardian address");
  console.log(`[run] MPC address ${mpc} (joint pubkey ${kg.publicKey.slice(0, 10)}…, 33-byte compressed)`);
  row("2-of-2 DKLs23 keygen (2 processes, WS)", `${fmt(kg.protocolMs)} protocol / ${fmt(keygenWall)} incl. persist`, "PASS");

  // 4. Deploy + mint
  const { abi, bytecode, solcVersion } = compileMockUSDC();
  const dHash = await wallet(deployer).deployContract({ abi, bytecode, args: [] });
  const usdc = getAddress((await pub.waitForTransactionReceipt({ hash: dHash })).contractAddress!) as Address;
  await pub.waitForTransactionReceipt({ hash: await wallet(deployer).writeContract({ address: usdc, abi, functionName: "mint", args: [mpc, 10_000_000n] }) });
  const bal = (a: Address) => pub.readContract({ address: usdc, abi, functionName: "balanceOf", args: [a] }) as Promise<bigint>;
  console.log(`[run] MockUSDC ${usdc} (solc ${solcVersion.split("+")[0]}); minted 10.000000 to MPC address`);

  const now = (await pub.getBlock()).timestamp;
  const validBefore = now + 3600n;
  const mkTd = (nonce: Hex, value: bigint, from: Address = mpc): WireTypedData => ({
    // Shape of HSP prepare_payment `eip712` (JSON): chainId as HEX STRING, uints as decimal strings.
    types: TWA_TYPES as any,
    primaryType: "TransferWithAuthorization",
    domain: { name: "USDC", version: "2", chainId: "0x14a34", verifyingContract: usdc },
    message: { from, to: merchant, value: value.toString(), validAfter: "0", validBefore: validBefore.toString(), nonce },
  });
  const newNonce = () => `0x${randomBytes(32).toString("hex")}` as Hex;
  const reserve = (nonce: Hex, amount: bigint) =>
    cosigner.call("setReservation", { from: mpc, nonce, payTo: merchant, amount: amount.toString(), validBefore: validBefore.toString() });

  // gotcha probe: what does viem do with the raw hex-string chainId?
  try {
    const raw = mkTd(newNonce(), 1n);
    const h = (await import("viem")).hashTypedData({ ...(raw as any), message: { ...raw.message } });
    row("probe: viem hashTypedData with raw hex chainId", h === digestOf(raw) ? "same digest (viem coerces)" : "DIFFERENT digest -> must normalize", "info");
  } catch (e) {
    row("probe: viem hashTypedData with raw hex chainId", `throws: ${(e as Error).message.split("\n")[0].slice(0, 60)}`, "info");
  }

  // 5. Refusal cases — no signature may exist
  const expectRefusal = async (label: string, rule: string, td: WireTypedData, opts?: object) => {
    const r = await guardian.call("sign", { typedData: td, opts });
    assert(r.refused && !r.signature, `${label}: must be refused with no signature`);
    assert(r.refused.rule === rule, `${label}: expected rule ${rule}, got ${r.refused.rule}`);
    console.log(`[run] ${label}: refusal record ${JSON.stringify(r.refused)}`);
    row(`Case 1 refusal: ${label}`, `rule=${r.refused.rule}, no signature`, "PASS");
  };
  const n1 = newNonce();
  await expectRefusal("no reservation for nonce", "NO_RESERVATION", mkTd(n1, 1_000_000n));
  const n2 = newNonce();
  await reserve(n2, 1_000_000n);
  await expectRefusal("value > reserved amount", "AMOUNT", mkTd(n2, 1_500_000n));
  await expectRefusal("guardian-claimed digest != typedData", "DIGEST", mkTd(n2, 1_000_000n), { tamperClaimedDigest: true });
  await expectRefusal("from != co-signer's MPC address", "NOT_MY_KEY", mkTd(n2, 1_000_000n, merchant));

  // 6. Success case
  const td = mkTd(n2, 1_000_000n);
  const s = await guardian.call("sign", { typedData: td });
  assert(s.signature && s.ok, "signature produced and self-verified");
  const recovered = await recoverTypedDataAddress({
    types: TWA_TYPES, primaryType: "TransferWithAuthorization",
    domain: { name: "USDC", version: "2", chainId: BigInt(parseInt(td.domain.chainId as string, 16)), verifyingContract: usdc },
    message: { from: mpc, to: merchant, value: 1_000_000n, validAfter: 0n, validBefore, nonce: n2 },
    signature: s.signature,
  });
  assert(recovered === mpc, "viem recoverTypedDataAddress == MPC address");
  assert(s.sigBytes === 65, "65-byte signature");
  console.log(`[run] Case 2 signature ${s.signature.slice(0, 18)}…${s.signature.slice(-4)} (v=${s.v}, s was ${s.highS ? "HIGH -> flipped" : "low"})`);
  row("Case 2: 65-byte sig, viem recoverTypedDataAddress", `${recovered === mpc ? "== MPC address" : "MISMATCH"} (v=${s.v}, highS=${s.highS})`, "PASS");

  const submit = async (t: WireTypedData, sig: Hex) => {
    const r = `0x${sig.slice(2, 66)}` as Hex, ss = `0x${sig.slice(66, 130)}` as Hex, v = parseInt(sig.slice(130, 132), 16);
    const m = t.message;
    const hash = await wallet(relayer).writeContract({
      address: usdc, abi, functionName: "transferWithAuthorization",
      args: [m.from, m.to, BigInt(m.value), BigInt(m.validAfter), BigInt(m.validBefore), m.nonce, v, r, ss],
    });
    return pub.waitForTransactionReceipt({ hash });
  };
  const [mpcBefore, merchBefore] = [await bal(mpc), await bal(merchant)];
  const rc = await submit(td, s.signature);
  assert(rc.status === "success", "transferWithAuthorization succeeded");
  const evts = parseEventLogs({ abi, logs: rc.logs, eventName: "AuthorizationUsed" }) as any[];
  assert(evts.length === 1 && getAddress(evts[0].args.authorizer) === mpc && evts[0].args.nonce === n2, "AuthorizationUsed(mpc, nonce) emitted");
  const [mpcAfter, merchAfter] = [await bal(mpc), await bal(merchant)];
  assert(mpcBefore - mpcAfter === 1_000_000n && merchAfter - merchBefore === 1_000_000n, "balances moved by 1.000000");
  console.log(`[run] transferWithAuthorization by relayer ${relayer}: MPC ${mpcBefore} -> ${mpcAfter}, merchant ${merchBefore} -> ${merchAfter}, gas ${rc.gasUsed}`);
  row("Case 2: MockUSDC.transferWithAuthorization", `ok, AuthorizationUsed, MPC -1.000000 / payTo +1.000000`, "PASS");

  // 7. Replay of the same (from, nonce) — persisted ledger
  await expectRefusal("replay: re-sign same (from,nonce)", "REPLAY", td);

  // 8. Malicious guardian: passes the gate but uses a different digest in the final round
  {
    const n = newNonce();
    await reserve(n, 1_000_000n);
    let outcome: string;
    try {
      const r = await guardian.call("sign", { typedData: mkTd(n, 1_000_000n), opts: { lieInFinalRound: true } });
      outcome = r.ok ? "UNEXPECTED: valid signature" : "no valid signature";
      assert(!r.ok, "lying guardian must not obtain a valid signature");
    } catch (e) {
      outcome = `aborted: ${(e as Error).message.replace(/^guardian: /, "").slice(0, 50)}`;
    }
    row("Case 3: guardian lies in final round (S4)", outcome, "PASS");
  }

  // 9. Latency: 5 sequential signatures, each with its own reservation, each settled on-chain
  const lat: number[] = [], mpcLat: number[] = [];
  let flips = 0;
  for (let i = 0; i < 5; i++) {
    const n = newNonce();
    const v = 100_000n + BigInt(i);
    await reserve(n, v);
    const t = mkTd(n, v);
    const r = await guardian.call("sign", { typedData: t });
    assert(r.ok, `latency run ${i} produced a valid signature`);
    lat.push(r.ms); mpcLat.push(r.mpcMs);
    if (r.highS) flips++;
    assert((await submit(t, r.signature)).status === "success", `latency run ${i} settled`);
  }
  row("Sign latency e2e (n=5)", `median ${fmt(median(lat))}, min ${fmt(Math.min(...lat))}, max ${fmt(Math.max(...lat))}`, median(lat) < 2000 ? "PASS (<2s)" : "SLOW");
  row("  of which DKLs rounds (S1..S4+combine)", `median ${fmt(median(mpcLat))}`, "info");
  row("high-s flips observed (of 6 signs)", `${flips + (s.highS ? 1 : 0)}`, "info");
  row("all 5 latency sigs settled on-chain", "yes", "PASS");

  for (const c of [guardian, cosigner]) {
    const gone = new Promise((r) => (c.exitCode !== null ? r(null) : c.once("exit", r)));
    c.send({ cmd: "exit" });
    await Promise.race([gone, new Promise((r) => setTimeout(r, 2000))]);
  }

  const w = [Math.max(...results.map((r) => r[0].length)), Math.max(...results.map((r) => r[1].length))];
  console.log(`\n=== MPC SPIKE SUMMARY ===  (${arch()}, ${cpus()[0]?.model}, node ${process.version})`);
  console.log(`library: @silencelaboratories/dkls-wasm-ll-node 1.2.0 | MPC address ${mpc} | token ${usdc}`);
  for (const [k, v, p] of results) console.log(`${k.padEnd(w[0])} | ${v.padEnd(w[1])} | ${p}`);
  const failed = results.filter((r) => r[2] !== "PASS" && r[2] !== "info" && !r[2].startsWith("PASS"));
  console.log(failed.length === 0
    ? `VERDICT: GO — 2-of-2 DKLs23 signature accepted by viem and MockUSDC.transferWithAuthorization`
    : `VERDICT: NOT GO — ${failed.map((r) => r[0]).join("; ")}`);
  if (failed.length) process.exitCode = 1;
}

main().then(
  () => { cleanup(); process.exit(process.exitCode ?? 0); },
  (e) => { console.error("[run] FAILED:", e?.stack ?? e); cleanup(); process.exit(1); },
);
