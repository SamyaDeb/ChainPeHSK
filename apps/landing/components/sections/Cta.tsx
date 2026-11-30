import { LIVE, link, receiptsLine } from "@/lib/links";

export default function Cta() {
  return (
    <section data-reveal="rise" style={{ position: "relative", margin: "141px 23px 0", height: "471px", borderRadius: "24px", overflow: "hidden", background: "linear-gradient(180deg, #C4DFF8 0%, #AFD5F7 12%, #84C1F6 33%, #63B1F6 55%, #439DF5 82%, #3090EF 100%)" }}>
      <div className="cta-glow" aria-hidden="true" style={{ position: "absolute", inset: "0", background: "radial-gradient(50% 60% at 0% 100%, rgba(15,92,218,0.95) 0%, rgba(15,92,218,0.45) 50%, rgba(15,92,218,0) 100%), radial-gradient(45% 75% at 100% 15%, rgba(72,166,249,0.95) 0%, rgba(72,166,249,0.4) 55%, rgba(72,166,249,0) 100%), radial-gradient(22% 30% at 22% 0%, rgba(255,255,255,0.35), rgba(255,255,255,0) 100%)" }}></div>
      <div className="beam" aria-hidden="true" style={{ position: "absolute", left: "30%", top: "-200px", width: "110px", height: "700px", background: "linear-gradient(180deg, rgba(255,255,255,0.22), rgba(255,255,255,0))", transform: "rotate(24deg)", filter: "blur(28px)" }}></div>
      <div className="beam b3" aria-hidden="true" style={{ position: "absolute", right: "22%", top: "-200px", width: "120px", height: "700px", background: "linear-gradient(180deg, rgba(255,255,255,0.22), rgba(255,255,255,0))", transform: "rotate(-24deg)", filter: "blur(28px)" }}></div>
      <div data-parallax="0.08" aria-hidden="true" style={{ position: "absolute", left: "-50px", top: "150px", width: "140px", height: "300px", borderRadius: "34px", transform: "rotate(-20deg)", background: "linear-gradient(160deg, rgba(255,255,255,0.15), rgba(255,255,255,0.02))", border: "1.5px solid rgba(255,255,255,0.28)" }}></div>
      <div data-parallax="0.04" aria-hidden="true" style={{ position: "absolute", left: "-60px", top: "260px", width: "300px", height: "360px", borderRadius: "40px", transform: "rotate(-20deg)", background: "linear-gradient(160deg, rgba(255,255,255,0.15), rgba(255,255,255,0.02))", border: "1.5px solid rgba(255,255,255,0.28)" }}></div>
      <div data-parallax="0.12" aria-hidden="true" style={{ position: "absolute", left: "140px", top: "385px", width: "100px", height: "110px", borderRadius: "18px", transform: "rotate(-20deg)", background: "linear-gradient(160deg, rgba(255,255,255,0.16), rgba(255,255,255,0.03))", border: "1px solid rgba(255,255,255,0.28)" }}></div>
      <div data-parallax="0.08" aria-hidden="true" style={{ position: "absolute", right: "-50px", top: "150px", width: "140px", height: "300px", borderRadius: "34px", transform: "rotate(20deg)", background: "linear-gradient(200deg, rgba(255,255,255,0.15), rgba(255,255,255,0.02))", border: "1.5px solid rgba(255,255,255,0.28)" }}></div>
      <div data-parallax="0.04" aria-hidden="true" style={{ position: "absolute", right: "-60px", top: "260px", width: "300px", height: "360px", borderRadius: "40px", transform: "rotate(20deg)", background: "linear-gradient(200deg, rgba(255,255,255,0.15), rgba(255,255,255,0.02))", border: "1.5px solid rgba(255,255,255,0.28)" }}></div>
      <div data-parallax="0.12" aria-hidden="true" style={{ position: "absolute", right: "140px", top: "385px", width: "100px", height: "110px", borderRadius: "18px", transform: "rotate(20deg)", background: "linear-gradient(200deg, rgba(255,255,255,0.16), rgba(255,255,255,0.03))", border: "1px solid rgba(255,255,255,0.28)" }}></div>
      <div style={{ position: "relative", display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", padding: "80px 24px 0" }}>
        <h2 data-reveal="up" data-d="200" style={{ margin: "0", fontSize: "clamp(34px, 4.6vw, 66px)", lineHeight: "88px", fontWeight: "650", letterSpacing: "-0.015em", color: "#FFFFFF", textShadow: "0 2px 18px rgba(20,70,170,0.15)" }}>Every Receipt Is Public<br />Verify It Yourself</h2>
        <form data-reveal="up" data-d="350" aria-label="Verify ChainPe receipts" style={{ marginTop: "35px", position: "relative", display: "flex", alignItems: "center", width: "min(578px, 100%)", height: "80px", boxSizing: "border-box", padding: "7px 7px 7px 40px", borderRadius: "40px", background: "rgba(255,255,255,0.24)", border: "1.5px solid rgba(255,255,255,0.8)", boxShadow: "inset 0 1px 14px rgba(255,255,255,0.3)" }}>
          <label htmlFor="email-cta" className="sr">Receipts on {LIVE.networkLabel}</label>
          <input id="email-cta" className="em" type="text" readOnly placeholder={receiptsLine} style={{ flex: "1", minWidth: "0", background: "transparent", border: "0", outline: "0", font: "inherit", fontSize: "18px", color: "#FFFFFF" }} />
          <a className="shine" href={link.proof} style={{ display: "flex", alignItems: "center", gap: "14px", height: "64px", padding: "0 36px 0 11px", borderRadius: "32px", background: "linear-gradient(180deg, #1B2232 0%, #05070C 100%)", border: "1px solid rgba(255,255,255,0.22)", color: "#FFFFFF", font: "inherit", fontSize: "16px", fontWeight: "500", cursor: "pointer", flex: "none" }}>
            <span style={{ width: "40px", height: "40px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", background: "radial-gradient(circle at 40% 30%, #5A6172, #1B2030)", border: "1px solid rgba(255,255,255,0.35)" }}><svg width="15" height="15" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M5 3l15 7.5-6.5 2-2.5 7z"></path></svg></span>
            See The Proof
          </a>
        </form>
      </div>
    </section>
  );
}
