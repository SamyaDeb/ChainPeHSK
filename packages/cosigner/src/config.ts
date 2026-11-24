/** Co-signer config — read ONLY from its own env file (.env.cosigner) / environment; never the Guardian's. */
import { resolve } from "node:path";
import { address, bool, chainTiming, hasChainTiming, isLoopbackUrl, loadConfig, minSecret, port, posInt, z } from "@chainpe/node-kit";

export const cosignerSchema = z.object({
  COSIGNER_DATA_DIR: z.string().default("packages/cosigner/.data"),
  COSIGNER_MPC_SHARE_B_PATH: z.string().optional(),
  COSIGNER_MPC_SHARE_B_PASSPHRASE: minSecret(16),
  COSIGNER_HSK_RPC_URL: z.string().url(),
  COSIGNER_HSK_RPC_URL_2: z.string().url().optional(),
  COSIGNER_HSK_CHAIN_ID: posInt.optional(),
  /** Own read-only RPCs of the payment chains ("84532=https://…"), for rule 10 (released-after-sign check). */
  COSIGNER_PAYMENT_RPC_URLS: z.string().default(""),
  COSIGNER_MANDATE_REGISTRY: address,
  /** Rule 11 (ADR-008): comma-separated principals whose mandates may spend from the MPC payer. Required. */
  COSIGNER_ALLOWED_PRINCIPALS: z.string().regex(/^0x[0-9a-fA-F]{40}(\s*,\s*0x[0-9a-fA-F]{40})*$/, "comma-separated 0x addresses"),
  COSIGNER_HOST: z.string().default("127.0.0.1"),
  COSIGNER_PORT: port.default(8548),
  COSIGNER_PUBLIC_HOST: z.string().default("127.0.0.1"),
  COSIGNER_PUBLIC_PORT: port.default(8549),
  COSIGNER_TLS_CERT: z.string(),
  COSIGNER_TLS_KEY: z.string(),
  COSIGNER_TLS_CA: z.string(),
  /** SHA-256 fingerprint (hex, colons optional) of the ONE Guardian client certificate this co-signer accepts. */
  COSIGNER_GUARDIAN_CERT_SHA256: z.string().regex(/^([0-9a-fA-F]{2}:?){32}$/, "must be a SHA-256 fingerprint"),
  /** default: the shared depth table for COSIGNER_HSK_CHAIN_ID (ADR-007 D2); 1 for loopback RPCs */
  COSIGNER_MIN_CONFIRMATIONS: posInt.optional(),
  /** dev/e2e on fresh chains only: allow starting with an empty journal (ADR-007 D1) */
  COSIGNER_ALLOW_FRESH_JOURNAL: bool.default(false),
  /** ADR-010 R2: one-time upgrade of a legacy (pre-ADR-009) journal whose share never co-signed — operator-attested */
  COSIGNER_JOURNAL_UPGRADE: bool.default(false),
  COSIGNER_CONFIRM_TIMEOUT_MS: posInt.default(30_000),
  COSIGNER_SHARE_IDLE_MS: posInt.default(60_000),
  COSIGNER_MAX_SESSIONS: posInt.default(8),
  COSIGNER_SESSION_TIMEOUT_MS: posInt.default(60_000),
  /** Weak KDF accepted for share files (tests only). */
  COSIGNER_TEST_WEAK_KDF: bool.default(false),
}).passthrough().superRefine((e, ctx) => {
  // Share isolation (ARCHITECTURE §4): none of the Guardian's secrets may be visible to this process.
  const env = e as Record<string, unknown>;
  for (const k of GUARDIAN_SECRETS) if (env[k]) ctx.addIssue({ code: "custom", path: [k], message: "Guardian material must never be in the co-signer's environment" });
  const local = [e.COSIGNER_HSK_RPC_URL, e.COSIGNER_HSK_RPC_URL_2].every((u) => !u || isLoopbackUrl(u));
  if (!local && !e.COSIGNER_HSK_CHAIN_ID) ctx.addIssue({ code: "custom", path: ["COSIGNER_HSK_CHAIN_ID"], message: "required for a non-loopback HSK RPC" });
  if (!local && e.COSIGNER_HSK_CHAIN_ID && !hasChainTiming(e.COSIGNER_HSK_CHAIN_ID)) ctx.addIssue({ code: "custom", path: ["COSIGNER_HSK_CHAIN_ID"], message: "no confirmation depth for this chain (ADR-007 D2) — refusing" });
  if (!local && e.COSIGNER_ALLOW_FRESH_JOURNAL) ctx.addIssue({ code: "custom", path: ["COSIGNER_ALLOW_FRESH_JOURNAL"], message: "dev/e2e only (loopback RPCs)" });
  const sharePath = String(env.COSIGNER_MPC_SHARE_B_PATH ?? "");
  if (/guardian/i.test(sharePath)) ctx.addIssue({ code: "custom", path: ["COSIGNER_MPC_SHARE_B_PATH"], message: "share B must not live in the Guardian's directory" });
});

