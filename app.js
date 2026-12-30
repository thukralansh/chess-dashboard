"use strict";
const $ = s => document.querySelector(s), NS = "http://www.w3.org/2000/svg";
/* ?player=name shows someone you looked up; without it, the page is yours */
const WHO = new URLSearchParams(location.search).get("player"), forWho = WHO ? "player=" + encodeURIComponent(WHO) : "";
/* the page is written to "you"; for a guest the same sentences become "they" (names after "vs" are left alone) */
const THEY = {you: "they", your: "their", "you're": "they're", "you've": "they've"};
const THIRD = WHO || window.LIVE;   /* someone else is reading: "they", not "you" */
const voice = s => !THIRD || typeof s !== "string" ? s : s.replace(/\b(costs|gave) you\b/g, "$1 them").replace(/(?<![\w-]|vs )(you're|you've|your|you)(?![\w-])/gi, w => { const t = THEY[w.toLowerCase()]; return w[0] === "Y" ? t[0].toUpperCase() + t.slice(1) : t; });
function h(tag, attrs, ...kids) {
  const svg = ["svg","g","path","rect","line","circle","text","polygon","use"].includes(tag);
  const e = svg ? document.createElementNS(NS, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "style") e.style.cssText = v;
    else e.setAttribute(k, v === true ? "" : k === "aria-label" ? voice(v) : v);
  }
  for (const c of kids.flat(9)) if (c != null && c !== false) e.append(voice(c));
  return e;
}
const sum = (a, f = x => x) => a.reduce((s, x) => s + f(x), 0);
const mean = (a, f = x => x) => a.length ? sum(a, f) / a.length : null;
const f1 = x => x == null ? "–" : x.toFixed(1), pct = x => x == null ? "–" : Math.round(x) + "%";
const day = t => new Date(t * 1000).toLocaleDateString(undefined, {day: "numeric", month: "short"});
/* a date as 2026-12-27, in this computer's time zone */
const dateKey = t => { const d = new Date(t * 1000); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, "0")).join("-"); };
const oneDay = () => S.days === 1, inPeriod = g => oneDay() ? dateKey(g.end_time) === S.day : g.end_time >= Date.now() / 1000 - S.days * 86400;
const clock = s => s == null ? "–" : Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
const timeOf = t => new Date(t * 1000).toLocaleTimeString(undefined, {hour: "numeric", minute: "2-digit"});
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const score = gs => gs.length ? 100 * sum(gs, g => g.outcome === "win" ? 1 : g.outcome === "draw" ? .5 : 0) / gs.length : null;
const count = (gs, o) => gs.filter(g => g.outcome === o).length;

const CAUSE = {
  hung_piece: ["Hung a piece", "Before every move, check what your opponent can capture for free."],
  allowed_tactic: ["Allowed a tactic", "Look at every check and capture your opponent has after your move."],
  allowed_fork: ["Walked into a fork", "Check where enemy knights, pawns and queens could hit two pieces at once."],
  allowed_mate: ["Allowed checkmate", "When pieces gather near your king, look for enemy checks before making your own plan."],
  missed_capture: ["Missed winning a piece", "Scan for loose enemy pieces before choosing a move."],
  missed_fork: ["Missed a fork", "Look for a move that attacks two pieces at once."],
  missed_tactic: ["Missed a winning line", "Go through your own checks and captures first, two moves deep."],
  missed_mate: ["Missed checkmate", "When the enemy king is exposed, check every check. Mate-in-2 puzzles help."],
  lost_pawn: ["Lost a pawn", "Count attackers and defenders on your pawns before moving away."],
  missed_pawn: ["Missed winning a pawn", "Look for undefended pawns, especially in quiet positions."],
  positional: ["Weak move, no material lost", "These are plans, king safety and piece activity. Review them in the explorer."],
};
const HOW = {checkmated: "Checkmate", resigned: "Resignation", timeout: "Time", abandoned: "Abandoned"};
let D, S = {days: 184, day: null, color: "all", cause: null, kind: "all", sort: "big"}, G, A, M, B, fits = [];

/* ---------- tooltip and charts ---------- */
const tip = $("#tip");
function show(e, title, rows) {
  tip.replaceChildren(h("div", {class: "sub"}, title), ...rows.map(([v, l, c]) => h("div", {},
    c && h("span", {style: `display:inline-block;width:12px;height:2px;vertical-align:middle;margin-right:6px;background:${c}`}), h("b", {}, v), " " + l)));
  tip.style.display = "block";
  const r = e.type === "focus" ? e.target.getBoundingClientRect() : {left: e.clientX, bottom: e.clientY};
  tip.style.left = Math.min(r.left + 14, innerWidth - tip.offsetWidth - 8) + "px";
  tip.style.top = Math.min(r.bottom + 14, innerHeight - tip.offsetHeight - 8) + "px";
}
const hide = () => tip.style.display = "none";
const hover = (title, rows) => ({onpointermove: e => show(e, title, rows), onpointerleave: hide, onfocus: e => show(e, title, rows), onblur: hide});
/* draw at the real pixel width, so chart text never scales */
function fit(draw) { const box = h("div", {}); fits.push([box, draw]); return box; }
function runFits() { fits = fits.filter(([b]) => b.isConnected); for (const [b, d] of fits) if (b.clientWidth) b.replaceChildren(d(b.clientWidth)); }
addEventListener("resize", runFits);

const table = (head, rows) => h("table", {}, h("thead", {}, h("tr", {}, head.map(x => h("th", {}, x)))), h("tbody", {}, rows.map(r => h("tr", {}, r.map(c => h("td", {}, c))))));
const numbers = (head, rows) => h("details", {}, h("summary", {}, "Show numbers"), h("div", {class: "scroll"}, table(head, rows)));
const legend = items => h("div", {class: "legend"}, items.map(([n, c]) => h("span", {}, h("span", {class: "key", style: `background:${c}`}), n)));
const card = (title, sub, ...kids) => h("div", {class: "card"}, h("h3", {}, title), sub && h("p", {class: "sub"}, sub), h("div", {class: "body"}, ...kids));
const none = t => h("p", {class: "sub"}, t || "Not enough games in this selection.");
const cap = s => s[0].toUpperCase() + s.slice(1);

