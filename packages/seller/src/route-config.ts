/**
 * Seller route config (`chainpe.config.json`, written by `chainpe init`). Adapted from the AVAX repo's
 * packages/chainpe/src/proxy/routeConfig.ts: route pricing + upstream; x402 replaced by the HSP / direct-HSK flow.
 * Adding a seller is config only (P0-8 sellers in Phase 3+).
 */
import { readFileSync } from "node:fs";
import { z } from "@chainpe/node-kit";

const usd = z.string().regex(/^\d+(\.\d{1,6})?$/, "USD amount like 0.50");

export const routeSchema = z.object({
  method: z.enum(["GET", "POST", "PUT"]).default("POST"),
  path: z.string().startsWith("/"),
  priceUsd: usd,
  label: z.string().max(80).optional(),
});

export const sellerFileSchema = z.object({
  name: z.string().min(1).max(80),
  slug: z.string().regex(/^[a-z0-9-]{1,40}$/),
  description: z.string().max(300).default(""),
  /** ERC-8004 agentId, written by `chainpe register`. */
  agentId: z.string().regex(/^\d+$/).optional(),
  port: z.number().int().min(1).max(65535),
  host: z.string().default("127.0.0.1"),
  /** Public base URL the registration file advertises (http://127.0.0.1:<port> locally; https on testnet/mainnet). */
  publicUrl: z.string().url().optional(),
  upstream: z.string().url(),
  settlement: z.enum(["hsp", "direct-hsk"]).default("hsp"),
  /** HSP rail: the payment chain the seller quotes on (must be enabled in get_chain_config). */
  paymentChainId: z.number().int().positive().default(84532),
  tag: z.string().max(40).default("chainpe"),
  routes: z.array(routeSchema).min(1),
});

export type SellerFile = z.output<typeof sellerFileSchema>;
export type Route = z.output<typeof routeSchema>;

export function loadSellerFile(path: string): SellerFile {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  const r = sellerFileSchema.safeParse(raw);
  if (!r.success) throw new Error(`${path}: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return r.data;
}

export function matchRoute(file: SellerFile, method: string, path: string): Route | undefined {
  const p = path.split("?")[0];
  return file.routes.find((r) => r.method === method.toUpperCase() && r.path === p);
}

export function template(p: { name: string; slug: string; port: number; upstream: string; priceUsd: string; settlement: "hsp" | "direct-hsk"; path: string }): SellerFile {
  return {
    name: p.name, slug: p.slug, description: "", port: p.port, host: "127.0.0.1", upstream: p.upstream, settlement: p.settlement, paymentChainId: 84532, tag: "chainpe",
    routes: [{ method: "POST", path: p.path, priceUsd: p.priceUsd }],
  };
}
