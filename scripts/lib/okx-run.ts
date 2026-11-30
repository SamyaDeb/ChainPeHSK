/**
 * OKX real-payment run (G4; OKX-PLAN step 2, ADR-030): the pure parts of `e2e/okx.ts`, kept here so they are unit-tested
 * (scripts/test/okx-run.test.ts) — which path runs, the drain gate (K4), the second Guardian's env, the probe record's
 * redaction. DETECTION ONLY everywhere: OKX signs whatever the logged-in agent asks; only the rogue alarm catches abuse.
 */
import { getAddress, isAddress, type Address } from "viem";

/** Guardian states after which a record needs no further HSK write (mirrors @chainpe/guardian TERMINAL; tested equal). */
export const FINAL_STATES: readonly string[] = ["REFUSED", "RELEASED", "EXPIRED", "RECEIPTED", "DISPUTED"];

export type OkxPath =
  | { kind: "rehearsal-mock"; label: "okx (mock — no API key)" }
  | { kind: "cli"; label: "okx"; wallet: Address; chainIds: number[]; cliVersion?: string; bin: string }
  | { kind: "owner-task"; reason: string };

/**
 * Which path runs. Rehearsal: always the recorded-contract mock (labelled). Off rehearsal: ONLY with `OKX_MODE=cli` and a
 * wallet address in `.env` (G4 f) — otherwise the probe and the payment are an owner task, and nothing pretends.
 */
export function okxPath(env: Record<string, string | undefined>, o: { rehearsal: boolean }): OkxPath {
  if (o.rehearsal) return { kind: "rehearsal-mock", label: "okx (mock — no API key)" };
  if (env.OKX_MODE !== "cli") return { kind: "owner-task", reason: "OKX_MODE=cli is not set in .env (no `onchainos wallet login` on this Mac yet)" };
  if (!env.OKX_WALLET_ADDRESS || !isAddress(env.OKX_WALLET_ADDRESS)) return { kind: "owner-task", reason: "OKX_WALLET_ADDRESS (the logged-in OKX wallet's EVM address) is missing in .env" };
  if (env.OKX_MOCK_KEY) return { kind: "owner-task", reason: "OKX_MOCK_KEY must not be set with OKX_MODE=cli (no silent mock)" };
  const chainIds = (env.OKX_CHAIN_IDS ?? "11155111").split(",").map(Number);
  if (chainIds.some((c) => c !== 11155111)) return { kind: "owner-task", reason: `OKX_CHAIN_IDS must be 11155111 (Eth Sepolia) for the real run, got ${env.OKX_CHAIN_IDS}` };
  return { kind: "cli", label: "okx", wallet: getAddress(env.OKX_WALLET_ADDRESS), chainIds, ...(env.OKX_CLI_VERSION ? { cliVersion: env.OKX_CLI_VERSION } : {}), bin: env.OKX_CLI_BIN || "onchainos" };
}

export interface DrainInput {
  /** the MAIN Guardian's records (its public payments route or its DB): only `state` is read */
  payments: { checkoutHash?: string; state: string }[] | "unreachable";
  /** the /try sandbox: not configured (nothing can hire) · paused · running · unreachable */
  sandbox: "none" | "paused" | "running" | "unreachable";
}

/**
 * K4 drain gate. The OKX Guardian shares the Guardian HSK writer key with the main Guardian; two senders on one key clash
 * on nonces. So the run refuses unless the main Guardian has NO non-final record AND /try is paused (or not running).
 * Fail closed: an unreachable Guardian or sandbox is a refusal, never "probably idle".
 */
export function drainGate(i: DrainInput): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (i.payments === "unreachable") reasons.push("the main Guardian's records could not be read (fail closed)");
  else {
    const open = i.payments.filter((p) => !FINAL_STATES.includes(p.state));
    if (open.length) reasons.push(`the main Guardian has ${open.length} non-final record(s) (${open.slice(0, 3).map((p) => `${(p.checkoutHash ?? "?").slice(0, 10)}…:${p.state}`).join(", ")}) — let them finish first`);
  }
  if (i.sandbox === "running") reasons.push("/try is not paused — touch the sandbox PAUSED file first (mainnet-day.md, Rollback)");
  if (i.sandbox === "unreachable") reasons.push("the /try sandbox status could not be read (fail closed) — pause it, or stop it");
  return { ok: reasons.length === 0, reasons };
}

