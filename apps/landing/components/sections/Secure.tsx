import { LIVE } from "@/lib/links";

export default function Secure() {
  return (
    <section style={{ position: "relative", padding: "201px 16px 0", textAlign: "center" }}>
      <div data-reveal="up" className="badge"><span className="orb" style={{ width: "26px", height: "26px" }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6z"></path></svg></span>ChainPe Accountability</div>
      <h2 data-reveal="up" data-d="100" className="h2" style={{ marginTop: "18px" }}>Check Every Payment <span className="gtext">Yourself</span></h2>
      <p data-reveal="up" data-d="200" className="para" style={{ margin: "16px auto 0", maxWidth: "860px" }}>In Prevention mode the payer key (MPC 2-of-2) can’t sign alone: the co-signer refuses any payment without a reservation on HSK. Both services are run by us today. Anyone can re-verify every receipt in a browser from public RPCs.</p>

      <div style={{ position: "relative", width: "min(408px, 100%)", margin: "65px auto 0", textAlign: "left" }}>
        {/* connectors left */}
        <div data-reveal="fade" data-d="500" aria-hidden="true" className="hide-m" style={{ position: "absolute", left: "-110px", top: "36px", width: "110px", height: "154px", border: "1px solid #E5E8EE", borderRight: "0", borderRadius: "18px 0 0 18px", boxSizing: "border-box" }}></div>
        <div data-reveal="draw-l" data-d="450" aria-hidden="true" className="hide-m" style={{ position: "absolute", left: "-207px", top: "36px", width: "97px", height: "1px", background: "#E5E8EE" }}></div>
        <div data-reveal="draw-l" data-d="550" aria-hidden="true" className="hide-m" style={{ position: "absolute", left: "-269px", top: "217px", width: "269px", height: "1px", background: "linear-gradient(90deg, #E5E8EE 76%, #2D6BEA 76%)" }}></div>
        {/* connectors right */}
        <div data-reveal="fade" data-d="500" aria-hidden="true" className="hide-m" style={{ position: "absolute", right: "-110px", top: "36px", width: "110px", height: "154px", border: "1px solid #E5E8EE", borderLeft: "0", borderRadius: "0 18px 18px 0", boxSizing: "border-box" }}></div>
        <div data-reveal="draw-r" data-d="450" aria-hidden="true" className="hide-m" style={{ position: "absolute", right: "-207px", top: "36px", width: "97px", height: "1px", background: "#E5E8EE" }}></div>
        <div data-reveal="draw-r" data-d="550" aria-hidden="true" className="hide-m" style={{ position: "absolute", right: "-269px", top: "217px", width: "269px", height: "1px", background: "linear-gradient(270deg, #E5E8EE 76%, #2D6BEA 76%)" }}></div>

        {/* avatar pills */}
        <div data-reveal="slide-r" data-d="650" className="hide-m" style={{ position: "absolute", left: "-376px", top: "3px", display: "flex", alignItems: "center", gap: "12px", height: "60px", padding: "0 18px 0 6px", borderRadius: "30px", background: "linear-gradient(180deg, #F7FAFE, #E6EEF9)", border: "1px solid #E6EBF2", boxShadow: "0 10px 24px rgba(30,70,150,0.1)" }}>
          <span className="av" style={{ width: "48px", height: "48px" }}><svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" fill="#EEF2F8"></rect><circle cx="24" cy="10" r="4.5" fill="#B5543E"></circle><path d="M9 48c1-9 7-13 15-13s14 4 15 13z" fill="#C46E5A"></path><rect x="20.5" y="28" width="7" height="8" rx="3" fill="#E19A7C"></rect><ellipse cx="24" cy="22" rx="9.5" ry="10.5" fill="#EBA88A"></ellipse><path d="M14 22c0-7.5 4.5-11.5 10-11.5s10 4 10 11c-1.8-3.2-5-5-10-5s-8.2 1.8-10 5.5z" fill="#B5543E"></path><circle cx="20.5" cy="23" r="1.1" fill="#2A1B16"></circle><circle cx="27.5" cy="23" r="1.1" fill="#2A1B16"></circle><path d="M21 27.5c1.8 1.3 4.2 1.3 6 0" stroke="#8A4535" strokeWidth="1.2" fill="none" strokeLinecap="round"></path></svg></span>
          <span style={{ display: "inline-flex", alignItems: "center", height: "34px", padding: "0 16px", borderRadius: "17px", background: "#D3F1DC", color: "#2F9A52", fontSize: "15px", fontWeight: "600" }}>0.20 HSP</span>
        </div>
        <div data-reveal="slide-r" data-d="800" className="hide-m" style={{ position: "absolute", left: "-438px", top: "187px", display: "flex", alignItems: "center", gap: "12px", height: "60px", padding: "0 18px 0 6px", borderRadius: "30px", background: "linear-gradient(180deg, #F7FAFE, #E6EEF9)", border: "1px solid #E6EBF2", boxShadow: "0 10px 24px rgba(30,70,150,0.1)" }}>
          <span className="av" style={{ width: "48px", height: "48px" }}><svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" fill="#EEF2F8"></rect><path d="M9 48c1-9 7-13 15-13s14 4 15 13z" fill="#2B2E38"></path><rect x="20.5" y="28" width="7" height="8" rx="3" fill="#EBB592"></rect><ellipse cx="24" cy="22" rx="9.5" ry="10.5" fill="#F3C4A2"></ellipse><path d="M13.5 21c0-8 5-12 10.5-12s10.5 4 10.5 11.5c-2-3.6-5.5-5.5-10.5-5.5s-8.5 2-10.5 6z" fill="#E6AE48"></path><circle cx="20.5" cy="23" r="1.1" fill="#2A1B16"></circle><circle cx="27.5" cy="23" r="1.1" fill="#2A1B16"></circle><path d="M21 27.5c1.8 1.3 4.2 1.3 6 0" stroke="#8A4535" strokeWidth="1.2" fill="none" strokeLinecap="round"></path></svg></span>
          <span style={{ display: "inline-flex", alignItems: "center", height: "34px", padding: "0 16px", borderRadius: "17px", background: "#FBDCDC", color: "#DA4B4B", fontSize: "15px", fontWeight: "600" }}>Refused</span>
        </div>
        <div data-reveal="slide-l" data-d="650" className="hide-m" style={{ position: "absolute", right: "-376px", top: "3px", display: "flex", alignItems: "center", gap: "12px", height: "60px", padding: "0 18px 0 6px", borderRadius: "30px", background: "linear-gradient(180deg, #F7FAFE, #E6EEF9)", border: "1px solid #E6EBF2", boxShadow: "0 10px 24px rgba(30,70,150,0.1)" }}>
          <span className="av" style={{ width: "48px", height: "48px" }}><svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" fill="#EEF2F8"></rect><path d="M9 48c1-9 7-13 15-13s14 4 15 13z" fill="#34363F"></path><path d="M13 30c-1-12 3-20 11-20s12 8 11 20z" fill="#E8B456"></path><rect x="20.5" y="28" width="7" height="8" rx="3" fill="#EBB592"></rect><ellipse cx="24" cy="22" rx="9" ry="10.5" fill="#F4C6A4"></ellipse><path d="M15 20c1-6 4.5-9.5 9-9.5s8 3 9 9c-2.5-2.5-6-3.8-9-3.8s-6.5 1.5-9 4.3z" fill="#E8B456"></path><circle cx="20.5" cy="23" r="1.1" fill="#2A1B16"></circle><circle cx="27.5" cy="23" r="1.1" fill="#2A1B16"></circle><path d="M21 27.5c1.8 1.3 4.2 1.3 6 0" stroke="#8A4535" strokeWidth="1.2" fill="none" strokeLinecap="round"></path></svg></span>
          <span style={{ display: "inline-flex", alignItems: "center", height: "34px", padding: "0 16px", borderRadius: "17px", background: "#FBDCDC", color: "#DA4B4B", fontSize: "15px", fontWeight: "600" }}>Refused</span>
        </div>
        <div data-reveal="slide-l" data-d="800" className="hide-m" style={{ position: "absolute", right: "-438px", top: "187px", display: "flex", alignItems: "center", gap: "12px", height: "60px", padding: "0 18px 0 6px", borderRadius: "30px", background: "linear-gradient(180deg, #F7FAFE, #E6EEF9)", border: "1px solid #E6EBF2", boxShadow: "0 10px 24px rgba(30,70,150,0.1)" }}>
          <span className="av" style={{ width: "48px", height: "48px" }}><svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" fill="#EEF2F8"></rect><path d="M9 48c1-9 7-13 15-13s14 4 15 13z" fill="#2B2E38"></path><circle cx="24" cy="20" r="15" fill="#2A1A14"></circle><rect x="20.5" y="28" width="7" height="8" rx="3" fill="#6E412C"></rect><ellipse cx="24" cy="23" rx="8.5" ry="10" fill="#7C4B33"></ellipse><path d="M15.5 20c1-5 4.3-7.5 8.5-7.5s7.5 2.5 8.5 7.5c-2-2-5-3-8.5-3s-6.5 1-8.5 3z" fill="#2A1A14"></path><circle cx="20.8" cy="24" r="1.1" fill="#1A0F0B"></circle><circle cx="27.2" cy="24" r="1.1" fill="#1A0F0B"></circle><path d="M21.2 28.3c1.7 1.2 3.9 1.2 5.6 0" stroke="#3E2015" strokeWidth="1.2" fill="none" strokeLinecap="round"></path></svg></span>
          <span style={{ display: "inline-flex", alignItems: "center", height: "34px", padding: "0 16px", borderRadius: "17px", background: "#D3F1DC", color: "#2F9A52", fontSize: "15px", fontWeight: "600" }}>0.50 HSK</span>
        </div>

        {/* central card */}
        <div data-reveal="zoom" data-d="300" className="frame" style={{ position: "relative", padding: "6px", boxShadow: "0 10px 30px -14px rgba(28,64,140,0.2)" }}>
          <div className="fin" style={{ padding: "12px 16px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "14px", padding: "6px", borderRadius: "40px", background: "linear-gradient(90deg, #E3E9F3 0%, #EDF1F8 100%)" }}>
              <span className="av" style={{ width: "56px", height: "56px" }}><svg width="56" height="56" viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" fill="#EEF2F8"></rect><path d="M9 48c1-9 7-13 15-13s14 4 15 13z" fill="#2F323A"></path><rect x="20.5" y="28" width="7" height="8" rx="3" fill="#E5A280"></rect><ellipse cx="24" cy="22" rx="9.5" ry="10.5" fill="#EDAE8C"></ellipse><path d="M14 21c0-7.5 4.5-11.5 10-11.5s10 4 10 11c-1.8-3.2-5-5-10-5s-8.2 1.8-10 5.5z" fill="#8A4728"></path><circle cx="20.5" cy="23" r="1.1" fill="#2A1B16"></circle><circle cx="27.5" cy="23" r="1.1" fill="#2A1B16"></circle><path d="M21 27.5c1.8 1.3 4.2 1.3 6 0" stroke="#8A4535" strokeWidth="1.2" fill="none" strokeLinecap="round"></path></svg></span>
              <div><div style={{ fontSize: "9px", color: "#9AA0AC" }}>Accountability Card</div><div style={{ fontSize: "17px", fontWeight: "700", marginTop: "2px" }}>Re-verified 5/5</div></div>
            </div>
          </div>
        </div>
        <div data-reveal="up" data-d="450" className="frame" style={{ position: "relative", marginTop: "5px", padding: "6px", boxShadow: "0 40px 70px -26px rgba(28,64,140,0.28)" }}>
          <div className="fin" style={{ padding: "14px 16px 14px", textAlign: "center" }}>
            <div style={{ fontSize: "9px", color: "#9AA0AC" }}>Attacks Refused</div>
            <div style={{ marginTop: "8px", display: "flex", justifyContent: "center", alignItems: "baseline", gap: "12px" }}><span style={{ fontSize: "31px", fontWeight: "700" }} data-count={LIVE.counts.attacksRefused} data-d="500">{LIVE.counts.attacksRefused}</span><span style={{ fontSize: "17px", fontStyle: "italic", color: "#9AA0AC" }}>scenarios</span></div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "16px", marginTop: "22px", textAlign: "left" }}>
              <div style={{ padding: "13px 12px", borderRadius: "10px", background: "rgba(214,227,247,0.6)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px", fontSize: "15px" }}><span className="sql" style={{ width: "26px", height: "26px", borderRadius: "7px" }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"></path></svg></span><span style={{ fontWeight: "600" }}>Co-signer</span></div>
                <div style={{ marginTop: "14px", display: "flex", alignItems: "center", gap: "6px" }}><span style={{ fontSize: "15px", fontWeight: "700" }} data-count={LIVE.counts.cosignerRefusals} data-d="650">{LIVE.counts.cosignerRefusals}</span><span style={{ fontSize: "9px", color: "#9AA0AC" }}>refusals</span><span className="tg" style={{ marginLeft: "auto" }}>MPC</span></div>
              </div>
              <div style={{ padding: "13px 12px", borderRadius: "10px", background: "rgba(214,227,247,0.6)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px", fontSize: "15px" }}><span className="sql" style={{ width: "26px", height: "26px", borderRadius: "7px" }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"></path></svg></span><span style={{ fontWeight: "600" }}>Alarms</span></div>
                <div style={{ marginTop: "14px", display: "flex", alignItems: "center", gap: "6px" }}><span style={{ fontSize: "15px", fontWeight: "700" }} data-count={LIVE.counts.violations} data-d="650">{LIVE.counts.violations}</span><span style={{ fontSize: "9px", color: "#9AA0AC" }}>flagged</span><span className="tg" style={{ marginLeft: "auto" }}>Detected</span></div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
