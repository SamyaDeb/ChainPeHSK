/**
 * Testnet funding from ONE parent ("funder") wallet.
 *
 *   npm run fund:roles                 creates FUNDER_PRIVATE_KEY in .env if missing (backup first, never overwrites,
 *                                      never prints it), prints the funder address + what to send to it, and the plan
 *   npm run fund:roles -- --send [--chain 133|84532]   (optionally one chain only)
 *   npm run fund:roles -- --send       tops every role below its floor up to its target (only the shortfall)
 *   npm run fund:roles -- --auto       ADR-013 A2 pre-flight step of the testnet e2e entry points: nothing to do → exit 0;
 *                                      shortfall within the caps and the funder can pay → send; funder short → exit 3
 *                                      with ONE message naming the funder and the exact amount
 *   … --sepolia                        Phase 7 A3: ALSO plan Eth Sepolia (11155111; the MPC payer's test USDC + the mock
 *                                      relayer and payment writer gas). Opt-in, so an unfunded Sepolia never stops the
 *                                      Base Sepolia runs; `--chain 11155111` implies it.
 *
 * Chains: HSK testnet 133 (native HSK), Base Sepolia 84532 and Eth Sepolia 11155111 (native ETH + Circle test USDC). Nothing else — every
 * tx goes through TxSender (chain-id allowlist checked against the RPC before signing, session spend ledger).
 * Hard caps for this script (on top of TxSender's): ≤ 2 HSK, ≤ 0.02 ETH per payment testnet, ≤ 10 USDC sent per run. The plan itself is the
 * pure `planFunding` (scripts/lib/fund-plan.ts, unit-tested); TxSender's spend ledger counts the value sent (ADR-010).
 */