function ticks(lo, hi, n = 4) {
  const raw = (hi - lo) / n || 1, p = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 5, 10].map(k => k * p).find(s => s >= raw), out = [];
  for (let v = Math.floor(lo / st) * st; v < hi + st * .999; v += st) out.push(+v.toFixed(6));
  return out;
}
function lineChart(series, {fmt = f1, H = 220, zero = false, label = day, area = false, range, mark} = {}) {
  const all = series.flatMap(s => s.pts);
  if (new Set(all.map(p => p.x)).size < 2) return none();
  return fit(W => {
    const L = 40, R = 48, T = 10, B = 26, ys = all.map(p => p.y), tk = range || ticks(zero ? 0 : Math.min(...ys), Math.max(...ys));
    const xs = [...new Set(all.map(p => p.x))].sort((a, b) => a - b), x0 = xs[0], x1 = xs.at(-1), y0 = tk[0], y1 = tk.at(-1);
    const X = x => L + (x - x0) / (x1 - x0) * (W - L - R), Y = y => T + (y1 - y) / (y1 - y0) * (H - T - B);
    const cross = h("line", {y1: T, y2: H - B, stroke: "var(--axis)", visibility: "hidden"});
    const at = i => [label(xs[i]), series.flatMap(s => { const p = s.pts.find(p => p.x === xs[i]); return p ? [[fmt(p.y), s.name + (p.n ? ` (${plural(p.n, "game")})` : ""), s.color]] : []; })];
    let k = xs.length - 1;
    const go = (e, i) => { k = i; cross.setAttribute("x1", X(xs[i])); cross.setAttribute("x2", X(xs[i])); cross.setAttribute("visibility", "visible"); show(e, ...at(i)); };
    const off = () => { hide(); cross.setAttribute("visibility", "hidden"); };
    const near = e => { const px = e.clientX - svg.getBoundingClientRect().left; return xs.reduce((b, x, i) => Math.abs(X(x) - px) < Math.abs(X(xs[b]) - px) ? i : b, 0); };
    const svg = h("svg", {class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", tabindex: mark ? null : 0, "aria-label": series.map(s => s.name).join(", ") + " over time. Arrow keys read values.",
      style: mark ? "cursor:pointer" : null, onclick: mark && (e => mark.pick(near(e))), onpointermove: e => go(e, near(e)), onpointerleave: off, onblur: off,
      onkeydown: mark ? null : e => { const d = {ArrowLeft: -1, ArrowRight: 1}[e.key]; if (d) { e.preventDefault(); const r = svg.getBoundingClientRect(), i = Math.max(0, Math.min(xs.length - 1, k + d)); go({clientX: r.left + X(xs[i]), clientY: r.top + 40}, i); } }},
      h("rect", {x: 0, y: 0, width: W, height: H, fill: "transparent"}),
      tk.map(v => [h("line", {x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: "var(--grid)"}), h("text", {x: L - 10, y: Y(v) + 4, "text-anchor": "end"}, String(v))]),
      [0, .5, 1].map((q, j) => { const x = x0 + (x1 - x0) * q; return h("text", {x: X(x), y: H - 4, "text-anchor": ["start", "middle", "end"][j]}, label(x)); }), cross,
      series.map(s => { const p = s.pts, z = p.at(-1), d = "M" + p.map(q => X(q.x).toFixed(1) + "," + Y(q.y).toFixed(1)).join("L"); return [area && h("path", {d: `${d}L${X(z.x)},${Y(y0)}L${X(p[0].x)},${Y(y0)}Z`, fill: s.color, opacity: .1}),
        h("path", {d, fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round"}),
        !mark && h("circle", {cx: X(z.x), cy: Y(z.y), r: 4.5, fill: s.color, stroke: "var(--card)", "stroke-width": 2}), series.length === 1 && !mark && h("text", {class: "val", x: X(z.x) + 10, y: Y(z.y) + 4}, fmt(z.y))]; }),
      mark && h("circle", {cx: X(xs[mark.i]), cy: Y(series[0].pts[mark.i].y), r: 5, fill: series[0].color, stroke: "var(--card)", "stroke-width": 2}));
    return svg;
  });
}
/* rows: [{label,value,tip,onclick,on}] */
function bars(rows, {fmt = f1, max, lab = 150} = {}) {
  if (!rows.length) return none();
  const top = max || Math.max(...rows.map(r => r.value), 1e-9);
  return h("div", {style: `--lab:${lab}px`}, rows.map(r => h(r.onclick ? "button" : "div", {class: "hb", onclick: r.onclick, "aria-pressed": r.onclick ? String(!!r.on) : null, ...(r.tip ? hover(r.label, r.tip) : {})},
    h("span", {}, r.label), h("span", {}, h("i", {style: `width:${100 * r.value / top}%`})), h("span", {class: "n"}, fmt(r.value)))));
}
const WDL = [["win", "Won", "var(--s1)"], ["draw", "Drew", "var(--mid)"], ["loss", "Lost", "var(--neg)"]];
const wdl = gs => h("div", {class: "wdl", role: "img", "aria-label": WDL.map(([o, n]) => `${n} ${count(gs, o)}`).join(", ")},
  WDL.filter(([o]) => count(gs, o)).map(([o, n, c]) => h("i", {...hover(n, [[count(gs, o), `of ${plural(gs.length, "game")}`]]), style: `flex:${count(gs, o)};background:${c}`})));

/* ---------- boards ---------- */
const disc = c => h("span", {class: "disc " + c, "aria-hidden": "true"});
const side = c => h("span", {class: "side"}, disc(c), `You're ${cap(c)}`);
function board(fen, flip, {arrows = [], last, coords} = {}) {
  const at = u => { const f = u.charCodeAt(0) - 97, r = +u[1] - 1; return flip ? [7 - f, r] : [f, 7 - r]; }, out = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) out.push(h("rect", {x: x * 45, y: y * 45, width: 45.2, height: 45.2, fill: (x + y) % 2 ? "var(--sq2)" : "var(--sq1)"}));
  if (last) for (const u of [last.slice(0, 2), last.slice(2, 4)]) { const [x, y] = at(u); out.push(h("rect", {x: x * 45, y: y * 45, width: 45, height: 45, fill: "var(--hl)"})); }
  if (coords) for (let i = 0; i < 8; i++) out.push(h("text", {x: 3, y: i * 45 + 11, "font-size": 9.5, "font-weight": 600, fill: "#33414f"}, String(flip ? i + 1 : 8 - i)), h("text", {x: i * 45 + 37, y: 357, "font-size": 9.5, "font-weight": 600, fill: "#33414f"}, "abcdefgh"[flip ? 7 - i : i]));
  fen.split(" ")[0].split("/").forEach((row, r) => { let f = 0; for (const c of row) { if (+c) { f += +c; continue; } const [x, y] = at("abcdefgh"[f] + (8 - r)); out.push(h("use", {href: `#${c < "a" ? "w" : "b"}${c.toLowerCase()}`, x: x * 45, y: y * 45, width: 45, height: 45})); f++; } });
  for (const [u, c] of arrows) if (u) { const [a, b] = at(u), [p, q] = at(u.slice(2)), x1 = a * 45 + 22.5, y1 = b * 45 + 22.5, x2 = p * 45 + 22.5, y2 = q * 45 + 22.5, d = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / d, uy = (y2 - y1) / d, bx = x2 - ux * 15, by = y2 - uy * 15;
    out.push(h("line", {x1: x1 + ux * 10, y1: y1 + uy * 10, x2: bx, y2: by, stroke: c, "stroke-width": 7, opacity: .88}), h("polygon", {points: `${x2},${y2} ${bx - uy * 10},${by + ux * 10} ${bx + uy * 10},${by - ux * 10}`, fill: c, opacity: .88})); }
  return h("svg", {class: "board", viewBox: "0 0 360 360", role: "img", "aria-label": `Board seen from ${flip ? "Black" : "White"}'s side`}, out);
}
const arrowsOf = m => [[m.playedUci, "var(--neg)"], [m.best, "var(--s1)"]];

/* win, draw and loss percentages, rounded so they always add up to 100 */
function shares(gs) {
  const raw = WDL.map(([o]) => 100 * count(gs, o) / gs.length), out = raw.map(Math.floor);
  raw.map((x, i) => [x - out[i], i]).sort((a, b) => b[0] - a[0]).slice(0, 100 - sum(out)).forEach(([, i]) => out[i]++);
  return out;
}

/* ---------- statistics ---------- */
function weekly(gs, f) {
  const by = new Map();
  for (const g of gs) { const d = new Date(g.end_time * 1000); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); const k = d / 1000; by.set(k, [...(by.get(k) || []), g]); }
  return [...by].sort((a, b) => a[0] - b[0]).filter(([, g]) => g.length >= 5).map(([x, g]) => ({x, y: f(g), n: g.length})).filter(p => p.y != null);
}
const perGame = test => gs => { const ids = new Set(gs.map(g => g.id)); return M.filter(m => test(m) && ids.has(m.g)).length / gs.length; };
function causeStats() {
  const c = Math.floor(A.length / 2), a = A.slice(0, c), b = A.slice(c), ia = new Set(a.map(g => g.id));
  return Object.keys(CAUSE).map(k => {
    const ms = M.filter(m => m.cause === k), nEarly = ms.filter(m => ia.has(m.g)).length, nLate = ms.length - nEarly;
    return {k, name: CAUSE[k][0], tip: CAUSE[k][1], n: ms.length, ms, cost: sum(ms, m => m.loss), nEarly, nLate, early: nEarly / (a.length || 1), late: nLate / (b.length || 1), games: new Set(ms.map(m => m.g)).size};
  }).filter(c => c.n);
}
/* only call it a change when it is bigger than the usual game-to-game noise */
const changed = c => c.n >= 20 && Math.abs(c.late - c.early) >= 1.64 * Math.sqrt(c.n) / (A.length / 2);
const trend = c => { if (oneDay()) return null; const d = c.late - c.early; return !changed(c) ? h("span", {class: "sub"}, "No clear change") : h("span", {class: d < 0 ? "up" : "down", style: "font-size:14px"}, `${d < 0 ? "▼" : "▲"} ${c.early ? Math.round(Math.abs(100 * d / c.early)) + "%" : ""} ${d < 0 ? "fewer" : "more"} lately`); };
function phaseStats() {
  return ["opening", "middlegame", "endgame"].map(p => { const x = A.map(g => g.phases[p]).filter(Boolean), n = sum(x, v => v[0]);
    return {p, n, games: x.length, acc: n ? sum(x, v => v[1]) / n : null, bad: n ? 100 * sum(x, v => v[2]) / n : null}; });
}
function openingStats() {
  const by = {};
  for (const g of G) (by[g.color + "|" + g.family] ||= []).push(g);
  return Object.entries(by).map(([k, gs]) => {
    const [color, name] = k.split("|"), e = gs.filter(g => g.exit != null && g.analyzed), seen = {};
    for (const g of gs) if (g.early) seen[g.early] = (seen[g.early] || 0) + 1;
    return {color, name, gs, n: gs.length, score: score(gs), exit: e.length >= (oneDay() ? 1 : 5) ? mean(e, g => g.exit) : null, fen: Object.entries(seen).sort((a, b) => b[1] - a[1])[0]?.[0]};
  }).sort((a, b) => b.n - a.n);
}
const head = t => h("h2", {}, t), sec = (t, s) => h("div", {class: "sec"}, h("h3", {}, t), s && h("span", {class: "sub"}, s));

