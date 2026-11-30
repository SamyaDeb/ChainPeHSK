/** Guardian config — one validated, fail-closed loader (zod via @chainpe/node-kit). */
import { resolve } from "node:path";
import { address, bool, hex32, loadConfig, minSecret, port, posInt, z } from "@chainpe/node-kit";

/**
 * ADR-021 F1 (found by the Phase 7 A4 services rehearsal): a hostname that reaches THIS machine. The old exact-string list
 * (127.0.0.1, localhost, ::1) let 127.0.0.2, 0.0.0.0, ::ffff:127.0.0.1 or "foo.localhost" pass the ADR-007 D7 mainnet gate
 * ("the co-signer on a separate host") while still being this machine. Exported for the guard test.
 */
export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) || h === "0.0.0.0" || /^0+(\.0+){0,3}$/.test(h)) return true;
  if (h === "::1" || h === "::" || /^(0{0,4}:){1,7}0{0,3}1$/.test(h) || /^0{0,4}(:0{0,4}){0,6}:?:1$/.test(h)) return true;
  // IPv4-mapped / -compatible loopback, in dotted (::ffff:127.0.0.1) or hex (::ffff:7f00:1) form
  if (/^(::ffff:|::)(127\.\d{1,3}\.\d{1,3}\.\d{1,3}|0\.0\.0\.0)$/.test(h) || /^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(h)) return true;
  return false;
}
const isLoopback = (u: string) => isLoopbackHost(new URL(u).hostname);