export const GUARDIAN_SECRETS = ["MPC_SHARE_A_PASSPHRASE", "MPC_SHARE_A_PATH", "GUARDIAN_API_TOKEN", "GUARDIAN_HSK_WRITER_KEY", "GUARDIAN_PAYMENT_WRITER_KEY", "PAYER_PRIVATE_KEY", "GUARDIAN_TLS_KEY"] as const;

export type CosignerEnv = z.output<typeof cosignerSchema>;

export interface CosignerConfig {
  dataDir: string;
  sharePath: string;
  passphrase: string;
  rpcUrls: string[];
  hskChainId?: number;
  paymentRpcs: Map<number, string>;
  mandateRegistry: `0x${string}`;
  allowedPrincipals: `0x${string}`[];
  host: string;
  port: number;
  publicHost: string;
  publicPort: number;
  tls: { cert: string; key: string; ca: string };
  guardianFingerprint: string;
  minConfirmations: number;
  allowFreshJournal: boolean;
  journalUpgrade?: boolean;
  confirmTimeoutMs: number;
  shareIdleMs: number;
  maxSessions: number;
  sessionTimeoutMs: number;
  weakKdf: boolean;
}

export const normFingerprint = (f: string) => f.replace(/:/g, "").toLowerCase();

export function loadCosignerConfig(env: Record<string, string | undefined> = process.env): CosignerConfig {
  const e = loadConfig("cosigner", cosignerSchema, env);
  const dataDir = resolve(e.COSIGNER_DATA_DIR);
  return {
    dataDir,
    sharePath: resolve(e.COSIGNER_MPC_SHARE_B_PATH ?? `${dataDir}/share-b.enc.json`),
    passphrase: e.COSIGNER_MPC_SHARE_B_PASSPHRASE,
    rpcUrls: [e.COSIGNER_HSK_RPC_URL, ...(e.COSIGNER_HSK_RPC_URL_2 ? [e.COSIGNER_HSK_RPC_URL_2] : [])],
    ...(e.COSIGNER_HSK_CHAIN_ID ? { hskChainId: e.COSIGNER_HSK_CHAIN_ID } : {}),
    paymentRpcs: new Map(e.COSIGNER_PAYMENT_RPC_URLS.split(",").map((x) => x.trim()).filter(Boolean).map((x) => {
      const m = /^(\d+)=(.+)$/.exec(x);
      if (!m) throw new Error("cosigner: COSIGNER_PAYMENT_RPC_URLS entries must be <chainId>=<url>");
      return [Number(m[1]), m[2]!] as [number, string];
    })),
    mandateRegistry: e.COSIGNER_MANDATE_REGISTRY as `0x${string}`,
    allowedPrincipals: e.COSIGNER_ALLOWED_PRINCIPALS.split(",").map((x) => x.trim() as `0x${string}`),
    host: e.COSIGNER_HOST,
    port: e.COSIGNER_PORT,
    publicHost: e.COSIGNER_PUBLIC_HOST,
    publicPort: e.COSIGNER_PUBLIC_PORT,
    tls: { cert: resolve(e.COSIGNER_TLS_CERT), key: resolve(e.COSIGNER_TLS_KEY), ca: resolve(e.COSIGNER_TLS_CA) },
    guardianFingerprint: normFingerprint(e.COSIGNER_GUARDIAN_CERT_SHA256),
    // ADR-009 A9: an explicit value may only RAISE the table depth on a public RPC
    minConfirmations: Math.max(e.COSIGNER_MIN_CONFIRMATIONS ?? 1, chainTiming(e.COSIGNER_HSK_CHAIN_ID ?? 0, { local: [e.COSIGNER_HSK_RPC_URL, e.COSIGNER_HSK_RPC_URL_2].every((u) => !u || isLoopbackUrl(u)) }).confirmations),
    allowFreshJournal: e.COSIGNER_ALLOW_FRESH_JOURNAL,
    journalUpgrade: e.COSIGNER_JOURNAL_UPGRADE,
    confirmTimeoutMs: e.COSIGNER_CONFIRM_TIMEOUT_MS,
    shareIdleMs: e.COSIGNER_SHARE_IDLE_MS,
    maxSessions: e.COSIGNER_MAX_SESSIONS,
    sessionTimeoutMs: e.COSIGNER_SESSION_TIMEOUT_MS,
    weakKdf: e.COSIGNER_TEST_WEAK_KDF,
  };
}
