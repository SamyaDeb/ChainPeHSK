/**
 * The FIXED /try task list (T21). A task id maps to a fixed seller (by ERC-8004 agentId, from the operator's config),
 * a fixed route and a fixed request shape. The visitor's optional input is length-capped, stripped of control / bidi
 * characters and only ever becomes request-BODY content (text to translate, markets, addresses) — it can never reach a
 * payee, an amount, a network or a URL: those come from the seller-signed checkout, verified against ERC-8004.
 */
export const MAX_INPUT = 200;

export interface TaskDef {
  id: "market-brief" | "translate" | "sanctions";
  title: string;
  description: string;
  /** seller slug in the operator's seller map (testnet:up names) */
  seller: "kr-market-data" | "translate-en-kr" | "sanctions-screen";
  path: string;
  inputLabel: string;
  defaultInput: string;
  /** builds the request body from the (already sanitized) input; throws InputError on a bad shape */
  body(input: string): string;
}

export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputError";
  }
}

const MARKETS = ["KRW-BTC", "KRW-ETH", "KRW-XRP", "KRW-SOL", "KRW-USDT"];

export const TASKS: readonly TaskDef[] = [
  {
    id: "market-brief", title: "Korean crypto market brief", description: "KRW prices, USD/KRW and the kimchi premium for up to 3 markets.",
    seller: "kr-market-data", path: "/brief", inputLabel: "Markets (comma-separated, from KRW-BTC, KRW-ETH, KRW-XRP, KRW-SOL, KRW-USDT)", defaultInput: "KRW-BTC, KRW-ETH",
    body: (input) => {
      const want = [...new Set(input.split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean))];
      const markets = want.filter((m) => MARKETS.includes(m)).slice(0, 3);
      if (!markets.length) throw new InputError(`choose markets from ${MARKETS.join(", ")}`);
      return JSON.stringify({ markets });
    },
  },
  {
    id: "translate", title: "Translate English → Korean", description: "A short English sentence translated to Korean.",
    seller: "translate-en-kr", path: "/translate", inputLabel: `English text (≤ ${MAX_INPUT} characters)`, defaultInput: "Thank you.",
    body: (input) => {
      if (!input.trim()) throw new InputError("enter some English text");
      return JSON.stringify({ text: input.trim() });
    },
  },
  {
    id: "sanctions", title: "Sanctions screening", description: "Screens up to 3 EVM addresses against the OFAC SDN list.",
    seller: "sanctions-screen", path: "/screen", inputLabel: "EVM addresses (comma-separated, up to 3)", defaultInput: "0x098B716B8Aaf21512996dC57EB0615e2383E2f96",
    body: (input) => {
      const addresses = input.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
      if (!addresses.length || addresses.length > 3 || !addresses.every((a) => /^0x[0-9a-fA-F]{40}$/.test(a))) throw new InputError("enter 1–3 addresses, each 0x + 40 hex characters");
      return JSON.stringify({ addresses });
    },
  },
] as const;

// C0/C1 controls, zero-width, bidi overrides / isolates, BOM
// eslint-disable-next-line no-control-regex
const STRIP = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g;

/** Sanitizes the visitor's input (untrusted): string only, controls stripped, capped. */
export function sanitizeInput(raw: unknown, fallback: string): string {
  if (raw === undefined || raw === null || raw === "") return fallback;
  if (typeof raw !== "string") throw new InputError("input must be a string");
  if (raw.length > MAX_INPUT * 4) throw new InputError(`input is longer than ${MAX_INPUT} characters`);
  const s = raw.replace(STRIP, " ").replace(/\s+/g, " ").trim();
  if (s.length > MAX_INPUT) throw new InputError(`input is longer than ${MAX_INPUT} characters`);
  return s || fallback;
}

export const taskById = (id: unknown): TaskDef | undefined => (typeof id === "string" ? TASKS.find((t) => t.id === id) : undefined);

/** The ONLY accepted top-level fields of POST /v1/sandbox/hire. Anything else (payTo, amount, network, seller, url…) → 400. */
export const HIRE_FIELDS = ["taskId", "input", "captchaToken"] as const;