/* ---------- views ---------- */
function overview() {
  /* one rating for both colours, so these ignore the colour filter */
  const R = D.games.filter(inPeriod), last = R.at(-1), from = oneDay() && D.games[D.games.indexOf(R[0]) - 1] || R[0], diff = last.my_rating - from.my_rating, won = A.filter(g => g.best >= 85), conv = won.filter(g => g.outcome === "win"), low = A.filter(g => g.worst <= 15), saved = low.filter(g => g.outcome !== "loss");
  const cs = causeStats(), fixes = cs.filter(c => c.k !== "positional").sort((a, b) => b.cost - a.cost).slice(0, 3), good = [], bl = M.filter(m => m.grade === "blunder").length;
  const ph = phaseStats().filter(p => p.n > 100).sort((a, b) => b.acc - a.acc), op = openingStats().filter(o => o.n >= 12).sort((a, b) => b.score - a.score)[0];
  const imp = cs.filter(c => c.k !== "positional" && c.late < c.early && changed(c)).sort((a, b) => (b.early - b.late) - (a.early - a.late))[0];
  const nb = B.filter(b => b.kind === "brilliant").length, nt = B.length - nb;
  if (op && op.score > 50) good.push([`${op.name} as ${cap(op.color)}`, `You score ${pct(op.score)} over ${op.n} games, your best regular opening.`]);
  if (imp) good.push([`${imp.name}: happening less`, `Down from ${imp.early.toFixed(2)} to ${imp.late.toFixed(2)} a game between the first and second half of ${WHO ? "these games" : "this period"}.`]);
  if (low.length >= 10) good.push(["Fighting back", `You saved ${saved.length} of ${low.length} games where Stockfish gave you 15% or less.`]);
  if (B.length) good.push(["Special moves", `You found ${plural(nb, "brilliant move")} and ${plural(nt, "tricky move")}. See them in Brilliant and tricky.`]);
  if (ph.length > 1) good.push([`Your ${ph[0].p}`, `Your most accurate phase: ${f1(ph[0].acc)}, against ${f1(ph.at(-1).acc)} in the ${ph.at(-1).p}.`]);
  const fact = (l, v, s) => h("div", {}, h("p", {class: "sub"}, l), h("div", {class: "v"}, v), h("p", {class: "sub"}, s));
  const used = new Set(), example = c => { const p = [...c.ms].reverse(), m = p.find(m => m.loss >= 30 && !used.has(m.g)) || p[0]; used.add(m.g); return m; };
  return [
    h("div", {class: "hero"}, h("div", {}, h("p", {class: "sub"}, "10-minute rapid"), h("div", {class: "big"}, String(last.my_rating)), h("p", {class: diff >= 0 ? "up" : "down", style: "margin-top:8px"}, `${diff >= 0 ? "▲" : "▼"} ${Math.abs(diff)} ${WHO ? "over these games" : oneDay() ? "on this day" : "in this period"}`),
      h("p", {class: "sub", style: "margin:2px 0 24px"}, D.peak && ["Peak rating ", h("b", {style: "color:var(--ink);font-weight:600"}, String(D.peak.rating)), `, ${day(D.peak.t)}${new Date(D.peak.t * 1000).getFullYear() === new Date().getFullYear() ? "" : " " + new Date(D.peak.t * 1000).getFullYear()}`]),
      wdl(G), h("div", {class: "res"}, WDL.map(([o, n, c], i) => h("div", {}, h("b", {}, shares(G)[i] + "%"), h("span", {class: "sub"}, h("span", {class: "key", style: `background:${c};margin-right:6px`}), `${n} ${count(G, o)}`))))),
      h("div", {}, lineChart([{name: "rating", color: "var(--s1)", pts: R.map(g => ({x: g.end_time, y: g.my_rating}))}], {fmt: v => String(Math.round(v)), H: 250, area: true, ...(oneDay() && {label: timeOf})}))),
    h("div", {class: "facts"}, fact("Accuracy", f1(mean(A, g => g.acc)), "average, from Stockfish"),
      fact("Blunders a game", A.length ? (bl / A.length).toFixed(1) : "–", "each costs 20+ points of winning chance"), fact("Winning positions won", won.length ? pct(100 * conv.length / won.length) : "–", won.length ? `${won.length - conv.length} of ${won.length} slipped away` : "none in this selection")),
    h("div", {class: "sec"}, h("h3", {}, "Fix these first"), h("span", {class: "sub"}, "What costs you the most. Click one to see your own examples.")),
    fixes.length ? h("div", {class: "g g3"}, fixes.map(c => { const m = example(c); return h("button", {class: "card fix", onclick: () => openCause(c.k)}, h("div", {}, board(m.fen, m.color === "black", {arrows: arrowsOf(m)}), h("p", {class: "sub", style: "margin-top:8px"}, side(m.color))),
      h("div", {}, h("h3", {}, c.name), h("p", {class: "sub"}, `${plural(c.n, "time")}, in ${pct(100 * c.games / A.length)} of games`), trend(c), h("p", {style: "margin-top:10px;font-size:14px"}, c.tip))); })) : none(),
    h("div", {class: "sec"}, h("h3", {}, "What's going well")), good.length ? h("div", {class: "g", style: `grid-template-columns:repeat(${good.length},1fr)`}, good.map(([a, b]) => h("div", {class: "good"}, h("b", {}, a), h("p", {class: "sub"}, b)))) : none(),
    h("div", {class: "sec"}, h("h3", {}, "Recent games"), h("span", {class: "sub"}, "Up is a win, down is a loss, newest on the right. Click to replay.")),
    h("div", {class: "form"}, G.slice(-60).map(g => h("button", {class: g.outcome, "aria-label": gline(g), ...hover(gline(g), [[g.analyzed ? f1(g.acc) : "–", "accuracy"], [cap(g.color), "was your colour"]]), onclick: () => { hide(); openGame(g.id); }}, h("i", {})))),
  ];
}
function mistakes() {
  const cs = causeStats().sort((a, b) => b.n - a.n);
  if (!cs.length) return [none()];
  const topc = cs.filter(x => x.k !== "positional").sort((a, b) => b.cost - a.cost)[0];
  const c = cs.find(x => x.k === S.cause) || topc || cs[0], ex = [...c.ms].sort((a, b) => b.loss - a.loss).filter((m, i, l) => l.findIndex(x => x.g === m.g) === i).slice(0, 12).sort((a, b) => b.t - a.t).slice(0, 3);
  const bl = weekly(A, perGame(m => m.grade === "blunder")), mi = weekly(A, perGame(m => m.grade === "mistake"));
  const pieces = ["queen", "rook", "bishop", "knight"].map(p => ({label: cap(p), value: M.filter(m => m.cause === "hung_piece" && m.piece === p).length})).sort((a, b) => b.value - a.value);
  return [head(topc ? `Your costliest mistake: ${topc.name.toLowerCase()}. It happens in ${pct(100 * topc.games / A.length)} of your games.` : "Your mistakes"),
    h("div", {class: "g", style: "grid-template-columns:1fr 1fr"},
      card("What goes wrong", "Times per 100 games. Click one to look closer.", bars(cs.map(x => ({label: x.name, value: 100 * x.n / A.length, on: x === c, tip: [[x.n, "times"], [f1(x.cost / x.n), "points of winning chance lost on average"]], onclick: () => { hide(); S.cause = x.k; draw(); }})), {fmt: v => v.toFixed(0), lab: 200})),
      h("div", {class: "card"}, h("div", {style: "display:flex;justify-content:space-between;gap:16px;align-items:start"}, h("div", {}, h("h3", {style: "font-size:20px"}, c.name), trend(c)), h("button", {class: "btn", onclick: () => openCause(c.k)}, `See all ${c.n}`)), h("p", {style: "margin:10px 0 18px"}, c.tip),
        h("div", {class: "g g3 trio", style: "gap:16px"}, ex.map(m => h("button", {class: "row", style: "padding:0", onclick: () => openMoment(m), "aria-label": `Open ${moveNo(m.ply)} ${m.played}`}, board(m.fen, m.color === "black", {arrows: arrowsOf(m)}), h("p", {class: "sub", style: "margin-top:8px"}, side(m.color)), h("p", {class: "sub"}, `${pct(m.before)} → ${pct(m.after)}`)))),
        h("div", {style: "margin:14px 0 18px"}, legend([["You played", "var(--neg)"], ["Stockfish prefers", "var(--s1)"]])), !oneDay() && h("p", {class: "sub"}, "Per game, by week"), !oneDay() && lineChart([{name: c.name.toLowerCase(), color: "var(--s1)", pts: weekly(A, perGame(m => m.cause === c.k))}], {H: 130, zero: true, fmt: v => v.toFixed(2)}))),
    h("div", {class: "g g2 gap"}, !oneDay() && card("Blunders and mistakes over time", "Average per game, by week", legend([["Blunders", "var(--s1)"], ["Mistakes", "var(--s2)"]]), lineChart([{name: "blunders", color: "var(--s1)", pts: bl}, {name: "mistakes", color: "var(--s2)", pts: mi}], {zero: true}), numbers(["Week of", "Blunders", "Mistakes", "Games"], bl.map((p, i) => [day(p.x), f1(p.y), f1(mi[i].y), p.n]))),
      card("Pieces you hang", "How often each was left to be taken", bars(pieces, {fmt: String, lab: 70}), numbers(["Mistake", "First half", "Second half", ""], cs.map(x => [x.name, x.early.toFixed(2), x.late.toFixed(2), trend(x)]))))];
}
function phases() {
  const ps = phaseStats(), C = {opening: "var(--s1)", middlegame: "var(--s2)", endgame: "var(--s3)"}, ok = ps.filter(p => p.n > 100).sort((a, b) => b.bad - a.bad), what = {opening: "Your first 10 moves", middlegame: "Most pieces still on", endgame: "Few pieces left"};
  const wk = ps.map(({p}) => ({name: p, color: C[p], pts: weekly(A.filter(g => g.phases[p]), gs => sum(gs, g => g.phases[p][1]) / sum(gs, g => g.phases[p][0]))}));
  return [head(ok.length > 1 ? `Your ${ok[0].p} needs the most work: ${f1(ok[0].bad)} mistakes per 100 moves, against ${f1(ok.at(-1).bad)} in the ${ok.at(-1).p}.` : "Game phases"),
    h("div", {class: "g g3"}, ps.map(p => h("div", {class: "card"}, h("h3", {}, h("span", {class: "key", style: `background:${C[p.p]}`}), cap(p.p)), h("p", {class: "sub"}, what[p.p]), h("div", {class: "v", style: "font-size:46px;margin-top:14px"}, f1(p.bad)), h("p", {class: "sub"}, "mistakes per 100 moves"),
      h("p", {class: "sub", style: "margin-top:12px"}, `Accuracy ${f1(p.acc)}, from ${plural(p.games, "game")}`)))),
    !oneDay() && h("div", {class: "gap"}, card("Accuracy by phase", "By week", legend(ps.map(p => [cap(p.p), C[p.p]])), lineChart(wk, {H: 280}), numbers(["Phase", "Week of", "Accuracy", "Games"], wk.flatMap(s => s.pts.map(p => [cap(s.name), day(p.x), f1(p.y), p.n])))))];
}
function openings() {
  const os = openingStats().filter(o => oneDay() || o.n >= 5), reg = os.filter(o => o.n >= 12).sort((a, b) => b.score - a.score), lab = o => `${o.name} as ${cap(o.color)}`;
  const block = c => { const r = os.filter(o => o.color === c); return h("div", {}, h("div", {class: "sec", style: "margin-top:0"}, h("h3", {}, h("span", {class: "side"}, disc(c), `As ${cap(c)}`))),
    r.length ? [r.slice(0, 3).map(o => h("div", {class: "card op", style: "margin-bottom:14px;padding:16px"}, o.fen ? board(o.fen, c === "black") : h("span", {}), h("div", {}, h("div", {style: "display:flex;justify-content:space-between;gap:12px"}, h("h3", {}, o.name), h("h3", {}, pct(o.score))), h("p", {class: "sub", style: "margin:2px 0 12px"}, `${plural(o.n, "game")}. ${pct(o.exit)} winning chance after move 10.`), wdl(o.gs)))),
      r.length > 3 && table(["Opening", "Games", "Result", "Score", "Move 10"], r.slice(3).map(o => [o.name, o.n, wdl(o.gs), pct(o.score), pct(o.exit)]))] : none()); };
  return [head(reg.length > 1 ? `Best: ${lab(reg[0])}, ${pct(reg[0].score)}. Toughest: ${lab(reg.at(-1))}, ${pct(reg.at(-1).score)}.` : "Openings"),
    h("div", {class: "g", style: `gap:36px;grid-template-columns:${S.color === "all" ? "1fr 1fr" : "minmax(0,760px)"}`}, S.color !== "black" && block("white"), S.color !== "white" && block("black")),
    h("div", {style: "margin-top:24px"}, legend(WDL.map(w => [w[1], w[2]])), h("p", {class: "sub", style: "margin-top:6px"}, "Score counts a draw as half a win. Winning chance after move 10 comes from Stockfish: above 50% means you left the opening ahead." + (oneDay() ? "" : " Openings with 5+ games.")))];
}
function habits() {
  const cl = (pre, keys) => keys.map(k => { const x = A.map(g => g.clock[pre + k]).filter(Boolean), n = sum(x, v => v[0]), y = n ? 100 * sum(x, v => v[1]) / n : 0; return {label: cap(k), n, value: y, tip: [[f1(y), "mistakes per 100 moves"], [n.toLocaleString(), "moves"]]}; }).filter(r => r.n >= 20);
  const sc = groups => groups.filter(([, gs]) => gs.length >= (oneDay() ? 1 : 5)).map(([label, gs]) => ({label, value: score(gs), n: gs.length, tip: [[pct(score(gs)), "score"], [gs.length, "games"]]}));
  const ctx = sc([["First of a sitting", "fresh"], ["Right after a win", "after_win"], ["Right after a loss", "after_loss"]].map(([l, k]) => [l, G.filter(g => g.ctx === k)])), hr = g => new Date(g.end_time * 1000).getHours();
  const hrs = sc([["Midnight–6am", 0, 6], ["6am–noon", 6, 12], ["Noon–6pm", 12, 18], ["6pm–midnight", 18, 24]].map(([l, a, b]) => [l, G.filter(g => hr(g) >= a && hr(g) < b)]));
  const lc = mean(A.filter(g => g.outcome === "loss" && g.final_clock != null), g => g.final_clock), n = r => numbers(["", "Value", "Sample"], r.map(x => [x.label, f1(x.value), x.n.toLocaleString()]));
  const losses = G.filter(g => g.outcome === "loss"), ends = Object.entries(HOW).map(([k, l]) => ({label: l, value: losses.filter(g => g.how === k).length})).sort((a, b) => b.value - a.value);
  const pace = cl("pace:", ["under 3s", "3-10s", "10-30s", "over 30s"]), left = cl("left:", ["over 3 min", "1-3 min", "under 1 min"]);
  return [head(lc == null ? "Time and habits" : `When you lose, you still have ${clock(lc)} on the clock on average. You have time to double-check.`),
    h("div", {class: "g g2"}, card("Mistakes by thinking time", "Per 100 moves. Hard positions take longer, so slow moves aren't worse because they're slow.", bars(pace, {lab: 110}), n(pace)), card("Mistakes by time left", "Per 100 moves", bars(left, {lab: 110}), n(left)),
      card("Score by what came before", "Games within an hour of each other count as one sitting", bars(ctx, {fmt: pct, max: 100, lab: 140}), n(ctx)), card("Score by time of day", "In this computer's time zone", bars(hrs, {fmt: pct, max: 100, lab: 110}), n(hrs)), h("div", {class: "wide"}, card("How your losses end", `${losses.length} ${losses.length === 1 ? "loss" : "losses"}`, bars(ends, {fmt: String, lab: 110}))))];
}

