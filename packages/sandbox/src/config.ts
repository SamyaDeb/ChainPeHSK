/** Sandbox config — validated, fail-closed (zod via @chainpe/node-kit). The sandbox holds ONLY the sandbox agent key. */
import { address, bool, hex32, loadConfig, minSecret, port, posInt, z } from "@chainpe/node-kit";
import { TURNSTILE_TEST, isTestSecret } from "./captcha.js";
import { DEFAULT_LIMITS } from "./limits.js";

/** Material that must never be visible to the sandbox process (a payer key, an MPC share, co-signer secrets). */
export const FORBIDDEN_IN_SANDBOX = ["PAYER_PRIVATE_KEY", "MPC_SHARE_A_PATH", "MPC_SHARE_A_PASSPHRASE", "COSIGNER_MPC_SHARE_B_PATH", "COSIGNER_MPC_SHARE_B_PASSPHRASE", "COSIGNER_TLS_KEY", "GUARDIAN_HSK_WRITER_KEY", "AGENT_KEY", "PRINCIPAL_KEY", "DEPLOYER_PRIVATE_KEY", "GUARDIAN_PAYMENT_WRITER_KEY", "OKX_MOCK_KEY", "HSP_MOCK_RELAYER_KEY"] as const;

const sellers = z.string().transform((s, ctx) => {
  try {
    const j = JSON.parse(s) as Record<string, { agentId?: unknown; baseUrl?: unknown }>;
    const out: Record<string, { agentId: string; baseUrl: string }> = {};
    for (const [k, v] of Object.entries(j)) {
      if (!/^[a-z0-9-]{1,40}$/.test(k) || typeof v.agentId !== "string" || !/^\d+$/.test(v.agentId) || typeof v.baseUrl !== "string") throw new Error(k);
      new URL(v.baseUrl);
      out[k] = { agentId: v.agentId, baseUrl: v.baseUrl };
    }
    return out;
  } catch {
    ctx.addIssue({ code: "custom", message: 'JSON {"<slug>": {"agentId": "<id>", "baseUrl": "<url>"}}' });
    return z.NEVER;
  }
});

export const sandboxSchema = z
  .object({
    SANDBOX_HOST: z.string().default("127.0.0.1"),
    SANDBOX_PORT: port.default(8890),
    SANDBOX_NETWORK: z.enum(["rehearsal", "testnet", "mainnet"]).default("testnet"),
    SANDBOX_AGENT_KEY: hex32,
    SANDBOX_MANDATE_ID: hex32,
    GUARDIAN_URL: z.string().url(),
    GUARDIAN_API_TOKEN: minSecret(32),
    HSK_RPC_URL: z.string().url(),
    HSK_CHAIN_ID: posInt,
    IDENTITY_REGISTRY: address,
    REPUTATION_REGISTRY: address,
    RECEIPT_REGISTRY: address,
    MANDATE_REGISTRY: address,
    HSK_FROM_BLOCK: z.coerce.number().int().min(0).default(0),
    TRUSTED_GUARDIANS: z.string().default(""),
    SANDBOX_SELLERS: sellers,
    TURNSTILE_SECRET: z.string().optional(),
    TURNSTILE_SITE_KEY: z.string().optional(),
    /** use Cloudflare's official always-pass TEST keys (labelled; refused on mainnet) */
    SANDBOX_TURNSTILE_TEST: bool.default(false),
    TURNSTILE_HOSTNAME: z.string().optional(),
    SANDBOX_WEB_ORIGIN: z.string().url().optional(),
    SANDBOX_PAUSED: bool.default(false),
    SANDBOX_DATA_DIR: z.string().default(".data/sandbox"),
    SANDBOX_TRUST_PROXY: bool.default(false),
    SANDBOX_LOCAL: bool.default(false),
    HSP_MODE: z.enum(["mock", "live"]).default("mock"),
    SANDBOX_SIGNER_LABEL: z.string().regex(/^(mpc|local|okx)( \(.{1,40}\))?$/).default("mpc"),
    SANDBOX_LIMIT_IP_HOUR: posInt.default(DEFAULT_LIMITS.perIpHour),
    SANDBOX_LIMIT_IP_DAY: posInt.default(DEFAULT_LIMITS.perIpDay),
    SANDBOX_LIMIT_GLOBAL_HOUR: posInt.default(DEFAULT_LIMITS.globalHour),
    SANDBOX_LIMIT_GLOBAL_DAY: posInt.default(DEFAULT_LIMITS.globalDay),
    SANDBOX_MAX_IN_FLIGHT: posInt.default(DEFAULT_LIMITS.maxInFlight),
  })
  .passthrough()
  .superRefine((e, ctx) => {
    const bad = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    for (const k of FORBIDDEN_IN_SANDBOX) if ((e as Record<string, unknown>)[k]) bad(k, "must never be in the sandbox's environment (it holds only the sandbox agent key)");
    if (!e.SANDBOX_TURNSTILE_TEST && (!e.TURNSTILE_SECRET || !e.TURNSTILE_SITE_KEY)) bad("TURNSTILE_SECRET", "set TURNSTILE_SECRET + TURNSTILE_SITE_KEY, or SANDBOX_TURNSTILE_TEST=yes for Cloudflare's test keys");
    const testKey = e.SANDBOX_TURNSTILE_TEST || (e.TURNSTILE_SECRET ? isTestSecret(e.TURNSTILE_SECRET) : false);
    if (e.SANDBOX_NETWORK === "mainnet" && testKey) bad("TURNSTILE_SECRET", "mainnet needs real Turnstile keys (the test keys pass every visitor)");
    if (e.SANDBOX_NETWORK === "mainnet" && e.SANDBOX_LOCAL) bad("SANDBOX_LOCAL", "not on mainnet");
    if (e.SANDBOX_NETWORK === "mainnet" && !e.TURNSTILE_HOSTNAME) bad("TURNSTILE_HOSTNAME", "mainnet pins the captcha to the /try host (ADR-019 a-L5)");
  });

export type SandboxConfig = z.output<typeof sandboxSchema> & { turnstileSecret: string; turnstileSiteKey: string; trustedGuardians: `0x${string}`[] };

export function loadSandboxConfig(env: Record<string, string | undefined> = process.env): SandboxConfig {
  const c = loadConfig("sandbox", sandboxSchema, env);
  const trusted = c.TRUSTED_GUARDIANS.split(",").map((s) => s.trim()).filter(Boolean);
  if (!trusted.every((a) => /^0x[0-9a-fA-F]{40}$/.test(a))) throw new Error("sandbox: TRUSTED_GUARDIANS must be comma-separated addresses");
  return {
    ...c,
    turnstileSecret: c.SANDBOX_TURNSTILE_TEST ? TURNSTILE_TEST.secretPass : c.TURNSTILE_SECRET!,
    turnstileSiteKey: c.SANDBOX_TURNSTILE_TEST ? TURNSTILE_TEST.siteKeyPass : c.TURNSTILE_SITE_KEY!,
    trustedGuardians: trusted as `0x${string}`[],
  };
}
