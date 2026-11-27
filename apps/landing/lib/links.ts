// The ChainPe explorer (apps/web, hash routes). Set NEXT_PUBLIC_APP_URL at build time to the deployed origin.
export const APP = (process.env.NEXT_PUBLIC_APP_URL ?? "https://proof.example.org").replace(/\/+$/, "");

// The live HSP payment shown on the page (testnet snapshot 2026-11-25, Base Sepolia, MPC-signed).
export const LIVE_RECEIPT = "0x632d4e3b0c7bd78f527f7ff6ed81fc9f9c429cfa23013d95eee57b9575505054";

export const link = {
  try: `${APP}/#/try`,
  proof: `${APP}/#/proof`,
  attacks: `${APP}/#/attacks`,
  agents: `${APP}/#/agents`,
  mandate: `${APP}/#/mandate`,
  card: `${APP}/#/proof/card/${LIVE_RECEIPT}`,
};
