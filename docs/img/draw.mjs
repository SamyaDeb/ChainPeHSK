// Hand-drawn (Excalidraw-style) black & white diagrams for the ChainPe README.
// rough.js for sketchy strokes + the Virgil font (Excalidraw's original hand-drawn font, OFL) embedded as base64,
// so the SVG renders identically on GitHub (no external fonts).
import rough from "roughjs";
import fs from "node:fs";

const FONT = fs.readFileSync(
  new URL("./node_modules/@excalidraw/excalidraw/dist/prod/fonts/Virgil/Virgil-Regular.woff2", import.meta.url),
).toString("base64");

function canvas(W, H, seed) {
  const gen = rough.generator();
  const out = [];
  let s = seed;
  const opt = (o = {}) => ({ roughness: 1.1, bowing: 0.8, stroke: "#111", strokeWidth: 1.6, seed: s++, ...o });
  const paths = (d) => {
    for (const p of gen.toPaths(d)) {
      out.push(`<path d="${p.d}" stroke="${p.stroke}" stroke-width="${p.strokeWidth}" fill="${p.fill || "none"}"${
        d.options.strokeLineDash ? ` stroke-dasharray="${d.options.strokeLineDash.join(" ")}"` : ""}/>`);
    }
  };
  const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const api = {
    text(x, y, str, { size = 20, anchor = "middle", weight = "normal", italic = false, halo = false } = {}) {
      out.push(`<text x="${x}" y="${y}" font-family="Virgil" font-size="${size}" text-anchor="${anchor}" fill="#111"${halo ? ' stroke="#fff" stroke-width="7" paint-order="stroke" stroke-linejoin="round"' : ""}${
        italic ? ' font-style="italic"' : ""}${weight !== "normal" ? ` font-weight="${weight}"` : ""}>${esc(str)}</text>`);
    },
    box(x, y, w, h, title, lines = [], o = {}) {
      paths(gen.rectangle(x, y, w, h, opt({ fill: o.fill || "#fff", fillStyle: o.hatch ? "hachure" : "solid",
        hachureGap: 9, hachureAngle: -41, strokeWidth: o.bold ? 2.6 : 1.6, strokeLineDash: o.dashed ? [9, 7] : undefined })));
      const cx = x + w / 2;
      const total = (title ? 1 : 0) + lines.length;
      let ty = y + h / 2 - (total - 1) * 12 + 7;
      if (o.top) ty = y + 34;
      if (title) { api.text(cx, ty, title, { size: o.titleSize || 24 }); ty += o.titleGap || 30; }
      for (const l of lines) { api.text(cx, ty, l, { size: o.size || 17 }); ty += o.lineGap || 23; }
    },
    ellipse(cx, cy, w, h, o = {}) { paths(gen.ellipse(cx, cy, w, h, opt({ fill: o.fill || "#fff", fillStyle: "solid", ...o }))); },
    arrow(x1, y1, x2, y2, o = {}) {
      paths(gen.line(x1, y1, x2, y2, opt({ strokeLineDash: o.dashed ? [8, 7] : undefined, strokeWidth: o.w || 1.7 })));
      const heads = o.both ? [[x1, y1, x2, y2], [x2, y2, x1, y1]] : [[x1, y1, x2, y2]];
      for (const [ax, ay, bx, by] of heads) {
        const a = Math.atan2(by - ay, bx - ax), L = 15;
        for (const d of [0.45, -0.45]) paths(gen.line(bx, by, bx - L * Math.cos(a + d), by - L * Math.sin(a + d), opt({ strokeWidth: o.w || 1.7 })));
      }
    },
    poly(points, o = {}) {
      for (let i = 0; i < points.length - 2; i++) paths(gen.line(...points[i], ...points[i + 1], opt({ strokeLineDash: o.dashed ? [8, 7] : undefined })));
      const n = points.length;
      api.arrow(...points[n - 2], ...points[n - 1], o);
    },
    badge(cx, cy, n) { api.ellipse(cx, cy, 34, 34, { strokeWidth: 1.8 }); api.text(cx, cy + 7, String(n), { size: 20 }); },
    svg() {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<defs><style>@font-face{font-family:"Virgil";src:url(data:font/woff2;base64,${FONT}) format("woff2");}</style></defs>
<rect width="${W}" height="${H}" fill="#ffffff"/>
${out.join("\n")}
</svg>`;
    },
  };
  return api;
}

// ---------- 1. Architecture ----------
{
  const c = canvas(1480, 1010, 7);
  c.text(740, 46, "ChainPe on HSP — how one agent payment works", { size: 32 });
  c.text(740, 78, "HSP moves the money.  ChainPe proves it.", { size: 20 });

  // HashKey Chain mainnet band
  c.box(380, 112, 1070, 205, "", [], { dashed: true });
  c.text(404, 146, "HashKey Chain mainnet (177)", { size: 22, anchor: "start" });
  c.text(1426, 146, "4 contracts · source-verified", { size: 17, anchor: "end" });
  c.box(404, 170, 240, 120, "MandateRegistry", ["budgets · holds"], { titleSize: 23, size: 19 });
  c.box(666, 170, 240, 120, "ReceiptRegistry", ["receipts · disputes"], { titleSize: 23, size: 19 });
  c.box(928, 170, 240, 120, "Agent identity", ["who gets paid"], { titleSize: 23, size: 19 });
  c.box(1190, 170, 238, 120, "Reputation", ["paid reviews only"], { titleSize: 23, size: 19 });

  // Left column
  c.box(40, 150, 270, 110, "Owner", ["signs a budget once"], { bold: true, size: 19, titleSize: 27 });
  c.box(40, 440, 270, 150, "Buyer agent", ["Claude Desktop (MCP)", "A2A · SDK · /try"], { bold: true, size: 19, titleSize: 27 });

  // Middle
  c.box(420, 440, 300, 150, "Guardian", ["checks the request", "holds key half A"], { bold: true, size: 19, titleSize: 27 });
  c.box(420, 720, 300, 150, "Co-signer", ["holds key half B", "signs ONLY if the", "reservation is on-chain"], { bold: true, size: 19, titleSize: 27 });

  // Right
  c.box(830, 440, 280, 150, "HSP", ["8 MCP tools", "payment-safe · attribution"], { bold: true, size: 19, titleSize: 27 });
  c.box(1190, 440, 250, 150, "Seller agent", ["any API, via", "`chainpe start`"], { bold: true, size: 19, titleSize: 27 });
  c.box(830, 720, 280, 110, "Payment network", ["USDC settles", "(Base / Eth Sepolia via HSP QA)"], { size: 15 });
  c.box(1150, 720, 290, 150, "/proof", ["anyone re-checks every", "payment in the browser,", "from public nodes"], { bold: true, size: 19, titleSize: 27 });

  // 1 owner -> mandate
  c.poly([[310, 190], [360, 190], [404, 230]]);
  c.badge(344, 162, 1);
  // 2 agent -> guardian
  c.arrow(310, 515, 420, 515); c.badge(342, 485, 2); c.text(342, 552, "hire", { size: 18, halo: true });
  // 3 guardian -> mandate (reserve)
  c.arrow(500, 440, 500, 290); c.badge(468, 372, 3); c.text(554, 380, "reserve", { size: 18, halo: true });
  // 4 guardian <-> cosigner
  c.arrow(570, 590, 570, 720, { both: true }); c.badge(538, 655, 4); c.text(636, 660, "sign?", { size: 18, halo: true });
  // cosigner reads reservation (dashed, around left)
  c.poly([[420, 800], [385, 800], [385, 330], [440, 292]], { dashed: true });
  c.text(300, 700, "reads the", { size: 18, halo: true }); c.text(300, 722, "reservation", { size: 18, halo: true }); c.text(300, 744, "itself", { size: 18, halo: true });
  // 5 guardian -> HSP
  c.arrow(720, 515, 830, 515); c.badge(775, 485, 5); c.text(775, 552, "pay", { size: 18, halo: true });
  // HSP -> payment network
  c.arrow(970, 590, 970, 720); c.text(1010, 662, "settles", { size: 18, halo: true });
  // seller paid
  c.poly([[1110, 745], [1130, 745], [1130, 650], [1215, 593]], { dashed: true }); c.text(1122, 690, "paid", { size: 18, halo: true, anchor: "end" });
  // 6 seller -> guardian (signed delivery) — over the top of HSP
  c.poly([[1190, 470], [1150, 400], [750, 400], [720, 455]]);
  c.badge(950, 372, 6); c.text(1010, 378, "signed delivery", { size: 18, halo: true, anchor: "start" });
  // 7 anchor receipt
  c.arrow(660, 440, 760, 290); c.badge(735, 362, 7); c.text(758, 352, "anchor", { size: 18, anchor: "start", halo: true });
  // seller identity (dashed)
  c.arrow(1300, 440, 1300, 290, { dashed: true }); c.text(1322, 372, "registered", { size: 18, halo: true, anchor: "start" });
  // 8 /proof reads chains
  c.poly([[1440, 795], [1462, 795], [1462, 330], [1446, 300]], { dashed: true });
  c.badge(1178, 745, 8);

  c.text(40, 965, "Solid arrows: the payment, in order.   Dashed: reads, registrations and payout.", { size: 20, anchor: "start" });
  
  fs.writeFileSync("architecture.svg", c.svg());
}

// ---------- 2. No reservation, no signature ----------
{
  const c = canvas(1240, 560, 41);
  c.text(620, 46, "No reservation, no signature", { size: 32 });
  c.text(620, 78, "The payer key is split in two. Neither half can pay alone.", { size: 20 });

  c.box(40, 200, 250, 140, "Agent / Guardian", ["\"pay 0.50 to X\"", "holds key half A"], { bold: true, titleSize: 22 });
  c.box(470, 190, 300, 160, "Co-signer", ["holds key half B", "reads HashKey Chain:", "is this reservation there?"], { bold: true });
  c.box(470, 420, 300, 90, "MandateRegistry", ["HSK mainnet"], { dashed: true, titleSize: 21 });
  c.arrow(290, 270, 470, 270); c.text(380, 255, "sign this", { size: 17 });
  c.arrow(620, 420, 620, 350, { dashed: true }); c.text(640, 392, "own RPC", { size: 15, anchor: "start" });

  c.box(940, 120, 260, 140, "YES", ["matching payee, amount,", "nonce, expiry →", "half B joins → it pays"], { titleSize: 26 });
  c.box(940, 320, 260, 170, "NO", ["refused, logged publicly", "", "the signature", "never exists"], { bold: true, hatch: true, titleSize: 30 });
  c.arrow(770, 240, 940, 190); c.arrow(770, 300, 940, 400, { w: 2.6 });
  c.text(165, 380, "a hijacked agent, a prompt", { size: 18 });
  c.text(165, 406, "injection, a stolen Guardian:", { size: 18 });
  c.text(165, 432, "all end on NO", { size: 18 });
  c.text(1070, 525, "12 refusals, public on HSK testnet", { size: 17 });
  fs.writeFileSync("no-reservation-no-signature.svg", c.svg());
}
// ---------- 3. Payment sequence ----------
{
  const lanes = { buyer: 130, seller: 345, guardian: 580, cosigner: 815, hsk: 1050, hsp: 1290 };
  const names = { buyer: ["Buyer agent", "Claude · A2A · SDK"], seller: ["Seller agent", "chainpe start"],
    guardian: ["Guardian", "key half A"], cosigner: ["Co-signer", "key half B"], hsk: ["HashKey Chain", "mainnet 177"],
    hsp: ["HSP", "MCP server"] };
  const W = 1420, top = 110, H = 1150;
  const c = canvas(W, H, 91);
  c.text(W / 2, 46, "One payment, step by step", { size: 32 });
  c.text(W / 2, 78, "Real HSP tool names and contract calls. The co-signer can stop it at step 8.", { size: 19 });
  for (const [k, x] of Object.entries(lanes)) {
    c.box(x - 100, top, 200, 70, names[k][0], [names[k][1]], { bold: true, titleSize: 21, size: 15, titleGap: 24 });
    c.arrow(x, top + 70, x, H - 40, { dashed: true, w: 1 });
  }
  let y = top + 115;
  const phase = (label) => {
    c.text(22, y + 6, label, { size: 19, anchor: "start", halo: true });
    y += 34;
  };
  let n = 0;
  const step = (a, b, label, o = {}) => {
    n++;
    const x1 = lanes[a], x2 = lanes[b];
    const dir = x2 > x1 ? 1 : -1;
    c.arrow(x1 + 6 * dir, y, x2 - 6 * dir, y, { dashed: o.dashed, w: o.w });
    const mid = (x1 + x2) / 2;
    c.text(mid, y - 10, `${n}. ${label}`, { size: 17, halo: true });
    y += o.gap || 46;
  };
  phase("QUOTE");
  step("buyer", "seller", "request a service");
  step("seller", "hsp", "create_order");
  step("seller", "buyer", "402 + signed checkout");
  phase("AUTHORIZE");
  step("buyer", "guardian", "pay this (agent-signed, within the budget)");
  step("guardian", "hsp", "get_order · prepare_payment");
  step("guardian", "hsk", "reserve() — budget, payee, amount checked on-chain");
  step("guardian", "cosigner", "sign this transfer?");
  step("cosigner", "hsk", "reservationOf() — read it myself", { dashed: true, gap: 40 });
  // reject branch
  c.box(lanes.cosigner - 150, y - 4, 300, 74, "no reservation?", ["REFUSED · logged publicly · stop"], { hatch: true, titleSize: 19, size: 15, titleGap: 24 });
  y += 100;
  step("cosigner", "guardian", "half B joins → one signature");
  phase("PAY");
  step("guardian", "hsp", "finalize_payment · submit_payment");
  step("guardian", "hsp", "query_payment → payment-safe, attribution verified");
  step("guardian", "hsk", "settle()");
  phase("PROVE");
  step("seller", "guardian", "deliver + sign the delivery hash");
  step("guardian", "hsk", "anchor() — the receipt");
  step("buyer", "hsk", "review — counts only because it's backed by this payment", { gap: 30 });
  fs.writeFileSync("payment-sequence.svg", c.svg());
}
console.log("ok");
