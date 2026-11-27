const LOGOS = [
  { name: "HSP", w: "200px" },
  { name: "HSK Chain", w: "197px" },
  { name: "ERC-8004", w: "186px" },
  { name: "MCP", w: "186px" },
  { name: "A2A v0.3", w: "240px" },
  { name: "EIP-712", w: "224px" },
  { name: "USDC", w: "200px" },
];

// The rail scrolls left → right forever: the track holds two identical copies and slides by one copy's width (-50% → 0).
function Copy({ hidden }: { hidden?: boolean }) {
  return (
    <div aria-hidden={hidden || undefined} style={{ flex: "none", display: "flex", gap: "37px", paddingRight: "37px" }}>
      {LOGOS.map((lg) => (
        <div key={lg.name} className="pill" style={{ flex: "none", display: "flex", alignItems: "center", justifyContent: "center", height: "85px", minWidth: lg.w, padding: "0 32px", boxSizing: "border-box", borderRadius: "43px", background: "linear-gradient(180deg, #FFFFFF 0%, #E6EFFB 100%)", fontSize: "28px", fontWeight: "700", letterSpacing: "-0.02em", color: "#16171B" }}>{lg.name}</div>
      ))}
    </div>
  );
}

export default function Trusted() {
  return (
    <section style={{ paddingTop: "88px", textAlign: "center" }}>
      <h2 data-reveal="up" className="h2" style={{ lineHeight: "1.2" }}>Built On <span className="gtext">Open</span> Agent Standards</h2>
      <div data-reveal="fade" data-d="150" className="rail" style={{ marginTop: "42px", overflow: "hidden", padding: "8px 0 26px" }}>
        <div className="rail-track">
          <Copy />
          <Copy hidden />
        </div>
      </div>
    </section>
  );
}
