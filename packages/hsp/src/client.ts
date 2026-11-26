/**
 * HspClient — typed MCP client for the HSP Agentic Payment server (docs/HSP-INTEGRATION.md §1–2).
 * Streamable HTTP via @modelcontextprotocol/sdk. Reads structuredContent when present, else parses text content.
 * Business errors are surfaced as HspError (no retry loops; 30043 handling is the Guardian's job).
 * HSP payloads are passed through unchanged.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { familyFetch } from "./family-fetch.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CallToolResultSchema, McpError } from "@modelcontextprotocol/sdk/types.js";
import { HspBlockedError, HspError, HspModeError, HspUnavailableError, hspErrorFromToolResult, looksBlocked, looksUnavailable, parseHspErrorCode, textOf } from "./errors.js";
import { loadHspConfig, MOCK_META_KEY, type HspConfig } from "./config.js";
import { LiveGuard } from "./live-guard.js";
import {
  HSP_TOOL_NAMES,
  type HspToolName,
  type CreateOrderInput,
  type CreateOrderOutput,
  type EstimateFeeInput,
  type EstimateFeeOutput,
  type FinalizePaymentInput,
  type FinalizePaymentOutput,
  type GetChainConfigOutput,
  type GetOrderOutput,
  type PreparePaymentInput,
  type PreparePaymentOutput,
  type QueryPaymentInput,
  type QueryPaymentOutput,
  type SubmitPaymentOutput,
} from "./types.js";

export const DEFAULT_TIMEOUT_MS = 30_000;
export const SUBMIT_TIMEOUT_MS = 120_000;

/** Snapshot hook: called for every tool call (success or error) so later phases can persist each response. */
export type SnapshotHook = (
  tool: HspToolName,
  input: unknown,
  output: unknown,
  at: Date,
  info: { ok: boolean; mock: boolean; durationMs: number },
) => void | Promise<void>;

export interface HspClientOptions extends Partial<HspConfig> {
  onResult?: SnapshotHook;
  clientName?: string;
  /** Override for tests (e.g. an in-process transport). */
  fetch?: typeof fetch;
  /** Live-mode guard (default: a LiveGuard on HSP_GUARD_DIR). */
  liveGuard?: LiveGuard;
}

export class HspClient {
  readonly config: HspConfig;
  private readonly onResult: SnapshotHook | undefined;
  private client: Client | undefined;
  private toolNames = new Map<HspToolName, string>();
  private blocked: HspBlockedError | undefined;
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly clientName: string;
  /** live mode only: rate limit, live-payment cap, persisted Cloudflare latch (Phase 3 hard rules) */
  private readonly guard: LiveGuard | undefined;

  constructor(opts: HspClientOptions = {}) {
    const { onResult, clientName, fetch: f, liveGuard, ...cfg } = opts;
    this.config = { ...loadHspConfig(), ...cfg };
    this.guard = this.config.mode === "live" ? (liveGuard ?? new LiveGuard()) : undefined;
    this.onResult = onResult;
    // ADR-010 B18: a pinned family applies to live calls only (the gate checked that family's egress).
    // ADR-026: so does the egress proxy (the gate checked the egress THROUGH it).
    const live = this.config.mode === "live";
    this.fetchImpl = f ?? (live && (this.config.ipFamily || this.config.egressProxy) ? familyFetch(this.config.ipFamily, this.config.egressProxy) : undefined);
    this.clientName = clientName ?? "chainpe-hsp";
  }

  get url(): string {
    return this.config.mode === "live" ? this.config.liveUrl : this.config.mockUrl;
  }

  get merchantName(): string {
    return this.config.merchantName;
  }

  /** Connects and discovers tool names (matched by suffix, since some clients prefix them). */
  async connect(): Promise<void> {
    if (this.client) return;
    this.assertNotBlocked();
    await this.guard?.pace(4); // initialize + notification + tools/list + the SDK's GET SSE stream (ADR-012 C9)
    const client = new Client({ name: this.clientName, version: "0.1.0" });
    const transport = new StreamableHTTPClientTransport(new URL(this.url), this.fetchImpl ? { fetch: this.fetchImpl } : undefined);
    try {
      await client.connect(transport, { timeout: DEFAULT_TIMEOUT_MS });
      const { tools } = await client.listTools(undefined, { timeout: DEFAULT_TIMEOUT_MS }); // also enables output-schema validation
      for (const want of HSP_TOOL_NAMES) {
        const found = tools.find((t) => matchesTool(t.name, want));
        if (found) this.toolNames.set(want, found.name);
      }
    } catch (e) {
      await client.close().catch(() => undefined);
      throw this.wrapTransportError(e, undefined);
    }
    this.client = client;
  }

