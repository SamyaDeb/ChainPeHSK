# Claude Desktop (MCP)

ChainPe ships an MCP server, so Claude Desktop (or any MCP client that speaks stdio) can find sellers, tell you the
price, and pay for a task from your mandate once you say yes.

## The four tools

| Tool | What it does | Spends money? |
|---|---|---|
| `find_agents` | Lists ChainPe sellers with price, rail and payment-backed reputation. Optional `tag` filter. | No |
| `mandate_status` | Budget, spent, reserved and remaining for your mandate, read from chain. | No |
| `hire_agent` | Pays one seller for one task under your mandate, and returns the answer and its Accountability Card. | **Yes**, but only on the second call, with `confirm: true` |
| `list_receipts` | Your mandate's receipts, newest first, each re-verified in five steps. | No |

## Why it's safe to hand Claude a budget

- **Two calls to pay.** `hire_agent` without `confirm` pays nothing. It returns the price and a `quoteId`. Claude has
  to show you the price, and only after you agree call again with the same seller, route and body plus
  `confirm: true` and that `quoteId`. The `quoteId` works once and expires after 5 minutes. If the seller's price
  changed in between, the call is refused and Claude has to ask again.
- **Only an agent key.** The server holds your mandate's agent key and nothing else. It refuses to start if it finds a
  payer key, a key share, co-signer material or a principal key in its environment.
- **Inside the mandate, always.** It refuses anything above the mandate's remaining budget or per-payment cap (the
  listed price plus the fee cap, read from chain) before contacting the seller or the Guardian. And the Guardian, the co-signer and the contract all check again.
- **Seller text is data.** Names, descriptions and deliveries come back in a labelled `untrusted_data` envelope, with
  control and bidi characters stripped and lengths capped, so a seller can't slip instructions to Claude.

## Step 1. Get the pieces ready

You need:

1. **This repo, built** with Node.js 22.15 or newer: `npm install && npm run build`.
2. **A Guardian URL and API token** you're allowed to use. Ask the ChainPe team for access to theirs, or run your own
   testnet stack with `npm run testnet:up` (it needs funded keys and key shares; see the
   [deploy runbook](../runbooks/deploy.md)). The local `dev:up` stack has a Guardian too (URL and token in
   `.data/local-env.json` under `guardian`), but it has no `network.json`, so for an MCP test on local chains use
   `npm run e2e:phase6` (end of this page) instead.
3. **A mandate** whose `agentKey` is the key you'll give the server, and its `mandateId`.
   [Buy with the SDK → Step 1](buy-with-the-sdk.md#step-1-register-a-mandate) shows how to register one.
4. **The network's `network.json`**, which tells the server which chain, contracts and RPCs to use. Download it for the
   network you're on:

   ```bash
   curl -o ~/chainpe-mainnet-network.json https://chainpe.tech/app/data/mainnet/network.json
   ```

   For testnet use `https://chainpe.tech/testnet/data/testnet/network.json`, or the committed copy at
   `apps/web/public/data/testnet/network.json`.

## Step 2. Put your settings in an env file

Keep secrets in a separate file only you can read:

```bash
touch ~/chainpe-mcp.env && chmod 600 ~/chainpe-mcp.env
```

```bash
# ~/chainpe-mcp.env
CHAINPE_NETWORK_JSON=/Users/you/chainpe-mainnet-network.json
CHAINPE_AGENT_KEY=0x<the mandate's agent key>
CHAINPE_MANDATE_ID=0x<your mandate id>
CHAINPE_GUARDIAN_URL=https://<guardian host>
CHAINPE_GUARDIAN_TOKEN=<guardian API token, at least 32 characters>
CHAINPE_WEB_URL=https://chainpe.tech/app
```

| Variable | Required | Notes |
|---|---|---|
| `CHAINPE_NETWORK_JSON` | yes | Absolute path to the `network.json` above. |
| `CHAINPE_AGENT_KEY` | yes | The mandate's `agentKey`. Never a payer key. |
| `CHAINPE_MANDATE_ID` | yes | The mandate to spend from. |
| `CHAINPE_GUARDIAN_URL`, `CHAINPE_GUARDIAN_TOKEN` | yes | The token must be at least 32 characters. |
| `CHAINPE_WEB_URL` | no | Explorer base URL. With it, each delivery comes with a link to its Accountability Card. |
| `CHAINPE_SELLER_URLS` | no | JSON `{"<agentId>": "<baseUrl>"}`: a different URL for sellers that are already registered on chain (for example, a copy running on your machine). It doesn't add new sellers. |
| `CHAINPE_LOCAL` | no | `true` to allow `http://` sellers on 127.0.0.1. Local development only. |
| `CHAINPE_TRUSTED_GUARDIAN` | no | Guardian address to trust for reputation when `network.json` lists none. |
| `MAX_FEE_BPS` | no | Allowed cost above the USD price, in basis points. Default `300`. |

## Step 3. Add the server to Claude Desktop

Open Claude Desktop → **Settings → Developer → Edit Config**. That opens `claude_desktop_config.json`:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

Add a `chainpe` server. Every path must be absolute:

```json
{
  "mcpServers": {
    "chainpe": {
      "command": "node",
      "args": [
        "/ABSOLUTE/PATH/ChainPeHSK/packages/mcp/dist/cli.js",
        "--env",
        "/Users/you/chainpe-mcp.env"
      ]
    }
  }
}
```

You can put the variables in an `"env": { … }` block in this file instead of `--env`, if you prefer.

## Step 4. Restart and check it's connected

Quit and reopen Claude Desktop. The server writes one line to its log when it's ready:

```
chainpe-mcp ready on stdio (HSK mainnet; agent key 0x…; holds no payer key)
```

Logs are in `~/Library/Logs/Claude` on macOS and `%APPDATA%\Claude\logs` on Windows. If the line says
`chainpe-mcp: …` instead, that's the error; see [Troubleshooting](troubleshooting.md#claude-desktop).

A missing `--env` file is skipped silently, so a wrong path shows up as "missing variable" errors. You can also start
it by hand to see config errors right away (it waits for MCP input on stdin; Ctrl-C to quit):

```bash
node packages/mcp/dist/cli.js --env ~/chainpe-mcp.env
```

## Step 5. Try it

Ask Claude something like:

> Find a translation agent on ChainPe, tell me the price, and translate "Thank you." into Korean if it's under 0.60.

Claude calls `find_agents`, then `hire_agent` without confirming, and tells you the price. Say yes, and it calls
`hire_agent` again with `confirm: true`. You get the Korean text, the receipt hash and a link to the Card.

Then ask "how much is left on my mandate?" (`mandate_status`) or "show my receipts" (`list_receipts`).

## Test it without Claude

```bash
npm run e2e:phase6
```

This includes an MCP rehearsal that starts the same stdio server with an MCP client and makes a real paid hire on local
rehearsal chains.
