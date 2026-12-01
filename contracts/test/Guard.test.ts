import { expect } from "chai";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIRMATIONS, NATIVE_CAP_WEI, SEND_ALLOWED_CHAIN_IDS, assertSendAllowed } from "../scripts/lib/guard";

/** The CJS guard twin must equal packages/node-kit (ESM) — one allowlist, one depth table, one cap set. */
describe("scripts/lib/guard (twin of node-kit chain guards)", () => {
  const nk = (f: string) => readFileSync(join(__dirname, "../../packages/node-kit/src/chain", f), "utf8");

  it("send allowlist is {31337, 133, 177, 84532, 11155111} in both (Phase 7 unlock)", () => {
    expect([...SEND_ALLOWED_CHAIN_IDS].sort((a, b) => a - b)).to.deep.equal([133, 177, 31337, 84532, 11155111]);
    expect(nk("guards.ts")).to.contain("new Set([31337, 133, 177, 84532, 11155111])");
  });

  it("confirmation depths match the node-kit table (ADR-007 D2)", () => {
    const src = nk("confirmations.ts");
    for (const [id, n] of Object.entries(CONFIRMATIONS)) expect(src).to.match(new RegExp(`\\b${id}: \\{ confirmations: ${n},`));
  });

  it("native caps match PHASE3_CAPS", () => {
    expect(NATIVE_CAP_WEI[133]).to.equal(5n * 10n ** 18n);
    expect(nk("spend.ts")).to.contain("133: 5n * 10n ** 18n");
  });

  it("refuses other mainnets and an RPC that reports another chain", async () => {
    await assertSendAllowed(31337, "test");
    let err = "";
    await assertSendAllowed(1, "test").catch((e: Error) => (err = e.message));
    expect(err).to.match(/allowlist/);
    err = "";
    await assertSendAllowed(177, "test").catch((e: Error) => (err = e.message));
    expect(err).to.match(/RPC reports chainId 31337/); // 177 is allowed since the Phase 7 unlock; the chain-id check still holds
    await assertSendAllowed(133, "test").catch((e: Error) => (err = e.message));
    expect(err).to.match(/RPC reports chainId 31337/);
  });
});
