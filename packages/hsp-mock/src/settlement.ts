/**
 * How the mock "settles" a submitted payment.
 *  - chain:    a relayer key calls transferWithAuthorization(from,to,value,validAfter,validBefore,nonce,v,r,s) on the
 *              configured chain (local Hardhat MockUSDC in Phase 1). tx_signature is the real local tx hash.
 *  - simulate: a synthetic tx hash; the payment is flagged simulated in the admin view and never touches a chain.
 * LOCAL ONLY: the CLI refuses a non-loopback RPC URL unless explicitly allowed.
 */
import { encodeFunctionData, keccak256, parseSignature, stringToHex, type Address, type Hex } from "viem";
import { TxSender, type SpendLedger } from "@chainpe/node-kit";

export interface BroadcastInput {
  token: Address;
  /** Phase 7 (A3): the payment chain of the accepted token (eip155:<id>) — routes a multi-chain mock to the right relayer */
  chainId?: number;
  authorization: Record<string, unknown>;
  signature: Hex;
}
export interface Broadcast {
  txHash: string;
  simulated: boolean;
  /** Resolves true when included successfully, false when reverted. */
  wait: () => Promise<boolean>;
}
export interface Settlement {
  readonly mode: "chain" | "simulate";
  broadcast(i: BroadcastInput): Promise<Broadcast>;
}

const TWA_ABI = [
  {
    type: "function",
    name: "transferWithAuthorization",
    stateMutability: "nonpayable",
    inputs: [
      { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
      { name: "v", type: "uint8" }, { name: "r", type: "bytes32" }, { name: "s", type: "bytes32" },
    ],
    outputs: [],
  },
] as const;

export function simulateSettlement(): Settlement {
  let n = 0;
  return {
    mode: "simulate",
    async broadcast(i) {
      const txHash = keccak256(stringToHex(`hsp-mock:simulated:${String(i.authorization.nonce)}:${n++}`));
      return { txHash, simulated: true, wait: async () => true };
    },
  };
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/** True for loopback RPC URLs (the only ones the mock relayer may use unless explicitly allowed). */
export function isLoopbackUrl(url: string): boolean {
  return LOOPBACK.has(new URL(url).hostname);
}

export function chainSettlement(opts: { rpcUrl: string; relayerPrivateKey: Hex; chainId: number; allowRemoteRpc?: boolean; spend?: SpendLedger; pendingFile?: string }): Settlement {
  // LOCAL ONLY by default: the mock must never move value on a public chain by accident.
  if (!isLoopbackUrl(opts.rpcUrl) && !opts.allowRemoteRpc) {
    throw new Error(`hsp-mock chain settlement refuses non-loopback RPC ${opts.rpcUrl} (pass allowRemoteRpc to override)`);
  }
  // Every relayer tx goes through the shared TxSender (ADR-007 D3): chain-id allowlist + RPC check before signing,
  // session spend cap (required off-loopback), nonce manager, fees/replacement, confirmation depth.
  const sender = new TxSender({
    key: opts.relayerPrivateKey, chainId: opts.chainId, rpcUrls: [opts.rpcUrl], name: "hsp-mock-relayer",
    ...(opts.spend ? { spend: opts.spend } : {}), ...(opts.pendingFile ? { pendingFile: opts.pendingFile } : {}),
  });
  return {
    mode: "chain",
    async broadcast(i) {
      const a = i.authorization;
      const sig = parseSignature(i.signature);
      const v = sig.v !== undefined ? Number(sig.v) : 27 + (sig.yParity ?? 0);
      // MOCK-ASSUMPTION: the relayer checks the session USDC cap too (idempotent with the Guardian's hold: same id = nonce)
      opts.spend?.holdUsdc(String(a.nonce), opts.chainId, BigInt(String(a.value)), "hsp-mock relayer (HSP mock)");
      const data = encodeFunctionData({
        abi: TWA_ABI, functionName: "transferWithAuthorization",
        args: [a.from as Address, a.to as Address, BigInt(String(a.value)), BigInt(String(a.validAfter)), BigInt(String(a.validBefore)), a.nonce as Hex, v, sig.r, sig.s],
      });
      let resolveHash!: (h: Hex) => void;
      const firstHash = new Promise<Hex>((r) => (resolveHash = r));
      const done = sender.send({ to: i.token, data, label: "hsp-mock transferWithAuthorization (HSP mock)", onSent: (h) => resolveHash(h) });
      const txHash = await Promise.race([firstHash, done.then((r) => r.txHash)]);
      return {
        txHash,
        simulated: false,
        // resolves at the chain's confirmation depth; the final hash may differ from the first if it was replaced
        wait: async () => (await done).status === "success",
      };
    },
  };
}

/**
 * Phase 7 (A3, Eth Sepolia as the second HSP network): one mock serving SEVERAL payment chains. Each chain has its own
 * chain-mode settlement (its own TxSender: chain-id allowlist, nonce manager, confirmation depth); a broadcast is routed
 * by the accepted token's chain id and REFUSED for a chain that is not configured (never sent to the wrong chain).
 */
export function routedSettlement(byChain: ReadonlyMap<number, Settlement>): Settlement {
  if (!byChain.size) throw new Error("routedSettlement needs at least one chain");
  const modes = new Set([...byChain.values()].map((s) => s.mode));
  if (modes.size !== 1) throw new Error("routedSettlement: every chain must use the same settlement mode");
  return {
    mode: [...modes][0]!,
    async broadcast(i) {
      const s = i.chainId === undefined ? (byChain.size === 1 ? [...byChain.values()][0] : undefined) : byChain.get(i.chainId);
      if (!s) throw new Error(`hsp-mock: no settlement configured for payment chain ${i.chainId ?? "(unknown)"} (configured: ${[...byChain.keys()].join(", ")})`);
      return s.broadcast(i);
    },
  };
}

/** `HSP_MOCK_CHAINS="84532=http://…[@0xToken],11155111=http://…[@0xToken]"` → entries (pure; tested). */
export function parseMockChains(v: string): { chainId: number; rpcUrl: string; token?: Address }[] {
  const out: { chainId: number; rpcUrl: string; token?: Address }[] = [];
  for (const part of v.split(",").map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\d+)=(https?:\/\/[^@\s]+?)(?:@(0x[0-9a-fA-F]{40}))?$/.exec(part);
    if (!m) throw new Error(`HSP_MOCK_CHAINS entry "${part}" must be <chainId>=<rpcUrl>[@0xToken]`);
    const chainId = Number(m[1]);
    if (out.some((x) => x.chainId === chainId)) throw new Error(`HSP_MOCK_CHAINS lists chain ${chainId} twice`);
    out.push({ chainId, rpcUrl: m[2]!, ...(m[3] ? { token: m[3] as Address } : {}) });
  }
  return out;
}
