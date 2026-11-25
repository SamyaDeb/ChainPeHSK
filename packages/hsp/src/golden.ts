/**
 * Live-fixture tooling (SECURITY-AND-TESTING T14, HSP-INTEGRATION §9/§15). PURE functions over the Guardian's raw HSP
 * snapshots (one purchase):
 *  - stripTokens(): removes token-like values (JWTs: merchant_authorization, user_authorization) before fixtures are
 *    written to the repo; everything else is kept verbatim (it is not secret);
 *  - goldenCheck(): recomputes HSP's cart_hash (canonical JSON of get_order.cartmandate.contents) and payment_hash
 *    (canonical JSON of payment_mandate_contents) and compares with what HSP returned — with and without non-ASCII
 *    escaping. FAIL CLOSED: neither variant matching is a failure (fallback = field-level checks, documented);
 *  - observeAssumptions(): marks each mock assumption M1–M26 confirmed / corrected / unobservable from what the
 *    snapshots show.
 */
import { cartHash, paymentHash } from "@chainpe/core";

export interface Snapshot {
  tool: string;
  at: string;
  ok: boolean;
  mock: boolean;
  input: unknown;
  output: unknown;
}

const JWT = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;

/** Deep copy with every JWT-shaped string replaced by "[STRIPPED:jwt <header.claims kept>]" (signature dropped). */
export function stripTokens<T>(v: T): T {
  const walk = (x: unknown): unknown => {
    if (typeof x === "string") {
      if (JWT.test(x)) return `[STRIPPED:jwt ${x.split(".").slice(0, 2).join(".")}.<signature removed>]`;
      if (x.startsWith("{") && x.includes("eyJ")) {
        try {
          return JSON.stringify(walk(JSON.parse(x)));
        } catch {
          return x;
        }
      }
      return x;
    }
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, val]) => [k, walk(val)]));
    return x;
  };
  return walk(v) as T;
}

const last = (s: Snapshot[], tool: string) => [...s].reverse().find((x) => x.tool === tool && x.ok);
const strip0x = (h: unknown) => String(h ?? "").replace(/^0x/, "").toLowerCase();

export interface GoldenResult {
  cart: { hsp: string; ours: string; oursAsciiEscaped: string; match: "plain" | "ascii-escaped" | "none" } | undefined;
  payment: { hsp: string; ours: string; oursAsciiEscaped: string; match: "plain" | "ascii-escaped" | "none" } | undefined;
  ok: boolean;
  notes: string[];
}

export function goldenCheck(snaps: Snapshot[]): GoldenResult {
  const notes: string[] = [];
  const order = last(snaps, "get_order")?.output as { cartmandate?: { contents?: unknown } } | undefined;
  const prep = last(snaps, "prepare_payment")?.output as { cart_hash?: string; payment_mandate_contents?: unknown } | undefined;
  const fin = last(snaps, "finalize_payment")?.output as { payment_hash?: string; cart_hash?: string } | undefined;
  const cmp = (hsp: string, plain: string, ascii: string) => ({ hsp, ours: plain, oursAsciiEscaped: ascii, match: (plain === hsp ? "plain" : ascii === hsp ? "ascii-escaped" : "none") as "plain" | "ascii-escaped" | "none" });
  let cart: GoldenResult["cart"];
  let payment: GoldenResult["payment"];
  if (order?.cartmandate?.contents !== undefined && (prep?.cart_hash || fin?.cart_hash)) {
    const hsp = strip0x(prep?.cart_hash ?? fin?.cart_hash);
    cart = cmp(hsp, cartHash(order.cartmandate.contents), cartHash(order.cartmandate.contents, { asciiEscape: true }));
  } else notes.push("cart_hash: get_order / prepare_payment snapshot missing");
  // payment_hash is over the payment_mandate_contents HSP returns inside finalize's payment_mandate_json (it carries the
  // signed payload), exactly what the Guardian re-checks at step 10 — not prepare's unsigned contents
  let pmc: unknown;
  try {
    pmc = (JSON.parse(String((fin as { payment_mandate_json?: string } | undefined)?.payment_mandate_json)) as { payment_mandate?: { payment_mandate_contents?: unknown } }).payment_mandate?.payment_mandate_contents;
  } catch {
    pmc = undefined;
  }
  if (pmc !== undefined && fin?.payment_hash) {
    payment = cmp(strip0x(fin.payment_hash), paymentHash(pmc), paymentHash(pmc, { asciiEscape: true }));
  } else notes.push("payment_hash: finalize_payment snapshot (payment_mandate_json) missing");
  void prep?.payment_mandate_contents;
  // cross-checks (ADR-009): prepare vs finalize cart_hash; user_authorization.transaction_data == [cart_hash, payment_hash]
  let crossOk = true;
  if (prep?.cart_hash && fin?.cart_hash && strip0x(prep.cart_hash) !== strip0x(fin.cart_hash)) {
    crossOk = false;
    notes.push("prepare_payment.cart_hash ≠ finalize_payment.cart_hash");
  }
  try {
    const ua = (JSON.parse(String((fin as { payment_mandate_json?: string } | undefined)?.payment_mandate_json)) as { payment_mandate?: { user_authorization?: string } }).payment_mandate?.user_authorization;
    if (ua && JWT.test(ua)) {
      const claims = JSON.parse(Buffer.from(ua.split(".")[1]!, "base64url").toString("utf8")) as { transaction_data?: unknown[] };
      const td = (claims.transaction_data ?? []).map(strip0x);
      if (cart && payment && td.length >= 2 && (td[0] !== cart.hsp || td[1] !== payment.hsp)) {
        crossOk = false;
        notes.push(`user_authorization.transaction_data ${JSON.stringify(td)} ≠ [cart_hash, payment_hash]`);
      }
    }
  } catch {
    /* no JWT to cross-check */
  }
  const ok = crossOk && !!cart && !!payment && cart.match !== "none" && payment.match !== "none";
  if (cart && cart.match === "ascii-escaped") notes.push("cart_hash matches only with non-ASCII escaping (Python-style) — set HSP_CANONICAL=ascii for the Guardian (ADR-009 B2)");
  if (!ok) notes.push("FAIL CLOSED: fall back to field-level checks (pay_to, token, amount, payer, ids) and ask HashKey (manual task)");
  return { cart, payment, ok, notes };
}

