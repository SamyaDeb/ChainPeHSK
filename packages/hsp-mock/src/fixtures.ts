/**
 * Live HSP recordings (copied verbatim from docs/reference/hsp-mcp-live-fixtures; a test asserts they are identical).
 * The mock advertises exactly these tool names, descriptions and schemas.
 */
import { readFileSync } from "node:fs";
import type { HspChainConfig } from "@chainpe/core";

const load = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8")) as T;

export interface LiveTool {
  name: string;
  description: string;
  inputSchema: { type: "object"; [k: string]: unknown };
  outputSchema?: { type: "object"; [k: string]: unknown };
}

export const LIVE_TOOLS: LiveTool[] = load<{ result: { tools: LiveTool[] } }>("tools-list.json").result.tools;
export const LIVE_INITIALIZE = load<{
  result: { capabilities: Record<string, unknown>; instructions: string; protocolVersion: string; serverInfo: { name: string; version: string } };
}>("initialize.json").result;
export const LIVE_CHAIN_CONFIG: HspChainConfig = load<{ result: { structuredContent: HspChainConfig } }>("get-chain-config.json").result
  .structuredContent;
