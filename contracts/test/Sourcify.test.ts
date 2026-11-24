import { expect } from "chai";
import { importClosure, isBodyTooLarge, minimalInput, sourcifyVerify, type BuildInfo } from "../scripts/lib/sourcify";

/** ADR-010 R1: the 413 fallback to Sourcify v2 (pure parts + the HTTP flow against a fake fetch). */
const bi: BuildInfo = {
  solcLongVersion: "0.8.28+commit.7893614a",
  input: { language: "Solidity", settings: { viaIR: true }, sources: { "a.sol": { content: "A" }, "b.sol": { content: "B" }, "c.sol": { content: "C" }, "unused.sol": { content: "U" } } },
  output: {
    sources: {
      "a.sol": { ast: { nodes: [{ nodeType: "ImportDirective", absolutePath: "b.sol" }, { nodeType: "ContractDefinition" }] } },
      "b.sol": { ast: { nodes: [{ nodeType: "ImportDirective", absolutePath: "c.sol" }, { nodeType: "ImportDirective", absolutePath: "a.sol" }] } },
      "c.sol": { ast: { nodes: [] } },
      "unused.sol": { ast: { nodes: [] } },
    },
  },
};

describe("Sourcify fallback (ADR-010 R1)", () => {
  it("import closure is transitive, cycle-safe and excludes unrelated files", () => {
    expect(importClosure(bi, "a.sol")).to.deep.equal(["a.sol", "b.sol", "c.sol"]);
    expect(Object.keys(minimalInput(bi, "c.sol").sources)).to.deep.equal(["c.sol"]);
    expect(minimalInput(bi, "a.sol").settings).to.deep.equal({ viaIR: true });
    expect(() => importClosure(bi, "missing.sol")).to.throw(/no AST/);
  });

  it("recognises the explorer's 413 page (as hardhat-verify reports it) and nothing else", () => {
    expect(isBodyTooLarge(`A network request failed. This is an error from the block explorer, not Hardhat. Error: Unexpected token '<', "<html>`)).to.equal(true);
    expect(isBodyTooLarge("413 Request Entity Too Large")).to.equal(true);
    expect(isBodyTooLarge("does not have bytecode")).to.equal(false);
  });

  it("submits the minimal input, polls the job and reports the match; already-verified short-circuits", async () => {
    const calls: { url: string; body?: unknown }[] = [];
    let polls = 0;
    const fake = (async (url: string, init?: { method?: string; body?: string }) => {
      calls.push({ url, ...(init?.body ? { body: JSON.parse(init.body) } : {}) });
      const json = (s: number, j: unknown) => new Response(JSON.stringify(j), { status: s });
      if (url.includes("/v2/contract/")) return json(404, {});
      if (init?.method === "POST") return json(202, { verificationId: "v-1" });
      polls++;
      return json(200, polls < 2 ? { isJobCompleted: false } : { isJobCompleted: true, contract: { match: "exact_match" } });
    }) as unknown as typeof fetch;
    const r = await sourcifyVerify({ chainId: 133, address: "0xabc", bi, sourceName: "a.sol", contractName: "A", creationTx: "0xDEAD", fetchImpl: fake, pollMs: 1 });
    expect(r.match).to.equal("exact_match");
    const post = calls.find((c) => c.body) as { url: string; body: { stdJsonInput: BuildInfo["input"]; contractIdentifier: string; compilerVersion: string; creationTransactionHash: string } };
    expect(post.url).to.equal("https://sourcify.dev/server/v2/verify/133/0xabc");
    expect(Object.keys(post.body.stdJsonInput.sources)).to.deep.equal(["a.sol", "b.sol", "c.sol"]);
    expect(post.body.contractIdentifier).to.equal("a.sol:A");
    expect(post.body.compilerVersion).to.equal("0.8.28+commit.7893614a");
    expect(post.body.creationTransactionHash).to.equal("0xdead");
    const already = (async () => new Response(JSON.stringify({ match: "match" }), { status: 200 })) as unknown as typeof fetch;
    expect((await sourcifyVerify({ chainId: 133, address: "0xabc", bi, sourceName: "a.sol", contractName: "A", fetchImpl: already })).match).to.equal("match");
  });

  it("ADR-010 review #7: a 409 counts only once the contract lookup shows a match", async () => {
    let lookups = 0;
    const fake = (async (url: string, init?: { method?: string }) => {
      if (url.includes("/v2/contract/")) {
        lookups++;
        return new Response(JSON.stringify(lookups < 3 ? {} : { match: "exact_match" }), { status: lookups < 3 ? 404 : 200 });
      }
      return new Response("{}", { status: init?.method === "POST" ? 409 : 200 });
    }) as unknown as typeof fetch;
    expect((await sourcifyVerify({ chainId: 133, address: "0xabc", bi, sourceName: "a.sol", contractName: "A", fetchImpl: fake, pollMs: 1 })).match).to.equal("exact_match");
    const never = (async (url: string, init?: { method?: string }) => new Response("{}", { status: url.includes("/v2/contract/") ? 404 : init?.method === "POST" ? 409 : 200 })) as unknown as typeof fetch;
    expect((await sourcifyVerify({ chainId: 133, address: "0xabc", bi, sourceName: "a.sol", contractName: "A", fetchImpl: never, pollMs: 1 })).match).to.equal(null);
  });

  it("a failed job is reported, never counted as verified", async () => {
    const fake = (async (url: string, init?: { method?: string }) =>
      new Response(JSON.stringify(url.includes("/v2/contract/") ? {} : init?.method === "POST" ? { verificationId: "v" } : { isJobCompleted: true, error: { customCode: "no_match", message: "bytecode differs" } }), { status: url.includes("/v2/contract/") ? 404 : 200 })) as unknown as typeof fetch;
    const r = await sourcifyVerify({ chainId: 133, address: "0xabc", bi, sourceName: "a.sol", contractName: "A", fetchImpl: fake, pollMs: 1 });
    expect(r.match).to.equal(null);
    expect(r.error).to.match(/no_match/);
  });
});
