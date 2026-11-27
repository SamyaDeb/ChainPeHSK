import { link } from "@/lib/links";

export default function Footer() {
  return (
    <footer>
      <div className="foot" style={{ maxWidth: "1440px", margin: "0 auto", boxSizing: "border-box", padding: "65px 60px 0 72px", display: "flex", gap: "24px" }}>
        <div data-reveal="up" style={{ flex: "0 0 524px" }}>
          <p style={{ margin: "0", maxWidth: "410px", fontSize: "18.5px", lineHeight: "27px", color: "#7B8291" }}>ChainPe is Know-Your-Agent settlement for HSP. HSP moves the money, ChainPe proves it, with mandates and receipts on HSK.</p>
          <a href="/" style={{ marginTop: "58px", display: "inline-flex", alignItems: "center", gap: "14px", color: "#101114", fontSize: "49px", fontWeight: "600", letterSpacing: "-0.01em" }}>
            <span style={{ width: "90px", height: "90px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", background: "#E9EFF9" }}><span className="orb" style={{ width: "68px", height: "68px" }}><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="7.6" r="4.4"></circle><circle cx="12" cy="16.4" r="4.4"></circle><circle cx="7.6" cy="12" r="4.4"></circle><circle cx="16.4" cy="12" r="4.4"></circle></svg></span></span>
            ChainPe
          </a>
        </div>
        <nav data-reveal="up" data-d="100" aria-label="Product" style={{ flex: "0 0 215px" }}>
          <div style={{ fontSize: "16px", fontWeight: "500", color: "#16171B" }}>Product</div>
          <ul style={{ listStyle: "none", margin: "31px 0 0", padding: "0", display: "flex", flexDirection: "column", gap: "31px", fontSize: "16px" }}>
            <li><a href={link.try}>Try It Live</a></li>
            <li><a href={link.proof}>Proof Explorer</a></li>
            <li><a href={link.attacks}>Attack Panel</a></li>
            <li><a href={link.agents}>Seller Agents</a></li>
          </ul>
        </nav>
        <nav data-reveal="up" data-d="200" aria-label="Build" style={{ flex: "0 0 240px" }}>
          <div style={{ fontSize: "16px", fontWeight: "500", color: "#16171B" }}>Build</div>
          <ul style={{ listStyle: "none", margin: "31px 0 0", padding: "0", display: "flex", flexDirection: "column", gap: "31px", fontSize: "16px" }}>
            <li><a href={link.mandate}>Sign a Mandate</a></li>
            <li><a href={link.card}>Verify a Receipt</a></li>
            <li><a href={link.proof}>Live Counters</a></li>
          </ul>
        </nav>
        <div data-reveal="up" data-d="300" style={{ flex: "1 1 auto" }}>
          <div style={{ fontSize: "16px", fontWeight: "500", color: "#16171B" }}>Socials · Soon</div>
          <div style={{ marginTop: "34px", display: "flex", gap: "15px" }}>
            <span aria-hidden="true" style={{ width: "47px", height: "47px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", color: "#FFFFFF", background: "radial-gradient(circle at 40% 30%, #4A5263, #12161F)", boxShadow: "inset 0 0 0 2px rgba(255,255,255,0.18), 0 4px 10px rgba(10,15,30,0.25)" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="5"></rect><circle cx="12" cy="12" r="4"></circle></svg></span>
            <span aria-hidden="true" style={{ width: "47px", height: "47px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", color: "#FFFFFF", background: "radial-gradient(circle at 40% 30%, #4A5263, #12161F)", boxShadow: "inset 0 0 0 2px rgba(255,255,255,0.18), 0 4px 10px rgba(10,15,30,0.25)" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4"></rect><path d="M15 8h-1.5A2 2 0 0 0 11.5 10v10.5M9 13h5.5"></path></svg></span>
            <span aria-hidden="true" style={{ width: "47px", height: "47px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", color: "#FFFFFF", background: "radial-gradient(circle at 40% 30%, #4A5263, #12161F)", boxShadow: "inset 0 0 0 2px rgba(255,255,255,0.18), 0 4px 10px rgba(10,15,30,0.25)" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"></path></svg></span>
            <span aria-hidden="true" style={{ width: "47px", height: "47px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", color: "#FFFFFF", background: "radial-gradient(circle at 40% 30%, #4A5263, #12161F)", boxShadow: "inset 0 0 0 2px rgba(255,255,255,0.18), 0 4px 10px rgba(10,15,30,0.25)" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="4"></rect><path d="M10.5 9.8v4.4l3.6-2.2z" fill="currentColor"></path></svg></span>
          </div>
        </div>
      </div>
      <div data-reveal="fade" data-d="400" style={{ margin: "54px 23px 24px", padding: "5px", borderRadius: "18px", border: "1px solid #E5E8EE" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", height: "64px", padding: "0 16px", borderRadius: "14px", border: "1px solid #E5E8EE", background: "#FBFCFE", fontSize: "16px", color: "#8C909C" }}>
          <span>ChainPe</span><span>© 2026 ChainPe. All Rights Reserved</span>
        </div>
      </div>
    </footer>
  );
}
