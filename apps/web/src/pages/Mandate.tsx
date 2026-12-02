/**
 * Mandate page (PRD P0-7): sign an OpenMandate in MetaMask → register it on HSK; view budget / spent / reserved; revoke;
 * sign a threshold Approval for exactly pay_to, payer and token_total_raw (HSP-INTEGRATION §10). The page shows EXACTLY
 * what will be signed before the wallet prompt.
 */
import { useEffect, useState } from "react";
import { getAddress, isAddress, type Address, type Hex } from "viem";
import { CHAINPE_TYPES, hashOpenMandate, mandateDomain, MANDATE_REGISTRY_ABI, randomBytes32, type Approval, type OpenMandate } from "@chainpe/core";
import type { HskIndex, LedgerNetwork } from "@chainpe/ledger";
import { indexFromChain, loadSnapshot, type SnapshotData } from "../lib/data";
import { StatementPanel } from "../components/Statement";
import { connect, ensureChain } from "../lib/wallet";
import { usd } from "../lib/net";
import { Badge, Banner, Empty, Hash, Icon, PageHeader, Section, Skeleton, Tx } from "../components/ui";

type Conn = Awaited<ReturnType<typeof connect>>;
/** USDC (6 decimals) from user text — refuses anything that is not a plain positive decimal (ADR-012 B7). */
const toRaw = (s: string): bigint => {
  const m = /^\s*(\d+)(?:\.(\d{0,6}))?\s*$/.exec(s);
  if (!m) throw new Error(`"${s}" is not an amount (use digits, at most 6 decimals)`);
  return BigInt(m[1]!) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0"));
};
/** exact display: 2 decimals when exact, otherwise all 6 (what you see is what is signed) */
const exact = (raw: bigint) => (raw % 10_000n === 0n ? usd(raw) : (Number(raw) / 1e6).toFixed(6));

/** Phase 5: the principal's own statement — budget / spent / remaining from MandateRegistry at the snapshot's block, every
 *  receipt row, JSON + CSV download. Public chain data: no wallet needed. */
function MandateStatement({ net, initial }: { net: LedgerNetwork; initial?: string }) {
  const [id, setId] = useState(initial ?? "");
  const [shown, setShown] = useState<Hex | undefined>(initial && /^0x[0-9a-fA-F]{64}$/.test(initial) ? (initial as Hex) : undefined);
  const [ix, setIx] = useState<HskIndex>();
  const [snap, setSnap] = useState<SnapshotData>({ notes: [] });
  const [err, setErr] = useState<string>();
  useEffect(() => {
    if (!shown) return;
    let live = true;
    void loadSnapshot().then((s) => live && setSnap(s));
    indexFromChain(net).then(({ ix: i }) => live && setIx(i)).catch((e: Error) => live && setErr(e.message.split("\n")[0]));
    return () => {
      live = false;
    };
  }, [net, shown]);
  const known = shown && ix ? ix.mandates.has(shown.toLowerCase()) : undefined;
  return (
    <Section id="statement" title="Statement" aside="Budget, spending and every receipt for one mandate · no wallet needed">
      <div className="flex flex-wrap gap-2">
        <input className="input hash max-w-[44rem] flex-1" placeholder="mandate id 0x…" value={id} onChange={(e) => setId(e.target.value.trim())} data-testid="s-id" />
        <button type="button" className="btn btn-secondary" data-testid="s-load" onClick={() => (/^0x[0-9a-fA-F]{64}$/.test(id) ? (setErr(undefined), setShown(id.toLowerCase() as Hex)) : setErr("A mandate id is 0x followed by 64 hex characters."))}>Show statement</button>
      </div>
      {err ? <p className="mt-2 text-sm text-bad">{err}</p> : null}
      {shown && ix && known === false ? <p className="mt-2 text-bad" data-testid="s-unknown">No mandate {shown.slice(0, 10)}… on {net.label}.</p> : null}
      {shown && !ix && !err ? <p className="mt-2 text-soft">Reading {net.label}…</p> : null}
      {shown && ix && known ? <div className="mt-3"><StatementPanel net={net} ix={ix} snap={snap} mandateId={shown} /></div> : null}
    </Section>
  );
}