import { createPublicClient, encodeFunctionData, formatEther, formatUnits, http, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { TxSender, SpendLedger } from "@chainpe/node-kit";
import { ROLES, MPC_PAYER_ROLE, SEPOLIA_ROLES, SEPOLIA_MPC_PAYER, BASE_SEPOLIA, ETH_SEPOLIA, HSK_TESTNET, PUBLIC_USDC, ENV_FILE, loadEnv, rpcs, roleAddress, rehearsal, type RoleDef } from "./lib/profile.js";
import { mpcAddress, paths } from "./lib/stack.js";
import { addMissing, newKey } from "./lib/envfile.js";
import { assertWithinCaps, decideTopUp, parseOnlyChain, planFunding, type FundCaps, type FundRole } from "./lib/fund-plan.js";

const AUTO = process.argv.includes("--auto");
const SEND = process.argv.includes("--send") || AUTO;
const ONLY_CHAIN = parseOnlyChain(process.argv, [HSK_TESTNET, BASE_SEPOLIA, ETH_SEPOLIA]); // e.g. --chain 133: only fund that chain
const SEPOLIA = process.argv.includes("--sepolia") || ONLY_CHAIN === ETH_SEPOLIA;
const CAPS: FundCaps = { native: { [HSK_TESTNET]: 2n * 10n ** 18n, [BASE_SEPOLIA]: 2n * 10n ** 16n, [ETH_SEPOLIA]: 2n * 10n ** 16n }, usdc: 10_000_000n };
const SYMBOL: Record<number, string> = { [HSK_TESTNET]: "HSK", [BASE_SEPOLIA]: "ETH", [ETH_SEPOLIA]: "ETH" };
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"]);

async function main(): Promise<void> {
  if (rehearsal()) {
    if (AUTO) return console.log("pre-flight top-up: local rehearsal — the rehearsal nodes fund every role themselves");
    throw new Error("fund-roles is for testnet only (rehearsal nodes fund themselves)");
  }
  const created = addMissing(ENV_FILE, { FUNDER_PRIVATE_KEY: newKey() }, "testnet funder (fund-roles.ts)");
  const env = loadEnv();
  const funderKey = env.FUNDER_PRIVATE_KEY as Hex;
  const funder = privateKeyToAccount(funderKey).address;
  const r = rpcs(env);
  const chains = [HSK_TESTNET, BASE_SEPOLIA, ...(SEPOLIA ? [ETH_SEPOLIA] : [])];
  const rpcOf: Record<number, string[]> = { [HSK_TESTNET]: r.hsk, [BASE_SEPOLIA]: r.base, [ETH_SEPOLIA]: r.sepolia };
  if (SEPOLIA && !r.sepolia[0]) throw new Error("--sepolia: no Eth Sepolia RPC in this profile (SEPOLIA_RPC_URL)");
  const pub: Record<number, PublicClient> = Object.fromEntries(chains.map((c) => [c, createPublicClient({ transport: http(rpcOf[c]![0]!, { timeout: 10_000 }) }) as PublicClient]));
  const usdcChains = [BASE_SEPOLIA, ...(SEPOLIA ? [ETH_SEPOLIA] : [])];
  const usdcBal = (a: Address, cid: number) => pub[cid]!.readContract({ address: PUBLIC_USDC[cid] as Address, abi: ERC20, functionName: "balanceOf", args: [a] }) as Promise<bigint>;

  // the recipients: our own roles only (+ the MPC payer, whose address comes from the share store)
  const roles: FundRole[] = [];
  const add = (d: RoleDef, to: Address | undefined) => {
    if (to && (d.native || d.usdc)) roles.push({ role: d.role, to, ...(d.native ? { native: d.native } : {}), ...(d.nativeTarget ? { nativeTarget: d.nativeTarget } : {}), ...(d.usdc ? { usdc: d.usdc } : {}), ...(d.usdcTarget ? { usdcTarget: d.usdcTarget } : {}) });
  };
  for (const d of [...ROLES, ...(SEPOLIA ? SEPOLIA_ROLES : [])]) add(d, roleAddress(env, d));
  const mpc = mpcAddress();
  if (mpc) for (const d of [MPC_PAYER_ROLE, ...(SEPOLIA ? [SEPOLIA_MPC_PAYER] : [])]) add(d, mpc);
  // read every balance first, then plan purely
  const nat = new Map<string, bigint>();
  const usd = new Map<string, bigint>();
  for (const x of roles) {
    for (const cid of Object.keys(x.native ?? {})) if (pub[Number(cid)]) nat.set(`${cid}:${x.to}`, await pub[Number(cid)]!.getBalance({ address: x.to }));
    for (const cid of usdcChains) if (x.usdc?.[cid] !== undefined) usd.set(`${cid}:${x.to}`, await usdcBal(x.to, cid));
  }
  const plan = planFunding({
    roles, funder, chains, usdcChainId: BASE_SEPOLIA, usdcChainIds: usdcChains, ...(ONLY_CHAIN !== undefined ? { onlyChain: ONLY_CHAIN } : {}),
    nativeBalance: (cid, a) => nat.get(`${cid}:${a}`) ?? 0n, usdcBalance: (a, cid) => usd.get(`${cid}:${a}`) ?? 0n,
  });
  const items = plan.items;
  const fNative: Record<number, bigint> = {};
  const fUsdc: Record<number, bigint> = {};
  for (const c of chains) fNative[c] = await pub[c]!.getBalance({ address: funder });
  for (const c of usdcChains) fUsdc[c] = await usdcBal(funder, c);
  const fmtNative = (o: Record<number, bigint>) => chains.map((c) => `${formatEther(o[c] ?? 0n)} ${SYMBOL[c]} @${c}`).join(" · ");
  const fmtUsdc = (o: Record<number, bigint>) => usdcChains.map((c) => `${formatUnits(o[c] ?? 0n, 6)} USDC @${c}`).join(" · ");

  console.log(`Funder wallet${created.length ? " (new key written to .env)" : ""}: ${funder}`);
  console.log(`  balance: ${fmtNative(fNative)} · ${fmtUsdc(fUsdc)}`);
  console.log(`  needed : ${fmtNative(plan.needNative)} (+ gas) · ${fmtUsdc(plan.needUsdcByChain)}`);
  console.log("Plan:");
  for (const i of items) console.log(`  ${i.role.padEnd(22)} ${i.to}  ${i.kind === "usdc" ? `${formatUnits(i.amount, 6)} USDC` : `${formatEther(i.amount)} ${SYMBOL[i.chainId]}`} @${i.chainId}`);
  if (!items.length) return console.log("  nothing to do — every role is funded");
  if (!SEND) return console.log("\nDry run. Fund the funder, then: npm run fund:roles -- --send");
  if (AUTO) {
    // worst-case gas per funding tx: 133 ≈ 21 k–60 k gas at ≤ 2 gwei; 84532 ≈ 60 k gas at ≤ 0.1 gwei
    // worst case on Eth Sepolia: ≈ 60 k gas at ≤ 30 gwei
    const d = decideTopUp({
      plan, funder, funderNative: fNative, funderUsdc: fUsdc[BASE_SEPOLIA] ?? 0n, funderUsdcByChain: fUsdc, caps: CAPS,
      gasPerTx: { [HSK_TESTNET]: 120_000_000_000_000n, [BASE_SEPOLIA]: 6_000_000_000_000n, [ETH_SEPOLIA]: 1_800_000_000_000_000n },
      fmt: (cid, kind, v) => (kind === "usdc" ? `${formatUnits(v, 6)} USDC on ${cid}${cid === ETH_SEPOLIA ? " (Eth Sepolia: https://faucet.circle.com)" : ""}` : `${formatEther(v)} ${SYMBOL[cid]} on ${cid}`),
    });
    console.log(`\npre-flight top-up: ${d.message}`);
    if (d.action === "stop") process.exit(3);
  }

  assertWithinCaps(plan, CAPS);
  const spend = new SpendLedger(paths().spendFile);
  const senders: Record<number, TxSender> = Object.fromEntries(chains.map((c) => [c, new TxSender({ name: `funder@${c}`, key: funderKey, chainId: c, rpcUrls: rpcOf[c]!, spend, pendingFile: `${paths().shared}/funder-${c}.pending.json` })]));
  let failed = 0;
  for (const i of items) {
    const label = `fund ${i.role} ${i.kind}`;
    try {
      const res = i.kind === "native"
        ? await senders[i.chainId]!.send({ to: i.to, value: i.amount, label })
        : await senders[i.chainId]!.send({ to: PUBLIC_USDC[i.chainId] as Address, data: encodeFunctionData({ abi: ERC20, functionName: "transfer", args: [i.to, i.amount] }), label });
      console.log(`  ${res.status === "success" ? "✓" : "✗"} ${label}  ${res.txHash}`);
      if (res.status !== "success") failed++;
    } catch (e) {
      failed++;
      console.log(`  ✗ ${label}  ${(e as Error).message.split("\n")[0]}`);
    }
  }
  console.log(failed ? `\n${failed} transfer(s) failed — top up the funder and re-run (only shortfalls are sent)` : "\nall roles funded — run: npm run preflight");
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error(`fund-roles failed: ${(e as Error).message.split("\n")[0]}`);
  process.exit(1);
});
