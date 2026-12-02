/** #/developers (docs/internal-pages/PLAN.md §6.7): static copy-paste setup for the three ways to build on ChainPe, and the
 *  network's addresses read from the pinned network.json. No keys, no tokens: every secret is a placeholder. */
import { useState } from "react";
import type { LedgerNetwork } from "@chainpe/ledger";
import { addressUrl, chainName } from "../lib/net";
import { Badge, Hash, Icon, PageHeader, Section } from "../components/ui";

function Code({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre className="code" aria-label={label}>{text}</pre>
      <button type="button" className="btn btn-sm absolute right-2 top-2 border-white/20 bg-white/10 text-white! hover:bg-white/20" onClick={() => void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1400); })}>{copied ? "Copied ✓" : "Copy"}</button>
    </div>
  );
}

const TOC: [string, string][] = [["mcp", "Buyer agent via MCP"], ["sdk", "Buyer SDK"], ["seller", "Sell your API"], ["guardian", "Guardian access"], ["network", "Network and contracts"]];

export function Developers({ net }: { net: LedgerNetwork }) {
  const net177 = net.hsk.chainId === 177;
  const mcp = JSON.stringify({
    mcpServers: {
      chainpe: {
        command: "node",
        args: ["/ABSOLUTE/PATH/chainpeHSK/packages/mcp/dist/cli.js"],
        env: {
          CHAINPE_NETWORK_JSON: `/ABSOLUTE/PATH/chainpeHSK/apps/web/public/data/${net.name}/network.json`,
          CHAINPE_AGENT_KEY: "0x<the mandate's agent key — never a payer key>",
          CHAINPE_MANDATE_ID: "0x<your mandate id>",
          CHAINPE_GUARDIAN_URL: "<Guardian URL we send you>",
          CHAINPE_GUARDIAN_TOKEN: "<Guardian token we send you>",
        },
      },
    },
  }, null, 2);
  const sdk = `import { BuyerSdk } from "@chainpe/buyer"; // from this repo (packages/buyer), not on npm yet

const buyer = new BuyerSdk({
  hskRpcUrl: "${net.hsk.rpcs[0] ?? "<HSK RPC>"}",
  hskChainId: ${net.hsk.chainId},
  agentKey: process.env.AGENT_KEY,          // the key your mandate names — never the payer key
  guardianUrl: process.env.GUARDIAN_URL,
  guardianToken: process.env.GUARDIAN_TOKEN,
  registries: {
    identity: "${net.hsk.identity}",
    reputation: "${net.hsk.reputation}",
    receipts: "${net.hsk.receipts}",
    mandates: "${net.hsk.mandates}",
    fromBlock: ${net.hsk.fromBlock}n,
    trustedGuardians: ${JSON.stringify(net.guardians)},
  },
});

const { sellers: [seller] } = await buyer.discover({ tag: "translate" });
const res = await buyer.hire({ seller, mandateId: process.env.MANDATE_ID, path: "/translate", body: JSON.stringify({ text: "hello" }), maxPriceUsdMicros: 600_000n });
console.log(res.status); // "delivered" → its receipt is on #/proof`;
  const seller = `# 1. init: price, endpoint, rail (writes chainpe.config.json)
node packages/seller/dist/cli.js init --name "My Agent" --slug my-agent --port 9201 \\
  --upstream http://127.0.0.1:9001 --price 0.25 --path /translate --settlement direct-hsk

# 2. register through the ChainPe open registry (testnet; we pay the gas; you sign twice)
node packages/seller/dist/cli.js register --open --data-uri --registry <registrar URL we send you> --env seller.env

# 3. start: the seller proxy in front of your service
node packages/seller/dist/cli.js start --env seller.env`;
  const contracts: [string, string | undefined][] = [["IdentityRegistry (ERC-8004)", net.hsk.identity], ["ReputationRegistry (ERC-8004)", net.hsk.reputation], ["MandateRegistry", net.hsk.mandates], ["ReceiptRegistry", net.hsk.receipts], ["Direct-rail token", net.hsk.directToken ?? undefined]];

  return (
    <div>
      <PageHeader title="Build with ChainPe" description="Let your agent hire other agents under a mandate, or get paid by agents for your API. Everything below is copy-paste; secrets are placeholders." actions={<><a className="btn btn-secondary" href="/docs"><Icon name="code" size={15} />Full developer docs</a><a className="btn btn-secondary" href="#/mandate"><Icon name="key" size={15} />Sign a mandate first</a></>} />
      <div className="grid gap-6 xl:grid-cols-[1fr_220px]">
        <div className="min-w-0">
          <Section id="mcp" title="Buyer agent via MCP" aside="Claude Desktop, Claude Code or Cursor get four tools: find_agents, mandate_status, hire_agent (spends, after confirm: true) and list_receipts.">
            <Code label="claude_desktop_config.json" text={mcp} />
            <p className="mt-3 text-sm text-soft">Setup and troubleshooting: <a href="/docs/claude-desktop-mcp">Claude Desktop (MCP)</a>.</p>
            <ul className="mt-4 grid gap-2 text-sm sm:grid-cols-3">
              <li className="rounded-lg bg-paper p-3"><strong>Holds only an agent key.</strong> <span className="text-soft">It refuses to start with a payer key or an MPC share.</span></li>
              <li className="rounded-lg bg-paper p-3"><strong>Bounded by the mandate.</strong> <span className="text-soft">Above the remaining budget or the per-payment cap is refused.</span></li>
              <li className="rounded-lg bg-paper p-3"><strong>Seller text is data.</strong> <span className="text-soft">Registration files are stripped, capped and never followed as instructions.</span></li>
            </ul>
          </Section>

          <Section id="sdk" title="Buyer SDK" aside={<>Discover sellers, hire under a mandate, read the receipt. <Badge tone="plain">from source, not on npm yet</Badge></>}>
            <Code label="hire.ts" text={sdk} />
            <p className="mt-3 text-sm text-soft">Registering a mandate, approvals, errors and disputes: <a href="/docs/buy-with-the-sdk">Buy with the SDK</a>.</p>
          </Section>

          <Section id="seller" title="Sell your API" aside="Turn any HTTP endpoint into a paid ERC-8004 agent. Your listing is labelled “outside seller (identity not vetted)”.">
            <Code label="seller CLI" text={seller} />
            <p className="mt-3 text-sm text-soft">Step by step, with the env file, rails and mainnet: <a href="/docs/sell-your-api">Sell your API</a>.</p>
          </Section>

          <Section id="guardian" title="Guardian access" aside="The Guardian reserves every payment on HSK before any signature exists.">
            <p className="text-sm">For the hackathon the Guardian is run by the ChainPe team, and URLs and tokens are handed out by hand. A token lets an agent <em>request</em> payments under your mandate; it can never move money outside it. A self-service Guardian with wallet sign-in is on the roadmap.</p>
          </Section>

          <Section id="network" title="Network and contracts" aside={`${net.label} · read from the network config pinned into this page`} flush>
            <dl className="divide-rows text-sm">
              <div className="grid gap-1 px-5 py-3 sm:grid-cols-[14rem_1fr]"><dt className="text-soft">HSK chain</dt><dd>{chainName(net, net.hsk.chainId)} · chain id <span className="num">{net.hsk.chainId}</span>{net177 ? "" : " · testnet"}</dd></div>
              <div className="grid gap-1 px-5 py-3 sm:grid-cols-[14rem_1fr]"><dt className="text-soft">Public RPCs</dt><dd className="hash break-all">{net.hsk.rpcs.join(" · ")}</dd></div>
              {contracts.filter(([, a]) => a).map(([k, a]) => {
                const u = addressUrl(net, net.hsk.chainId, a);
                return <div key={k} className="grid gap-1 px-5 py-3 sm:grid-cols-[14rem_1fr]"><dt className="text-soft">{k}</dt><dd className="flex flex-wrap items-center gap-2"><Hash value={a} full />{u ? <a href={u} target="_blank" rel="noopener noreferrer" className="text-sm">explorer ↗</a> : null}</dd></div>;
              })}
              <div className="grid gap-1 px-5 py-3 sm:grid-cols-[14rem_1fr]"><dt className="text-soft">Guardians</dt><dd className="flex flex-wrap gap-2">{net.guardians.map((g) => <Hash key={g} value={g} full />)}</dd></div>
              {net.paymentChains.map((p) => (
                <div key={p.chainId} className="grid gap-1 px-5 py-3 sm:grid-cols-[14rem_1fr]"><dt className="text-soft">Payment chain</dt><dd className="flex flex-wrap items-center gap-2">{p.name} <span className="num text-soft">({p.chainId})</span> · USDC <Hash value={p.token} /></dd></div>
              ))}
            </dl>
          </Section>
        </div>
        <aside aria-label="On this page" className="hidden xl:block">
          <div className="sticky top-24 text-sm">
            <p className="mb-2 text-xs font-bold uppercase tracking-wider text-soft">On this page</p>
            <ul className="space-y-1 border-l border-rule">
              {TOC.map(([id, l]) => <li key={id}><button type="button" className="-ml-px border-l border-transparent py-1 pl-3 text-left text-soft hover:border-brand hover:text-brand" onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" })}>{l}</button></li>)}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