export function Mandate({ net, mandateId }: { net: LedgerNetwork; mandateId?: string }) {
  const [c, setC] = useState<Conn>();
  const [err, setErr] = useState<string>();
  const dom = mandateDomain(net.hsk.chainId, net.hsk.mandates);
  const wrap = (f: () => Promise<void>) => () => void f().catch((e: Error) => setErr((e as { shortMessage?: string }).shortMessage ?? e.message.split("\n")[0]));
  return (
    <div>
      <PageHeader title="Mandates" description={<>The budget you sign once for an agent. Every payment is reserved against it on {net.label} before anything is signed.</>}
        actions={c ? <span className="flex items-center gap-2 rounded-full border border-rule-strong bg-white px-3 py-1.5 text-sm" data-testid="account"><span className="live-dot on" aria-hidden="true" />Connected <Hash value={c.account} /> on {net.label}</span> : <button type="button" className="btn btn-primary" data-testid="connect" onClick={wrap(async () => { setErr(undefined); setC(await connect(net)); })}><Icon name="wallet" size={15} />Connect MetaMask</button>} />
      {err ? <div className="mb-6" role="alert" data-testid="wallet-error"><Banner tone="bad">{err}</Banner></div> : null}
      {c ? <MyMandates net={net} c={c} /> : (
        <section className="panel mb-6 flex flex-wrap items-center gap-5 p-6">
          <span className="grid h-12 w-12 place-items-center rounded-xl bg-brand-soft text-brand"><Icon name="wallet" size={22} /></span>
          <div className="min-w-0 flex-1">
            <h2 className="font-bold">Connect a wallet to see your mandates</h2>
            <p className="mt-1 text-sm text-soft">No ChainPe account — your key never leaves your wallet. Statements below work without one.</p>
          </div>
        </section>
      )}
      <MandateStatement key={mandateId ?? "none"} net={net} {...(mandateId ? { initial: mandateId } : {})} />
      {c ? (
        <>
          <SignForm net={net} c={c} dom={dom} onError={setErr} />
          <ViewRevoke net={net} c={c} onError={setErr} />
          <ApprovalForm net={net} c={c} dom={dom} onError={setErr} />
        </>
      ) : null}
      {net.name === "rehearsal" ? (
        <Section title="Using MetaMask with the local rehearsal chain">
          <p className="max-w-[62ch]">Add a custom network in MetaMask: RPC <span className="hash">{net.hsk.rpcs[0]}</span>, chain id {net.hsk.chainId}, currency HSK. Import one of Hardhat's public test accounts (never a real key). The page asks MetaMask to add the network if it is missing. The rehearsal chain reuses chain id {net.hsk.chainId} — if your MetaMask already has HSK testnet under that id, use a separate browser profile so nothing goes to the real testnet by mistake.</p>
        </Section>
      ) : null}
    </div>
  );
}

/** The connected wallet's mandates (PLAN §6.6): MandateRegistered events filtered by principal from the HSK index; spent and
 *  reserved come from one registry read per row. Read-only; the statement and revoke sections below act on a chosen id. */