export const guardianSchema = z
  .object({
    GUARDIAN_HOST: z.string().default("127.0.0.1"),
    GUARDIAN_PORT: port.default(8700),
    GUARDIAN_API_TOKEN: minSecret(32),
    GUARDIAN_DB_PATH: z.string().default("packages/guardian/.data/guardian.db"),
    HSK_RPC_URL: z.string().url(),
    HSK_CHAIN_ID: posInt,
    MANDATE_REGISTRY: address,
    RECEIPT_REGISTRY: address,
    IDENTITY_REGISTRY: address,
    /** ERC-8004 ReputationRegistry — needed to evaluate a mandate's off-chain minReputation (else such mandates are refused). */
    REPUTATION_REGISTRY: address.optional(),
    /** Periodic recovery sweep interval (transient errors heal without a reboot). */
    GUARDIAN_SWEEP_MS: posInt.default(15_000),
    GUARDIAN_HSK_WRITER_KEY: hex32,
    /** "84532=http://127.0.0.1:8546,11155111=https://…" — the Guardian's own read RPC per payment chain. */
    PAYMENT_RPC_URLS: z.string().default(""),
    /** Gas key for cancelAuthorization txs on payment chains (optional; without it, releases wait for validBefore). */
    GUARDIAN_PAYMENT_WRITER_KEY: hex32.optional(),
    HSK_USDC: address.optional(),
    SIGNER_BACKEND: z.enum(["mpc", "local", "okx"]).default("mpc"),
    PAYER_PRIVATE_KEY: hex32.optional(),
    MPC_SHARE_A_PATH: z.string().optional(),
    MPC_SHARE_A_PASSPHRASE: minSecret(16).optional(),
    COSIGNER_URL: z.string().optional(),
    GUARDIAN_TLS_CERT: z.string().optional(),
    GUARDIAN_TLS_KEY: z.string().optional(),
    GUARDIAN_TLS_CA: z.string().optional(),
    COSIGNER_CERT_SHA256: z.string().optional(),
    MAX_FEE_BPS: z.coerce.number().int().min(0).max(2000).default(300),
    GUARDIAN_POLL_MS: posInt.default(15_000),
    QUOTE_MARGIN_S: z.coerce.number().int().min(0).default(60),
    SAFE_TIMEOUT_MS: posInt.default(600_000),
    RECEIPT_ACK_TIMEOUT_MS: posInt.default(600_000),
    RESERVE_REVERT_EVIDENCE: bool.default(true),
    HSP_MERCHANT_NAME: z.string().default("ChainPe"),
    /** Phase 4 §3.1: HSP status snapshot store (JSON-lines). Default: hsp-snapshots.jsonl next to the DB ("" disables). */
    HSP_SNAPSHOT_FILE: z.string().optional(),
    /** Phase 4 §3.5: CORS origin allowed on the PUBLIC read-only routes (e.g. https://proof.example.org). Unset = no CORS. */
    GUARDIAN_WEB_ORIGIN: z.string().url().optional(),
    /** Required to point the Guardian's HSK writer at a non-loopback RPC (public chains are Phase 3+). */
    GUARDIAN_ALLOW_PUBLIC: bool.default(false),
    /** Optional second HSK RPC for the writer's failover (ADR-007 D3). */
    HSK_RPC_FALLBACK_URL: z.string().url().optional(),
    /** Session spend ledger (Phase 3 SESSION_SPEND_CAP) — required for any non-loopback RPC. */
    SESSION_SPEND_FILE: z.string().optional(),
    /** First HSK block for log scans (the registries' deploy block; public RPCs cap getLogs ranges — ADR-007). */
    HSK_FROM_BLOCK: z.coerce.number().int().min(0).optional(),
    MPC_TEST_WEAK_KDF: bool.default(false),
    /** P1-1 (ADR-020 D3): `cli` = the real `onchainos` CLI (after `onchainos wallet login` on this machine); `mock` = the
     *  recorded-contract mock (no OKX login / API key), labelled "okx (mock — no API key)". Never Prevention mode. */
    OKX_MODE: z.enum(["cli", "mock"]).optional(),
    OKX_CLI_BIN: z.string().default("onchainos"),
    /** pinned `onchainos --version` output (cli mode): a different CLI version refuses to start */
    OKX_CLI_VERSION: z.string().optional(),
    OKX_WALLET_ADDRESS: address.optional(),
    /** TEST key for the recorded-contract mock only */
    OKX_MOCK_KEY: hex32.optional(),
    /** payment chains the okx backend may sign for (testnet only; default Ethereum Sepolia) */
    OKX_CHAIN_IDS: z.string().regex(/^\d+(,\d+)*$/).default("11155111"),
    OKX_JOURNAL_PATH: z.string().optional(),
  })
  .passthrough()
  .superRefine((e, ctx) => {
    const bad = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    // share isolation (ARCHITECTURE §4): no co-signer secret may be visible to this process
    for (const k of COSIGNER_SECRETS) if ((e as Record<string, unknown>)[k]) bad(k, "co-signer material must never be in the Guardian's environment");
    if (!e.GUARDIAN_ALLOW_PUBLIC && !isLoopback(e.HSK_RPC_URL)) bad("HSK_RPC_URL", "non-loopback HSK RPC needs GUARDIAN_ALLOW_PUBLIC=yes (Phase 3+)");
    // ADR-009 A6: any public chain (HSK or a payment chain) or live HSP ⇒ the session spend ledger is mandatory
    const publicPayment = e.PAYMENT_RPC_URLS.split(",").map((x) => x.split("=").slice(1).join("=").trim()).filter(Boolean).some((u) => !isLoopback(u));
    if ((!isLoopback(e.HSK_RPC_URL) || publicPayment || (e as Record<string, unknown>).HSP_MODE === "live") && !e.SESSION_SPEND_FILE) bad("SESSION_SPEND_FILE", "required for a public chain or live HSP (Phase 3 spend cap)");
    if (e.SIGNER_BACKEND === "local" && !e.PAYER_PRIVATE_KEY) bad("PAYER_PRIVATE_KEY", "required for SIGNER_BACKEND=local");
    if (e.SIGNER_BACKEND === "mpc") {
      for (const k of ["MPC_SHARE_A_PATH", "MPC_SHARE_A_PASSPHRASE", "COSIGNER_URL", "GUARDIAN_TLS_CERT", "GUARDIAN_TLS_KEY", "GUARDIAN_TLS_CA"] as const) {
        if (!e[k]) bad(k, "required for SIGNER_BACKEND=mpc");
      }
      if (e.MPC_SHARE_A_PATH && /cosigner/i.test(e.MPC_SHARE_A_PATH)) bad("MPC_SHARE_A_PATH", "share A must not live in the co-signer's directory");
      if (!e.COSIGNER_CERT_SHA256) bad("COSIGNER_CERT_SHA256", "required for SIGNER_BACKEND=mpc (pin the co-signer's server certificate)");
      // ADR-007 D7 mainnet gate: on HSK mainnet the co-signer must be a separate host (never a loopback process)
      if (e.HSK_CHAIN_ID === 177 && e.COSIGNER_URL && isLoopback(e.COSIGNER_URL.replace(/^wss?:/, "https:"))) bad("COSIGNER_URL", "HSK mainnet requires the co-signer on a separate host (ADR-007 D7); use SIGNER_BACKEND=local otherwise");
    }
    if (e.GUARDIAN_HSK_WRITER_KEY === e.PAYER_PRIVATE_KEY) bad("PAYER_PRIVATE_KEY", "payer key must differ from the HSK writer key");
    if (e.SIGNER_BACKEND === "okx") {
      if (!e.OKX_MODE) bad("OKX_MODE", "required for SIGNER_BACKEND=okx: cli (real onchainos login) or mock (recorded contract, labelled)");
      if (e.OKX_MODE === "mock" && !e.OKX_MOCK_KEY) bad("OKX_MOCK_KEY", "required for OKX_MODE=mock (a TEST key)");
      if (e.OKX_MODE === "cli" && e.OKX_MOCK_KEY) bad("OKX_MOCK_KEY", "must not be set with OKX_MODE=cli (no silent mock)");
      // ADR-030 (amends the Phase 6 rule): on HSK mainnet 177 the okx backend may ANCHOR there, but only with the real CLI
      // and only for Eth Sepolia payments — never the recorded mock, never the 84532 rehearsal imitation. Detection only.
      if (e.HSK_CHAIN_ID === 177 && e.OKX_MODE !== "cli") bad("SIGNER_BACKEND", "on HSK mainnet the okx backend needs OKX_MODE=cli (the recorded mock is never used on 177)");
      if (e.HSK_CHAIN_ID === 177 && !e.OKX_WALLET_ADDRESS) bad("OKX_WALLET_ADDRESS", "required on HSK mainnet: pin the OKX wallet (never the CLI's first address)");
      if (e.HSK_CHAIN_ID === 177 && e.OKX_CHAIN_IDS.split(",").map(Number).some((x) => x !== 11155111)) bad("OKX_CHAIN_IDS", "on HSK mainnet the okx backend signs Eth Sepolia (11155111) payments only");
      // ADR-019 b-2: an allowlist, parsed numerically ("01" is chain 1) — testnet payment chains only
      if (e.OKX_CHAIN_IDS.split(",").map(Number).some((x) => ![11155111, 84532].includes(x))) bad("OKX_CHAIN_IDS", "testnet payment chains only (11155111; 84532 = the local rehearsal imitation)");
    }
  });

export const COSIGNER_SECRETS = ["COSIGNER_MPC_SHARE_B_PASSPHRASE", "COSIGNER_MPC_SHARE_B_PATH", "COSIGNER_TLS_KEY"] as const;

export type GuardianConfig = z.output<typeof guardianSchema> & { paymentRpcs: Map<number, string>; dbPath: string };

export function loadGuardianConfig(env: Record<string, string | undefined> = process.env): GuardianConfig {
  const e = loadConfig("guardian", guardianSchema, env);
  const paymentRpcs = new Map<number, string>();
  for (const part of e.PAYMENT_RPC_URLS.split(",").map((s) => s.trim()).filter(Boolean)) {
    const m = /^(\d+)=(.+)$/.exec(part);
    if (!m) throw new Error(`guardian: PAYMENT_RPC_URLS entry "${part}" must be <chainId>=<url>`);
    paymentRpcs.set(Number(m[1]), m[2]!);
  }
  return { ...e, paymentRpcs, dbPath: e.GUARDIAN_DB_PATH === ":memory:" ? ":memory:" : resolve(e.GUARDIAN_DB_PATH) };
}
