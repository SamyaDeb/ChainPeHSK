/**
 * Agent profiles (Phase 5 §3.3, PRD P0-16). Registration files are UNTRUSTED: parsed by the ledger's
 * `parseRegistrationFile` (length caps, control/bidi stripped, https-only links) and rendered as React TEXT only.
 *   /agents        list (identity + snapshot reputation summary)
 *   /agents/:id    full profile — identity, raw vs payment-backed reputation recomputed IN THIS BROWSER from chain
 *                  (ReputationRegistry NewFeedback + anchored receipts of our Guardian's mandates + payment-chain check),
 *                  the reviewer-set filter (local recompute + raw on-chain getSummary for the same set), disputes, and
 *                  recent receipts each with Verify (5 steps) and Card.
 */
import { useEffect, useMemo, useState } from "react";
import { createPublicClient, getAddress, http, type Address, type PublicClient } from "viem";
import { getEventsChunked, IDENTITY_REGISTRY_ABI, REPUTATION_REGISTRY_ABI } from "@chainpe/core";
import { checkedReason, paymentBackedScore, paymentVerifier, parseRegistrationFile, reputationInputs, RpcPool, type HskIndex, type LedgerNetwork, type PaymentRow, type RegistrationView, type ReputationInputs, type VerifyResult } from "@chainpe/ledger";
import { indexFromChain, loadSnapshot, rowsFrom, verifyRow, type SnapshotData } from "../lib/data";
import { safeHttpsUrl, usd } from "../lib/net";
import { Badge, Empty, Hash, Mark, PageHero, Section, Tx } from "../components/ui";
import { StepTrail } from "./Proof";

interface Agent { id: string; owner: Address; uri: string; reg?: RegistrationView; wallet?: Address }

const client = (net: LedgerNetwork) => createPublicClient({ transport: http(net.hsk.rpcs[0]!, { timeout: 10_000 }) }) as PublicClient;

async function readAgents(net: LedgerNetwork, only?: string): Promise<Agent[]> {
  const pub = client(net);
  const logs = await getEventsChunked(pub, { address: net.hsk.identity, abi: IDENTITY_REGISTRY_ABI as never, eventName: "Registered", fromBlock: BigInt(net.hsk.fromBlock), ...(only ? { args: { agentId: BigInt(only) } } : {}) });
  const out: Agent[] = [];
  for (const l of logs) {
    const a = l.args as { agentId: bigint; owner: Address };
    const uri = (await pub.readContract({ address: net.hsk.identity, abi: IDENTITY_REGISTRY_ABI, functionName: "tokenURI", args: [a.agentId] }).catch(() => "")) as string;
    const wallet = (await pub.readContract({ address: net.hsk.identity, abi: IDENTITY_REGISTRY_ABI, functionName: "getAgentWallet", args: [a.agentId] }).catch(() => undefined)) as Address | undefined;
    const reg = parseRegistrationFile(uri);
    out.push({ id: a.agentId.toString(), owner: a.owner, uri: typeof uri === "string" ? uri : "", ...(reg ? { reg } : {}), ...(wallet ? { wallet } : {}) });
  }
  return out;
}

