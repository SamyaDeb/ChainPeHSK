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
  /** the page size asked for: a full page means older rows were not seen → refuse (M2) */
  limit?: number;
  /** the /try sandbox: not configured (nothing can hire) · paused · running · unreachable */
  sandbox: "none" | "paused" | "running" | "unreachable";
  /** a REMOTE main Guardian (OKX_MAIN_GUARDIAN_URL) must name its sandbox too — "none" is not assumed for it (M1) */
  remote?: boolean;
  /** the HSK writer's on-chain nonces: latest ≠ pending = a tx of the main Guardian is still in flight (M1) */
  writerNonce?: { latest: number; pending: number };
}

/**
 * K4 drain gate. The OKX Guardian shares the Guardian HSK writer key with the main Guardian; two senders on one key clash
 * on nonces. So the run refuses unless the main Guardian has NO non-final record (every record seen), /try is paused (or
 * not running), and the writer has no pending tx. Fail closed: anything unreadable is a refusal. FAILED rows are named
 * separately: they never finish by themselves (an owner decision). The caller then STOPS the main Guardian (local: kill +
 * port check; remote: the owner stops it and the script waits for /health to go away) for the whole run.
 */
export function drainGate(i: DrainInput): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (i.payments === "unreachable") reasons.push("the main Guardian's records could not be read (fail closed)");
  else {
    if (i.limit !== undefined && i.payments.length >= i.limit) reasons.push(`the main Guardian returned a full page (${i.limit} records): older records were not seen (fail closed)`);
    const failed = i.payments.filter((p) => p.state === "FAILED");
    const open = i.payments.filter((p) => !FINAL_STATES.includes(p.state) && p.state !== "FAILED");
    const fmt = (xs: typeof open) => xs.slice(0, 3).map((p) => `${(p.checkoutHash ?? "?").slice(0, 10)}…:${p.state}`).join(", ");
    if (open.length) reasons.push(`the main Guardian has ${open.length} non-final record(s) (${fmt(open)}) — let them finish first`);
    if (failed.length) reasons.push(`the main Guardian has ${failed.length} FAILED record(s) (${fmt(failed)}) that will not finish by themselves — an owner decision (resolve them, or start the main Guardian once to let recovery run)`);
  }
  if (i.remote && i.sandbox === "none") reasons.push("a remote main Guardian needs OKX_MAIN_SANDBOX_URL too (its /try cannot be assumed off)");
  if (i.sandbox === "running") reasons.push("/try is not paused — touch the sandbox PAUSED file first (mainnet-day.md, Rollback)");
  if (i.sandbox === "unreachable") reasons.push("the /try sandbox status could not be read (fail closed) — pause it, or stop it");
  if (i.writerNonce && i.writerNonce.latest !== i.writerNonce.pending) reasons.push(`the HSK writer has ${i.writerNonce.pending - i.writerNonce.latest} pending tx(s) (nonce latest ${i.writerNonce.latest} ≠ pending ${i.writerNonce.pending})`);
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

/** Keys whose VALUES may stay in the probe record (the shape we need); every other value becomes its type (M4). */
const SHAPE_KEYS = new Set(["ok", "status", "state", "scene", "signature", "address", "addresses", "chainIndex", "chainId", "chainName", "error", "msg", "message", "code", "data", "evm", "type", "version"]);

/**
 * Redacts one raw CLI answer for docs/reference/okx/live-cli-output.json — an ALLOWLIST: values stay only under known shape
 * keys (and are still scrubbed: signatures, addresses, tokens, e-mails, phone-like digit runs); every other value is
 * replaced by its type, numbers and booleans included. Pretty-printed or multi-line JSON is parsed as a whole; non-JSON
 * lines are scrubbed and `"key": value` pairs in them are redacted by the same allowlist.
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
      .replace(/\b(Bearer|Basic)\s+\S+/gi, "$1 <token>")
      .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "<ip>")
      .replace(/\+\d[\d -]{6,}\d|\b\d{2,4}[ -]\d{3,4}[ -]\d{4}\b/g, "<digits>")
      .replace(/\b[A-Za-z0-9+/_-]{24,}={0,2}/g, "<token>");
  const typeOf = (v: unknown) => (v === null ? "<null>" : Array.isArray(v) ? "<array>" : `<${typeof v}>`);
  const walk = (v: unknown, allowed: boolean): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, allowed));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, SHAPE_KEYS.has(k))]));
    if (!allowed) return typeOf(v);
    return typeof v === "string" ? str(v) : typeof v === "boolean" ? v : typeOf(v);
  };
  const text = raw.stdout.trim();
  const tryParse = (t: string): unknown => {
    try {
      return JSON.parse(t);
    } catch {
      return undefined;
    }
  };
  // whole output, else the last line, else the outermost {…} block
  const first = text.indexOf("{");
  const parsed = tryParse(text) ?? tryParse(text.split("\n").filter(Boolean).pop() ?? "") ?? (first >= 0 ? tryParse(text.slice(first, text.lastIndexOf("}") + 1)) : undefined);
  const kv = (line: string) => line.replace(/"([^"]+)"\s*:\s*("(?:[^"\\]|\\.)*"|[-\d.eE+]+|true|false|null)/g, (m, k: string, v: string) => (SHAPE_KEYS.has(k) ? m : `"${k}": "<redacted>"`));
  const stdout = parsed !== undefined ? walk(parsed, true) : { nonJson: text.split("\n").filter(Boolean).map((l) => str(kv(l))) };
  return { command: raw.command, exitCode: raw.exitCode, stdout, stderr: str(kv(raw.stderr)).slice(0, 400) };
}

/** A gate line from docs/MANUAL-TASKS.md: exactly this text on a line of its own (backticks never count). */
export function hasGateLine(manualTasks: string, line: string): boolean {
  return manualTasks.split("\n").some((l) => l.replace(/\r$/, "") === line); // column 0, whole line (one rule everywhere)
}