const GEM = {brilliant: ["Brilliant", "var(--s3)"], tricky: ["Tricky", "var(--s2)"]};
const gemWhy = b => b.why === "sacrifice" ? `Offered a ${b.piece}` : b.why === "fork" ? "Forked two pieces" : "Threatened checkmate";
function special() {
  const of = k => B.filter(b => b.kind === k).sort((a, b) => b.t - a.t), br = of("brilliant"), tr = of("tricky"), hit = tr.filter(b => b.worked).length;
  const tile = b => { const g = byId(b.g); return h("button", {class: "gem", onclick: () => { S.kind = b.kind; want = {id: b.g, ply: b.ply}; jump = true; goGames(); }}, board(b.fen, b.color === "black", {arrows: [[b.playedUci, GEM[b.kind][1]]]}),
    h("b", {}, `${moveNo(b.ply)} ${b.played}`), h("p", {class: "sub"}, gemWhy(b)), h("p", {class: "sub"}, side(b.color)), h("p", {class: "sub"}, gline(g))); };
  const block = (k, list, text) => { const n = 10, grid = h("div", {class: "gems"}, list.slice(0, n).map(tile)), more = list.length > n && h("button", {class: "btn", style: "margin-top:22px", onclick: () => { grid.append(...list.slice(n).map(tile)); more.remove(); }}, `Show all ${list.length}`);
    return [h("div", {class: "sec"}, h("h3", {}, h("span", {class: "key", style: `background:${GEM[k][1]}`}), `${GEM[k][0]} (${list.length})`), h("span", {class: "sub"}, text)), list.length ? grid : none("None in this selection."), more]; };
  return [head(B.length ? `You found ${plural(br.length, "brilliant move")} and ${plural(tr.length, "tricky move")}.` : "Brilliant and tricky moves"),
    ...block("brilliant", br, "A sound piece sacrifice that was the best move, or very close to it."), ...block("tricky", tr, `Not quite the best move, but it sets a problem.${tr.length ? ` Your opponent went wrong straight away ${hit} of ${tr.length} times.` : ""}`),
    h("p", {class: "sub", style: "margin-top:40px;max-width:62em"}, "Found by Stockfish using chess.com's published definitions. chess.com doesn't share its own labels, so Game Review may mark some moves differently.")];
}