/**
 * The second Guardian's env file (`SIGNER_BACKEND=okx`, own port + DB): the main Guardian's env minus every signer /
 * port / DB line, plus the OKX lines. Real CLI only off rehearsal; the payment chain is Eth Sepolia only.
 */
export function okxGuardianEnv(mainEnvText: string, o: { port: number; dbPath: string; snapshotFile: string } & ({ mode: "mock"; mockKey: string; wallet: Address; chainIds: number[] } | { mode: "cli"; wallet: Address; chainIds: number[]; cliVersion?: string; bin: string; journalPath: string })): string {
  const keep = mainEnvText.split("\n").filter((l) => l && !l.startsWith("#") && !/^(GUARDIAN_PORT|GUARDIAN_DB_PATH|SIGNER_BACKEND|MPC_|COSIGNER_URL|COSIGNER_REMOTE_|GUARDIAN_TLS|COSIGNER_CERT|PAYER_PRIVATE_KEY|HSP_SNAPSHOT_FILE|OKX_)/.test(l));
  const okx =
    o.mode === "mock"
      ? ["OKX_MODE=mock", `OKX_MOCK_KEY=${o.mockKey}`]
      : ["OKX_MODE=cli", `OKX_CLI_BIN=${o.bin}`, ...(o.cliVersion ? [`OKX_CLI_VERSION=${o.cliVersion}`] : []), `OKX_JOURNAL_PATH=${o.journalPath}`];
  return [...keep, `GUARDIAN_PORT=${o.port}`, `GUARDIAN_DB_PATH=${o.dbPath}`, "SIGNER_BACKEND=okx", ...okx, `OKX_WALLET_ADDRESS=${o.wallet}`, `OKX_CHAIN_IDS=${o.chainIds.join(",")}`, `HSP_SNAPSHOT_FILE=${o.snapshotFile}`].join("\n") + "\n";
}

/**
 * Redacts one raw CLI answer for docs/reference/okx/live-cli-output.json: keeps the SHAPE (keys, types, status words), drops
 * values that identify the account or could be replayed — signatures, the wallet and other addresses, tokens, e-mails,
 * session / cert material. Non-JSON output keeps only its first line's length and words with digits masked.
 */
export function redactCliOutput(raw: { command: string; exitCode: number; stdout: string; stderr: string }, wallet?: Address): { command: string; exitCode: number; stdout: unknown; stderr: string } {
  const w = wallet?.toLowerCase();
  const str = (s: string): string =>
    s
      .replace(/0x[0-9a-fA-F]{130}\b/g, "<sig65>")
      .replace(/0x[0-9a-fA-F]{64}\b/g, "<bytes32>")
      .replace(/0x[0-9a-fA-F]{40}\b/g, (a) => (w && a.toLowerCase() === w ? "<OKX_WALLET_ADDRESS>" : "<address>"))
      .replace(/0x[0-9a-fA-F]{8,}/g, "<hex>")
      .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<email>")
      .replace(/\b(eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g, "<jwt>")
      .replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}/g, "<token>");
  const SECRETISH = /token|secret|cert|session|key|passphrase|auth|cookie|email|phone/i;
  const walk = (v: unknown, k = ""): unknown => {
    if (typeof v === "string") return SECRETISH.test(k) ? "<redacted>" : str(v);
    if (Array.isArray(v)) return v.map((x) => walk(x, k));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([kk, x]) => [kk, walk(x, kk)]));
    return v;
  };
  const lines = raw.stdout.trim().split("\n").filter(Boolean);
  let stdout: unknown;
  try {
    stdout = walk(JSON.parse(lines[lines.length - 1] ?? ""));
  } catch {
    stdout = { nonJson: lines.map(str) };
  }
  return { command: raw.command, exitCode: raw.exitCode, stdout, stderr: str(raw.stderr).slice(0, 400) };
}

/** A gate line from docs/MANUAL-TASKS.md: exactly this text on a line of its own (backticks never count). */
export function hasGateLine(manualTasks: string, line: string): boolean {
  return manualTasks.split("\n").some((l) => l.trim() === line);
}