function Identity({ net, a }: { net: LedgerNetwork; a: Agent }) {
  const ours = net.ourSellerAgentIds.includes(a.id);
  const https = safeHttpsUrl(a.uri);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-3 text-[1.25rem] font-bold" data-testid="agent-name"><Mark size={34} />#{a.id} {a.reg?.name ?? "(no readable registration file)"}</span>
        <Badge tone="plain">{ours ? "run by ChainPe" : "outside seller (identity not vetted)"}</Badge>
        {a.reg?.settlement ? <Badge tone="plain">{a.reg.settlement === "hsp" ? "settles through HSP" : a.reg.settlement === "direct-hsk" ? "direct HSK rail (not HSP)" : a.reg.settlement}</Badge> : null}
      </div>
      {a.reg?.description ? <p className="mt-1 text-sm text-soft" data-testid="agent-description">{a.reg.description}</p> : null}
      <p className="mt-1 text-sm">agentWallet <Hash value={a.wallet} /> · owner <Hash value={a.owner} />{a.reg?.priceUsd ? ` · ${a.reg.priceUsd} USD per call (seller's claim)` : ""}</p>
      {a.reg?.services.length ? (
        <ul className="mt-1 text-sm" data-testid="agent-services">
          {a.reg.services.map((s, i) => <li key={i}>{s.name}{s.version ? ` ${s.version}` : ""}: {s.endpoint ? <a href={s.endpoint} rel="noopener noreferrer nofollow" target="_blank">{s.endpoint}</a> : <span className="text-soft">no https endpoint</span>}</li>)}
        </ul>
      ) : null}
      {!a.reg && https ? <p className="mt-1 text-sm">Registration file: <a href={https} rel="noopener noreferrer nofollow" target="_blank">{https}</a> <span className="text-soft">(not fetched by this page)</span></p> : null}
    </div>
  );
}

export function Agents({ net }: { net: LedgerNetwork }) {
  const [agents, setAgents] = useState<Agent[]>();
  const [snap, setSnap] = useState<SnapshotData>({ notes: [] });
  const [err, setErr] = useState<string>();
  useEffect(() => {
    void loadSnapshot().then(setSnap);
    readAgents(net).then(setAgents).catch((e: Error) => setErr(e.message.split("\n")[0]));
  }, [net]);
  return (
    <div>
      <PageHero eyebrow={`ERC-8004 registry · ${net.label}`} title="Seller agents" lede={<>ERC-8004 identities on {net.label}. The payment-backed score counts only reviews tied to an anchored, verified payment — payment-backed, not Sybil-proof. Open an agent for its full profile.</>}>
        <p className="flex flex-wrap gap-2">
          <Badge tone="plain">{agents ? `${agents.length} registered` : "reading the registry…"}</Badge>
          <Badge tone="plain">{agents ? `${agents.filter((a) => net.ourSellerAgentIds.includes(a.id)).length} run by ChainPe` : "—"}</Badge>
          <Badge tone="plain">reputation: payment-backed</Badge>
        </p>
      </PageHero>
      {err ? <p className="mt-6 text-bad">Could not read the identity registry: {err}</p> : null}
      {!agents && !err ? <p className="mt-6 text-soft">Reading the identity registry…</p> : null}
      {agents && !agents.length ? <Empty>No seller agents registered yet.</Empty> : null}
      <ul className="mt-8 grid gap-4 lg:grid-cols-2" data-testid="agents">
        {agents?.map((a) => {
          const rep = snap.reputation?.[a.id] as { raw?: number; backed?: number; disputes?: number; score?: number | null } | undefined;
          return (
            <li key={a.id} className="glass flex flex-col gap-4 p-5 sm:p-6" data-testid="agent">
              <div className="flex-1"><Identity net={net} a={a} /></div>
              <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                <div className="stat px-3 py-2"><dt className="text-soft">Raw reviews</dt><dd className="text-[1.3rem] font-bold">{rep?.raw ?? "—"}</dd></div>
                <div className="stat px-3 py-2"><dt className="text-soft">Payment-backed</dt><dd className="text-[1.3rem] font-bold">{rep?.backed ?? "—"}</dd></div>
                <div className="stat px-3 py-2"><dt className="text-soft">Score</dt><dd className="text-[1.3rem] font-bold">{rep?.score ?? "—"}</dd></div>
                <div className="stat px-3 py-2"><dt className="text-soft">Disputes</dt><dd className="text-[1.3rem] font-bold">{rep?.disputes ?? "—"}</dd></div>
              </dl>
              <p><a href={`#/agents/${a.id}`} className="btn btn-dark" data-testid="agent-open">Full profile →</a></p>
            </li>
          );
        })}
      </ul>
      {snap.reputation ? <p className="mt-3 text-sm text-soft">List figures come from the ledger snapshot; each profile recomputes them from chain in your browser.</p> : null}
    </div>
  );
}

