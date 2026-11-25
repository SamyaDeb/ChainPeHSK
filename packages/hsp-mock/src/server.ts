/**
 * HTTP + MCP (Streamable HTTP) wiring for the HSP mock.
 *   POST/GET/DELETE /   MCP endpoint (stateless, JSON responses)
 *   GET  /health        {"status":"ok"}  (as the live server)
 *   POST /__mock/faults fault injection (JSON body = Partial<MockFaults>), returns current faults
 *   GET  /__mock/state  debug view of orders
 * The low-level MCP Server is used so tools/list is byte-identical to the live recording (ADR-003).
 */
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { HspMock, type HspMockOptions, type MockFaults } from "./mock.js";
import { MockToolError, errorText } from "./errors.js";
import { LIVE_INITIALIZE, LIVE_TOOLS } from "./fixtures.js";

export const MOCK_META_KEY = "io.chainpe/mock";
export const MOCK_SERVER_NAME = "HSP Agentic Payment (ChainPe local MOCK — not real HSP)";
const META = { [MOCK_META_KEY]: true } as const;

export interface HspMockServerOptions extends HspMockOptions {
  host?: string;
  port?: number;
  log?: (line: string) => void;
}

export interface RunningHspMock {
  url: string;
  port: number;
  mock: HspMock;
  setFaults(f: Partial<MockFaults>): MockFaults;
  close(): Promise<void>;
}

function buildMcpServer(mock: HspMock, log: (l: string) => void): Server {
  const server = new Server(
    { name: MOCK_SERVER_NAME, version: `${LIVE_INITIALIZE.serverInfo.version}-mock` },
    {
      capabilities: { logging: {}, tools: { listChanged: true } },
      instructions: `[LOCAL MOCK — not HSP] ${LIVE_INITIALIZE.instructions}`,
    },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: structuredClone(LIVE_TOOLS), _meta: { ...META } }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = req.params.name;
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    const tool = LIVE_TOOLS.find((t) => t.name === name);
    try {
      if (!tool) throw new MockToolError(10001, `unknown tool ${name}`);
      const out = await mock.call(name, args);
      log(`${name} ok`);
      return { content: [{ type: "text" as const, text: JSON.stringify(out) }], structuredContent: out, _meta: { ...META } };
    } catch (e) {
      if (e instanceof MockToolError) {
        log(`${name} error ${e.code} ${e.msg}`);
        return { content: [{ type: "text" as const, text: errorText(e, mock.faults.errorStyle ?? "json") }], isError: true, _meta: { ...META } };
      }
      log(`${name} internal error ${(e as Error).message}`);
      const err = new MockToolError(10005, `internal error: ${(e as Error).message}`);
      return { content: [{ type: "text" as const, text: errorText(err, mock.faults.errorStyle ?? "json") }], isError: true, _meta: { ...META } };
    }
  });
  return server;
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (!chunks.length) return undefined;
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

export async function startHspMock(opts: HspMockServerOptions = {}): Promise<RunningHspMock> {
  const mock = new HspMock(opts);
  const log = opts.log ?? (() => undefined);
  const http: HttpServer = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (req.method === "GET" && url.pathname === "/health") return json(res, 200, { status: "ok" });
      if (url.pathname === "/__mock/faults" && req.method === "POST") {
        const body = ((await readBody(req)) ?? {}) as Partial<MockFaults>;
        return json(res, 200, { mock: true, faults: mock.setFaults(body) });
      }
      if (url.pathname === "/__mock/state" && req.method === "GET") return json(res, 200, { mock: true, orders: mock.snapshot() });
      if (url.pathname !== "/") return json(res, 404, { error: "not found" });
      const body = req.method === "POST" ? await readBody(req) : undefined;
      const down = mock.faults.unavailableNext;
      const called = (body as { method?: string; params?: { name?: string } } | undefined)?.params?.name;
      if (down && down.count > 0 && (body as { method?: string } | undefined)?.method === "tools/call" && typeof called === "string" && called.endsWith(down.tool)) {
        mock.faults.unavailableNext = down.count > 1 ? { tool: down.tool, count: down.count - 1 } : false;
        res.writeHead(503, { "content-type": "text/plain" }).end("no healthy upstream"); // what HSP's gateway sends
        return;
      }
      const server = buildMcpServer(mock, log);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      if (!res.headersSent) json(res, 400, { error: (e as Error).message });
    }
  });
  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(opts.port ?? 8787, opts.host ?? "127.0.0.1", () => resolve());
  });
  const port = (http.address() as AddressInfo).port;
  return {
    url: `http://${opts.host ?? "127.0.0.1"}:${port}/`,
    port,
    mock,
    setFaults: (f) => mock.setFaults(f),
    close: async () => {
      mock.close();
      http.closeAllConnections();
      await new Promise<void>((r) => http.close(() => r()));
    },
  };
}
