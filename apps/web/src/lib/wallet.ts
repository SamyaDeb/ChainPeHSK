/** MetaMask via plain viem (ADR-011 D1): connect, sign EIP-712, send — always on the network's HSK chain (checked first). */
import { createPublicClient, createWalletClient, custom, defineChain, http, type Address, type EIP1193Provider } from "viem";
import type { LedgerNetwork } from "@chainpe/ledger";

declare global {
  interface Window { ethereum?: EIP1193Provider }
}

export function hskChain(net: LedgerNetwork) {
  return defineChain({ id: net.hsk.chainId, name: net.label, nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 }, rpcUrls: { default: { http: net.hsk.rpcs } }, ...(net.hsk.explorer ? { blockExplorers: { default: { name: "Blockscout", url: net.hsk.explorer } } } : {}) });
}

export async function connect(net: LedgerNetwork): Promise<{ account: Address; wallet: ReturnType<typeof createWalletClient>; pub: ReturnType<typeof createPublicClient> }> {
  const eth = window.ethereum;
  if (!eth) throw new Error("No browser wallet found. Install MetaMask, then reload this page.");
  const accounts = (await eth.request({ method: "eth_requestAccounts" })) as Address[];
  if (!accounts[0]) throw new Error("The wallet returned no account.");
  await ensureChain(net);
  const chain = hskChain(net);
  return { account: accounts[0], wallet: createWalletClient({ account: accounts[0], chain, transport: custom(eth) }), pub: createPublicClient({ chain, transport: http(net.hsk.rpcs[0]) }) };
}

/** Switch (or add) the HSK network in the wallet; throws unless the wallet ends up on it. */
export async function ensureChain(net: LedgerNetwork): Promise<void> {
  const eth = window.ethereum!;
  const hex = `0x${net.hsk.chainId.toString(16)}` as const;
  if ((await eth.request({ method: "eth_chainId" })) === hex) return;
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
  } catch (e) {
    if ((e as { code?: number }).code !== 4902) throw e;
    await eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: hex, chainName: net.label, nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 }, rpcUrls: net.hsk.rpcs, ...(net.hsk.explorer ? { blockExplorerUrls: [net.hsk.explorer] } : {}) }] });
  }
  if ((await eth.request({ method: "eth_chainId" })) !== hex) throw new Error(`Switch your wallet to ${net.label} (chain ${net.hsk.chainId}) first.`);
}
