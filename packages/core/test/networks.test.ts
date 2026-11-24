import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  networksFromChainConfig, tokensFromChainConfig, findPaymentToken, IDENTITY_CHAINS, PAYMENT_CHAINS, explorerTxUrl,
  type HspChainConfig,
} from "../src/index.js";

const fixture = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../docs/reference/hsp-mcp-live-fixtures/get-chain-config.json", import.meta.url)), "utf8"),
) as { result: { structuredContent: HspChainConfig; content: { text: string }[] } };
const cfg = fixture.result.structuredContent;

describe("get_chain_config parsing (live fixture)", () => {
  it("structuredContent and text content agree", () => {
    expect(JSON.parse(fixture.result.content[0]!.text)).toEqual(cfg);
  });
  it("de-duplicates networks by chain_id (base-sepolia appears twice)", () => {
    expect(cfg.networks!.filter((n) => n.chain_id === 84532)).toHaveLength(2);
    const nets = networksFromChainConfig(cfg);
    expect(nets.map((n) => n.chain_id)).toEqual([11155111, 84532, 133, 97, 421614]);
  });
  it("keeps only eip3009 tokens, de-duplicated by (chain, address)", () => {
    const toks = tokensFromChainConfig(cfg);
    expect(toks.every((t) => t.transferMethod === "eip3009")).toBe(true);
    expect(toks.map((t) => `${t.network}:${t.symbol}`)).toEqual([
      "sepolia:USDC", "sepolia:USDC1", "base-sepolia:USDC", "hashkey-testnet:USDC", "arbitrum-sepolia:USDC",
    ]);
    const base = toks.find((t) => t.chainId === 84532)!;
    expect(base).toMatchObject({ address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", eip712Name: "USDC", eip712Version: "2", decimals: 6 });
    expect(toks.find((t) => t.chainId === 421614)!.eip712Name).toBe("USD Coin");
    expect(base.permit2Spender).toBe("0x85Afd346143690AFbEc392524A8bae1e9ea8f500");
  });
  it("filters by chainIds and finds a token case-insensitively", () => {
    expect(tokensFromChainConfig(cfg, { chainIds: [84532, 11155111] })).toHaveLength(3);
    expect(findPaymentToken(cfg, 84532, "0x036cbd53842c5426634e7929541ec2318f3dcf7e")?.symbol).toBe("USDC");
    expect(findPaymentToken(cfg, 11155111, "0xff5588b3b38dff1b4b49bfdcbf985e84d8751a0e")).toBeUndefined(); // permit2 USDT
  });
  it("handles null arrays", () => {
    expect(tokensFromChainConfig({ networks: null, tokens: null })).toEqual([]);
  });
  it("chain constants", () => {
    expect(IDENTITY_CHAINS.mainnet.chainId).toBe(177);
    expect(IDENTITY_CHAINS.testnet.chainId).toBe(133);
    expect(PAYMENT_CHAINS["base-sepolia"].chainId).toBe(84532);
    expect(PAYMENT_CHAINS.sepolia.chainId).toBe(11155111);
    expect(explorerTxUrl(177, "0xabc")).toBe("https://hsk.blockscout.com/tx/0xabc");
  });
});
