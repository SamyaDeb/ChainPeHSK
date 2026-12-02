"use client";

import { useState } from "react";
import { link, LIVE } from "@/lib/links";

const TABS = ["Agent Devs", "Principals", "Sellers"] as const;
type Tab = (typeof TABS)[number];

export default function EasyToUse() {
  const [tab, setTab] = useState<Tab>("Principals");

  return (
    <section style={{ position: "relative", paddingTop: "88px", textAlign: "center" }}>
      <div data-reveal="fade" data-d="100" aria-hidden="true" className="hide-m" style={{ position: "absolute", left: "-20px", top: "175px", width: "158px", height: "128px", boxSizing: "border-box", border: "1px solid #F0F1F5", borderRadius: "18px" }}></div>
      <div data-reveal="fade" data-d="160" aria-hidden="true" className="hide-m" style={{ position: "absolute", left: "138px", top: "238px", width: "130px", height: "128px", boxSizing: "border-box", border: "1px solid #F0F1F5", borderRadius: "18px" }}></div>
      <div data-reveal="fade" data-d="220" aria-hidden="true" className="hide-m" style={{ position: "absolute", left: "-20px", top: "303px", width: "225px", height: "125px", boxSizing: "border-box", border: "1px solid #F0F1F5", borderRadius: "18px" }}></div>
      <div data-reveal="fade" data-d="280" aria-hidden="true" className="hide-m" style={{ position: "absolute", left: "205px", top: "366px", width: "63px", height: "62px", boxSizing: "border-box", border: "1px solid #F0F1F5", borderRadius: "18px" }}></div>
      <div data-reveal="fade" data-d="340" aria-hidden="true" className="hide-m" style={{ position: "absolute", left: "-20px", top: "428px", width: "290px", height: "60px", boxSizing: "border-box", border: "1px solid #F0F1F5", borderRadius: "18px" }}></div>
      <div data-reveal="fade" data-d="400" aria-hidden="true" className="hide-m" style={{ position: "absolute", right: "-20px", top: "175px", width: "158px", height: "128px", boxSizing: "border-box", border: "1px solid #F0F1F5", borderRadius: "18px" }}></div>
      <div data-reveal="fade" data-d="460" aria-hidden="true" className="hide-m" style={{ position: "absolute", right: "138px", top: "238px", width: "130px", height: "128px", boxSizing: "border-box", border: "1px solid #F0F1F5", borderRadius: "18px" }}></div>
      <div data-reveal="fade" data-d="520" aria-hidden="true" className="hide-m" style={{ position: "absolute", right: "-20px", top: "303px", width: "225px", height: "125px", boxSizing: "border-box", border: "1px solid #F0F1F5", borderRadius: "18px" }}></div>
      <div data-reveal="fade" data-d="580" aria-hidden="true" className="hide-m" style={{ position: "absolute", right: "205px", top: "366px", width: "63px", height: "62px", boxSizing: "border-box", border: "1px solid #F0F1F5", borderRadius: "18px" }}></div>
      <div data-reveal="fade" data-d="640" aria-hidden="true" className="hide-m" style={{ position: "absolute", right: "-20px", top: "428px", width: "290px", height: "60px", boxSizing: "border-box", border: "1px solid #F0F1F5", borderRadius: "18px" }}></div>
      <div data-reveal="up" className="badge"><span className="orb" style={{ width: "26px", height: "26px" }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><rect x="3" y="4" width="18" height="15" rx="4"></rect><path d="M8 11.5h.01M12 11.5h.01M16 11.5h.01"></path></svg></span>ChainPe For Every Role</div>
      <h2 data-reveal="up" data-d="100" className="h2" style={{ marginTop: "18px", position: "relative" }}>Agent Payments That Are<br /><span className="gtext">Easy to Verify</span> For Everyone</h2>

      <div style={{ marginTop: "44px", display: "flex", alignItems: "center", justifyContent: "center", position: "relative" }}>
        <div data-reveal="draw-r" data-d="450" aria-hidden="true" className="hide-m" style={{ width: "62px", height: "2px", marginRight: "53px", background: "linear-gradient(90deg, rgba(31,95,230,0), #1F5FE6 50%, rgba(31,95,230,0))" }}></div>
        <div data-reveal="zoom" data-d="250" style={{ display: "flex", gap: "8px", padding: "6px", borderRadius: "16px", background: "#F5F7FB", border: "1px solid #E4E9F1" }}>
          {TABS.map((label) => (
            <button key={label} type="button" aria-pressed={tab === label} onClick={() => setTab(label)} style={{ display: "flex", alignItems: "center", gap: "12px", height: "44px", padding: "0 20px 0 7px", borderRadius: "11px", background: "linear-gradient(180deg, #FFFFFF, #EEF3FA)", border: "1px solid #E3E9F2", font: "inherit", fontSize: "14px", fontStyle: "italic", color: "#3A3D46", cursor: "pointer" }}>
              <span className={tab === label ? "sq" : "sql"} style={{ width: "30px", height: "30px", borderRadius: "8px" }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="7.5" r="3.6" fill="currentColor"></circle><path d="M5.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6z" fill="currentColor" strokeLinejoin="round"></path></svg></span>
              {label}
            </button>
          ))}
        </div>
        <div data-reveal="draw-l" data-d="450" aria-hidden="true" className="hide-m" style={{ width: "62px", height: "2px", marginLeft: "53px", background: "linear-gradient(90deg, rgba(31,95,230,0), #1F5FE6 50%, rgba(31,95,230,0))" }}></div>
      </div>

      <div style={{ position: "relative", maxWidth: "1290px", margin: "46px auto 0", height: "404px", textAlign: "left" }}>
        {/* back frame with two cards */}
        <div data-reveal="fade" data-d="300" className="frame hide-m" style={{ position: "absolute", left: "0", right: "0", top: "36px", height: "322px", display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "14px", background: "#F8FAFD", boxShadow: "none" }}>
          <div data-reveal="slide-l" data-d="550" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <div className="fin side-card" style={{ height: "246px", padding: "25px 24px", display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
                <span className="orb" style={{ width: "56px", height: "56px" }}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="3"></rect><path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10"></path></svg></span>
                <div style={{ fontSize: "32px", fontWeight: "650", letterSpacing: "-0.01em" }}>Agent Devs</div>
              </div>
              <p style={{ margin: "14px 0 0", color: "#8E93A0" }} className="side-p">Add the ChainPe MCP server to Claude Desktop. Your agent never spends past its mandate</p>
              <code className="cmd" style={{ marginTop: "auto" }}><span className="cmd-dot" aria-hidden="true"></span><span style={{ color: "#7FA7F5" }}>$</span> npm run mcp <span style={{ color: "#6B7488" }}>· stdio</span></code>
            </div>
            <div><span className="chip" style={{ cursor: "default" }}><span className="sql" style={{ width: "30px", height: "30px" }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><circle cx="12" cy="7.5" r="3.6" fill="currentColor"></circle><path d="M5.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6z" fill="currentColor" strokeLinejoin="round"></path></svg></span><b style={{ fontSize: "15px", fontWeight: "700" }} data-count="4" data-d="700">4</b><i style={{ fontSize: "10px", color: "#9AA0AC" }}>Tools In The MCP Server</i></span></div>
          </div>
          <div data-reveal="slide-r" data-d="550" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <div className="fin side-card side-card-r" style={{ height: "246px", padding: "25px 24px", display: "flex", flexDirection: "column", alignItems: "flex-end", textAlign: "right" }}>
              <div style={{ display: "flex", flexDirection: "row-reverse", alignItems: "center", gap: "16px" }}>
                <span className="orb" style={{ width: "56px", height: "56px" }}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="15" rx="3"></rect><path d="M7.5 10l3 2.5-3 2.5M13 15h3.5"></path></svg></span>
                <div style={{ fontSize: "32px", fontWeight: "650", letterSpacing: "-0.01em" }}>Sellers</div>
              </div>
              <p style={{ margin: "14px 0 0", color: "#8E93A0" }} className="side-p">Turn any API into a paid ERC-8004 agent. Get paid through HSP or the direct HSK rail</p>
              <code className="cmd" style={{ marginTop: "auto" }}><span className="cmd-dot" aria-hidden="true"></span><span style={{ color: "#7FA7F5" }}>$</span> chainpe start<span className="cmd-opt"> --settlement hsp</span></code>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button type="button" className="chip" aria-label="Network: HSK" style={{ width: "47px", padding: "0", justifyContent: "center" }}><span className="sql" style={{ width: "30px", height: "30px" }}><svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 22s-7-6.4-7-12A7 7 0 0 1 19 10c0 5.6-7 12-7 12z"></path><circle cx="12" cy="9.5" r="2.6" fill="#fff"></circle></svg></span></button>
              <a href={link.agents} className="chip" style={{ fontSize: "15px", color: "#16171B" }}><span className="sq" style={{ width: "30px", height: "30px" }}><svg width="17" height="17" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M8 12h7M12 8.5l3.5 3.5-3.5 3.5" stroke="#1F5FE6" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"></path></svg></span><span style={{ fontWeight: "600" }}>Seller Agents</span></a>
            </div>
          </div>
        </div>
        {/* front: freelancers */}
        <div data-reveal="zoom" data-d="300" className="frame" style={{ position: "absolute", left: "50%", top: "0", width: "min(567px, 100%)", transform: "translateX(-50%)", background: "#FBFCFE", borderColor: "#E6EAF1", boxShadow: "0 40px 70px -24px rgba(20,50,110,0.28)" }}>
          <div style={{ position: "relative", overflow: "hidden", height: "325px", boxSizing: "border-box", padding: "60px 38px 0", borderRadius: "13px", background: "linear-gradient(160deg, #AFD3F7 0%, #75AAF1 32%, #3C77E7 68%, #2A62DE 100%)" }}>
            <div className="beam-sm" aria-hidden="true" style={{ position: "absolute", right: "40px", top: "-120px", width: "90px", height: "460px", background: "linear-gradient(180deg, rgba(255,255,255,0.55), rgba(255,255,255,0))", transform: "rotate(-35deg)", filter: "blur(18px)" }}></div>
            <div className="beam-sm b2" aria-hidden="true" style={{ position: "absolute", right: "150px", top: "-140px", width: "50px", height: "400px", background: "linear-gradient(180deg, rgba(255,255,255,0.4), rgba(255,255,255,0))", transform: "rotate(-35deg)", filter: "blur(14px)" }}></div>
            <span style={{ position: "relative", width: "72px", height: "72px", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", color: "#1F5FE6", background: "radial-gradient(circle at 40% 30%, #FFFFFF, #E3ECF9)", boxShadow: "0 6px 16px rgba(20,60,160,0.25)" }}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="7.5" r="3.6" fill="currentColor"></circle><path d="M5.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6z" fill="currentColor" strokeLinejoin="round"></path></svg></span>
            <div style={{ position: "relative", marginTop: "25px", fontSize: "37px", fontWeight: "650", letterSpacing: "-0.01em", color: "#FFFFFF" }}>Principals</div>
            <p style={{ position: "relative", margin: "17px 0 0", fontSize: "16.5px", lineHeight: "24px", color: "rgba(255,255,255,0.94)" }}>Sign one mandate with a budget, caps and allowed sellers. The payer key cannot sign a payment you never reserved</p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "7px" }}>
            <span className="chip" style={{ cursor: "default" }}><span className="sql" style={{ width: "30px", height: "30px" }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><circle cx="12" cy="7.5" r="3.6" fill="currentColor"></circle><path d="M5.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6z" fill="currentColor" strokeLinejoin="round"></path></svg></span><b style={{ fontSize: "15px", fontWeight: "700" }} data-count={LIVE.counts.attacksRefused} data-d="600">{LIVE.counts.attacksRefused}</b><i style={{ fontSize: "10px", color: "#9AA0AC", paddingRight: "30px" }}>Attack Scenarios Refused</i></span>
            <button type="button" className="chip" aria-label="Network: HSK" style={{ width: "47px", padding: "0", justifyContent: "center", marginLeft: "auto" }}><span className="sql" style={{ width: "30px", height: "30px" }}><svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 22s-7-6.4-7-12A7 7 0 0 1 19 10c0 5.6-7 12-7 12z"></path><circle cx="12" cy="9.5" r="2.6" fill="#fff"></circle></svg></span></button>
            <a href={link.attacks} className="chip" style={{ fontSize: "15px", color: "#16171B", paddingRight: "30px" }}><span className="sq" style={{ width: "30px", height: "30px" }}><svg width="17" height="17" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M8 12h7M12 8.5l3.5 3.5-3.5 3.5" stroke="#1F5FE6" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round"></path></svg></span><span style={{ fontWeight: "600" }}>See Attacks</span></a>
          </div>
        </div>
      </div>
    </section>
  );
}
