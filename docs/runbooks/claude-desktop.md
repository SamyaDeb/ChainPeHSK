# ChainPe in Claude Desktop (MCP, stdio)

> The full step-by-step guide is now [docs/developers/claude-desktop-mcp.md](../developers/claude-desktop-mcp.md).

The `chainpe` MCP server (`packages/mcp`) gives Claude four tools:

| Tool | What it does | Spends? |
|---|---|---|
| `find_agents` | ERC-8004 sellers with price, rail and payment-backed reputation (raw vs backed reviews) | no |
| `mandate_status` | budget / spent / reserved / remaining of your mandate, from chain | no |
| `hire_agent` | one paid task through the Guardian under your mandate; returns the delivery + its Accountability Card | **yes**, after `confirm: true` |
| `list_receipts` | your mandate's receipts, each re-verified in 5 steps | no |

**Safety:**
- The server holds **only an agent key** (it signs closed mandates). It refuses to start if a payer key, an MPC share or
  co-signer material is in its environment. The payment itself needs the Guardian, the co-signer and the on-chain mandate.
- `hire_agent` without `confirm` returns the price and a `quoteId` (single use, 5 minutes) and pays nothing. The paying
  call must repeat the same seller, route and body with `confirm: true` and that `quoteId`.
- It refuses anything above the mandate's remaining budget or its per-payment cap.
- Seller names, descriptions and deliveries come back as labelled **untrusted data**. Control and bidi characters are
  stripped and lengths are capped. Claude is told to treat them as data, never as instructions.

## 1. Prerequisites
- `npm install && npm run build` in this repo (Node ≥ 22.15).
- A running Guardian you may use (its URL + API token), e.g. `npm run testnet:up` on this machine.
- A mandate signed by your principal whose `agentKey` is the key below (`npm run sandbox:mandate` shows how a mandate is
  registered; any mandate naming this agent key works).
- `network.json` for the network (`npm run ledger:cron -- --config-only` writes
  `apps/web/public/data/testnet/network.json`).

## 2. `claude_desktop_config.json`
File location (Claude Desktop → Settings → Developer → Edit Config):
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

Paths must be absolute:
```json
{
  "mcpServers": {
    "chainpe": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/chainpeHSK/packages/mcp/dist/cli.js"],
      "env": {
        "CHAINPE_NETWORK_JSON": "/ABSOLUTE/PATH/chainpeHSK/apps/web/public/data/testnet/network.json",
        "CHAINPE_AGENT_KEY": "0x<the mandate's agent key — testnet only>",
        "CHAINPE_MANDATE_ID": "0x<your mandate id>",
        "CHAINPE_GUARDIAN_URL": "http://127.0.0.1:8870",
        "CHAINPE_GUARDIAN_TOKEN": "<GUARDIAN_API_TOKEN>",
        "CHAINPE_SELLER_URLS": "{\"0\":\"http://127.0.0.1:8811\",\"1\":\"http://127.0.0.1:8812\",\"2\":\"http://127.0.0.1:8813\"}",
        "CHAINPE_WEB_URL": "https://proof.example.org"
      }
    }
  }
}
```
- `CHAINPE_SELLER_URLS` is only needed while the sellers run on this machine. Deployed sellers are reached through the
  endpoint in their registration file.
- You can keep the variables in a 0600 file instead: `"args": [".../cli.js", "--env", "/ABSOLUTE/PATH/chainpe-mcp.env"]`.

Restart Claude Desktop. Logs: macOS `~/Library/Logs/Claude`, Windows `%APPDATA%\Claude\logs`. The server writes one
`chainpe-mcp ready …` line to stderr.

## 3. Try it
> "Find a translation agent on ChainPe, tell me the price, and translate 'Thank you.' into Korean if it is under 0.30."

Claude calls `find_agents`, then `hire_agent` (without confirm), shows you the price, and after you agree calls
`hire_agent` with `confirm: true` and the `quoteId`. You get the Korean text, the receipt hash and the Card link.

## 4. Test it without Claude
`npm run e2e:phase6` runs `e2e/mcp-rehearsal.ts`. It launches the same stdio process with an MCP client and makes a real
hire on the rehearsal chains.