function MyMandates({ net, c }: { net: LedgerNetwork; c: Conn }) {
  const [rows, setRows] = useState<{ id: Hex; budget: bigint; spent?: bigint; reserved?: bigint; revoked: boolean; validUntil?: bigint }[]>();
  const [err, setErr] = useState<string>();
  useEffect(() => {
    let live = true;
    indexFromChain(net).then(async ({ ix }) => {
      const mine = [...ix.mandates.values()].filter((m) => getAddress(m.principal) === getAddress(c.account)).reverse();
      if (!live) return;
      setRows(mine.map((m) => ({ id: m.mandateId, budget: m.budget, revoked: m.revoked, ...(m.terms ? { validUntil: m.terms.validUntil } : {}) })));
      const full = await Promise.all(mine.slice(0, 20).map(async (m) => {
        try {
          const r = (await c.pub.readContract({ address: net.hsk.mandates, abi: MANDATE_REGISTRY_ABI, functionName: "getMandate", args: [m.mandateId] })) as unknown as { spent: bigint; reserved: bigint; revoked: boolean };
          return { id: m.mandateId, budget: m.budget, spent: r.spent, reserved: r.reserved, revoked: r.revoked, ...(m.terms ? { validUntil: m.terms.validUntil } : {}) };
        } catch {
          return { id: m.mandateId, budget: m.budget, revoked: m.revoked };
        }
      }));
      if (live) setRows([...full, ...mine.slice(20).map((m) => ({ id: m.mandateId, budget: m.budget, revoked: m.revoked }))]);
    }).catch((e: Error) => live && setErr(e.message.split("\n")[0]));
    return () => {
      live = false;
    };
  }, [net, c]);
  return (
    <Section id="mine" title="Your mandates" aside={<>Signed by <Hash value={c.account} /> on {net.label}, read from chain</>} actions={<button type="button" className="btn btn-primary btn-sm" onClick={() => document.getElementById("new")?.scrollIntoView({ behavior: "smooth" })}>New mandate</button>} flush>
      {err ? <div className="p-5"><Banner tone="warn"><strong>UNVERIFIED.</strong> Could not read {net.label}: {err}</Banner></div> : !rows ? <div className="p-5"><Skeleton rows={2} /></div> : !rows.length ? (
        <div className="p-5"><Empty action={<button type="button" className="btn btn-primary btn-sm" onClick={() => document.getElementById("new")?.scrollIntoView({ behavior: "smooth" })}>Create your first mandate</button>}>No mandates for {c.account.slice(0, 6)}…{c.account.slice(-4)} on {net.label} yet.</Empty></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="border-b border-rule text-left text-xs uppercase tracking-wider text-soft"><th className="px-5 py-2.5 font-semibold">Mandate</th><th className="px-3 py-2.5 text-right font-semibold">Budget</th><th className="px-3 py-2.5 text-right font-semibold">Spent</th><th className="px-3 py-2.5 text-right font-semibold">Reserved</th><th className="px-3 py-2.5 text-right font-semibold">Left</th><th className="px-3 py-2.5 font-semibold">Status</th><th className="px-5 py-2.5" /></tr></thead>
            <tbody className="divide-rows">
              {rows.map((r) => {
                const expired = r.validUntil !== undefined && r.validUntil < BigInt(Math.floor(Date.now() / 1000));
                return (
                  <tr key={r.id} className="hover:bg-brand-soft/50">
                    <td className="px-5 py-3"><Hash value={r.id} /></td>
                    <td className="px-3 py-3 text-right">{usd(r.budget)}</td>
                    <td className="px-3 py-3 text-right">{r.spent === undefined ? "—" : usd(r.spent)}</td>
                    <td className="px-3 py-3 text-right">{r.reserved === undefined ? "—" : usd(r.reserved)}</td>
                    <td className="px-3 py-3 text-right font-semibold">{r.spent === undefined || r.reserved === undefined ? "—" : usd(r.budget - r.spent - r.reserved)}</td>
                    <td className="px-3 py-3">{r.revoked ? <Badge tone="bad">revoked</Badge> : expired ? <Badge tone="plain">expired</Badge> : <Badge tone="ok">active</Badge>}</td>
                    <td className="px-5 py-3 text-right"><a className="btn btn-secondary btn-sm" href={`#/mandate/${r.id}`}>Statement</a></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function SignForm({ net, c, dom, onError }: { net: LedgerNetwork; c: Conn; dom: ReturnType<typeof mandateDomain>; onError: (e: string) => void }) {
  const chains = [...net.paymentChains.map((p) => ({ id: p.chainId, name: p.name, token: p.token })), ...(net.hsk.directToken ? [{ id: net.hsk.chainId, name: `${net.label} (direct rail)`, token: net.hsk.directToken }] : [])];
  const [f, setF] = useState({ agentKey: "", payer: net.payers.find((p) => p.mode === "mpc")?.address ?? "", chain: String(chains[0]?.id ?? ""), budget: "5", perPayment: "1", threshold: "1", payees: net.ourSellerAgentIds.join(", "), hours: "24" });
  const [draft, setDraft] = useState<OpenMandate>();
  const [done, setDone] = useState<{ mandateId: Hex; tx: Hex }>();
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const review = () => {
    onError("");
    const ch = chains.find((x) => String(x.id) === f.chain);
    if (!isAddress(f.agentKey) || !isAddress(f.payer)) return onError("Agent key and payer must be addresses (0x…).");
    if (!ch || !net.guardians[0]) return onError("This network has no payment chain or Guardian configured.");
    const payees = f.payees.split(",").map((x) => x.trim()).filter(Boolean);
    if (!payees.every((x) => /^\d+$/.test(x))) return onError("Allowed sellers are agent ids, e.g. 0, 1, 2.");
    if (!/^\d+(\.\d+)?$/.test(f.hours) || Number(f.hours) <= 0) return onError("Valid for: a positive number of hours.");
    let amounts: [bigint, bigint, bigint];
    try {
      amounts = [toRaw(f.budget), toRaw(f.perPayment), toRaw(f.threshold)];
    } catch (e) {
      return onError((e as Error).message);
    }
    const now = BigInt(Math.floor(Date.now() / 1000));
    setDraft({
      principal: c.account, agentKey: getAddress(f.agentKey), guardian: net.guardians[0], payer: getAddress(f.payer), paymentChainId: BigInt(ch.id), token: ch.token,
      budget: amounts[0], maxPerPayment: amounts[1], approvalThreshold: amounts[2], allowedPayeeAgentIds: payees.map(BigInt), minReputation: 0,
      validAfter: now - 60n, validUntil: now + BigInt(Math.round(Number(f.hours) * 3600)), maxPayments: 0, salt: randomBytes32(),
    });
  };
  const sign = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      await ensureChain(net);
      const sig = await c.wallet.signTypedData({ account: c.account, domain: dom, types: { OpenMandate: CHAINPE_TYPES.OpenMandate }, primaryType: "OpenMandate", message: draft });
      const tx = await c.wallet.writeContract({ account: c.account, chain: c.wallet.chain, address: net.hsk.mandates, abi: MANDATE_REGISTRY_ABI, functionName: "register", args: [draft, sig] });
      await c.pub.waitForTransactionReceipt({ hash: tx });
      setDone({ mandateId: hashOpenMandate(dom, draft), tx });
    } catch (e) {
      onError((e as { shortMessage?: string }).shortMessage ?? (e as Error).message.split("\n")[0]!);
    } finally {
      setBusy(false);
    }
  };
  const input = "input mt-1.5 font-normal";
  return (
    <Section id="new" title="Create a mandate" aside="Review exactly what your wallet will sign before it asks.">
      <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <label className="field-label">Agent key (the agent that requests payments)<input className={input} value={f.agentKey} onChange={set("agentKey")} placeholder="0x…" data-testid="f-agent" /></label>
        <label className="field-label">Payer wallet<input className={input} value={f.payer} onChange={set("payer")} data-testid="f-payer" /></label>
        <label className="field-label">Payment network<select className={input} value={f.chain} onChange={set("chain")}>{chains.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <label className="field-label">Allowed seller agent ids<input className={input} value={f.payees} onChange={set("payees")} /></label>
        <label className="field-label">Budget (USDC)<input className={input} value={f.budget} onChange={set("budget")} inputMode="decimal" /></label>
        <label className="field-label">Most per payment (USDC)<input className={input} value={f.perPayment} onChange={set("perPayment")} inputMode="decimal" /></label>
        <label className="field-label">Ask me to approve above (USDC)<input className={input} value={f.threshold} onChange={set("threshold")} inputMode="decimal" /></label>
        <label className="field-label">Valid for (hours)<input className={input} value={f.hours} onChange={set("hours")} inputMode="numeric" /></label>
      </div>
      <button type="button" className="btn btn-secondary mt-5" onClick={review} data-testid="review">Review what you will sign</button>
      {draft ? (
        <div className="mt-5 max-w-3xl rounded-xl border border-rule bg-paper p-5" data-testid="preview">
          <p className="font-semibold">MetaMask will ask you to sign this OpenMandate (EIP-712, “ChainPe MandateRegistry” v1, chain {net.hsk.chainId}, contract <Hash value={net.hsk.mandates} />):</p>
          <dl className="mt-3 grid grid-cols-[minmax(8rem,12rem)_1fr] gap-x-3 gap-y-1.5 text-sm [&_dd]:break-all [&_dt]:text-soft">
            <dt>Budget</dt><dd>{exact(draft.budget)} USDC</dd><dt>Per payment, at most</dt><dd>{exact(draft.maxPerPayment)} USDC</dd><dt>Approval above</dt><dd>{exact(draft.approvalThreshold)} USDC</dd>
            <dt>Allowed sellers</dt><dd>{draft.allowedPayeeAgentIds.map((x) => `#${x}`).join(", ")}</dd><dt>Payer</dt><dd className="hash">{draft.payer}</dd><dt>Agent key</dt><dd className="hash">{draft.agentKey}</dd>
            <dt>Guardian</dt><dd className="hash">{draft.guardian}</dd><dt>Payment chain / token</dt><dd><span className="hash">{String(draft.paymentChainId)} / {draft.token}</span></dd><dt>Valid from</dt><dd>{new Date(Number(draft.validAfter) * 1000).toLocaleString()}</dd><dt>Expires</dt><dd>{new Date(Number(draft.validUntil) * 1000).toLocaleString()}</dd>
            <dt>Payment count limit</dt><dd>{draft.maxPayments === 0 ? "none" : draft.maxPayments}</dd><dt>Minimum reputation</dt><dd>{draft.minReputation}</dd><dt>Salt</dt><dd className="hash">{draft.salt}</dd>
          </dl>
          <button type="button" disabled={busy} className="btn btn-primary mt-4" onClick={() => void sign()} data-testid="sign">{busy ? "Waiting for MetaMask…" : "Sign and register"}</button>
        </div>
      ) : null}
      {done ? <p className="mt-4 flex flex-wrap items-center gap-2 text-sm" data-testid="registered"><Badge tone="ok">registered</Badge> Mandate <Hash value={done.mandateId} full /> · tx <Tx net={net} chainId={net.hsk.chainId} tx={done.tx} /></p> : null}
    </Section>
  );
}

function ViewRevoke({ net, c, onError }: { net: LedgerNetwork; c: Conn; onError: (e: string) => void }) {
  const [id, setId] = useState("");
  const [m, setM] = useState<{ principal: Address; budget: bigint; spent: bigint; reserved: bigint; revoked: boolean; validUntil: bigint }>();
  const [tx, setTx] = useState<Hex>();
  const load = async () => {
    if (!/^0x[0-9a-fA-F]{64}$/.test(id)) return onError("A mandate id is 0x followed by 64 hex characters.");
    setM((await c.pub.readContract({ address: net.hsk.mandates, abi: MANDATE_REGISTRY_ABI, functionName: "getMandate", args: [id as Hex] })) as never);
  };
  const revoke = async () => {
    try {
      await ensureChain(net);
      const h = await c.wallet.writeContract({ account: c.account, chain: c.wallet.chain, address: net.hsk.mandates, abi: MANDATE_REGISTRY_ABI, functionName: "revoke", args: [id as Hex] });
      await c.pub.waitForTransactionReceipt({ hash: h });
      setTx(h);
      await load();
    } catch (e) {
      onError((e as { shortMessage?: string }).shortMessage ?? (e as Error).message.split("\n")[0]!);
    }
  };
  return (
    <Section id="revoke" title="Budget and revocation" aside="Only the principal who signed a mandate can revoke it.">
      <div className="flex max-w-3xl flex-wrap gap-2">
        <input className="input hash min-w-0 flex-1" value={id} onChange={(e) => setId(e.target.value.trim())} placeholder="Mandate id 0x…" data-testid="m-id" />
        <button type="button" className="btn btn-secondary" onClick={() => void load().catch((e: Error) => onError(e.message.split("\n")[0]!))} data-testid="m-load">Show</button>
      </div>
      {m ? (
        <div className="mt-3" data-testid="m-view">
          <p className="num flex flex-wrap items-center gap-2 text-[1.05rem]">Budget {usd(m.budget)} · spent {usd(m.spent)} · reserved {usd(m.reserved)} · left {usd(m.budget - m.spent - m.reserved)} USDC {m.revoked ? <Badge tone="bad">revoked</Badge> : <Badge tone="ok">active</Badge>}</p>
          {!m.revoked && getAddress(m.principal) === getAddress(c.account) ? <button type="button" className="btn btn-danger mt-3" onClick={() => void revoke()} data-testid="revoke">Revoke this mandate</button> : null}
          {!m.revoked && getAddress(m.principal) !== getAddress(c.account) ? <p className="text-sm text-soft">Only the principal <Hash value={m.principal} /> can revoke it.</p> : null}
          {tx ? <p className="mt-2" data-testid="revoked">Revoked in <Tx net={net} chainId={net.hsk.chainId} tx={tx} /></p> : null}
        </div>
      ) : null}
    </Section>
  );
}

function ApprovalForm({ net, c, dom, onError }: { net: LedgerNetwork; c: Conn; dom: ReturnType<typeof mandateDomain>; onError: (e: string) => void }) {
  const [text, setText] = useState("");
  const [card, setCard] = useState<Approval>();
  const [sig, setSig] = useState<Hex>();
  const parse = async () => {
    try {
      const j = JSON.parse(text) as Record<string, string> & { card?: Record<string, string>; typedData?: { message?: Record<string, string> } };
      const m = j.typedData?.message ?? j;
      for (const k of ["mandateId", "checkoutHash", "payTo", "payer", "amount", "authNonce"]) if (!m[k]) throw new Error(`missing ${k}`);
      for (const k of ["mandateId", "checkoutHash", "authNonce"] as const) if (!/^0x[0-9a-fA-F]{64}$/.test(String(m[k]))) throw new Error(`${k} is not a 32-byte hex value`);
      const next: Approval = { mandateId: m.mandateId as Hex, checkoutHash: m.checkoutHash as Hex, payTo: getAddress(m.payTo!), payer: getAddress(m.payer!), amount: BigInt(m.amount!), authNonce: m.authNonce as Hex };
      // ADR-012 B6: the card must belong to one of YOUR mandates and name that mandate's payer
      const onchain = (await c.pub.readContract({ address: net.hsk.mandates, abi: MANDATE_REGISTRY_ABI, functionName: "getMandate", args: [next.mandateId] })) as unknown as { principal: Address; payer: Address };
      if (getAddress(onchain.principal) !== getAddress(c.account)) throw new Error("this mandate was not signed by the connected account");
      if (getAddress(onchain.payer) !== next.payer) throw new Error(`the card's payer ${next.payer} is not this mandate's payer ${onchain.payer}`);
      setCard(next);
      setSig(undefined);
    } catch (e) {
      onError(`Not an approval card: ${(e as Error).message}`);
    }
  };
  const sign = async () => {
    if (!card) return;
    try {
      await ensureChain(net);
      setSig(await c.wallet.signTypedData({ account: c.account, domain: dom, types: { Approval: CHAINPE_TYPES.Approval }, primaryType: "Approval", message: card }));
    } catch (e) {
      onError((e as { shortMessage?: string }).shortMessage ?? (e as Error).message.split("\n")[0]!);
    }
  };
  return (
    <Section id="approve" title="Approve a payment above your threshold" aside="Paste the approval request your Guardian sent you. You see exactly what is signed.">
      <textarea className="input hash mt-2 h-28 max-w-3xl" value={text} onChange={(e) => setText(e.target.value)} data-testid="a-json" />
      <button type="button" className="btn btn-secondary mt-3" onClick={() => void parse()} data-testid="a-review">Review</button>
      {card ? (
        <div className="mt-4 max-w-3xl rounded-xl border border-rule bg-paper p-5" data-testid="a-card">
          <p className="font-semibold">You are approving exactly this payment (from HSP's prepare_payment):</p>
          <dl className="mt-3 grid grid-cols-[9rem_1fr] gap-y-1 [&_dd]:break-all"><dt>Pay to</dt><dd className="hash">{card.payTo}</dd><dt>From payer</dt><dd className="hash">{card.payer}</dd><dt>Amount</dt><dd>{exact(card.amount)} USDC <span className="text-sm text-soft">({card.amount.toString()} raw)</span></dd></dl>
          <dl className="mt-2 grid grid-cols-[9rem_1fr] gap-y-1 text-sm text-soft [&_dd]:break-all"><dt>Mandate</dt><dd className="hash">{card.mandateId}</dd><dt>Checkout</dt><dd className="hash">{card.checkoutHash}</dd><dt>Authorization nonce</dt><dd className="hash">{card.authNonce}</dd></dl>
          <button type="button" className="btn btn-primary mt-4" onClick={() => void sign()} data-testid="a-sign">Sign approval</button>
          {sig ? <p className="mt-2 text-sm" data-testid="a-sig">Approval signature <Hash value={sig} full /> — hand it to the Guardian: POST /v1/approvals {"{"}checkoutHash, approvalSig{"}"}.</p> : null}
        </div>
      ) : null}
    </Section>
  );
}
