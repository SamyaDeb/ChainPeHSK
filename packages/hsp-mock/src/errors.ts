/**
 * Mock business errors (docs/decisions/ADR-002 (a)).
 * MOCK-ASSUMPTION: live MCP business errors are `isError: true` tool results whose single text content is the REST
 * envelope's code + msg as compact JSON: {"code":30043,"msg":"quote validation failed"}. No live error payload has been
 * recorded publicly. errorStyle "text" emits the one quoted live form instead: "gateway status 404: code 10003: payment not found".
 * Errors never carry structuredContent (the live outputSchemas have additionalProperties:false).
 */
export class MockToolError extends Error {
  constructor(
    readonly code: number,
    readonly msg: string,
  ) {
    super(`${code}: ${msg}`);
  }
}

/** MOCK-ASSUMPTION: HTTP status per code, from the official REST appendix (30xxx/40xxx are 400). */
const HTTP_STATUS: Record<number, number> = { 10001: 400, 10002: 401, 10003: 404, 10004: 409, 10005: 500, 10006: 403, 10007: 429 };

export type ErrorStyle = "json" | "text";

export function errorText(e: MockToolError, style: ErrorStyle): string {
  if (style === "text") return `gateway status ${HTTP_STATUS[e.code] ?? 400}: code ${e.code}: ${e.msg}`;
  return JSON.stringify({ code: e.code, msg: e.msg });
}

export const E = {
  invalid: (msg: string) => new MockToolError(10001, msg),
  notFound: (msg = "payment not found") => new MockToolError(10003, msg),
  conflict: (msg: string) => new MockToolError(10004, msg),
  invalidAuth: (msg = "payment invalid") => new MockToolError(30001, msg),
  quote: (msg = "quote validation failed") => new MockToolError(30043, msg),
  mandateState: (msg: string) => new MockToolError(40001, msg),
};