export function AgentProfile({ net, agentId }: { net: LedgerNetwork; agentId: string }) {
  const [agent, setAgent] = useState<Agent | null>();
  const [inputs, setInputs] = useState<ReputationInputs>();
  const [ix, setIx] = useState<HskIndex>();
  const [snap, setSnap] = useState<SnapshotData>({ notes: [] });
  const [err, setErr] = useState<string>();
  const [selected, setSelected] = useState<Set<string>>();
  const [raw, setRaw] = useState<{ count: string; value: string } | string>();
  const [verified, setVerified] = useState<Map<string, VerifyResult>>(new Map());
  const [open, setOpen] = useState<string>();

  useEffect(() => {
    let live = true;
    void (async () => {
      const s = await loadSnapshot();
      if (live) setSnap(s);
      const [a] = await readAgents(net, agentId);
      if (!live) return;
      setAgent(a ?? null);
      if (!a?.wallet) return;
      const { ix: i } = await indexFromChain(net);
      if (live) setIx(i);
      const pools = new Map(net.paymentChains.map((c) => [c.chainId, new RpcPool(c.chainId, c.rpcs)]));
      const inp = await reputationInputs(client(net), {
        identity: net.hsk.identity, reputation: net.hsk.reputation, receipts: net.hsk.receipts, mandates: net.hsk.mandates, fromBlock: BigInt(net.hsk.fromBlock),
        trustedGuardians: net.guardians, ...(net.principals?.length ? { trustedPrincipals: net.principals } : {}),
        verifyPayment: paymentVerifier({ hskChainId: net.hsk.chainId, mandateRegistry: net.hsk.mandates, hsk: new RpcPool(net.hsk.chainId, net.hsk.rpcs), payment: (id) => pools.get(id) }),
      }, BigInt(agentId), a.wallet);
      if (live) setInputs(inp);
    })().catch((e: Error) => live && setErr(e.message.split("\n")[0]));
    return () => {
      live = false;
    };
  }, [net, agentId]);

  // ADR-015 b-M2: the selectable set = reviewers ∪ agent keys of disputed receipts (a dispute is that key's signal too)
  const reviewers = useMemo(() => [...new Set([...(inputs?.feedback ?? []).map((f) => getAddress(f.clientAddress)), ...(inputs?.receipts ?? []).filter((r) => r.disputed).map((r) => getAddress(r.mandateAgentKey))])], [inputs]);
  const all = inputs && agent?.wallet ? paymentBackedScore({ ...inputs, sellerWallets: [agent.wallet] }) : undefined;
  const filtered = inputs && agent?.wallet && selected ? paymentBackedScore({ ...inputs, sellerWallets: [agent.wallet], reviewers: [...selected] as Address[] }) : undefined;
  const rep = filtered ?? all;

  // the raw on-chain ERC-8004 summary for the same reviewer set (reverts on an empty list → not called then)
  useEffect(() => {
    if (!selected) return void setRaw(undefined);
    if (!selected.size) return void setRaw("no reviewer selected");
    let live = true;
    client(net).readContract({ address: net.hsk.reputation, abi: REPUTATION_REGISTRY_ABI, functionName: "getSummary", args: [BigInt(agentId), [...selected] as Address[], "", ""] })
      .then((r) => { const [c, v, d] = r as readonly [bigint, bigint, number]; if (live) setRaw({ count: c.toString(), value: d ? (Number(v) / 10 ** d).toFixed(2) : v.toString() }); })
      .catch((e: Error) => live && setRaw(`getSummary failed: ${e.message.split("\n")[0]}`));
    return () => {
      live = false;
    };
  }, [net, agentId, selected]);

  const rows: PaymentRow[] = useMemo(() => (ix ? rowsFrom(net, ix, snap, verified).filter((r) => r.sellerAgentId === agentId) : []), [net, ix, snap, verified, agentId]);
  const rotated = agent?.wallet ? rows.filter((r) => getAddress(r.payTo) !== getAddress(agent.wallet!)) : [];
  const disputes = rows.filter((r) => r.disputed && r.receiptHash);

  if (agent === null) return <div data-testid="notfound" className="glass p-8"><h1 className="text-[2rem] font-bold">Agent #{agentId} is not registered</h1><p><a href="#/agents">All agents</a></p></div>;
  return (
    <div data-testid="profile" data-agent={agentId}>
      <PageHero eyebrow={`Agent #${agentId} · ${net.label}`} title={agent?.reg?.name ?? `Seller agent #${agentId}`} lede="Identity, payment-backed reputation recomputed from chain in your browser, disputes and recent receipts.">
        <a href="#/agents" className="btn btn-ghost">← all agents</a>
      </PageHero>
      {err ? <p className="mt-4 text-bad">Could not read {net.label}: {err}</p> : null}
      {!agent ? <p className="mt-4 text-soft">Reading agent #{agentId} from {net.label}…</p> : (
        <>
          <Section title="Identity (ERC-8004)" aside="the registration file is the seller's own text — shown, not vetted">
            <Identity net={net} a={agent} />
            {rotated.length ? <p className="mt-2 text-sm text-warn" data-testid="rotated">agentWallet rotated since {rotated.length} receipt(s): those paid {rotated.map((r) => r.payTo.slice(0, 10)).filter((x, i, a) => a.indexOf(x) === i).join(", ")}…</p> : null}
          </Section>

          <Section title="Reputation" aside="payment-backed, not Sybil-proof">
            {!rep ? <p className="text-soft">Recomputing from chain (feedback, anchored receipts, payment-chain checks)…</p> : (
              <>
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="rep">
                  <div className="stat"><dt className="text-sm text-soft">Raw reviews (ERC-8004)</dt><dd className="text-[2rem] font-extrabold" data-testid="rep-raw">{rep.raw}</dd></div>
                  <div className="stat"><dt className="text-sm text-soft">Payment-backed</dt><dd className="text-[2rem] font-extrabold" data-testid="rep-backed">{rep.backed}</dd></div>
                  <div className="stat"><dt className="text-sm text-soft">Backed score</dt><dd className="text-[2rem] font-extrabold" data-testid="rep-score">{rep.score ?? "—"}</dd></div>
                  <div className="stat"><dt className="text-sm text-soft">Disputes</dt><dd className={`text-[2rem] font-extrabold ${rep.disputes ? "text-warn" : ""}`} data-testid="rep-disputes">{rep.disputes}</dd></div>
                  <div className="stat"><dt className="text-sm text-soft">Settled volume</dt><dd className="font-bold">{usd(rep.totalSettledUsdMicros)} USDC</dd></div>
                  <div className="stat"><dt className="text-sm text-soft">Distinct paying mandates</dt><dd className="font-bold" data-testid="rep-mandates">{rep.distinctPayingMandates}</dd></div>
                  <div className="stat"><dt className="text-sm text-soft">Wash-flagged reviews</dt><dd className="font-bold">{rep.washFlagged}</dd></div>
                  <div className="stat"><dt className="text-sm text-soft">Not backed</dt><dd className="font-bold">{rep.unbacked}</dd></div>
                </dl>
                <p className="mt-3 max-w-[75ch] text-sm text-soft" data-testid="how">How this is computed (DATA-FORMATS §9): a review counts only if its receipt is anchored by our Guardian, the payment is verified on the payment chain, the reviewer is the paying mandate's agent key, one review per payment, and the payer is not the seller's own or seller-funded (wash flag). Score = Σ w·v / Σ w with w = min(amount in USD, 5); a dispute sets its receipt's review weight to 0 and adds v = 0 with the same weight. Payment-backed, not Sybil-proof: anyone who pays can review.</p>
                <div className="glass mt-4 px-5 py-4" data-testid="reviewer-filter">
                  <p className="font-semibold">Reviewer set (agent keys that reviewed or disputed) {selected ? `(${selected.size} of ${reviewers.length} selected)` : "(all reviewers)"}</p>
                  {reviewers.length ? (
                    <ul className="mt-1 grid gap-1 sm:grid-cols-2">
                      {reviewers.map((r) => (
                        <li key={r}>
                          <label className="flex items-center gap-2">
                            <input type="checkbox" data-testid="reviewer" data-address={r} checked={!selected || selected.has(r)} onChange={(e) => { const next = new Set(selected ?? reviewers); if (e.target.checked) next.add(r); else next.delete(r); setSelected(next); }} />
                            <Hash value={r} />
                          </label>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="text-sm text-soft">No reviews yet.</p>}
                  {selected ? <p className="mt-2 text-sm" data-testid="raw-onchain">Raw on-chain ERC-8004 getSummary for this set (unweighted, not payment-backed): {typeof raw === "string" ? raw : raw ? `${raw.count} review(s), value ${raw.value}` : "reading…"} · <button type="button" className="underline" onClick={() => setSelected(undefined)}>reset</button></p> : null}
                </div>
              </>
            )}
          </Section>

          {disputes.length ? (
            <Section title="Disputes" aside="by the paying mandate's agent key, on HSK">
              <ul className="list-card" data-testid="disputes">
                {disputes.map((r) => {
                  const a = ix?.anchors.get(r.receiptHash!.toLowerCase());
                  const pub = snap.disputes?.find((d) => d.receiptHash.toLowerCase() === r.receiptHash!.toLowerCase());
                  const why = checkedReason({ ...(pub ? { reasonJson: pub.reasonJson } : {}), ...(a?.reasonHash ? { reasonHash: a.reasonHash } : {}), receiptHash: r.receiptHash! });
                  return (
                    <li key={r.receiptHash} className="py-3">
                      <Badge tone="warn">⚑ disputed</Badge> receipt <Hash value={r.receiptHash} /> · {usd(r.amount)} USDC · <Tx net={net} chainId={net.hsk.chainId} tx={a?.disputeTx} label="dispute tx" />
                      <p className="text-sm">{why.ok ? <>Buyer's note — an unverified claim (hash matches chain): <strong>{why.code}</strong>{why.note ? ` · ${why.note}` : ""}</> : <span className="text-soft">{why.why}</span>}</p>
                    </li>
                  );
                })}
              </ul>
            </Section>
          ) : null}

          <Section title="Recent receipts" aside="each verifiable in this browser">
            {!rows.length ? <Empty>No settled payments to this agent from our mandates.</Empty> : (
              <ul className="list-card" data-testid="agent-receipts">
                {rows.slice(0, 20).map((r) => {
                  const v = r.receiptHash ? verified.get(r.receiptHash.toLowerCase()) : undefined;
                  return (
                    <li key={r.reservationKey} className="py-3" data-testid="agent-receipt">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold">{usd(r.amount)} USDC</span>
                        <Badge tone={r.countsAs === "hsp-live" ? "ok" : r.countsAs === "direct" ? "plain" : "warn"}>{r.label}</Badge>
                        {r.disputed ? <Badge tone="warn">⚑ disputed</Badge> : null}
                        {v ? (v.ok ? <Badge tone="ok">verified here</Badge> : <Badge tone="bad">failed step {v.failedStep}</Badge>) : null}
                        <span className="text-sm">receipt <Hash value={r.receiptHash} /> · payment <Tx net={net} chainId={r.paymentChainId} tx={r.paymentTxHash} /></span>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button type="button" disabled={!r.receiptHash} className="btn btn-dark disabled:opacity-50" data-testid="agent-verify" onClick={() => void verifyRow(net, r).then((x) => { setVerified((m) => new Map(m).set(r.receiptHash!.toLowerCase(), x)); setOpen(r.receiptHash!.toLowerCase()); })}>Verify</button>
                        {r.receiptHash ? <a href={`#/proof/card/${r.receiptHash}`} className="btn btn-ghost">Card</a> : null}
                      </div>
                      {v && open === r.receiptHash?.toLowerCase() ? <StepTrail v={v} /> : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
