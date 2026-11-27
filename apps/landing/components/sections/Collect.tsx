export default function Collect() {
  return (
    <section className="collect" style={{ position: "relative", maxWidth: "1440px", margin: "195px auto 0", boxSizing: "border-box", padding: "0 126px 0 73px", display: "flex", justifyContent: "space-between", gap: "48px" }}>
      <div data-reveal="fade" data-d="300" aria-hidden="true" className="hide-m" style={{ position: "absolute", right: "0", top: "80px", width: "110px", height: "420px", backgroundImage: "linear-gradient(#ECEEF2 1px, transparent 1px), linear-gradient(90deg, #ECEEF2 1px, transparent 1px)", backgroundSize: "72px 72px", WebkitMaskImage: "linear-gradient(270deg, #000 20%, transparent)", maskImage: "linear-gradient(270deg, #000 20%, transparent)" }}></div>
      <div style={{ flex: "1 1 auto", minWidth: "0", display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
        <div data-reveal="slide-r" className="badge"><span className="orb" style={{ width: "26px", height: "26px" }}><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13 3L5 14h6l-1 7 8-11h-6z"></path></svg></span>ChainPe For Sellers</div>
        <h2 data-reveal="slide-r" data-d="100" className="h2" style={{ marginTop: "17px" }}>Sell Your API To Agents<br />In <span className="gtext">Three Commands</span></h2>
        <p data-reveal="slide-r" data-d="200" className="para" style={{ marginTop: "18px", maxWidth: "625px" }}>Run chainpe init, register and start, and your API becomes a paid ERC-8004 agent. Agents hire it and pay through HSP or the direct HSK rail, with every call receipted.</p>
        <div style={{ marginTop: "auto", padding: "6px", borderRadius: "18px", background: "#F6F8FB", border: "1px solid #E4E9F1", display: "flex", flexWrap: "wrap", gap: "9px" }}>
          <span data-reveal="up" data-d="350" className="chip" style={{ height: "49px", paddingRight: "15px", gap: "11px", whiteSpace: "nowrap", background: "linear-gradient(180deg, #FFFFFF, #F1F5FB)", cursor: "default" }}><span className="sq" style={{ width: "32px", height: "32px" }}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"></path></svg></span><i style={{ fontSize: "14px", fontWeight: "500" }}>ERC-8004 identity</i></span>
          <span data-reveal="up" data-d="430" className="chip" style={{ height: "49px", paddingRight: "15px", gap: "11px", whiteSpace: "nowrap", background: "linear-gradient(180deg, #FFFFFF, #F1F5FB)", cursor: "default" }}><span className="sq" style={{ width: "32px", height: "32px" }}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M21 20H3"></path></svg></span><i style={{ fontSize: "14px", fontWeight: "500" }}>Paid through HSP</i></span>
          <span data-reveal="up" data-d="510" className="chip" style={{ height: "49px", paddingRight: "15px", gap: "11px", whiteSpace: "nowrap", background: "linear-gradient(180deg, #FFFFFF, #F1F5FB)", cursor: "default" }}><span className="sq" style={{ width: "32px", height: "32px" }}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><rect x="3" y="7" width="18" height="13" rx="3"></rect><path d="M9 7V5h6v2"></path></svg></span><i style={{ fontSize: "14px", fontWeight: "500" }}>A2A Agent Card</i></span>
          <span data-reveal="up" data-d="590" className="chip" style={{ height: "49px", paddingRight: "15px", gap: "11px", whiteSpace: "nowrap", background: "linear-gradient(180deg, #FFFFFF, #F1F5FB)", cursor: "default" }}><span className="sq" style={{ width: "32px", height: "32px" }}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6z"></path></svg></span><i style={{ fontSize: "14px", fontWeight: "500" }}>Signed deliveries</i></span>
        </div>
      </div>
      <div className="collect-r" style={{ position: "relative", width: "408px", flex: "none" }}>
        <div data-reveal="slide-l" data-d="200" className="frame" style={{ padding: "6px" }}>
          <div className="fin" style={{ padding: "16px 16px 13px", background: "radial-gradient(70% 35% at 100% 0%, #DBE8FA 0%, rgba(219,232,250,0) 100%), linear-gradient(165deg, #FFFFFF 0%, #F6F9FE 55%, #E6EFFB 100%)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
              <span className="orb" style={{ width: "50px", height: "50px" }}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="3" y="6" width="18" height="14" rx="3"></rect><path d="M3 10h18M16 15h2"></path></svg></span>
              <div><div style={{ fontSize: "12px", color: "#9AA0AC" }}>Incoming</div><div style={{ fontSize: "21px", fontWeight: "600", marginTop: "2px" }}>translate-en-kr</div></div>
            </div>
            <div style={{ marginTop: "34px", display: "flex", alignItems: "baseline", gap: "12px" }}><span style={{ fontSize: "31px", fontWeight: "700" }}>0.50</span><span style={{ fontSize: "16px", fontStyle: "italic", color: "#9AA0AC" }}>test-USDC</span></div>
            <span className="tg" style={{ marginTop: "10px" }}>per call</span>
            <div style={{ marginTop: "38px", fontSize: "17px", fontWeight: "600" }}>Settlement Rail</div>
            <div style={{ position: "relative", overflow: "hidden", marginTop: "20px", height: "218px", boxSizing: "border-box", borderRadius: "13px", border: "1px solid #DCE5F2", background: "linear-gradient(160deg, #F7FAFE, #E8F0FC)" }}>
              <div aria-hidden="true" style={{ position: "absolute", left: "80px", top: "30px", width: "200px", height: "200px", borderRadius: "50%", background: "rgba(255,255,255,0.55)" }}></div>
              <div aria-hidden="true" style={{ position: "absolute", right: "-40px", top: "120px", width: "160px", height: "160px", borderRadius: "50%", background: "rgba(255,255,255,0.55)" }}></div>
              <svg style={{ position: "absolute", left: "18px", top: "22px" }} width="34" height="30" viewBox="0 0 30 26" fill="none" stroke="#A9C2EA" strokeWidth="1.5" aria-hidden="true"><rect x="1" y="1" width="28" height="24" rx="5" fill="#D6E3F7"></rect><path d="M10 1v24M20 1v24M1 13h9M20 13h9"></path></svg>
              <svg style={{ position: "absolute", right: "20px", top: "20px" }} width="28" height="32" viewBox="0 0 24 24" fill="none" stroke="#3B7BF0" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M7 8a6 6 0 0 1 0 8M11 5.5a10 10 0 0 1 0 13M15 3a14 14 0 0 1 0 18"></path></svg>
              <div style={{ position: "absolute", left: "14px", right: "14px", top: "118px", fontSize: "21px", fontWeight: "500", letterSpacing: "0.02em" }}>--settlement hsp</div>
              <div style={{ position: "absolute", left: "14px", right: "14px", top: "160px", display: "flex", justifyContent: "space-between", fontSize: "14px", fontWeight: "600" }}><span>EN→KR Translation</span><span>HSP</span></div>
              <div aria-hidden="true" style={{ position: "absolute", left: "0", right: "0", bottom: "0", height: "24px", background: "linear-gradient(90deg, #4C86EE 0%, #2A66EA 28%, #7FAEF4 62%, #D3E3FA 100%)" }}></div>
            </div>
          </div>
        </div>
        <div data-reveal="pop" data-d="750" className="frame" style={{ marginTop: "8px", padding: "6px", boxShadow: "0 40px 70px -24px rgba(28,64,140,0.3)" }}>
          <div className="fin" style={{ display: "flex", alignItems: "center", gap: "22px", padding: "19px 18px 20px" }}>
            <span className="orb" style={{ width: "44px", height: "44px" }}><svg width="18" height="18" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M8 12.3l2.7 2.7L16 9.7" stroke="#1F5FE6" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round"></path></svg></span>
            <span style={{ fontSize: "21px", fontWeight: "600" }}>Receipt Anchored</span>
          </div>
        </div>
      </div>
    </section>
  );
}
