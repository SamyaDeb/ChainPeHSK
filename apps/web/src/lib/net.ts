/** The network this static build shows (build-time: VITE_NETWORK = rehearsal | testnet | mainnet) and safe link helpers. */
import type { LedgerNetwork } from "@chainpe/ledger";

// HSK mainnet (177) is live since 2026-11-30: it is the default; testnet / rehearsal builds name themselves (VITE_NETWORK).
export const NETWORK = (import.meta.env.VITE_NETWORK as string | undefined) ?? "mainnet";
/** Production builds hide the mock-rehearsal counter unless VITE_SHOW_MOCK=1 (Phase 4 §2; ADR-012 B9). The local
 *  rehearsal build shows it (everything there is a rehearsal). */
export const SHOW_MOCK = import.meta.env.DEV || import.meta.env.VITE_SHOW_MOCK === "1" || NETWORK === "rehearsal";
/** ADR-012 B4: sha256 of network.json, pinned at build time by `npm run web:build` (contract addresses decide what a row is
 *  verified against — a swapped file must not be accepted). */
export const NETWORK_SHA256 = (import.meta.env.VITE_NETWORK_SHA256 as string | undefined) ?? "";
export let networkPinned = false;

export async function loadNetwork(): Promise<LedgerNetwork> {
  const r = await fetch(`./data/${NETWORK}/network.json`, { cache: "no-store" });
  if (!r.ok) throw new Error(`network config ./data/${NETWORK}/network.json missing (run npm run ledger:cron -- --config-only)`);
  const text = await r.text();
  if (NETWORK_SHA256) {
    const got = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (got !== NETWORK_SHA256) throw new Error("network.json does not match the configuration pinned into this build — refusing to verify against it");
    networkPinned = true;
  }
  const n = JSON.parse(text) as LedgerNetwork;
  if (n.schema !== 1 || n.name !== NETWORK) throw new Error(`network config is for "${n.name}", this build shows "${NETWORK}"`);
  return n;
}

const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const ADDR = /^0x[0-9a-fA-F]{40}$/;

/** Explorer links are built ONLY from validated hex and the network config (never from on-chain strings). */
export function explorerOf(net: LedgerNetwork, chainId: number): string | null {
  if (chainId === net.hsk.chainId) return net.hsk.explorer;
  return net.paymentChains.find((c) => c.chainId === chainId)?.explorer ?? null;
}
export function txUrl(net: LedgerNetwork, chainId: number, tx: string | undefined): string | null {
  const base = explorerOf(net, chainId);
  return base && tx && HEX32.test(tx) ? `${base}/tx/${tx}` : null;
}
export function addressUrl(net: LedgerNetwork, chainId: number, a: string | undefined): string | null {
  const base = explorerOf(net, chainId);
  return base && a && ADDR.test(a) ? `${base}/address/${a}` : null;
}
/** Only https: URLs from untrusted data (registration files) ever become links. */
export function safeHttpsUrl(u: unknown): string | null {
  if (typeof u !== "string") return null;
  try {
    const x = new URL(u);
    return x.protocol === "https:" ? x.toString() : null;
  } catch {
    return null;
  }
}
export function chainName(net: LedgerNetwork, chainId: number): string {
  if (chainId === net.hsk.chainId) return net.name === "rehearsal" ? "HSK (local rehearsal)" : net.hsk.chainId === 177 ? "HSK mainnet" : "HSK testnet";
  return net.paymentChains.find((c) => c.chainId === chainId)?.name ?? `chain ${chainId}`;
}
export const usd = (raw: string | bigint): string => (Number(BigInt(raw)) / 1e6).toFixed(2);
export const short = (h?: string) => (h ? `${h.slice(0, 8)}…${h.slice(-6)}` : "—");