/* ---------- you against a player you looked up ---------- */
let MINE = null;
const YOU = t => document.createTextNode(t);          /* a text node, so "You" stays "You" here */
/* main numbers for one player: v is the value, n the sample, e the variance of v (for telling a real gap from luck) */
function profile(d) {
  const all = d.games.slice(-50), gs = all.filter(g => g.analyzed && (S.color === "all" || g.color === S.color)), ids = new Set(gs.map(g => g.id)), ms = d.moments.filter(m => ids.has(m.g));
  const per = f => { const x = gs.map(f), v = mean(x); return {v, n: x.length, e: x.length > 1 ? sum(x, y => (y - v) ** 2) / (x.length - 1) / x.length : 0}; };
  const share = (k, n) => ({v: n ? 100 * k / n : null, n, e: n ? 1e4 * (k / n) * (1 - k / n) / n : 0});
  const times = test => { const c = {}; for (const m of ms) if (test(m)) c[m.g] = (c[m.g] || 0) + 1; return per(g => c[g.id] || 0); };
  const won = gs.filter(g => g.best >= 85), phase = p => { const x = gs.map(g => g.phases[p]).filter(Boolean); return share(sum(x, v => v[2]), sum(x, v => v[0])); };
  return {gs, total: all.length, rating: {v: all.at(-1)?.my_rating}, peak: {v: d.peak?.rating}, score: per(g => g.outcome === "win" ? 100 : g.outcome === "draw" ? 50 : 0), acc: per(g => g.acc),
    conv: share(won.filter(g => g.outcome === "win").length, won.length), blunders: times(m => m.grade === "blunder"), hung: times(m => m.cause === "hung_piece"), opening: phase("opening"), middlegame: phase("middlegame"), endgame: phase("endgame")};
}
function compare() {
  if (!MINE) { fetch("/api/data").then(r => r.json()).then(d => { MINE = d; draw(); }).catch(() => $("#app").replaceChildren(none("Couldn't load the comparison. Refresh the page to try again."))); return [none("Loading…")]; }
  const a = profile(MINE), b = profile(D), whole = x => String(Math.round(x)), two = x => x.toFixed(2);
  if (!a.gs.length || !b.gs.length) return [none("Not enough games with this colour to compare.")];
  /* 1 = you're ahead, -1 = they are, 0 = too close to say */
  const lead = (k, high) => { const x = a[k], y = b[k]; if (x.v == null || y.v == null || x.v === y.v) return 0; if (x.n != null && (Math.min(x.n, y.n) < 10 || Math.abs(x.v - y.v) < 1.64 * Math.sqrt(x.e + y.e))) return 0; return (x.v > y.v) === high ? 1 : -1; };
  const groups = [["Rating", "", [["rating", "Rating now", true, whole], ["peak", "Peak rating", true, whole]]],
    ["Playing strength", "Higher is better", [["acc", "Accuracy", true, f1], ["conv", "Winning positions won", true, pct]]],
    ["Mistakes", "Lower is better", [["blunders", "Blunders a game", false, f1], ["hung", "Pieces hung a game", false, two], ["opening", "Opening, per 100 moves", false, f1], ["middlegame", "Middlegame, per 100 moves", false, f1], ["endgame", "Endgame, per 100 moves", false, f1]]]];
  const SHORT = {acc: "accuracy", conv: "winning won positions", blunders: "avoiding blunders", hung: "not hanging pieces", opening: "the opening", middlegame: "the middlegame", endgame: "the endgame"};
  const ahead = w => Object.keys(SHORT).filter(k => lead(k, k === "acc" || k === "conv") === w).map(k => SHORT[k]), and = l => l.length > 1 ? l.slice(0, -1).join(", ") + " and " + l.at(-1) : l[0], up = ahead(1), dn = ahead(-1);
  const row = ([k, label, high, fmt]) => { const x = a[k].v, y = b[k].v, top = Math.max(x || 0, y || 0) || 1, w = lead(k, high), val = (v, on) => h("span", {class: "n" + (on ? " on" : "")}, v == null ? "–" : fmt(v)), bar = (v, c) => h("span", {class: "t"}, h("i", {style: `width:${100 * (v || 0) / top}%;background:${c}`}));
    return h("div", {class: "vs"}, val(x, w > 0), bar(x, "var(--s1)"), h("span", {class: "l"}, label), bar(y, "var(--s2)"), val(y, w < 0)); };
  const who = (name, p, c) => h("div", {}, h("h3", {}, h("span", {class: "key", style: `background:${c}`}), name), h("p", {class: "sub"}, `Last ${plural(p.total, "game")}${S.color === "all" ? "" : `, ${p.gs.length} as ${cap(S.color)}`}`));
  const res = p => { const x = shares(p.gs); return h("div", {}, wdl(p.gs), h("p", {class: "sub"}, WDL.map(([, n], i) => `${n} ${x[i]}%`).join("  ·  "))); };
  return [h("h2", {}, up.length ? [YOU("You're ahead on "), and(up), ". "] : "", dn.length ? `${D.name} is ahead on ${and(dn)}.` : "", !up.length && !dn.length ? YOU("You're closely matched: no clear gap in how you play.") : ""),
    h("div", {class: "card duel"}, h("div", {class: "vs top2"}, who(YOU("You"), a, "var(--s1)"), h("span", {}), who(D.name, b, "var(--s2)")),
      h("div", {class: "vs res2"}, res(a), h("span", {class: "l"}, "Results"), res(b)),
      groups.map(([t, s, rows]) => [h("p", {class: "sub grp"}, h("b", {}, t), s && ` ${s}`), rows.map(row)])),
    h("p", {class: "sub", style: "margin-top:16px;max-width:62em"}, "A number is highlighted when that player is ahead by more than luck would usually explain over this many games. Mistakes include blunders.")];
}