  async close(): Promise<void> {
    await this.client?.close().catch(() => undefined);
    this.client = undefined;
  }

  /** Names advertised by the server, keyed by canonical tool name. */
  get tools(): ReadonlyMap<HspToolName, string> {
    return this.toolNames;
  }

  // ------------------------------------------------------------------ the 8 tools
  getChainConfig(): Promise<GetChainConfigOutput> {
    return this.call("get_chain_config", {});
  }

  createOrder(input: Omit<CreateOrderInput, "merchant_name"> & { merchant_name?: string }): Promise<CreateOrderOutput> {
    return this.call("create_order", { merchant_name: this.config.merchantName, ...input });
  }

  /** Required after create_order and before signing. */
  getOrder(flowId: string): Promise<GetOrderOutput> {
    return this.call("get_order", { flow_id: flowId });
  }

  estimateFee(input: Omit<EstimateFeeInput, "merchant_name"> & { merchant_name?: string }): Promise<EstimateFeeOutput> {
    return this.call("estimate_fee", { merchant_name: this.config.merchantName, ...input });
  }

  preparePayment(input: PreparePaymentInput): Promise<PreparePaymentOutput> {
    return this.call("prepare_payment", { ...input });
  }

  finalizePayment(input: FinalizePaymentInput): Promise<FinalizePaymentOutput> {
    return this.call("finalize_payment", { ...input });
  }

  submitPayment(paymentMandateJson: string): Promise<SubmitPaymentOutput> {
    return this.call("submit_payment", { payment_mandate_json: paymentMandateJson }, SUBMIT_TIMEOUT_MS);
  }

  /** `expected_merchant_name` is required (defaults to HSP_MERCHANT_NAME); pass flow_id or payment_request_id. */
  async queryPayment(input: Omit<QueryPaymentInput, "expected_merchant_name"> & { expected_merchant_name?: string }): Promise<QueryPaymentOutput> {
    const expected = input.expected_merchant_name ?? this.config.merchantName;
    if (!expected) throw new HspError({ code: undefined, message: "query_payment requires expected_merchant_name", raw: input });
    if (!input.flow_id && !input.payment_request_id) {
      throw new HspError({ code: undefined, message: "query_payment requires flow_id or payment_request_id", raw: input });
    }
    return this.call("query_payment", { ...input, expected_merchant_name: expected });
  }

  // ------------------------------------------------------------------ core call
  async call<T>(tool: HspToolName, args: Record<string, unknown>, timeout = DEFAULT_TIMEOUT_MS): Promise<T> {
    this.assertNotBlocked();
    await this.connect();
    if (this.guard) {
      if (tool === "submit_payment") {
        const id = (() => {
          try {
            return String((JSON.parse(String(args.payment_mandate_json)) as { payment_mandate?: { payment_mandate_contents?: { payment_details_id?: string } } }).payment_mandate?.payment_mandate_contents?.payment_details_id ?? args.payment_mandate_json);
          } catch {
            return String(args.payment_mandate_json).slice(0, 200);
          }
        })();
        this.guard.reservePayment(id);
      }
      await this.guard.pace(1);
      this.guard.assertNotLatched(); // another process may have tripped it while we waited
    }
    const name = this.toolNames.get(tool) ?? tool;
    const started = Date.now();
    let result: { content?: unknown; structuredContent?: unknown; isError?: unknown; _meta?: unknown };
    try {
      // Raw tools/call: the SDK's callTool() Ajv-validates structuredContent against the live outputSchemas
      // (additionalProperties:false) and would throw away a real HSP response that has an extra key or only text
      // content. We record the raw result first and interpret it leniently below (HSP-INTEGRATION §1).
      result = (await this.client!.request(
        { method: "tools/call", params: { name, arguments: args } },
        CallToolResultSchema,
        { timeout },
      )) as typeof result;
    } catch (e) {
      const err = this.wrapTransportError(e, tool);
      await this.snapshot(tool, args, { error: errorSnapshot(err) }, started, false, false);
      throw err;
    }
    const mock = isMockResult(result);
    if (this.config.mode === "live" && mock) {
      throw new HspModeError(`HSP_MODE=live but ${tool} returned a mock-marked result (${this.url})`);
    }
    if (result.isError) {
      const err = hspErrorFromToolResult(tool, result);
      await this.snapshot(tool, args, result, started, false, mock);
      throw err;
    }
    let out: unknown = result.structuredContent !== null && typeof result.structuredContent === "object" ? result.structuredContent : undefined;
    if (out === undefined) {
      const text = textOf(result.content);
      try {
        out = JSON.parse(text);
      } catch {
        await this.snapshot(tool, args, result, started, false, mock);
        throw new HspError({ code: undefined, message: `${tool}: result is neither structuredContent nor JSON text`, raw: result, tool });
      }
    }
    await this.snapshot(tool, args, out, started, true, mock);
    return out as T;
  }

