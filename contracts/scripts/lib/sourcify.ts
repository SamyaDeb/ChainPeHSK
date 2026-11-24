/**
 * ADR-010 R1 — Sourcify API v2 verification (fallback for the HSK testnet explorer's ~100 KB request-body cap).
 *
 * Real-chain finding (2026-11-24): `testnet-explorer.hskchain.net` (Blockscout 7.0.2 behind APISIX) answers
 * `413 Request Entity Too Large` (HTML) for any body > ~100 KB. Our viaIR standard-JSON inputs are 135–210 KB even when
 * reduced to the import closure, so MandateRegistry, ReceiptRegistry, MockUSDC and the IdentityRegistry implementation can
 * never be verified through it. Sources cannot be shrunk (the metadata hash in the bytecode covers them). Sourcify
 * supports chains 133 and 177 and does a metadata-based full match. hardhat-verify 2.0.13 still calls Sourcify's removed
 * v1 API, so this is a minimal v2 client: POST /v2/verify/{chainId}/{address} → poll GET /v2/verify/{verificationId}.
 *
 * Pure helpers (`importClosure`, `minimalInput`, `isBodyTooLarge`) are unit-tested in test/Sourcify.test.ts.
 */
export const SOURCIFY_URL = "https://sourcify.dev/server";

export interface BuildInfo {
  solcLongVersion: string;
  input: { language: string; sources: Record<string, { content: string }>; settings: Record<string, unknown> };
  output: { sources: Record<string, { ast: { nodes: { nodeType: string; absolutePath?: string }[] } }> };
}

/** Every source file `file` imports, transitively (from the compiler's AST), including `file`. */
export function importClosure(bi: BuildInfo, file: string): string[] {
  const seen = new Set<string>();
  const stack = [file];
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f)) continue;
    const src = bi.output.sources[f];
    if (!src) throw new Error(`build-info has no AST for ${f}`);
    seen.add(f);
    for (const n of src.ast.nodes) if (n.nodeType === "ImportDirective" && n.absolutePath) stack.push(n.absolutePath);
  }
  return [...seen].sort();
}

/** The standard-JSON input restricted to the contract's import closure (what Sourcify / Etherscan need). */
export function minimalInput(bi: BuildInfo, file: string): BuildInfo["input"] {
  const files = importClosure(bi, file);
  return { language: bi.input.language, sources: Object.fromEntries(files.map((f) => [f, bi.input.sources[f]!])), settings: bi.input.settings };
}

/** The explorer's gateway refused the body size (hardhat-verify surfaces the HTML page as a JSON parse error). */
export function isBodyTooLarge(message: string): boolean {
  return /413|Request Entity Too Large/i.test(message) || /Unexpected token '<', "<html>/.test(message);
}

export interface SourcifyResult {
  match: "exact_match" | "match" | null;
  verificationId?: string;
  error?: string;
}

const UA = { "user-agent": "hardhat-verify-sourcify-v2/0.1", "content-type": "application/json", accept: "application/json" };

/** Submits one contract and polls until Sourcify finishes (≈ one solc compile). Already-verified counts as success. */
export async function sourcifyVerify(p: {
  chainId: number;
  address: string;
  bi: BuildInfo;
  sourceName: string;
  contractName: string;
  creationTx?: string;
  fetchImpl?: typeof fetch;
  pollMs?: number;
  timeoutMs?: number;
}): Promise<SourcifyResult> {
  const f = p.fetchImpl ?? fetch;
  const existing = await f(`${SOURCIFY_URL}/v2/contract/${p.chainId}/${p.address}`, { headers: UA });
  if (existing.ok) {
    const j = (await existing.json()) as { match?: SourcifyResult["match"] };
    if (j.match) return { match: j.match };
  }
  const body = {
    stdJsonInput: minimalInput(p.bi, p.sourceName),
    compilerVersion: p.bi.solcLongVersion,
    contractIdentifier: `${p.sourceName}:${p.contractName}`,
    ...(p.creationTx ? { creationTransactionHash: p.creationTx.toLowerCase() } : {}),
  };
  const r = await f(`${SOURCIFY_URL}/v2/verify/${p.chainId}/${p.address}`, { method: "POST", headers: UA, body: JSON.stringify(body) });
  const txt = await r.text();
  if (r.status === 409) {
    // ADR-010 review #7: 409 = already verified OR a duplicate job still running — only the contract lookup decides
    for (let i = 0; i < 30; i++) {
      const c = await f(`${SOURCIFY_URL}/v2/contract/${p.chainId}/${p.address}`, { headers: UA });
      if (c.ok) {
        const j = (await c.json()) as { match?: SourcifyResult["match"] };
        if (j.match) return { match: j.match };
      }
      await new Promise((res) => setTimeout(res, p.pollMs ?? 4000));
    }
    return { match: null, error: "409 from Sourcify but the contract is not verified there" };
  }
  if (!r.ok) return { match: null, error: `HTTP ${r.status}: ${txt.slice(0, 200)}` };
  const { verificationId } = JSON.parse(txt) as { verificationId: string };
  const deadline = Date.now() + (p.timeoutMs ?? 240_000);
  while (Date.now() < deadline) {
    await new Promise((res) => setTimeout(res, p.pollMs ?? 4000));
    const s = await f(`${SOURCIFY_URL}/v2/verify/${verificationId}`, { headers: UA });
    const j = (await s.json()) as { isJobCompleted?: boolean; contract?: { match?: SourcifyResult["match"] }; error?: { customCode?: string; message?: string } };
    if (j.isJobCompleted) {
      if (j.contract?.match) return { match: j.contract.match, verificationId };
      return { match: null, verificationId, error: `${j.error?.customCode ?? "failed"}: ${(j.error?.message ?? "").slice(0, 200)}` };
    }
  }
  return { match: null, verificationId, error: "timed out waiting for Sourcify" };
}