/* ---------- games ---------- */
const byId = id => D.games.find(g => g.id === id), moveNo = ply => Math.floor(ply / 2) + 1 + (ply % 2 ? "…" : ".");
const gline = g => `${{win: "Won", loss: "Lost", draw: "Drew"}[g.outcome]} vs ${g.opponent}, ${day(g.end_time)}`;
let V = null, want = null, jump = false;   /* jump: on small screens, go straight to the board */
const toBoard = () => { if (matchMedia("(max-width:1100px)").matches) $("#stage")?.scrollIntoView(); };
const goGames = () => { if (location.hash === "#games") draw(); else location.hash = "games"; scrollTo(0, 0); };
function openCause(k) { S.kind = k; want = null; goGames(); }
function openMoment(m) { S.kind = m.cause; want = {id: m.g, ply: m.ply}; jump = true; goGames(); }
function openGame(id) { S.kind = "games"; want = {id, ply: 0}; jump = true; goGames(); }
function games() {
  const whole = S.kind === "games", gem = GEM[S.kind], list = h("div", {class: "list"});
  let rows = whole ? [...A].reverse().map(g => ({id: g.id, ply: 0, t: gline(g), s: `${g.opening}, ${f1(g.acc)}`, c: g.color}))
    : gem ? B.filter(b => b.kind === S.kind).sort((a, b) => b.t - a.t).map(b => ({id: b.g, ply: b.ply, t: `${moveNo(b.ply)} ${b.played}`, s: `${gemWhy(b)} vs ${byId(b.g).opponent}`, c: b.color}))
    : M.filter(m => m.cause && (S.kind === "all" || m.cause === S.kind)).sort((a, b) => S.sort === "big" ? b.loss - a.loss || b.t - a.t : b.t - a.t).map(m => ({id: m.g, ply: m.ply, t: `${S.kind === "all" ? CAUSE[m.cause][0] + ": " : ""}${moveNo(m.ply)} ${m.played}`, s: `${pct(m.before)} → ${pct(m.after)} vs ${byId(m.g).opponent}`, c: m.color}));
  const w = want && rows.find(r => r.id === want.id && r.ply === want.ply);
  rows = rows.slice(0, whole ? 700 : 80); if (w && !rows.includes(w)) rows.unshift(w);
  const pick = (r, b) => { for (const x of list.children) x.removeAttribute("aria-current"); b.setAttribute("aria-current", "true"); return viewer(r.id, r.ply); };
  list.append(...rows.map(r => h("button", {class: "row", onclick: e => { want = {id: r.id, ply: r.ply}; pick(r, e.currentTarget).then(toBoard); }}, r.t, h("div", {class: "sub"}, h("span", {class: "disc " + r.c, role: "img", "aria-label": "You played " + r.c}), r.s))));
  const sel = (key, opts, label) => h("select", {"aria-label": label, onchange: e => { S[key] = e.target.value; want = null; draw(); }}, opts.map(([v, l]) => h("option", {value: v, selected: S[key] === v}, l)));
  const out = h("div", {class: "play"}, h("div", {}, h("div", {class: "g pair", style: "gap:8px"}, sel("kind", [["all", "All mistakes"], ...Object.entries(CAUSE).map(([k, v]) => [k, v[0]]), ["brilliant", "Brilliant moves"], ["tricky", "Tricky moves"], ["games", "Whole games"]], "Show"), !whole && !gem && sel("sort", [["big", "Costliest first"], ["new", "Newest first"]], "Sort by")), list), h("div", {id: "stage"}), h("div", {id: "side"}));
  const i = Math.max(0, w ? rows.indexOf(w) : 0);
  if (rows.length) queueMicrotask(() => { const p = pick(rows[i], list.children[i]); if (jump) p.then(toBoard); jump = false; if (i) list.scrollTop = list.children[i].offsetTop - list.offsetTop - 80; }); else list.append(none("Nothing here for this selection."));
  return [out];
}
const VAL = {p: 1, n: 3, b: 3, r: 5, q: 9, k: 0};
async function viewer(id, ply) {
  const token = {}; V = {token};
  const r = await fetch(`/api/game?id=${encodeURIComponent(id)}&${forWho}`), d = await r.json();
  if (V?.token !== token || !$("#stage")) return;   /* you've moved on while it loaded */
  if (!r.ok) return $("#stage").replaceChildren(none("Couldn't load this game."));
  const mine = d.color === "white" ? 0 : 1, frames = [];
  /* each of your mistakes gets an extra step: the position you were looking at, with both moves drawn */
  d.moves.forEach((m, i) => { const pre = i ? d.moves[i - 1] : {fen: d.start, white: 52}; if (i % 2 === mine && m.loss >= 10) frames.push({i, ask: true, fen: pre.fen, white: pre.white, m}); frames.push({i, fen: m.fen, white: m.white, m}); });
  V = {token, d, g: byId(id), mine, frames, f: Math.max(0, frames.findIndex(f => f.i === ply)), gems: new Map(D.gems.filter(b => b.g === id).map(b => [b.ply, b])), notes: new Map(D.moments.filter(m => m.g === id && m.cause).map(m => [m.ply, m]))};
  frame();
}
function step(n, focus) { V.f = Math.max(0, Math.min(V.frames.length - 1, n)); frame(); if (focus) { const b = $("#" + focus); if (b && !b.disabled) b.focus({preventScroll: true}); } }
function frame() {
  const {d, g, mine, frames, notes, gems} = V, f = frames[V.f], m = f.m, my = f.i % 2 === mine, me = mine ? "black" : "white", opp = mine ? "white" : "black", note = my && notes.get(f.i), star = my && !f.ask && gems.get(f.i);
  const clk = s => { for (let i = f.ask ? f.i - 1 : f.i; i >= 0; i--) if (i % 2 === s) return clock(d.moves[i].clk); return "10:00"; };
  let bal = 0; for (const c of f.fen.split(" ")[0]) { const v = VAL[c.toLowerCase()]; if (v) bal += (c < "a") === !mine ? v : -v; }
  const seat = (name, rating, color, s, up, you) => h("div", {class: "seat"}, disc(color), h("span", {}, h("b", {}, name), ` ${rating}`), h("span", {class: "sub"}, `${you && !THIRD ? "You, " : ""}${cap(color)}${up > 0 ? `, up ${up}` : ""}`), h("span", {class: "t"}, clk(s)));
  const mywin = mine ? 100 - f.white : f.white, next = frames.findIndex((x, j) => j > V.f && x.ask);
  $("#stage").replaceChildren(h("div", {class: "stage"}, seat(g.opponent, g.opp_rating, opp, 1 - mine, -bal), h("div", {class: "bd"}, h("div", {class: "ev", role: "img", "aria-label": `Your winning chances: ${pct(mywin)}`, ...hover("Your winning chances", [[pct(mywin), ""]])}, h("i", {class: opp, style: `flex:${100 - mywin}`}), h("i", {class: me, style: `flex:${mywin}`})),
    board(f.fen, !!mine, {coords: true, last: f.ask ? null : m.uci, arrows: f.ask ? [[m.uci, "var(--neg)"], [m.best, "var(--s1)"]] : []})), seat(D.name, g.my_rating, me, mine, bal, true),
    h("div", {class: "tools"}, h("button", {class: "btn", id: "p", disabled: V.f === 0, onclick: () => step(V.f - 1, "p")}, "← Back"), h("button", {class: "btn", id: "n", disabled: V.f === frames.length - 1, onclick: () => step(V.f + 1, "n")}, "Next →"), h("button", {class: "btn", id: "nm", disabled: next < 0, onclick: () => step(next, "nm")}, "Next mistake"))));
  const text = f.ask ? [h("h3", {}, note ? CAUSE[note.cause][0] : cap(m.grade)), h("p", {}, `You played ${m.san}. Better was ${m.bestSan}.`), h("p", {class: "sub"}, `Winning chances ${pct(mywin)} → ${pct(mine ? 100 - m.white : m.white)}${note && note.spent != null ? `, after ${Math.round(note.spent)}s of thinking` : ""}.`), note && note.line.length > 1 && h("p", {class: "sub"}, `Better line: ${note.line.join(" ")}`), h("div", {style: "margin-top:8px"}, legend([["Your move", "var(--neg)"], ["Stockfish's move", "var(--s1)"]]))]
    : star ? [h("h3", {}, h("span", {class: "key", style: `background:${GEM[star.kind][1]}`}), `${GEM[star.kind][0]}: ${moveNo(f.i)} ${m.san}`), h("p", {}, `${gemWhy(star)}. ${star.isBest ? "It was Stockfish's first choice." : star.kind === "brilliant" ? `Nearly as good as Stockfish's ${m.bestSan}.` : `Stockfish slightly preferred ${m.bestSan}.`}`), h("p", {class: "sub"}, star.worked ? "Your opponent went wrong on the next move." : "Your opponent handled the next move well."), star.reply.length > 0 && h("p", {class: "sub"}, `What could follow: ${star.reply.join(" ")}`)]
    : [h("h3", {}, `${moveNo(f.i)} ${m.san}`), h("p", {class: "sub"}, my ? "Your move" : `${g.opponent}'s move`), m.grade && h("p", {}, `${cap(m.grade)}. ${m.bestSan} was better.`), note && note.reply.length > 0 && h("p", {class: "sub"}, `What could follow: ${note.reply.join(" ")}`)];
  const col = {blunder: "var(--neg)", mistake: "var(--s2)", inaccuracy: "var(--mid)"}, mv = h("div", {class: "moves"});
  d.moves.forEach((x, i) => { if (i % 2 === 0) mv.append(h("span", {}, Math.floor(i / 2) + 1 + ".")); mv.append(h("button", {"aria-current": i === f.i ? "true" : null, title: x.grade ? cap(x.grade) : null, onclick: () => step(frames.findIndex(y => y.i === i))}, x.san, gems.has(i) ? h("span", {class: "dot", style: `background:${GEM[gems.get(i).kind][1]}`, title: GEM[gems.get(i).kind][0]}) : x.grade && h("span", {class: "dot", style: `background:${col[x.grade]}`}))); });
  const old = $("#side .moves")?.scrollTop;
  $("#side").replaceChildren(h("div", {class: "note"}, text), h("p", {class: "sub", style: "margin:22px 0 4px"}, "Your winning chances"), lineChart([{name: "winning chance", color: "var(--s1)", pts: d.moves.map((x, i) => ({x: i + 1, y: mine ? 100 - x.white : x.white}))}], {fmt: pct, H: 130, range: [0, 50, 100], area: true, label: x => "Move " + Math.ceil(x / 2), mark: {i: f.i, pick: i => step(frames.findIndex(y => y.i === i))}}),
    h("p", {class: "sub", style: "margin-top:20px"}, `${gline(g)}. ${g.opening}.`), mv, h("div", {style: "margin-top:10px"}, legend([["Blunder", col.blunder], ["Mistake", col.mistake], ["Inaccuracy", col.inaccuracy]])), h("a", {class: "btn", href: g.url, target: "_blank", rel: "noopener", style: "display:inline-block;margin-top:16px"}, "Open on chess.com ↗"));
  runFits();
  const cur = mv.querySelector("[aria-current]"); mv.scrollTop = old || 0;
  if (cur) { const y = cur.offsetTop - mv.offsetTop; if (y < mv.scrollTop || y > mv.scrollTop + mv.clientHeight - 30) mv.scrollTop = y - 110; }
}
addEventListener("keydown", e => { if (view() !== "games" || !V?.frames || /SELECT|INPUT/.test(e.target.tagName)) return; const s = {ArrowLeft: -1, ArrowRight: 1}[e.key]; if (s) { e.preventDefault(); step(V.f + s); } });

/* ---------- state ---------- */
const VIEWS = {overview: ["Overview", overview], ...(WHO ? {compare: ["Compare", compare]} : {}), openings: ["Openings", openings], mistakes: ["Mistakes", mistakes], phases: ["Phases", phases], special: ["Brilliant and tricky", special], habits: ["Time and habits", habits], games: ["Games", games]};
const view = () => VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : "overview";
/* one day at a time: the arrows skip days without games */
function dates() {
  $("#day").hidden = !oneDay();
  if (!oneDay()) return;
  const days = [...new Set(D.games.filter(g => S.color === "all" || g.color === S.color).map(g => dateKey(g.end_time)))];
  S.day ||= days.at(-1) || dateKey(Date.now() / 1000);
  const go = (id, to) => { $(id).disabled = !to; $(id).onclick = () => { S.day = to; draw(); }; }, n = D.games.filter(g => inPeriod(g) && (S.color === "all" || g.color === S.color)).length;
  go("#prev", days.filter(d => d < S.day).at(-1)); go("#next", days.find(d => d > S.day));
  $("#date").textContent = new Date(S.day + "T12:00").toLocaleDateString(undefined, {weekday: "short", day: "numeric", month: "short", year: "numeric"});
  $("#played").textContent = plural(n, "game");
  const pick = $("#pick"); pick.value = S.day; pick.min = days[0] || ""; pick.max = dateKey(Date.now() / 1000);
  pick.onchange = () => { if (pick.value) { S.day = pick.value; draw(); } };
}
function draw() {
  if (!D) return;
  const v = view();
  dates();
  G = D.games.filter(g => inPeriod(g) && (S.color === "all" || g.color === S.color)); A = G.filter(g => g.analyzed);
  const ids = new Set(A.map(g => g.id)); M = D.moments.filter(m => ids.has(m.g)); B = D.gems.filter(b => ids.has(b.g));
  $("#nav").replaceChildren(...Object.entries(VIEWS).map(([k, [l]]) => h("a", {href: "#" + k, "aria-current": k === v ? "page" : null}, l)));
  const nav = $("#nav"), cur = nav.querySelector("[aria-current]"); nav.scrollLeft = cur.offsetLeft - (nav.clientWidth - cur.offsetWidth) / 2;
  for (const [id, key, opts] of [["#period", "days", [[1, "1 day"], [7, "7 days"], [30, "30 days"], [90, "90 days"], [184, "6 months"]]], ["#color", "color", [["all", "Both"], ["white", "White"], ["black", "Black"]]]])
    $(id).replaceChildren(...opts.map(([x, l]) => h("button", {"aria-pressed": String(S[key] === x), onclick: () => { S[key] = x; draw(); }}, (x === "white" || x === "black") && disc(x), l)));
  for (const a of document.querySelectorAll("[data-home]")) a.href = "/" + (v === "compare" ? "" : location.hash);
  V = null; hide();
  $("#app").replaceChildren(...(G.length ? VIEWS[v][1]() : [none(oneDay() ? "No games on this day." : "No games in this selection.")]).flat().filter(Boolean));
  runFits();
}
addEventListener("hashchange", () => { draw(); scrollTo(0, 0); });
const post = path => fetch(`${path}?${forWho}`, {method: "POST", headers: {"X-Dashboard": "1"}});
const when = t => new Date(t * 1000).toLocaleString(undefined, {day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit"});
const stamp = () => $("#status").textContent = D.updated ? (WHO ? "Analysed " : "Last updated ") + when(D.updated) : "Not updated yet";
async function load() {
  const r = await fetch("/api/data?" + forWho);
  if (!r.ok) return r.status;
  D = await r.json(); stamp();
  if (WHO) { S.days = 1e5; strip(D.name, `last ${plural(D.games.length, "game")} of 10-minute rapid`, D.user); document.title = `${D.name} · Chess Dashboard`; }
  $("#tools").hidden = $("#nav").hidden = false;
  draw();
  return 200;
}

/* ---------- your own page ---------- */
async function poll() {
  const j = await (await fetch("/api/status")).json(), s = $("#status"), mine = j.running && !j.player;
  $("#refresh").disabled = mine;
  if (mine) { s.textContent = j.step + (j.total ? ` (${Math.round(100 * j.done / j.total)}%)` : "…"); poll.was = true; setTimeout(poll, 1000); }
  else if (poll.was) { poll.was = false; if (j.error && !j.player) s.textContent = "Couldn't update: " + j.error; else await load(); }
}
async function update() {
  const r = await post("/api/refresh");
  if (r.status === 409) $("#status").textContent = `Analysing ${(await r.json()).player} first. Try again in a minute.`;
  else { poll.was = true; poll(); }
}

/* ---------- looking up a player ---------- */
function strip(name, text, user) {
  $("#guest").hidden = false;
  $("#guest .wrap").replaceChildren(h("span", {}, text ? "Viewing " : "Looking up ", h("b", {}, name), text && `, ${text}`), user ? h("a", {class: "me", href: "https://www.chess.com/member/" + user, target: "_blank", rel: "noopener"}, "chess.com ↗") : "",
    h("a", {class: "btn home", href: "/" + location.hash, "data-home": true}, "← My stats"));
}
function waiting(title, text, share, failed) {
  if (!$(".wait") || failed) $("#app").replaceChildren(h("div", {class: "wait"}, h("h2", {}), h("p", {class: "sub"}), !failed && h("div", {class: "track", role: "progressbar", "aria-label": "Progress", "aria-valuemin": 0, "aria-valuemax": 100}, h("i", {})), failed && h("button", {class: "btn", onclick: () => { $("#q").focus(); $("#q").select(); }}, "Search again")));
  $(".wait h2").textContent = title; $(".wait .sub").textContent = text;
  if (!failed) { $(".wait i").style.width = share + "%"; $(".wait .track").setAttribute("aria-valuenow", Math.round(share)); }
}
const pause = ms => new Promise(r => setTimeout(r, ms));
async function lookUp() {
  strip(WHO); $("#tools").hidden = $("#nav").hidden = true; $("#q").value = WHO;
  const fail = t => waiting("Couldn't look up this player", t, 0, true), title = `Analysing ${WHO}`;
  for (;;) {                                     /* one analysis at a time: wait for our turn */
    const r = await post("/api/lookup");
    if (r.status === 400) return fail((await r.json()).error);
    if (r.ok) break;
    const j = await r.json();
    waiting(title, `Waiting for ${j.player || "your own update"} to finish first.`, 0);
    await pause(1500);
  }
  for (;;) {
    const j = await (await fetch("/api/status")).json();
    if (j.player !== WHO.trim().toLowerCase() || !j.running) {
      if (j.player === WHO.trim().toLowerCase() && j.error) return fail(j.error);
      if (await load() === 200) return players();
      return fail("The analysis stopped before it finished. Search again to restart it.");
    }
    waiting(title, j.total ? `${j.step}, ${Math.round(100 * j.done / j.total)}% done. This usually takes a minute or two.` : j.step + "…", j.total ? 5 + 95 * j.done / j.total : 3);
    await pause(700);
  }
}
async function players() {
  const p = await (await fetch("/api/players")).json();
  $("#name").textContent = p.name; $("#me").href = "https://www.chess.com/member/" + p.user; $("#me").textContent = p.name === p.user ? "chess.com ↗" : `${p.user} on chess.com ↗`;
  if (/^https?:/.test(p.site || "")) { $("#site").href = p.site; $("#site span").textContent = new URL(p.site).host.replace(/^www\./, ""); $("#site").hidden = false; }
  $("#recent").replaceChildren(...p.guests.map(g => h("option", {value: g})));
  return p;
}
$("#find").onsubmit = e => {
  e.preventDefault();
  const name = $("#q").value.trim().replace(/\/+$/, "").split("/").at(-1).replace(/^@/, "").toLowerCase();   /* a pasted profile link works too */
  if (name) location.href = (name === players.me ? "/" : "/?player=" + encodeURIComponent(name)) + location.hash;
};

(async () => {
  try {
    const box = document.createElement("div"); box.hidden = true; box.innerHTML = await (await fetch("/pieces.svg")).text(); document.body.append(box);
    players.me = (await players()).user;
    if (WHO && WHO.trim().toLowerCase() === players.me) return location.replace("/" + location.hash);
    const b = $("#refresh");
    if (WHO) { $("#when").hidden = true; b.textContent = "Delete report"; b.className = "btn"; b.title = "Deletes this player's games and analysis now instead of after 24 hours"; b.onclick = async () => { if ((await post("/api/remove")).ok) location.href = "/"; }; }
    else b.onclick = update;
    if (await load() !== 200) return WHO ? await lookUp() : $("#app").replaceChildren(none("Couldn't load your data."));
    if (!WHO) poll();
  } catch (e) { $("#app").replaceChildren(none("Couldn't load the dashboard: " + e.message)); }
})();
