import { FEATURED, LIVE, link } from "@/lib/links";

export default function Rewards() {
  return (
    <section style={{ position: "relative", padding: "156px 16px 0", textAlign: "center" }}>
      <div data-reveal="up" className="badge"><span className="orb" style={{ width: "26px", height: "26px" }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><rect x="3" y="6" width="18" height="14" rx="3"></rect><path d="M3 10h18"></path></svg></span>ChainPe Signed Receipts</div>
      <h2 data-reveal="up" data-d="100" className="h2" style={{ marginTop: "18px" }}>Receipts That are Always<br /><span className="gtext">Verifiable</span> For Every Delivery</h2>
      <p data-reveal="up" data-d="200" className="para" style={{ margin: "14px auto 0", maxWidth: "860px" }}>Every delivery is signed by the seller and every receipt is anchored on HSK. Reviews count only with a real payment: payment-backed, not Sybil-proof.</p>

      <div style={{ position: "relative", width: "min(794px, 100%)", margin: "65px auto 0", textAlign: "left" }}>
        {/* decor left */}
        <div data-reveal="fade" data-d="200" aria-hidden="true" className="hide-m" style={{ position: "absolute", left: "-320px", top: "-64px", width: "176px", height: "161px", border: "1px solid #ECEEF3", borderRadius: "18px" }}></div>
        <div data-reveal="fade" data-d="300" aria-hidden="true" className="hide-m" style={{ position: "absolute", left: "-320px", top: "328px", width: "176px", height: "160px", border: "1px solid #ECEEF3", borderRadius: "18px" }}></div>
        <div data-reveal="draw-l" data-d="450" aria-hidden="true" className="hide-m" style={{ position: "absolute", left: "-145px", top: "97px", width: "145px", height: "1px", background: "linear-gradient(90deg, #E6E9EF 55%, #2D6BEA)" }}></div>
        <div data-reveal="draw-l" data-d="550" aria-hidden="true" className="hide-m" style={{ position: "absolute", left: "-292px", top: "213px", width: "292px", height: "1px", background: "linear-gradient(90deg, #DCE5F5, #2D6BEA 15%, #E6E9EF 30%, #E6E9EF)" }}></div>
        <div data-reveal="draw-l" data-d="650" aria-hidden="true" className="hide-m" style={{ position: "absolute", left: "-145px", top: "328px", width: "145px", height: "1px", background: "linear-gradient(90deg, #E6E9EF 55%, #2D6BEA)" }}></div>
        {/* decor right */}
        <div data-reveal="fade" data-d="200" aria-hidden="true" className="hide-m" style={{ position: "absolute", right: "-320px", top: "-64px", width: "176px", height: "161px", border: "1px solid #ECEEF3", borderRadius: "18px" }}></div>
        <div data-reveal="fade" data-d="300" aria-hidden="true" className="hide-m" style={{ position: "absolute", right: "-320px", top: "328px", width: "176px", height: "160px", border: "1px solid #ECEEF3", borderRadius: "18px" }}></div>
        <div data-reveal="draw-r" data-d="450" aria-hidden="true" className="hide-m" style={{ position: "absolute", right: "-145px", top: "97px", width: "145px", height: "1px", background: "linear-gradient(270deg, #E6E9EF 55%, #2D6BEA)" }}></div>
        <div data-reveal="draw-r" data-d="550" aria-hidden="true" className="hide-m" style={{ position: "absolute", right: "-292px", top: "213px", width: "292px", height: "1px", background: "linear-gradient(270deg, #DCE5F5, #2D6BEA 15%, #E6E9EF 30%, #E6E9EF)" }}></div>
        <div data-reveal="draw-r" data-d="650" aria-hidden="true" className="hide-m" style={{ position: "absolute", right: "-145px", top: "328px", width: "145px", height: "1px", background: "linear-gradient(270deg, #E6E9EF 55%, #2D6BEA)" }}></div>

        <div data-reveal="zoom" data-d="250" className="frame" style={{ position: "relative", background: "rgba(255,255,255,0.75)", boxShadow: "0 40px 70px -26px rgba(28,64,140,0.25)" }}>
          <div className="fin" style={{ padding: "40px 40px 32px", background: "linear-gradient(170deg, #FFFFFF 0%, #F6F9FE 45%, #E1ECFA 100%)" }}>
            <div data-reveal="up" data-d="450" style={{ display: "flex", alignItems: "center", gap: "28px", flexWrap: "wrap" }}>
              <span className="orb" style={{ width: "82px", height: "82px" }}><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="3" y="6" width="18" height="14" rx="3"></rect><path d="M3 10h18M16 15h2"></path></svg></span>
              <div>
                <div style={{ fontSize: "32px", fontWeight: "600", letterSpacing: "-0.01em" }}>Receipt {FEATURED?.short ?? "—"}</div>
                <div style={{ fontSize: "14px", color: "#9AA0AC", marginTop: "8px" }}>Mandate {FEATURED?.mandateShort ?? "—"}</div>
              </div>
              <div style={{ marginLeft: "auto", textAlign: "right" }}>
                <div style={{ fontSize: "31px", fontWeight: "700" }}>{FEATURED ? `${FEATURED.amount} ${FEATURED.unit}` : "—"}</div>
                <div style={{ fontSize: "14px", color: "#9AA0AC", marginTop: "8px" }}>{FEATURED?.paidAt ?? `${LIVE.networkLabel} · ${LIVE.snapshotDate}`}</div>
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "25px", marginTop: "41px" }}>
              <button data-reveal="up" data-d="550" type="button" className="fld" style={{ cursor: "pointer" }}><span className="sql" style={{ width: "26px", height: "26px", borderRadius: "7px" }}><svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="2" y="4.5" width="20" height="15" rx="4"></rect><path d="M2 10h20" stroke="#fff" strokeWidth="2.4"></path><path d="M6 15h5" stroke="#fff" strokeWidth="2" strokeLinecap="round"></path></svg></span>HSP</button>
              <button data-reveal="up" data-d="620" type="button" className="fld" style={{ cursor: "pointer" }}><span className="sql" style={{ width: "26px", height: "26px", borderRadius: "7px" }}><svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="3" width="16" height="12" rx="3.5" opacity="0.55"></rect><rect x="2" y="7.5" width="17" height="13" rx="3.5"></rect><path d="M2 12.5h17" stroke="#fff" strokeWidth="2.2"></path></svg></span>HSK</button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 112px 112px", gap: "17px", marginTop: "25px" }}>
              <label data-reveal="up" data-d="690" className="fld"><span className="sql" style={{ width: "26px", height: "26px", borderRadius: "7px" }}><svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.5 17.5L15 6l4 4L7.5 21.5h-4z"></path><path d="M12 21.5h9" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"></path></svg></span><input type="text" readOnly value={FEATURED ? `Paid on ${FEATURED.chainName}` : "No live payment yet"} aria-label="Settlement chain" /></label>
              <label data-reveal="up" data-d="760" className="fld" style={{ padding: "0 16px" }}><input type="text" readOnly value={`HSK ${LIVE.hskChainId}`} aria-label="Anchored on" /></label>
              <label data-reveal="up" data-d="830" className="fld" style={{ padding: "0 16px" }}><input type="text" readOnly value={FEATURED?.signerMode === "mpc" ? "MPC" : `${FEATURED?.signerMode ?? "—"} (detection only)`} aria-label="Signer mode" /></label>
            </div>
            <a data-reveal="up" data-d="900" className="shine" href={link.card} style={{ marginTop: "42px", width: "100%", boxSizing: "border-box", display: "flex", alignItems: "center", gap: "14px", height: "53px", padding: "0 8px", borderRadius: "12px", background: "linear-gradient(180deg, #2B6CF0 0%, #0D46D2 100%)", border: "1px solid #2A60D8", color: "#FFFFFF", font: "inherit", fontSize: "19px", fontWeight: "500", cursor: "pointer", boxShadow: "0 8px 20px -6px rgba(20,80,220,0.45)" }}>
              <span style={{ width: "37px", height: "37px", borderRadius: "9px", display: "flex", alignItems: "center", justifyContent: "center", color: "#1F5FE6", background: "linear-gradient(180deg, #FFFFFF, #DDE8FA)" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M8 12h7M12 8.5l3.5 3.5-3.5 3.5" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round"></path></svg></span>
              <span style={{ fontWeight: "600" }}>See The Card</span>
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
