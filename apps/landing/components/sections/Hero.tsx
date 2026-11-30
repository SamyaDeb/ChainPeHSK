import { FEATURED, LIVE, link } from "@/lib/links";

export default function Hero() {
  return (
    <header style={{ position: "relative", margin: "16px 23px 0", height: "968px", borderRadius: "24px", overflow: "hidden", background: "linear-gradient(180deg, #CDE4F8 0%, #BAD9F6 12%, #AAD0F4 25%, #96C8F5 41%, #74B3F3 55%, #4A93EC 62%, #2C78E5 69%, #1462DC 77%, #0752D5 88%, #034ED4 100%)" }}>
      <div className="hero-glow" aria-hidden="true" style={{ position: "absolute", inset: "0", background: "radial-gradient(24% 20% at 57% 0%, rgba(255,255,255,0.6) 0%, rgba(255,255,255,0) 100%), radial-gradient(36% 55% at 100% 30%, rgba(45,145,245,0.75) 0%, rgba(45,145,245,0.3) 60%, rgba(45,145,245,0) 100%), radial-gradient(38% 42% at 100% 52%, rgba(10,90,222,1) 0%, rgba(10,90,222,0.5) 50%, rgba(10,90,222,0) 100%), radial-gradient(30% 40% at 0% 80%, rgba(10,85,220,0.95) 0%, rgba(10,85,220,0.4) 55%, rgba(10,85,220,0) 100%)" }}></div>
      <div className="beam" aria-hidden="true" style={{ position: "absolute", left: "6%", top: "-220px", width: "170px", height: "900px", background: "linear-gradient(180deg, rgba(255,255,255,0.3), rgba(255,255,255,0))", transform: "rotate(28deg)", filter: "blur(34px)" }}></div>
      <div className="beam b2" aria-hidden="true" style={{ position: "absolute", left: "26%", top: "-260px", width: "120px", height: "800px", background: "linear-gradient(180deg, rgba(255,255,255,0.45), rgba(255,255,255,0))", transform: "rotate(22deg)", filter: "blur(30px)" }}></div>
      <div className="beam b3" aria-hidden="true" style={{ position: "absolute", right: "24%", top: "-260px", width: "130px", height: "820px", background: "linear-gradient(180deg, rgba(255,255,255,0.45), rgba(255,255,255,0))", transform: "rotate(-22deg)", filter: "blur(30px)" }}></div>
      <div className="beam b4" aria-hidden="true" style={{ position: "absolute", right: "5%", top: "-220px", width: "170px", height: "900px", background: "linear-gradient(180deg, rgba(255,255,255,0.3), rgba(255,255,255,0))", transform: "rotate(-28deg)", filter: "blur(34px)" }}></div>
      <div className="grid-drift" aria-hidden="true" style={{ position: "absolute", left: "0", right: "0", top: "330px", height: "520px", backgroundImage: "linear-gradient(rgba(255,255,255,0.18) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.18) 1px, transparent 1px)", backgroundSize: "64px 64px", backgroundPosition: "center top", WebkitMaskImage: "radial-gradient(48% 50% at 50% 50%, #000 25%, transparent 85%)", maskImage: "radial-gradient(48% 50% at 50% 50%, #000 25%, transparent 85%)" }}></div>
      {/* glass shapes left */}
      <div data-parallax="0.10" aria-hidden="true" style={{ position: "absolute", left: "-40px", top: "400px", width: "130px", height: "300px", borderRadius: "34px", transform: "rotate(-20deg)", background: "linear-gradient(160deg, rgba(255,255,255,0.16), rgba(255,255,255,0.02))", border: "1.5px solid rgba(255,255,255,0.3)" }}></div>
      <div data-parallax="0.05" aria-hidden="true" style={{ position: "absolute", left: "-70px", top: "500px", width: "330px", height: "520px", borderRadius: "44px", transform: "rotate(-20deg)", background: "linear-gradient(160deg, rgba(255,255,255,0.14), rgba(255,255,255,0.02))", border: "1.5px solid rgba(255,255,255,0.3)" }}></div>
      <div data-parallax="0.16" aria-hidden="true" style={{ position: "absolute", left: "160px", top: "625px", width: "92px", height: "110px", borderRadius: "18px", transform: "rotate(-20deg)", background: "linear-gradient(160deg, rgba(255,255,255,0.16), rgba(255,255,255,0.03))", border: "1px solid rgba(255,255,255,0.3)" }}></div>
      {/* glass shapes right */}
      <div data-parallax="0.10" aria-hidden="true" style={{ position: "absolute", right: "-40px", top: "400px", width: "130px", height: "300px", borderRadius: "34px", transform: "rotate(20deg)", background: "linear-gradient(200deg, rgba(255,255,255,0.16), rgba(255,255,255,0.02))", border: "1.5px solid rgba(255,255,255,0.3)" }}></div>
      <div data-parallax="0.05" aria-hidden="true" style={{ position: "absolute", right: "-70px", top: "500px", width: "330px", height: "520px", borderRadius: "44px", transform: "rotate(20deg)", background: "linear-gradient(200deg, rgba(255,255,255,0.14), rgba(255,255,255,0.02))", border: "1.5px solid rgba(255,255,255,0.3)" }}></div>
      <div data-parallax="0.16" aria-hidden="true" style={{ position: "absolute", right: "160px", top: "625px", width: "92px", height: "110px", borderRadius: "18px", transform: "rotate(20deg)", background: "linear-gradient(200deg, rgba(255,255,255,0.16), rgba(255,255,255,0.03))", border: "1px solid rgba(255,255,255,0.3)" }}></div>

      {/* nav */}
      <nav data-reveal="down" data-d="0" style={{ position: "relative", display: "flex", justifyContent: "space-between", alignItems: "center", padding: "24px 32px 0 32px" }}>
        <a href="/" style={{ display: "flex", alignItems: "center", gap: "14px", color: "#FFFFFF", fontSize: "24px", fontWeight: "500" }}>
          <span className="orb" style={{ width: "57px", height: "57px", boxShadow: "inset 0 2px 5px rgba(255,255,255,0.35), 0 0 0 4px rgba(255,255,255,0.22)" }}><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="7.6" r="4.4"></circle><circle cx="12" cy="16.4" r="4.4"></circle><circle cx="7.6" cy="12" r="4.4"></circle><circle cx="16.4" cy="12" r="4.4"></circle></svg></span>
          ChainPe
        </a>
        <a className="shine" href={link.try} style={{ display: "flex", alignItems: "center", gap: "14px", height: "56px", padding: "0 26px 0 9px", borderRadius: "28px", background: "linear-gradient(180deg, #1B2232 0%, #05070C 100%)", border: "1px solid rgba(255,255,255,0.22)", color: "#FFFFFF", font: "inherit", fontSize: "15px", fontWeight: "500", cursor: "pointer", boxShadow: "0 0 0 3px rgba(255,255,255,0.18)" }}>
          <span style={{ width: "37px", height: "37px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", background: "radial-gradient(circle at 40% 30%, #4B5264, #171B26)", border: "1px solid rgba(255,255,255,0.3)" }}><svg width="14" height="14" viewBox="0 0 14 14" fill="#fff" aria-hidden="true"><rect x="0" y="0" width="6" height="6" rx="1.5"></rect><rect x="8" y="0" width="6" height="6" rx="1.5"></rect><rect x="0" y="8" width="6" height="6" rx="1.5"></rect><rect x="8" y="8" width="6" height="6" rx="1.5"></rect></svg></span>
          Try It
        </a>
      </nav>

      {/* hero copy */}
      <div style={{ position: "relative", display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", padding: "80px 24px 0" }}>
        <div data-reveal="up" data-d="120" style={{ display: "inline-flex", alignItems: "center", gap: "9px", height: "40px", padding: "0 20px 0 7px", borderRadius: "20px", background: "rgba(255,255,255,0.2)", border: "1px solid rgba(255,255,255,0.6)", fontSize: "16px", color: "rgba(255,255,255,0.88)", boxSizing: "border-box" }}>
          <span className="orb" style={{ width: "26px", height: "26px" }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="7.6" r="4.4"></circle><circle cx="12" cy="16.4" r="4.4"></circle><circle cx="7.6" cy="12" r="4.4"></circle><circle cx="16.4" cy="12" r="4.4"></circle></svg></span>
          Know-Your-Agent for HSP
        </div>
        <h1 data-reveal="blur" data-d="220" style={{ margin: "20px 0 0", fontSize: "clamp(38px, 4.95vw, 71px)", lineHeight: "88px", fontWeight: "650", letterSpacing: "-0.015em", color: "#FFFFFF", textShadow: "0 2px 18px rgba(20,70,170,0.15)" }}>Let Your Agents Pay On Budget<br />and On Record, with <span className="orb" style={{ display: "inline-flex", verticalAlign: "middle", width: "76px", height: "76px", margin: "-12px 10px 0 6px", boxShadow: "inset 0 2px 6px rgba(255,255,255,0.4), 0 0 0 8px rgba(255,255,255,0.25), 0 10px 24px rgba(20,70,200,0.35)" }}><svg style={{ width: "34px", height: "34px" }} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="7.6" r="4.4"></circle><circle cx="12" cy="16.4" r="4.4"></circle><circle cx="7.6" cy="12" r="4.4"></circle><circle cx="16.4" cy="12" r="4.4"></circle></svg></span> ChainPe</h1>
        <form data-reveal="up" data-d="380" aria-label="Try ChainPe live" style={{ marginTop: "50px", position: "relative", display: "flex", alignItems: "center", width: "min(578px, 100%)", height: "80px", boxSizing: "border-box", padding: "7px 7px 7px 40px", borderRadius: "40px", background: "rgba(255,255,255,0.24)", border: "1.5px solid rgba(255,255,255,0.8)", boxShadow: "inset 0 1px 14px rgba(255,255,255,0.3)" }}>
          <label htmlFor="email-hero" className="sr">No sign-up needed</label>
          <input id="email-hero" className="em" type="text" readOnly placeholder="No wallet, no sign-up · about 20 s" style={{ flex: "1", minWidth: "0", background: "transparent", border: "0", outline: "0", font: "inherit", fontSize: "18px", color: "#FFFFFF" }} />
          <a className="shine" href={link.try} style={{ display: "flex", alignItems: "center", gap: "14px", height: "64px", padding: "0 36px 0 11px", borderRadius: "32px", background: "linear-gradient(180deg, #1B2232 0%, #05070C 100%)", border: "1px solid rgba(255,255,255,0.22)", color: "#FFFFFF", font: "inherit", fontSize: "16px", fontWeight: "500", cursor: "pointer", flex: "none" }}>
            <span style={{ width: "40px", height: "40px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", background: "radial-gradient(circle at 40% 30%, #5A6172, #1B2030)", border: "1px solid rgba(255,255,255,0.35)" }}><svg width="15" height="15" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M5 3l15 7.5-6.5 2-2.5 7z"></path></svg></span>
            Try It Live
          </a>
        </form>
      </div>

      {/* hero cards */}
      <div className="hide-m" style={{ position: "absolute", left: "50%", top: "600px", width: "1312px", marginLeft: "-656px", height: "420px" }}>
        {/* left: +10k */}
        <div data-reveal="slide-r" data-d="560" className="frame-g" style={{ position: "absolute", left: "0", top: "75px", width: "414px" }}>
          <div className="float f1 fin" style={{ display: "flex", alignItems: "center", gap: "14px", padding: "18px 20px" }}>
            <span className="orb" style={{ width: "40px", height: "40px" }}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 3v18M16 7.5c-.8-1.5-2.3-2.2-4-2.2-2.3 0-4 1.2-4 3.1 0 4.3 8 2.4 8 6.8 0 1.9-1.8 3.3-4.2 3.3-1.8 0-3.4-.8-4.2-2.3"></path></svg></span>
            <span style={{ fontSize: "20px", fontWeight: "600" }} data-count={LIVE.counts.receipts} data-d="600">{LIVE.counts.receipts}</span>
            <span className="tg" style={{ marginLeft: "auto" }}>Receipts</span>
          </div>
        </div>
        {/* left: plan */}
        <div data-reveal="slide-r" data-d="700" className="frame-gl" style={{ position: "absolute", left: "0", top: "173px", width: "414px" }}>
          <div className="float f2 fin" style={{ padding: "22px 30px 26px", background: "linear-gradient(160deg, rgba(255,255,255,0.9) 0%, rgba(232,240,252,0.72) 50%, rgba(196,216,248,0.45) 100%)", borderColor: "rgba(255,255,255,0.7)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
              <div>
                <div style={{ fontSize: "15px", color: "#7F8AA3" }}>Sandbox Mandate</div>
                <div style={{ fontSize: "21px", fontWeight: "600", marginTop: "6px", color: "#101B3D" }}>MPC Payer</div>
              </div>
              <div style={{ marginTop: "14px" }}><span style={{ fontSize: "31px", fontWeight: "600" }}>≤ 1</span><span style={{ fontSize: "11px", color: "#9AA0AC" }}> test-USDC</span></div>
            </div>
            <div style={{ display: "flex", gap: "52px", marginTop: "28px", paddingLeft: "10px" }}>
              <span style={{ display: "flex", alignItems: "center", gap: "12px", fontSize: "16px", color: "#7083A8" }}><span className="orb" style={{ width: "30px", height: "30px" }}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg></span>≤ 0.52 per pay</span>
              <span style={{ display: "flex", alignItems: "center", gap: "12px", fontSize: "16px", color: "#7083A8" }}><span className="orb" style={{ width: "30px", height: "30px" }}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg></span>3 Task Sellers</span>
            </div>
            <div style={{ marginTop: "37px", height: "60px", borderRadius: "22px", background: "linear-gradient(180deg, #123C9A 0%, #0A2468 100%)" }}></div>
          </div>
        </div>
        {/* center: payment */}
        <div data-reveal="up" data-d="620" className="frame-g" style={{ position: "absolute", left: "459px", top: "0", width: "394px" }}>
          <div className="float f3 fin" style={{ padding: "15px 16px 40px", background: "linear-gradient(200deg, #E9F1FC 0%, #FFFFFF 30%, #FDFEFF 55%, #EAF1FC 100%)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
              <span className="orb" style={{ width: "50px", height: "50px" }}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="14" rx="3"></rect><path d="M3 10h18M16 15h2"></path></svg></span>
              <div><div style={{ fontSize: "12px", color: "#9AA0AC" }}>{FEATURED?.title ?? "Payment"}</div><div style={{ fontSize: "21px", fontWeight: "600", marginTop: "2px" }}>{FEATURED?.chainName ?? "—"}</div></div>
            </div>
            <div style={{ marginTop: "30px", display: "flex", alignItems: "baseline", gap: "12px" }}><span style={{ fontSize: "30px", fontWeight: "700" }}>{FEATURED?.amount ?? "—"}</span><span style={{ fontSize: "16px", fontStyle: "italic", color: "#8C909C" }}>{FEATURED?.unit ?? ""}</span></div>
            <span className="live tg" style={{ marginTop: "10px" }}>{FEATURED?.tag ?? "No live payment yet"}</span>
            <div style={{ marginTop: "30px", fontSize: "17px", fontWeight: "600" }}>{FEATURED?.signerMode === "mpc" ? "Co-signed MPC 2-of-2" : `Signer ${FEATURED?.signerMode ?? "—"} · detection only`}</div>
            <div style={{ position: "relative", marginTop: "34px", height: "170px", borderRadius: "14px", border: "1px solid #DCE5F2", background: "linear-gradient(160deg, #F5F9FE, #E3EDFB)" }}>
              <svg style={{ position: "absolute", left: "14px", top: "16px" }} width="30" height="26" viewBox="0 0 30 26" fill="none" stroke="#A9C2EA" strokeWidth="1.5" aria-hidden="true"><rect x="1" y="1" width="28" height="24" rx="5" fill="#D6E3F7"></rect><path d="M10 1v24M20 1v24M1 13h9M20 13h9"></path></svg>
              <svg style={{ position: "absolute", right: "16px", top: "18px" }} width="20" height="22" viewBox="0 0 24 24" fill="none" stroke="#7FA7E8" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M7 8a6 6 0 0 1 0 8M11 5.5a10 10 0 0 1 0 13M15 3a14 14 0 0 1 0 18"></path></svg>
            </div>
          </div>
        </div>
        {/* right: welcome */}
        <div data-reveal="slide-l" data-d="560" className="frame-g" style={{ position: "absolute", left: "898px", top: "75px", width: "414px" }}>
          <div className="float f4 fin" style={{ padding: "11px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "14px", padding: "6px", borderRadius: "40px", background: "linear-gradient(90deg, #E3E9F3 0%, #EEF2F8 100%)" }}>
              <span className="av" style={{ width: "56px", height: "56px" }}><svg width="56" height="56" viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" fill="#EEF2F8"></rect><path d="M9 48c1-9 7-13 15-13s14 4 15 13z" fill="#2F323A"></path><rect x="20.5" y="28" width="7" height="8" rx="3" fill="#E5A280"></rect><ellipse cx="24" cy="22" rx="9.5" ry="10.5" fill="#EDAE8C"></ellipse><path d="M14 21c0-7.5 4.5-11.5 10-11.5s10 4 10 11c-1.8-3.2-5-5-10-5s-8.2 1.8-10 5.5z" fill="#8A4728"></path><circle cx="20.5" cy="23" r="1.1" fill="#2A1B16"></circle><circle cx="27.5" cy="23" r="1.1" fill="#2A1B16"></circle><path d="M21 27.5c1.8 1.3 4.2 1.3 6 0" stroke="#8A4535" strokeWidth="1.2" fill="none" strokeLinecap="round"></path></svg></span>
              <div><div style={{ fontSize: "10px", color: "#9AA0AC" }}>Mandate</div><div style={{ fontSize: "17px", fontWeight: "700", marginTop: "2px" }}>{FEATURED?.mandateShort ?? "—"}</div></div>
            </div>
          </div>
        </div>
        {/* right: balance */}
        <div data-reveal="slide-l" data-d="700" className="frame-gl" style={{ position: "absolute", left: "898px", top: "189px", width: "414px" }}>
          <div className="float f5 fin" style={{ padding: "9px 16px 30px", textAlign: "center", background: "linear-gradient(160deg, rgba(255,255,255,0.9) 0%, rgba(232,240,252,0.72) 50%, rgba(196,216,248,0.4) 100%)", borderColor: "rgba(255,255,255,0.7)" }}>
            <div style={{ fontSize: "10px", color: "#8791A8" }}>{LIVE.networkLabel} · {LIVE.snapshotDate}</div>
            <div style={{ marginTop: "10px", display: "flex", justifyContent: "center", alignItems: "baseline", gap: "12px" }}><span style={{ fontSize: "31px", fontWeight: "700", color: "#101B3D" }} data-count={LIVE.counts.receipts} data-d="700">{LIVE.counts.receipts}</span><span style={{ fontSize: "17px", fontStyle: "italic", color: "#9AA0AC" }}>receipts</span></div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "16px", marginTop: "29px", textAlign: "left" }}>
              <div style={{ padding: "14px", borderRadius: "12px", background: "rgba(214,227,247,0.6)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px", fontSize: "15px" }}><span className="sql" style={{ width: "26px", height: "26px", borderRadius: "7px" }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"></path></svg></span><span style={{ fontWeight: "600" }}>HSP</span></div>
                <div style={{ marginTop: "14px", display: "flex", alignItems: "center", gap: "6px" }}><span style={{ fontSize: "15px", fontWeight: "700" }} data-count={LIVE.counts.hspLive} data-d="800">{LIVE.counts.hspLive}</span><span style={{ fontSize: "9px", color: "#9AA0AC" }}>live</span><span className="tg" style={{ marginLeft: "auto" }}>{LIVE.counts.hspLiveChains}</span></div>
              </div>
              <div style={{ padding: "14px", borderRadius: "12px", background: "rgba(214,227,247,0.6)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px", fontSize: "15px" }}><span className="sql" style={{ width: "26px", height: "26px", borderRadius: "7px" }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"></path></svg></span><span style={{ fontWeight: "600" }}>Direct HSK</span></div>
                <div style={{ marginTop: "14px", display: "flex", alignItems: "center", gap: "6px" }}><span style={{ fontSize: "15px", fontWeight: "700" }} data-count={LIVE.counts.directHsk} data-d="800">{LIVE.counts.directHsk}</span><span style={{ fontSize: "9px", color: "#9AA0AC" }}>rail</span><span className="tg" style={{ marginLeft: "auto" }}>Not HSP</span></div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div aria-hidden="true" style={{ position: "absolute", left: "0", right: "0", bottom: "0", height: "170px", pointerEvents: "none", background: "linear-gradient(180deg, rgba(8,78,213,0) 0%, rgba(8,78,213,0.36) 62%, rgba(8,78,213,0.6) 100%)" }}></div>
    </header>
  );
}