export type AssumptionStatus = "confirmed" | "corrected" | "unobservable";
export interface AssumptionObservation {
  id: string;
  status: AssumptionStatus;
  evidence: string;
}

/** What a happy-path live purchase can tell us about M1–M26 (HSP-INTEGRATION §15). */
export function observeAssumptions(snaps: Snapshot[], ctx: { merchantName: string; detailsId?: string; payTo?: string }): AssumptionObservation[] {
  const o = (id: string, status: AssumptionStatus, evidence: string): AssumptionObservation => ({ id, status, evidence });
  const create = last(snaps, "create_order")?.output as { flow_id?: string; payment_url?: string; payment_request_id?: string; merchant_name?: string } | undefined;
  const order = last(snaps, "get_order")?.output as { cart_mandate_id?: string; payment_amount?: unknown; base_fee?: unknown; gas_fee_configs?: { network?: string; gas_fee_advanced?: boolean }[]; cartmandate?: { contents?: { id?: string; payment_request?: { details?: { total?: { amount?: { value?: string } } } } } } } | undefined;
  const prep = last(snaps, "prepare_payment")?.output as { token_total_raw?: string; payment_details_total?: string | { amount?: { value?: string } } } | undefined;
  const fin = last(snaps, "finalize_payment")?.output as { payment_mandate_json?: string } | undefined;
  const submit = last(snaps, "submit_payment")?.output as { data?: Record<string, unknown> } | undefined;
  const queries = snaps.filter((s) => s.tool === "query_payment" && s.ok).map((s) => s.output as { status?: string; merchant_name?: string; attribution_verified?: boolean; payment?: { tx_signature?: string; to_pay_address?: string } });
  const errors = snaps.filter((s) => !s.ok);
  const out: AssumptionObservation[] = [];
  // M1: business errors = isError + one text content {"code":N,"msg":…}, no structuredContent (transport errors excluded)
  const business = errors.map((e) => e.output as { isError?: boolean; content?: { type?: string; text?: string }[]; structuredContent?: unknown; error?: unknown }).filter((x) => x && x.isError === true);
  const shapeOk = (x: (typeof business)[number]) => {
    if (x.structuredContent !== undefined) return false;
    const text = (x.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
    try {
      const j = JSON.parse(text) as { code?: unknown; msg?: unknown };
      return typeof j.code === "number" && j.code >= 10000 && j.code <= 99999 && typeof j.msg === "string";
    } catch {
      return false;
    }
  };
  out.push(business.length ? o("M1", business.every(shapeOk) ? "confirmed" : "corrected", `business error(s): ${business.map((x) => JSON.stringify(x).slice(0, 140)).join(" | ")}`) : o("M1", "unobservable", "no business (isError) result in this run"));
  out.push(o("M2", "unobservable", "HTTP status mapping needs an error"));
  out.push(o("M3", "unobservable", "duplicate details.id not attempted"));
  // create_order is the SELLER's call: it is absent from the Guardian's snapshots (captured separately by the seller)
  out.push(create?.flow_id ? o("M4", /^[0-9a-f-]{36}$/i.test(create.flow_id) ? "confirmed" : "corrected", `flow_id ${create.flow_id}; payment_url ${String(create.payment_url).slice(0, 60)}`) : o("M4", "unobservable", "no create_order snapshot"));
  out.push(o("M5", "unobservable", "merchant_authorization format (stripped from fixtures)"));
  if (order) {
    const okId = order.cart_mandate_id === order.cartmandate?.contents?.id;
    const amt = order.payment_amount as { currency?: unknown; value?: unknown } | undefined;
    const shapeOk6 = okId && !!amt && typeof amt.currency === "string" && typeof amt.value === "string" && typeof order.base_fee === "string";
    out.push(o("M6", shapeOk6 ? "confirmed" : "corrected", `cart_mandate_id ${String(order.cart_mandate_id)} vs contents.id ${String(order.cartmandate?.contents?.id)}; payment_amount ${JSON.stringify(order.payment_amount)}; base_fee ${JSON.stringify(order.base_fee)}`));
    const g = order.gas_fee_configs ?? [];
    // M7: true on base-sepolia / arbitrum-sepolia, false on sepolia
    const expected7: Record<string, boolean> = { "base-sepolia": true, "arbitrum-sepolia": true, sepolia: false };
    const known = g.filter((x) => x.network && x.network in expected7);
    out.push(known.length ? o("M7", known.every((x) => x.gas_fee_advanced === expected7[x.network!]) ? "confirmed" : "corrected", `gas_fee_configs ${JSON.stringify(g).slice(0, 160)}`) : o("M7", "unobservable", "no gas_fee_configs for a known network"));
  } else out.push(o("M6", "unobservable", "no get_order"), o("M7", "unobservable", "no get_order"));
  // M8: raw = round(USD ÷ usd_amount_rate × 10^6) — only checkable if the rate is reported somewhere
  const rate = Number((JSON.stringify(snaps.map((x) => x.output)).match(/"usd_amount_rate"\s*:\s*"?([0-9.]+)/) ?? [])[1]);
  const usd = Number(order?.cartmandate?.contents?.payment_request?.details?.total?.amount?.value);
  if (prep?.token_total_raw && Number.isFinite(rate) && rate > 0 && Number.isFinite(usd)) {
    const want = Math.round((usd / rate) * 1e6);
    out.push(o("M8", Math.abs(want - Number(prep.token_total_raw)) <= 1 ? "confirmed" : "corrected", `token_total_raw ${prep.token_total_raw} vs ${want} (= ${usd} USD ÷ ${rate})`));
  } else out.push(o("M8", "unobservable", `token_total_raw ${String(prep?.token_total_raw)} for ${String(usd)} USD; usd_amount_rate not reported`));
  out.push(o("M9", "unobservable", "payer == pay_to not attempted"), o("M10", "unobservable", "prepare edge cases not attempted"));
  const total = order?.cartmandate?.contents?.payment_request?.details?.total?.amount?.value;
  const pdt = typeof prep?.payment_details_total === "string" ? prep.payment_details_total : prep?.payment_details_total?.amount?.value;
  out.push(pdt !== undefined ? o("M11", typeof total === "string" && pdt === trimUsd(total) ? "confirmed" : "corrected", `payment_details_total ${JSON.stringify(prep?.payment_details_total)} vs cart total ${String(total)}`) : o("M11", "unobservable", "no prepare_payment"));
  out.push(o("M12", "unobservable", "modified payload not attempted"));
  let jwtNote = "no payment_mandate_json";
  let jwtStatus: AssumptionStatus = "unobservable";
  try {
    const pm = JSON.parse(String(fin?.payment_mandate_json)) as { payment_mandate?: { user_authorization?: string } };
    const ua = pm.payment_mandate?.user_authorization;
    if (ua && JWT.test(ua)) {
      const [h, c] = ua.split(".").slice(0, 2).map((x) => JSON.parse(Buffer.from(x!, "base64url").toString("utf8")) as Record<string, unknown>);
      jwtStatus = h!.alg === "HS256" && "transaction_data" in c! ? "confirmed" : "corrected";
      jwtNote = `header ${JSON.stringify(h)} claims keys ${Object.keys(c!).join(",")}`;
    }
  } catch {
    /* keep unobservable */
  }
  out.push(o("M13", jwtStatus, jwtNote));
  out.push(o("M14", "unobservable", "re-submit not attempted"));
  out.push(submit?.data ? o("M15", "flow_id" in submit.data && (submit.data.metadata as { status?: unknown } | undefined)?.status === "payment-submitted" ? "confirmed" : "corrected", `submit data keys: ${Object.keys(submit.data).join(",")}`) : o("M15", "unobservable", "no submit_payment"));
  const statuses = [...new Set(queries.map((q) => q.status))];
  const ORDER16 = ["payment-required", "payment-submitted", "payment-verified", "payment-processing", "payment-included", "payment-safe", "payment-finalized"];
  const idx = statuses.map((x) => ORDER16.indexOf(String(x)));
  const inOrder = idx.every((v, k) => v >= 0 && (k === 0 || v > idx[k - 1]!));
  out.push(statuses.length ? o("M16", inOrder ? "confirmed" : "corrected", `observed status progression: ${statuses.join(" → ")} (timing differs from the mock)`) : o("M16", "unobservable", "no query_payment"));
  out.push(o("M17", "unobservable", "unpaid query shape not captured"), o("M18", "unobservable", "late query behaviour needs 15–40 min"));
  out.push(o("M19", "unobservable", "mock-internal (how hsp-mock settles); the live relayer is not visible in the MCP responses"));
  out.push(o("M20", "unobservable", "no 30043 in this run"), o("M21", "unobservable", "double-pay not attempted"));
  const prid = create?.payment_request_id ?? (order as { payment_request_id?: string } | undefined)?.payment_request_id;
  out.push(ctx.detailsId && prid ? o("M22", prid === ctx.detailsId ? "confirmed" : "corrected", `payment_request_id ${prid} vs our details.id ${ctx.detailsId}`) : o("M22", "unobservable", "no create_order / get_order"));
  const safe = queries.find((q) => q.payment?.tx_signature);
  out.push(safe ? o("M23", /^0x[0-9a-fA-F]{64}$/.test(String(safe.payment!.tx_signature)) && (!ctx.payTo || String(safe.payment!.to_pay_address).toLowerCase() === ctx.payTo.toLowerCase()) ? "confirmed" : "corrected", `tx_signature ${String(safe.payment!.tx_signature).slice(0, 20)}…, to_pay_address ${String(safe.payment!.to_pay_address)}`) : o("M23", "unobservable", "no tx_signature seen"));
  out.push(o("M24", "unobservable", "no rejected finalize/submit in this run"));
  // M25 (ADR-009 B1): live validAfter ∈ {0, ≈ server now}
  const prepSnap = last(snaps, "prepare_payment");
  const va = (prepSnap?.output as { eip712?: { message?: { validAfter?: unknown } } } | undefined)?.eip712?.message?.validAfter;
  if (va === undefined) out.push(o("M25", "unobservable", "no prepare_payment eip712"));
  else {
    const v = BigInt(String(va));
    const at = prepSnap?.at ? BigInt(Math.floor(Date.parse(prepSnap.at) / 1000)) : undefined;
    const ok = v === 0n || (at !== undefined && v <= at + 120n && v >= at - 600n);
    out.push(o("M25", ok ? "confirmed" : "corrected", `validAfter ${v}${at !== undefined ? ` vs prepare at ${at}` : ""}`));
  }
  // M26 (ADR-010 B19): the finalized PaymentMandate carries the signed payload at payment_response.details.payment_payload (std-base64 JSON with payload.signature)
  if (!fin?.payment_mandate_json || /^\[stripped/.test(fin.payment_mandate_json)) out.push(o("M26", "unobservable", "no (unstripped) finalize output"));
  else {
    let status: AssumptionStatus = "corrected";
    let ev = "layout differs";
    try {
      const top = JSON.parse(fin.payment_mandate_json) as { payment_mandate?: { payment_mandate_contents?: { payment_response?: { details?: { payment_payload?: string } } } } };
      const b64 = top.payment_mandate?.payment_mandate_contents?.payment_response?.details?.payment_payload;
      const sig = b64 ? (JSON.parse(Buffer.from(b64, "base64").toString("utf8")) as { payload?: { signature?: string } }).payload?.signature : undefined;
      if (typeof sig === "string" && /^0x[0-9a-fA-F]{130}$/.test(sig)) [status, ev] = ["confirmed", "payment_response.details.payment_payload is base64 JSON carrying payload.signature (65 bytes)"];
      else ev = `payment_payload ${b64 ? "present but no 65-byte payload.signature" : "missing"}`;
    } catch (e) {
      ev = `unparseable: ${(e as Error).message.slice(0, 60)}`;
    }
    out.push(o("M26", status, ev));
  }
  const echo = [create?.merchant_name, ...queries.map((q) => q.merchant_name)].filter(Boolean);
  out.push(echo.length ? o("merchant_name", echo.every((m) => m === ctx.merchantName) ? "confirmed" : "corrected", `echoed ${[...new Set(echo)].join(", ")} vs ours ${ctx.merchantName}`) : o("merchant_name", "unobservable", "no echo"));
  const att = queries.find((q) => q.attribution_verified !== undefined);
  out.push(att ? o("attribution_verified", att.attribution_verified === true ? "confirmed" : "corrected", `attribution_verified ${String(att.attribution_verified)}`) : o("attribution_verified", "unobservable", "no query"));
  return out;
}

/** M11 (live, 2 samples): HSP echoes the USD total as a canonical decimal, trailing zeros stripped ("0.20" → "0.2"). */
function trimUsd(v: string): string {
  return v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v;
}
