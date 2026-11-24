/** Structured JSON-lines logger. Every record passes through `redact`, so secret-named fields never reach stdout. */
import { redact } from "./redact.js";

export type Level = "debug" | "info" | "warn" | "error";
export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
  child(fields: Record<string, unknown>): Logger;
}

const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface LoggerOptions {
  level?: Level;
  /** Fixed fields on every record, e.g. { mock: true } when running against hsp-mock. */
  base?: Record<string, unknown>;
  write?: (line: string) => void;
  /** Human-readable single line instead of JSON (e2e scripts). */
  pretty?: boolean;
}

export function createLogger(service: string, opts: LoggerOptions = {}): Logger {
  const min = ORDER[opts.level ?? ((process.env.LOG_LEVEL as Level | undefined) ?? "info")] ?? 20;
  const write = opts.write ?? ((l: string) => process.stdout.write(l + "\n"));
  const make = (base: Record<string, unknown>): Logger => {
    const emit = (level: Level, msg: string, fields?: Record<string, unknown>) => {
      if (ORDER[level] < min) return;
      const rec = redact({ t: new Date().toISOString(), level, service, msg, ...base, ...(fields ?? {}) }) as Record<string, unknown>;
      if (opts.pretty) {
        const { t: _t, level: _l, service: s, msg: m, ...rest } = rec;
        write(`[${String(s)}] ${String(m)}${Object.keys(rest).length ? " " + JSON.stringify(rest) : ""}`);
      } else write(JSON.stringify(rec));
    };
    return {
      debug: (m, f) => emit("debug", m, f),
      info: (m, f) => emit("info", m, f),
      warn: (m, f) => emit("warn", m, f),
      error: (m, f) => emit("error", m, f),
      child: (f) => make({ ...base, ...f }),
    };
  };
  return make(opts.base ?? {});
}

export const silentLogger: Logger = createLogger("silent", { write: () => undefined });
