/**
 * P1-2 (ADR-020 D4): the /proof "outside sellers" counter. A seller counts as OUTSIDE only if it was registered through
 * the open registry, its wallet binding completed ("bound"), its agentWallet is none of our role addresses, and the
 * operator did not mark it as our "self-test outside seller". Unbound mints are never counted (nor hireable).
 * PURE (input: the registry log rows + our role addresses).
 */
export interface ExternalRegistrationRow {
  agentId?: string;
  agentWallet: string;
  status: "pending" | "unbound" | "bound" | "refused" | "bind-refused";
  selfTest?: boolean;
}

export function outsideSellerCounts(rows: ExternalRegistrationRow[], ourAddresses: string[]): { outside: number; selfTest: number; unbound: number; outsideWallets: string[]; ours: number } {
  const ours = new Set(ourAddresses.map((a) => a.toLowerCase()));
  // latest state per agentId (a bind row supersedes the unbound row)
  const latest = new Map<string, ExternalRegistrationRow>();
  for (const r of rows) {
    if (r.status === "refused" || r.status === "bind-refused" || !r.agentId || !/^\d+$/.test(r.agentId)) continue;
    const prev = latest.get(r.agentId);
    latest.set(r.agentId, { ...prev, ...r, selfTest: Boolean(prev?.selfTest || r.selfTest) });
  }
  let selfTest = 0;
  let unbound = 0;
  let mine = 0;
  const outsideWallets = new Set<string>();
  for (const r of latest.values()) {
    if (r.status !== "bound") {
      unbound++;
      continue;
    }
    if (r.selfTest) {
      selfTest++;
      continue;
    }
    if (ours.has(r.agentWallet.toLowerCase())) {
      mine++;
      continue;
    }
    outsideWallets.add(r.agentWallet.toLowerCase());
  }
  return { outside: outsideWallets.size, selfTest, unbound, ours: mine, outsideWallets: [...outsideWallets] };
}
