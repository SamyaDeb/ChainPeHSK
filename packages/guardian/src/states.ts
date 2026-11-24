/** Guardian state machine (PAYMENT-LIFECYCLE §3). Intent states (…ING) are written BEFORE the side effect they name. */
export const STATES = [
  "RECEIVED", "ORDER_LOADED", "PREPARED", "CHECKED", "AWAITING_APPROVAL",
  "RESERVING", "RESERVED", "SIGNING", "SIGNED", "SUBMITTING", "SUBMITTED", "SAFE", "SETTLING", "SETTLED",
  "ANCHORING", "RECEIPTED", "DISPUTED",
  "REFUSED", "RESERVE_REVERTED", "COSIGN_REFUSED", "FAILED", "CANCELLING", "WAIT_VALID_BEFORE", "RELEASING", "RELEASED", "EXPIRED",
] as const;
export type State = (typeof STATES)[number];

/** States in which nothing further will happen without outside input. */
export const TERMINAL: ReadonlySet<State> = new Set(["REFUSED", "RELEASED", "EXPIRED", "RECEIPTED", "DISPUTED"]);

/** Allowed transitions. Anything else is a bug and fails closed. */
export const TRANSITIONS: Record<State, readonly State[]> = {
  RECEIVED: ["ORDER_LOADED", "CHECKED", "REFUSED"], // direct rail skips ORDER_LOADED/PREPARED
  ORDER_LOADED: ["PREPARED", "ORDER_LOADED", "REFUSED"], // ADR-010 B17: 30043 at prepare → re-prepare (nothing reserved or signed)
  PREPARED: ["CHECKED", "REFUSED"],
  CHECKED: ["RESERVING", "AWAITING_APPROVAL", "REFUSED"],
  AWAITING_APPROVAL: ["RESERVING", "EXPIRED", "REFUSED"],
  RESERVING: ["RESERVED", "RESERVE_REVERTED", "REFUSED"],
  RESERVE_REVERTED: ["REFUSED"],
  RESERVED: ["SIGNING", "RELEASING"],
  SIGNING: ["SIGNED", "COSIGN_REFUSED", "FAILED"],
  COSIGN_REFUSED: ["RELEASING"],
  SIGNED: ["SUBMITTING", "SUBMITTED", "FAILED"],
  SUBMITTING: ["SUBMITTED", "SAFE", "FAILED"],
  SUBMITTED: ["SAFE", "FAILED"],
  SAFE: ["SETTLING", "FAILED"],
  SETTLING: ["SETTLED", "FAILED"],
  SETTLED: ["ANCHORING"],
  ANCHORING: ["RECEIPTED"],
  RECEIPTED: ["DISPUTED"],
  DISPUTED: [],
  FAILED: ["CANCELLING", "WAIT_VALID_BEFORE", "SAFE", "RELEASING"],
  CANCELLING: ["RELEASING", "WAIT_VALID_BEFORE", "SAFE"],
  WAIT_VALID_BEFORE: ["RELEASING", "SAFE"],
  RELEASING: ["RELEASED", "SAFE"],
  // a released attempt may be followed by a fresh attempt on the same checkout (30043 rule): back to RECEIVED-like flow
  RELEASED: ["ORDER_LOADED", "PREPARED"],
  REFUSED: [],
  EXPIRED: [],
};

export function canTransition(from: State, to: State): boolean {
  return TRANSITIONS[from].includes(to);
}