  /** True if the last connection advertised the mock marker (see isMockResult for per-result checks). */
  private async snapshot(tool: HspToolName, input: unknown, output: unknown, started: number, ok: boolean, mock: boolean) {
    if (!this.onResult) return;
    await this.onResult(tool, input, output, new Date(), { ok, mock, durationMs: Date.now() - started });
  }

  private assertNotBlocked(): void {
    if (this.blocked) throw this.blocked;
    this.guard?.assertNotLatched();
  }

  private wrapTransportError(e: unknown, tool: string | undefined): Error {
    if (e instanceof HspError) return e;
    if (e instanceof StreamableHTTPError) {
      const body = e.message ?? "";
      if (looksBlocked(e.code, body)) {
        // HSP guide: blocked = stop, do not retry. Latch so no further request is sent.
        this.blocked = new HspBlockedError(`HSP blocked this IP (HTTP ${e.code}); fix the allowlist, do not retry`, { status: e.code, body }, tool);
        this.guard?.trip(e.code, body, tool); // every process on this machine stops too (persisted latch)
        return this.blocked;
      }
      if (this.guard && (/<html|<!doctype/i.test(body) || /unexpected content type: text\/html/i.test(body))) {
        // unexpected HTML from a JSON-RPC endpoint = a challenge page or a proxy: stop all live calls (Phase 3 rule)
        this.blocked = new HspBlockedError(`HSP returned unexpected HTML (HTTP ${e.code}); live calls stopped`, { status: e.code, body: body.slice(0, 200) }, tool);
        this.guard.trip(e.code, body, tool);
        return this.blocked;
      }
      if (looksUnavailable(e.code, body)) {
        return new HspUnavailableError(`${tool ?? "connect"}: HSP temporarily unavailable (HTTP ${e.code ?? "?"}: ${body.slice(0, 120)})`, e.code, { status: e.code, body: body.slice(0, 200) }, tool);
      }
    }
    if (e instanceof McpError) {
      const { code, rawCode } = parseHspErrorCode({ error: { code: e.code, data: e.data }, message: e.message });
      return new HspError({ code, rawCode, message: `${tool ?? "connect"}: ${e.message}`, raw: { code: e.code, data: e.data }, ...(tool ? { tool } : {}) });
    }
    return e instanceof Error ? e : new Error(String(e));
  }
}

export function matchesTool(advertised: string, canonical: string): boolean {
  if (advertised === canonical) return true;
  return [`_${canonical}`, `:${canonical}`, `.${canonical}`, `/${canonical}`].some((s) => advertised.endsWith(s));
}

export function isMockResult(result: { _meta?: unknown }): boolean {
  const meta = result._meta as Record<string, unknown> | undefined;
  return !!meta && meta[MOCK_META_KEY] === true;
}

function errorSnapshot(e: Error): unknown {
  if (e instanceof HspError) return { name: e.name, code: e.code, rawCode: e.rawCode, message: e.message, raw: e.raw };
  return { name: e.name, message: e.message };
}
