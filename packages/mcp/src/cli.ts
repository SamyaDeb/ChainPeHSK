#!/usr/bin/env node
/**
 * `chainpe-mcp [--env <file>]` — the ChainPe MCP server on STDIO for Claude Desktop (docs/runbooks/claude-desktop.md).
 * stdout carries the MCP protocol only: every log line goes to stderr.
 */
import { existsSync } from "node:fs";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { chainpeDeps } from "./chainpe.js";
import { buildMcpServer } from "./tools.js";

const args = process.argv.slice(2);
const ei = args.indexOf("--env");
const envFile = ei >= 0 ? args[ei + 1] : process.env.CHAINPE_MCP_ENV;
if (envFile && existsSync(envFile)) process.loadEnvFile(envFile);

try {
  const deps = chainpeDeps();
  const server = buildMcpServer(deps);
  await server.connect(new StdioServerTransport());
  process.stderr.write(`chainpe-mcp ready on stdio (${deps.network}; agent key ${deps.agentAddress}; holds no payer key)\n`);
} catch (e) {
  process.stderr.write(`chainpe-mcp: ${(e as Error).message}\n`);
  process.exit(1);
}
