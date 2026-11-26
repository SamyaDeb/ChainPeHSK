/** HSP configuration from env (docs/ROADMAP.md §5). Switching mock ↔ live is configuration only. */
import { parseEgressProxy, parseIpFamily, type EgressProxy, type IpFamily } from "./family-fetch.js";

export type HspMode = "mock" | "live";

export interface HspConfig {
  mode: HspMode;
  /** Live server (IP-allowlisted). Only used when mode = live. */
  liveUrl: string;
  /** Local hsp-mock. */
  mockUrl: string;
  /** Team attribution label, one constant everywhere (HSP-INTEGRATION §4). */
  merchantName: string;
  /** ADR-010 B18: pin every live HSP connection to IPv4 or IPv6 (`HSP_IP_FAMILY`); unset = the OS chooses. */
  ipFamily?: IpFamily;
  /** ADR-026: send every live HSP call through this SOCKS5 proxy (`HSP_EGRESS_PROXY`, e.g. an ssh -D tunnel to the VPS). */
  egressProxy?: EgressProxy;
}

export const DEFAULT_LIVE_URL = "https://mcp-qa.hashkeymerchant.com/";
export const DEFAULT_MOCK_URL = "http://127.0.0.1:8787/";
/** `_meta` key the mock sets on every CallToolResult (ADR-002 (d)). */
export const MOCK_META_KEY = "io.chainpe/mock";

export function loadHspConfig(env: Record<string, string | undefined> = process.env): HspConfig {
  const mode = (env.HSP_MODE ?? "mock").trim();
  if (mode !== "mock" && mode !== "live") throw new Error(`HSP_MODE must be mock | live, got "${mode}"`);
  return {
    mode,
    liveUrl: env.HSP_MCP_URL || DEFAULT_LIVE_URL,
    mockUrl: env.HSP_MOCK_URL || DEFAULT_MOCK_URL,
    merchantName: env.HSP_MERCHANT_NAME || "ChainPe",
    ...(parseIpFamily(env.HSP_IP_FAMILY) ? { ipFamily: parseIpFamily(env.HSP_IP_FAMILY)! } : {}),
    ...(parseEgressProxy(env.HSP_EGRESS_PROXY) ? { egressProxy: parseEgressProxy(env.HSP_EGRESS_PROXY)! } : {}),
  };
}
