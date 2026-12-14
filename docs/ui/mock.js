// The clickable mockup. One state object S, one render function. Nothing is saved.
{
const app = document.getElementById("app");
const ICON = {
  left: "M10 3 5 8l5 5", right: "M6 3l5 5-5 5", down: "M4 6l4 4 4-4", close: "M4 4l8 8M12 4l-8 8", plus: "M8 3v10M3 8h10", minus: "M3 8h10",
  undo: "M6 3 3 6l3 3M3 6h6a4 4 0 0 1 0 8H7", redo: "M10 3l3 3-3 3M13 6H7a4 4 0 0 0 0 8h2", search: "M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10ZM11 11l3 3",
  more: "M3.5 8h.01M8 8h.01M12.5 8h.01", hide: "M9 4 5 8l4 4M13 4v8", parts: "M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 9h4v4H9z",
  turnl: "M3 3v4h4M3.4 7A5 5 0 1 1 3 9", turnr: "M13 3v4H9M12.6 7A5 5 0 1 0 13 9", copy: "M6 6h7v7H6zM10 6V3H3v7h3", trash: "M3 4.5h10M6.5 4V2.5h3V4M4.5 4.5l.6 9h5.8l.6-9",
  swap: "M3 6h10l-3-3M13 10H3l3 3", file: "M4 2h5l3 3v9H4zM9 2v3h3", open: "M2 13V4h4l1.5 2H14v7z", gear: "M3 4.5h6M12 4.5h1M3 11.5h1M7 11.5h6M10.5 6a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM5.5 13a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z",
  keys: "M2 4h12v8H2zM5 9.5h6M4.5 6.7h.01M7 6.7h.01M9.5 6.7h.01M11.7 6.7h.01", theme: "M8 2.5a5.5 5.5 0 1 0 0 11zM8 2.5a5.5 5.5 0 0 1 0 11", pen: "M3 13l.7-3L11 2.7 13.3 5 6 12.3z",
  select: "M4 2.5 12 8 8.4 8.9 6.6 12.6z", line: "M3 13 13 3", rect: "M3 4h10v8H3z", circle: "M8 13.2A5.2 5.2 0 1 0 8 2.8a5.2 5.2 0 0 0 0 10.4Z", arc: "M3 12C3 7 7 3 12 3", text: "M4 4V3h8v1M8 3v10M6.5 13h3", port: "M2 8h6M10.5 10.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  alignh: "M2 8h12M4 5h3v6H4zM10 4h3v8h-3z", alignv: "M8 2v12M5 4h6v3H5zM4 10h8v3H4z", space: "M2 2v12M14 2v12M6 5h4v6H6z", enter: "M6 3h7v10H6M2 8h7M6.5 5.5 9 8l-2.5 2.5",
};
const i = (n) => `<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="${ICON[n]}"/></svg>`;
const ib = (icon, title, act, arg = "", extra = "") => `<button type="button" class="icon" data-do="${act}" data-arg="${arg}" title="${title}" aria-label="${title}" ${extra}>${i(icon)}</button>`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const seg = (act, value, options) => `<div class="seg">${options.map(([id, label, dot]) => `<button type="button" data-do="${act}" data-arg="${id}" aria-pressed="${id === value}">${dot ? `<i class="sw ${dot}"></i>` : ""}${label}</button>`).join("")}</div>`;
const item = (icon, label, act = "soon", arg = "", key = "", extra = "") => `<button type="button" role="menuitem" data-do="${act}" data-arg="${arg}" ${extra}>${icon ? i(icon) : ""}${label}${key ? `<kbd>${key}</kbd>` : ""}</button>`;

const CLEAN = { sel: [], menu: null, win: null, panel: null, compare: false, diff: false, paste: null, value: null, editor: false, empty: false, inside: false, toast: null, flash: [], at: null };
const S = { ...CLEAN, scene: "start", state: "s1", from: "s1", to: "s2", full: false, lib: true, units: "typed", hidden: false, moved: false, raw: false, theme: "dark", tab: "names", naming: "FluidDraw", area: "1", symbols: "ISA-5.1", edpos: "closed", got: [], query: "", gone: [] };
const marks = ["Design", "Measured", "Approximate"];

const allParts = () => parts(S.full || S.inside);
const findPart = (id) => allParts().find((p) => p.id === id) ?? INNER.find((p) => p.id === id);
const findLine = (id) => [...lines(S.full), ...INNER_LINES].find((l) => l.id === id);
const stateName = (id) => states.find((s) => s.id === id).name;
const changesBetween = (a, b) => parts(true).filter((p) => POSITIONS[p.kind] && position(a, p.id) !== position(b, p.id));

// ------------------------------------------------------------- the drawing
const DIFF = { av: "add", ag: "add", a1: "add", a2: "add", a3: "add", f1: "chg", l6: "chg" };
function drawPart(p, changed) {
  const id = S.compare ? S.to : S.state;
  const pos = POSITIONS[p.kind] && posOf(p.kind, position(id, p.id));
  const cls = ["part", p.kind, pos?.[2] ?? "", S.sel.includes(p.id) ? "sel" : "", changed && !changed.includes(p.id) ? "faint" : "", S.diff && DIFF[p.id] ? `d-${DIFF[p.id]}` : ""].join(" ");
  const w = p.w ?? 24, h = p.h ?? 24, ly = p.ly ?? 26, hh = p.kind === "ball" ? 11 : h;
  if (p.kind === "skid") return `<g class="${cls}" data-part="sk" transform="translate(${p.x} ${p.y})"><rect class="block" x="-55" y="-35" width="110" height="70" rx="3"/><text y="-2" style="font-size:12.5px;font-weight:600;fill:currentColor">Filter skid</text><text y="14">Revision 2</text>${[[-55, 0], [55, 0], [0, 35]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3" fill="currentColor"/>`).join("")}${S.sel.includes("sk") ? '<rect class="halo" x="-61" y="-41" width="122" height="82" rx="7"/>' : ""}</g>`;
  let label = "";
  if (changed?.includes(p.id)) label = `<text class="change" y="${p.cy ?? (ly > 0 ? ly + 15 : ly - 14)}">${posOf(p.kind, position(S.from, p.id))[1]} to ${pos[1].toLowerCase()}</text>`;
  return `<g class="${cls}" data-part="${p.id}" transform="translate(${p.x} ${p.y})"><rect class="hit" x="${-w}" y="${-h}" width="${w * 2}" height="${h * 2}"/><g class="sym">${SYMBOLS[p.kind]}</g><text y="${ly}"${p.lx ? ` x="${p.lx}" style="text-anchor:start"` : ""}>${p.name}</text>${label}${S.sel.includes(p.id) ? `<rect class="halo" x="${-w - 4}" y="${-hh - 5}" width="${w * 2 + 8}" height="${hh * 2 + 10}" rx="6"/>` : ""}${S.flash.includes(p.id) ? `<circle class="flash" r="32"/>` : ""}</g>`;
}
function drawLine(l, changed) {
  const cls = ["wire", l.fluid, S.sel.includes(l.id) ? "sel" : "", S.got.includes(l.id) && S.paste ? "got" : "", changed ? "faint" : "", S.diff && DIFF[l.id] ? `d-${DIFF[l.id]}` : ""].join(" ");
  return `<g class="${cls}" data-line="${l.id}"><path class="hit" d="${l.d}"/><path d="${l.d}"/>${l.dot ? `<circle class="node" cx="${l.dot[0]}" cy="${l.dot[1]}" r="3.2"/>` : ""}${l.end ? `<text class="tag" x="${l.end[1]}" y="${l.end[2]}">${l.end[0]}</text>` : ""}</g>`;
}
function bounds() {
  if (S.inside) return [410, 195, 420, 240];
  return [66, 66, S.full ? 930 : 800, 420];
}
function frame() {
  const W = app.clientWidth, Hh = app.clientHeight, small = W < 760, tight = W < 900;
  const wide = { l: S.lib ? (small ? 98 : 236) : 26, r: tight ? 20 : 304 };
  if (S.hidden) { wide.l = 40; wide.r = 40; }
  const t = S.hidden ? 40 : 60, b = S.hidden ? 40 : small ? 116 : 66;
  const [x, y, w, h] = bounds();
  const k = Math.min((W - wide.l - wide.r) / w, (Hh - t - b) / h, 1.7);
  let ox = wide.l + (W - wide.l - wide.r - w * k) / 2 - x * k;
  // In a narrow window the panel covers the right side. Move the drawing so that the selection stays in view.
  if (tight && W >= 560 && S.sel.length === 1) {
    const id = S.sel[0], line = findLine(id), at = line ? Number(line.d.match(/^M([\d.]+)/)[1]) + 30 : findPart(id)?.x ?? 0;
    ox = Math.min(ox, W - 350 - at * k);
  }
  const oy = t + (Hh - t - b - h * k) / 2 - y * k;
  return { k, ox, oy };
}
function canvas() {
  if (S.editor) return "";
  const { k, ox, oy } = frame();
  const changed = S.compare ? changesBetween(S.from, S.to).map((p) => p.id) : null;
  let body = "";
  if (S.inside) {
    body = INNER_LINES.map((l) => drawLine(l, changed)).join("") + INNER.map((p) => drawPart(p, changed)).join("") +
      [["c1", 500, 300, "WCK-001", -38, 4], ["f1", 740, 300, "WFM-001", 40, 4], ["av", 650, 385, "ABV-001", 0, 22]].map(([id, x, y, n, tx, ty]) => `<g class="jump" data-do="leave" data-arg="${id}" transform="translate(${x} ${y})"><circle r="4" fill="var(--panel)" stroke="var(--ink)" stroke-width="1.5"/><text x="${tx}" y="${ty}" text-anchor="middle">${n}</text></g>`).join("");
  } else if (!S.empty) {
    // A block is not faint when a part inside it changes.
    const shown = changed?.some((c) => INNER.some((p) => p.id === c)) ? [...changed, "sk"] : changed;
    const region = S.full ? `<g><rect class="region" x="500" y="215" width="240" height="170" rx="4"/><text class="tag" x="504" y="207" style="text-anchor:start">Filter skid, revision 2</text></g>` : "";
    const removed = S.diff ? `<g class="part d-del"><g transform="translate(640 90)"><g class="sym">${SYMBOLS.tgauge}</g><text y="-22">WTG-001</text></g><path d="M640 130V110" fill="none" stroke="currentColor" stroke-width="2"/></g>` : "";
    const ghost = S.diff && S.moved ? `<g class="part faint" style="opacity:.4"><g transform="translate(340 225)"><g class="sym">${SYMBOLS.pgauge}</g></g><path d="M348 238 360 245" stroke="currentColor" fill="none"/></g>` : "";
    body = region + lines(S.full).map((l) => drawLine(l, changed)).join("") + parts(S.full).map((p) => drawPart(p, shown)).join("") + removed + ghost;
  }
  const g = 20 * k;
  return `<svg id="canvas" role="img" aria-label="Sample drawing of a cooling water loop" class="${S.diff ? "plain" : ""}" style="--fs:${Math.min(14, Math.max(11, 11.5 / k)).toFixed(1)}px">
    <defs><pattern id="dots" width="${g}" height="${g}" x="${ox % g}" y="${oy % g}" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="var(--dot)"/></pattern></defs>
    <rect width="100%" height="100%" fill="url(#dots)"/><g transform="translate(${ox} ${oy}) scale(${k})">${body}</g></svg>`;
}

// ------------------------------------------------------------------- bars
const ddown = '<svg class="i" viewBox="0 0 16 16" aria-hidden="true" style="width:12px"><path d="M4 6l4 4 4-4"/></svg>';
function top() {
  const path = S.inside
    ? `<button type="button" class="text" data-do="leave" title="Return to the parent schematic">Cooling water loop</button><span class="muted">/</span><button type="button" class="text" id="title">Filter skid</button><span id="saved">Saved in this browser</span>`
    : `<button type="button" class="text" id="title" data-do="menu" data-arg="drawings" aria-expanded="${S.menu === "drawings"}" title="Your drawings">${S.empty ? "Untitled" : "Cooling water loop"}${ddown}</button><span id="saved">Saved in this browser</span>`;
  return `<header id="top"><button type="button" class="text" id="brand" data-do="menu" data-arg="main" aria-expanded="${S.menu === "main"}" title="Main menu">FluidDraw${ddown}</button><i class="bar"></i>${path}<span class="grow"></span>
    ${ib("undo", "Undo (Ctrl+Z)", "soon")}${ib("redo", "Redo (Ctrl+Shift+Z)", "soon", "", "disabled")}<i class="bar wide"></i>
    <button type="button" class="text" data-do="win" data-arg="find" title="Find a part, state, drawing, or command (Ctrl+K)">${i("search")}<span class="wide">Find</span></button>
    <button type="button" class="text" data-do="panel" data-arg="revisions" aria-expanded="${S.panel === "revisions"}" title="Revisions">${S.empty ? "No revisions" : S.inside ? 'Revision 2<span class="muted wide">1 change</span>' : 'Revision 3<span class="muted wide">5 changes</span>'}</button>
    <button type="button" class="text" data-do="menu" data-arg="export" aria-expanded="${S.menu === "export"}">Export</button></header>`;
}
function library() {
  if (!S.lib) return `<button type="button" class="btn float" id="parts-show" data-do="lib" title="Show the parts library (P)">${i("parts")}Parts</button>`;
  const q = S.query.toLowerCase();
  const groups = LIB.map(([g, list]) => [g, list.filter(([, n]) => n.toLowerCase().includes(q))]).filter(([, l]) => l.length);
  return `<aside class="float" id="parts" aria-label="Parts library"><header><input class="field" id="q" placeholder="Find a symbol" aria-label="Find a symbol" value="${esc(S.query)}">${ib("hide", "Hide the parts library (P)", "lib")}</header>
    <div class="scroll">${groups.map(([g, list]) => `<h3>${g}</h3><div class="tiles">${list.map(([k, n]) => `<button type="button" class="tile" data-do="tile" data-arg="${n}" title="Drag ${n.toLowerCase()} onto the drawing">${sym(k)}${n}</button>`).join("")}</div>`).join("") || '<p class="note" style="padding:8px 4px">No symbol has this name. New symbol makes one.</p>'}</div>
    <footer><button type="button" class="text" data-do="editor">${i("plus")}<span class="w">New symbol</span></button></footer></aside>`;
}
function statesBar() {
  const pick = (which) => `<select class="field" data-pick="${which}" aria-label="${which === "from" ? "From state" : "To state"}">${states.map((s) => `<option value="${s.id}" ${S[which] === s.id ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select>`;
  if (S.compare) return `<div class="float" id="states"><span class="second">From</span>${pick("from")}${ib("swap", "Swap the two states", "swap")}<span class="second">To</span>${pick("to")}<i class="bar"></i><button type="button" class="btn" data-do="done">Done</button></div>`;
  if (S.diff) return `<div class="float" id="states"><span class="second" style="color:var(--ink)">Revision 3 to now</span><i class="bar"></i><span class="second"><i class="sw go"></i> 2 added</span><span class="second"><i class="sw stop"></i> 1 removed</span><span class="second"><i class="sw change"></i> 2 changed</span><i class="bar"></i><button type="button" class="btn" data-do="done">Done</button></div>`;
  if (S.empty) return `<div class="float" id="states"><button type="button" class="tab on">Default State</button>${ib("plus", "Add a state", "soon")}</div>`;
  return `<div class="float" id="states"><div class="tabs">${states.map((s) => `<button type="button" class="tab ${s.id === S.state ? "on" : ""}" data-do="state" data-arg="${s.id}" data-ctx="statemenu">${esc(s.name)}</button>${s.id === S.state ? ib("more", `Menu for ${esc(s.name)}`, "menu", "state", `aria-expanded="${S.menu === "state"}"`) : ""}`).join("")}</div>${ib("plus", "Add a state", "addstate")}<i class="bar"></i><button type="button" class="tab" data-do="compare" title="Show what changes between two states">Compare</button></div>`;
}
const UNIT_NAMES = { typed: "Units as typed", metric: "Metric", us: "US" };
const PROBLEMS = [["v3", "WBV-003 has no size."], ["a3", "The air line from ABV-001 has no pressure rating."]];
function corners() {
  return `<div class="float" id="view"><button type="button" class="text units" data-do="menu" data-arg="units" aria-expanded="${S.menu === "units"}">${UNIT_NAMES[S.units]}</button>${ib("minus", "Zoom out", "soon")}<button type="button" class="text" data-do="soon" title="Fit the drawing (F)" style="padding:0 4px">${Math.round(frame().k * 100)}%</button>${ib("plus", "Zoom in", "soon")}</div>
    ${S.empty ? "" : `<div class="float" id="problems"><button type="button" class="text" data-do="menu" data-arg="problems" aria-expanded="${S.menu === "problems"}"><i class="warn-dot"></i>${PROBLEMS.length}<span class="w">problems</span></button></div>`}`;
}

// ------------------------------------------------------------ right panel
const VALUES = { line: LINE_VALUES, part: PART_VALUES };
// Each part and line has its own values. They start as a copy of the sample values.
const own = {};
const valuesOf = (kind, id) => (own[id] ??= structuredClone(VALUES[kind]));
const MISSING = { v3: "size", a3: "rating" };
function valueRows(kind, keys) {
  return keys.map((key) => {
    if (S.sel.length === 1 && MISSING[S.sel[0]] === key) return row(VALUES[kind][key][0], "<small>Not set</small>");
    const [label, list] = valuesOf(kind, S.sel[0])[key], open = S.value === key;
    const text = list.map(([n, u, m]) => `<span>${showValue([n, u], S.units)}<small>${m.join(", ")}</small></span>`).join("");
    const editor = open ? `<div class="edit">${list.map(([n, u, m], at) => `${at ? '<div style="height:8px"></div>' : ""}<div class="pair"><input class="field" aria-label="${label}" value="${n}" data-val="${kind}.${key}.${at}.0"><select class="field" aria-label="Unit" data-val="${kind}.${key}.${at}.1">${(["in", "mm", "m", "ft"].includes(u) ? ["in", "mm", "m", "ft"] : ["psig", "psia", "psi", "bar"]).map((x) => `<option ${x === u ? "selected" : ""}>${x}</option>`).join("")}</select></div><div class="marks">${marks.map((x) => `<label class="check"><input type="checkbox" data-mark="${kind}.${key}.${at}.${x}" ${m.includes(x) ? "checked" : ""}>${x}</label>`).join("")}</div>`).join("")}${list.length < 2 ? `<button type="button" class="link" data-do="second" data-arg="${kind}.${key}" style="margin-top:5px">Add second value</button>` : `<button type="button" class="link" data-do="onevalue" data-arg="${kind}.${key}" style="margin-top:5px">Remove second value</button>`}</div>` : "";
    return `<li><button type="button" data-do="value" data-arg="${key}" aria-expanded="${open}" class="${open ? "now" : ""}"><span class="k">${label}</span><span class="v">${text}</span></button>${editor}</li>`;
  }).join("");
}
const row = (k, v, act = "soon") => `<li><button type="button" data-do="${act}"><span class="k">${k}</span><span class="v">${v}</span></button></li>`;
const head = (title, sub, close = "done") => `<header><div class="grow"><h3>${title}</h3><p>${sub}</p></div>${ib("close", "Close (Esc)", close)}</header>`;

function partPanel(p) {
  const has = POSITIONS[p.kind];
  const links = [...lines(S.full), ...(S.full || S.inside ? INNER_LINES : [])].flatMap((l) => l.a === p.id ? [[l.b, l]] : l.b === p.id ? [[l.a, l]] : []).filter(([id], n, all) => id && all.findIndex((o) => o[0] === id) === n);
  const positions = has ? `<section><h4>Position in ${esc(stateName(S.state))}</h4>${seg("pos", position(S.state, p.id), has.map(([id, n, r]) => [id, n, r]))}
    <ul class="rows" style="margin-top:7px">${states.filter((s) => s.id !== S.state).map((s) => { const q = posOf(p.kind, position(s.id, p.id)); return `<li><button type="button" data-do="state" data-arg="${s.id}" title="Switch to ${esc(s.name)}"><span class="second">${esc(s.name)}</span><span class="end"><i class="sw ${q[2]}"></i>${q[1]}</span></button></li>`; }).join("")}</ul>
    ${p.normal ? `<p class="note">${p.normal}. The normal position is a fact about the valve and is the same in every state.</p>` : ""}</section>` : "";
  return head(p.name, p.type) + `<div class="scroll">${positions}
    <section><h4>Values</h4><ul class="rows">${valueRows("part", ["size", "rating"])}${row("Maker, model", '<small>Not set</small>')}</ul></section>
    ${links.length ? `<section><h4>Connected to</h4><ul class="rows">${links.map(([id, l]) => { const o = findPart(id); return o ? `<li><button type="button" data-do="select" data-arg="${id}" title="Go to ${o.name}"><span>${o.name}</span><span class="end muted"><i class="sw ${l.fluid}"></i>${o.type}</span></button></li>` : ""; }).join("")}</ul></section>` : ""}</div>
    <footer>${ib("turnl", "Turn left ( [ )", "soon")}${ib("turnr", "Turn right ( ] )", "soon")}${ib("copy", "Duplicate (Ctrl+D)", "soon")}${ib("trash", "Delete (Delete)", "soon")}<span class="grow"></span><button type="button" class="text" data-do="editor">Edit symbol</button></footer>`;
}
function linePanel(l) {
  const a = l.a && findPart(l.a)?.name, b = l.b && findPart(l.b)?.name;
  return head(l.fluid === "water" ? "Water line" : "Air line", a && b ? `${a} to ${b}` : a || b) + `<div class="scroll"><section>
    <label class="lab" for="fl">Fluid</label><select class="field" id="fl"><option>${l.fluid === "water" ? "Water" : "Compressed air"}</option><option>${l.fluid === "water" ? "Compressed air" : "Water"}</option></select></section>
    <section><ul class="rows">${valueRows("line", ["size"])}${row("Material", "Stainless steel 316")}${valueRows("line", ["pressure", "rating", "length"])}</ul><button type="button" class="link" style="margin-top:6px" data-do="soon">Add another value</button></section></div>
    <footer><button type="button" class="btn grow" data-do="paste">${i("copy")}Copy line data</button>${ib("trash", "Delete (Delete)", "soon")}</footer>`;
}
function childPanel() {
  return head("Filter skid", "Child schematic, parts 101 to 199") + `<div class="scroll"><section><h4>Show as</h4>${seg("full", S.full ? "full" : "block", [["block", "Block"], ["full", "In place"]])}</section>
    <section><h4>Revision</h4><select class="field" aria-label="Revision"><option>Revision 2, Dec 9</option><option>Revision 3, Dec 12</option></select><p class="note">Revision 3 is newer and changes 1 part. <button type="button" class="link" data-do="soon">Compare with revision 3</button></p></section>
    <section><h4>State of the skid</h4><ul class="rows">${states.map((s) => [s.id, { s2: "Isolated", s3: "Backflush" }[s.id] ?? "Filtering"]).map(([s, n]) => `<li><div class="r ${S.state === s ? "now" : ""}"><span class="second grow">${esc(stateName(s))}</span><button type="button" class="link" data-do="soon">${n}</button></div></li>`).join("")}</ul><p class="note">Each state of this drawing selects one state of the skid.</p></section></div>
    <footer><button type="button" class="btn grow" data-do="inside">${i("enter")}Open schematic</button>${ib("trash", "Delete (Delete)", "soon")}</footer>`;
}
function severalPanel() {
  const ps = S.sel.map(findPart).filter(Boolean), kinds = new Set(ps.map((p) => p.kind));
  const same = kinds.size === 1 && POSITIONS[ps[0]?.kind], values = new Set(ps.map((p) => position(S.state, p.id)));
  return head(`${S.sel.length} selected`, ps.map((p) => p.name).join(", ")) + `<div class="scroll"><section><h4>Align</h4><div style="display:flex;gap:2px;margin-left:-6px">${ib("alignh", "Align on one horizontal line", "soon")}${ib("alignv", "Align on one vertical line", "soon")}${ib("space", "Make the spaces equal", "soon")}</div></section>
    ${same ? `<section><h4>Position in ${esc(stateName(S.state))}</h4>${seg("pos", values.size === 1 ? [...values][0] : "", same)}${values.size > 1 ? '<p class="note">The selected parts have different positions. A choice here sets all of them.</p>' : ""}</section>` : ""}
    <section><h4>Values</h4><ul class="rows">${valueRows("part", ["size", "rating"])}</ul></section></div>
    <footer>${ib("turnr", "Turn right ( ] )", "soon")}${ib("copy", "Duplicate (Ctrl+D)", "soon")}${ib("trash", "Delete (Delete)", "soon")}</footer>`;
}
function comparePanel() {
  const list = changesBetween(S.from, S.to);
  return head(`${list.length} ${list.length === 1 ? "part changes" : "parts change"}`, `${esc(stateName(S.from))} to ${esc(stateName(S.to))}`) + `<div class="scroll"><section><ul class="rows">${list.map((p) => { const a = posOf(p.kind, position(S.from, p.id)), b = posOf(p.kind, position(S.to, p.id)); return `<li><button type="button" data-do="soon"><span>${p.name}</span><span class="end"><i class="sw ${a[2]}"></i>${a[1]}<span class="muted">to</span><i class="sw ${b[2]}"></i>${b[1]}</span></button></li>`; }).join("") || '<p class="second" style="padding:4px 7px">The two states are the same.</p>'}</ul></section></div>`;
}
const CHANGES = [["go", "ABV-001 and APG-001 added"], ["stop", "WTG-001 removed"], ["change", "WFM-001 range 0 to 10 becomes 0 to 20 gpm"], ["change", "Line from the skid to WFM-001 size 3/4 in becomes 1 in"]];
function revisionsPanel() {
  if (S.empty) return head("Revisions", "No revisions yet") + `<div class="scroll"><section><p class="second">Place the first part. Then you can save revision 1 here.</p></section></div>`;
  return head("Revisions", "Last saved Dec 12, 4:10 PM") + `<div class="scroll"><section><h4>Changes since revision 3 <button type="button" class="link" data-do="diff" style="font-weight:400">Compare</button></h4>
    <ul style="display:grid;gap:5px;margin-bottom:10px">${CHANGES.map(([c, t]) => `<li style="display:flex;gap:8px;align-items:baseline"><i class="sw ${c}"></i><span>${t}</span></li>`).join("")}<li class="muted" style="padding-left:16px">1 part moved</li></ul>
    <label class="lab" for="note">Summary (optional)</label><input class="field" id="note" value="Added air supply for the backflush"><button type="button" class="btn main wide" style="margin-top:8px" data-do="saverev">Save revision 4</button></section>
    <section><h4>Earlier</h4><ul class="rows">${[[3, "Added the filter skid", "Dec 12"], [2, "Larger pump, new return valve", "Dec 8"], [1, "First version", "Dec 1"]].map(([n, t, d]) => `<li><button type="button" data-do="diff" title="Compare revision ${n} with the drawing now"><span class="muted">${n}</span><span class="grow">${t}</span><span class="muted">${d}</span></button></li>`).join("")}</ul></section></div>`;
}
function diffPanel() {
  const text = [["", '"parts": ['], ["", '  {"id": "p6", "type": "check-valve"},'], ["chg", '~ {"id": "p7", "type": "flow-meter",'], ["del", '-  "range": "0 to 10 gpm"}'], ["add", '+  "range": "0 to 20 gpm"}'], ["del", '- {"id": "p9", "type": "temperature-gauge"}'], ["add", '+ {"id": "p12", "type": "ball-valve"}'], ["add", '+ {"id": "p13", "type": "pressure-gauge"}'], ["", "]"]];
  return head("Changes", "Revision 3 to now") + `<div class="scroll"><section>${seg("raw", S.raw ? "raw" : "list", [["list", "List"], ["raw", "File text"]])}</section>${S.raw ? `<div class="raw">${text.map(([c, t]) => `<div class="${c}">${esc(t)}</div>`).join("")}</div>` : `<section><ul class="rows">${CHANGES.map(([c, t]) => `<li><button type="button" data-do="soon"><i class="sw ${c}"></i><span>${t}</span></button></li>`).join("")}</ul></section><section><label class="check"><input type="checkbox" data-flag="moved" ${S.moved ? "checked" : ""}>Show moved parts (1)</label></section>`}</div>`;
}
function side() {
  let html = "";
  if (S.diff) html = diffPanel();
  else if (S.compare) html = comparePanel();
  else if (S.panel === "revisions") html = revisionsPanel();
  else if (S.paste || S.empty) html = "";
  else if (S.sel.length > 1) html = severalPanel();
  else if (S.sel[0] === "sk") html = childPanel();
  else if (S.sel.length) { const l = findLine(S.sel[0]), p = findPart(S.sel[0]); html = p ? partPanel(p) : l ? linePanel(l) : ""; }
  return html && `<aside class="float" id="side" aria-label="Details">${html}</aside>`;
}

// ------------------------------------------------------------------ menus
function menu() {
  const W = app.clientWidth, box = (pos, html, w = 220) => `<div class="float menu" role="menu" style="${pos};width:${w}px;max-width:calc(100% - 20px)">${html}</div>`;
  if (S.menu === "main") return box("left:10px;top:48px", item("file", "New drawing", "scene", "empty") + item("open", "Open file", "soon", "", "Ctrl+O") + "<hr>" + item("gear", "Drawing settings", "win", "settings") + item("keys", "Shortcuts", "win", "shortcuts", "?") + item("theme", S.theme === "dark" ? "Light theme" : "Dark theme", "theme"), 230);
  if (S.menu === "drawings") return box(`left:${Math.min(108, W - 310)}px;top:48px`, [["Cooling water loop", "Changed 2 min ago", "Downloaded Dec 12", 1], ["Filter skid", "Changed Dec 12", "Downloaded Dec 12"], ["Hydraulic test stand", "Changed Dec 4", "Never downloaded"]].map(([n, a, b, on]) => `<button type="button" role="menuitem" data-do="soon" class="${on ? "on" : ""}" style="display:grid;gap:0;padding:7px 9px"><span>${n}</span><small style="font-size:12px;${b === "Never downloaded" ? "color:var(--ink-2)" : "color:var(--ink-3)"}">${a}. ${b}.</small></button>`).join("") + "<hr>" + item("plus", "New drawing", "scene", "empty") + item("open", "Open file", "soon", "", "Ctrl+O"), 290);
  if (S.menu === "export") return box("right:10px;top:48px", `<div style="padding:8px 9px 9px"><p class="lab">File type</p>${[["FluidDraw file", "Everything, with symbols, names, and child schematics", 1], ["Picture", "SVG or PNG of the state on the screen"], ["DEXPI", "For plant design tools. 2 parts become general items."]].map(([n, d, c]) => `<label class="check" style="align-items:flex-start;padding:6px 0"><input type="radio" name="ex" ${c ? "checked" : ""} style="margin-top:2px"><span>${n}<br><small class="muted" style="font-size:12px">${d}</small></span></label>`).join("")}<button type="button" class="btn main wide" style="margin-top:8px" data-do="downloaded">Download</button></div>`, 290);
  if (S.menu === "units") return box("right:10px;bottom:54px", [["typed", "As typed"], ["metric", "Metric"], ["us", "US"]].map(([id, n]) => `<button type="button" role="menuitemradio" aria-checked="${S.units === id}" data-do="units" data-arg="${id}" class="${S.units === id ? "on" : ""}">${n}</button>`).join("") + '<hr><p class="note" style="margin:0;padding:3px 9px 6px">This choice changes only the display.</p>', 210);
  if (S.menu === "problems") return box(`left:10px;bottom:${W < 760 ? 100 : 54}px`, PROBLEMS.map(([id, t]) => `<button type="button" role="menuitem" data-do="select" data-arg="${id}">${t}</button>`).join(""), 320);
  if (S.menu === "state") { const base = S.state === "s1", tab = app.querySelector(".tab.on")?.getBoundingClientRect(), a = app.getBoundingClientRect(); return box(`left:${Math.max(10, (tab?.left ?? 300) - a.left)}px;bottom:${W < 760 ? 106 : 60}px`, item("pen", "Rename", "soon", "", "F2") + item("copy", "Duplicate", "dupstate") + (base ? '<hr><p class="note" style="margin:0;padding:3px 9px 6px">The other states follow Default State, so it cannot be deleted.</p>' : item("left", "Move left") + item("right", "Move right") + "<hr>" + item("trash", "Delete", "delstate")), 220); }
  if (S.menu === "context") {
    const [x, y] = S.at, id = S.sel[0], p = id && findPart(id), l = id && !p && findLine(id);
    const left = Math.min(x, W - 250), topp = Math.max(50, Math.min(y, app.clientHeight - 300));
    let html = p && p.id !== "sk" ? (POSITIONS[p.kind] ? `<div style="padding:3px 4px 2px">${seg("pos", position(S.state, p.id), POSITIONS[p.kind])}</div><hr>` : "") + item("turnr", "Turn", "soon", "", "]") + item("copy", "Duplicate", "soon", "", "Ctrl+D") + item("pen", "Edit symbol", "editor") + "<hr>" + item("trash", "Delete", "soon", "", "Delete")
      : p ? item("enter", "Open schematic", "inside") + item("parts", S.full ? "Show as a block" : "Show in place", "full", S.full ? "block" : "full") + "<hr>" + item("trash", "Delete", "soon", "", "Delete")
      : l ? item("copy", "Copy line data", "paste", "", "Ctrl+Shift+C") + item("line", "Automatic route") + "<hr>" + item("trash", "Delete", "soon", "", "Delete")
      : item("copy", "Paste", "soon", "", "Ctrl+V") + item("select", "Select all", "soon", "", "Ctrl+A") + item("search", "Fit the drawing", "soon", "", "F");
    return box(`left:${left}px;top:${topp}px`, html, 236);
  }
  return "";
}

// ---------------------------------------------------------------- windows
const win = (title, body, foot = "", w = 440) => `<div id="shade" data-do="shade"><div class="float window" role="dialog" aria-modal="true" aria-label="${title}" style="--w:${w}px"><header><h3>${title}</h3>${ib("close", "Close (Esc)", "closewin")}</header><div class="body">${body}</div>${foot && `<footer>${foot}</footer>`}</div></div>`;
const TABS = [["names", "Names"], ["numbers", "Numbers"], ["fluids", "Fluids"], ["units", "Units and values"], ["symbols", "Symbols"]];
const NAMES = [["ball", "Ball valve", "BV", "HV"], ["check", "Check valve", "CK", "CV"], ["pump", "Pump", "PU", "P"], ["pgauge", "Pressure gauge", "PG", "PI"], ["flow", "Flow meter", "FM", "FI"], ["filter", "Filter", "FL", "F"]];
const table = (heads, rows) => `<table><thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
const inp = (v, label) => `<input value="${v}" aria-label="${label}">`;
function settings() {
  const count = (fluid) => lines(true).filter((l) => l.fluid === fluid).length;
  const isa = S.naming !== "FluidDraw";
  const pages = {
    names: () => seg("naming", S.naming, [["FluidDraw", "FluidDraw"], ["ISA", "ISA"], ["ISO", "ISO"]]) + table(["", "Part", "Letters", "Example"], NAMES.map(([k, n, fd, is]) => [sym(k), n, inp(isa ? is : fd, `Letters for ${n}`), isa ? `${is}-001` : `W${fd}-001`])) + `<p class="note">${isa ? "The letters in this table are samples. They must be checked against the published standard." : "The first letter comes from the fluid on the line. Water gives W, so a water flow meter is WFM."}</p>`,
    numbers: () => table(["Schematic", "Numbers", "Example"], [["Cooling water loop", inp("0XX", "Numbers for the main schematic"), "WBV-001"], ["Filter skid", `<select class="field" data-pick="area" style="width:90px" aria-label="Numbers for the filter skid">${[1, 2, 3].map((n) => `<option value="${n}" ${S.area == n ? "selected" : ""}>${n}XX</option>`).join("")}</select>`, `WBV-${S.area}01`]]) + `<div><h4 style="margin:0 0 6px;font-size:13px">Numbers count</h4>${seg("soon", "type", [["type", "Separately for each part type"], ["all", "Through all parts"]])}</div>${S.area === "1" ? "" : `<div class="edit" style="margin-left:0;margin-right:0"><p>4 names change. WBV-101 becomes WBV-${S.area}01.</p><p class="note">WBV-101 is in a saved revision, so a label with the old name can exist on the real system.</p><button type="button" class="btn main" style="margin-top:9px" data-do="renumber">Change 4 names</button></div>`}`,
    fluids: () => table(["", "Fluid", "Letter", "Lines"], [['<i class="sw water"></i>', inp("Water", "Fluid"), inp("W", "Letter"), count("water")], ['<i class="sw air"></i>', inp("Compressed air", "Fluid"), inp("A", "Letter"), count("air")]]) + `<button type="button" class="btn" data-do="soon">${i("plus")}Add fluid</button>`,
    units: () => `<div><p class="lab">Show values in</p>${seg("units", S.units, [["typed", "As typed"], ["metric", "Metric"], ["us", "US"]])}</div><div class="pair"><div><label class="lab" for="atm">Atmospheric pressure</label><input class="field" id="atm" value="14.696 psia"></div></div><p class="note" style="margin-top:6px">FluidDraw uses this pressure to convert between psig and psia.</p><div><p class="lab">Checkboxes for values</p>${table(["", ""], [...marks.map((m) => [inp(m, "Checkbox name"), ""])])}<button type="button" class="btn" style="margin-top:6px" data-do="soon">${i("plus")}Add checkbox</button></div>`,
    symbols: () => `<div><p class="lab">Style</p>${seg("symbols", S.symbols, [["ISO 1219", "ISO 1219"], ["ISA-5.1", "ISA-5.1"], ["Custom", "Custom"]])}</div><div class="tiles" style="grid-template-columns:repeat(auto-fill,minmax(68px,1fr))">${LIB.slice(0, 4).flatMap((g) => g[1]).map(([k, n]) => `<button type="button" class="tile" data-do="editor" title="Edit ${n.toLowerCase()}" style="cursor:pointer">${sym(k)}${n}</button>`).join("")}</div><div><p class="lab">Position colors</p>${table(["Position", "Fill"], [["Open, running", '<i class="sw go"></i>&ensp;Green'], ["Closed, stopped", '<i class="sw stop"></i>&ensp;Red']])}</div>`,
  };
  return `<div id="shade" data-do="shade"><div class="float window" role="dialog" aria-modal="true" aria-label="Drawing settings" style="--w:700px"><div class="settings"><nav><p>Drawing settings</p>${TABS.map(([id, n]) => `<button type="button" data-do="tab" data-arg="${id}" ${S.tab === id ? 'aria-current="page"' : ""}>${n}</button>`).join("")}</nav><div><header><h3>${TABS.find((t) => t[0] === S.tab)[1]}</h3>${ib("close", "Close (Esc)", "closewin")}</header><div class="body">${pages[S.tab]()}</div></div></div></div></div>`;
}
function findResults(q) {
  const list = [...parts(true).map((p) => [p.name, p.type, "select", p.id, p.kind]), ...states.map((s) => [s.name, "State", "state", s.id]), ["Filter skid", "Child schematic", "select", "sk", "skid"], ["Compare states", "Command", "compare", ""], ["Drawing settings", "Command", "win", "settings"], ["Save a revision", "Command", "panel", "revisions"]];
  const hits = list.filter(([n, t]) => `${n} ${t}`.toLowerCase().includes(q.toLowerCase())).slice(0, 8);
  return hits.map(([n, t, d, a, k], at) => `<button type="button" class="result ${at ? "" : "on"}" data-do="${d}" data-arg="${a}">${k ? sym(k) : '<span style="width:30px"></span>'}<span>${esc(n)}</span><span class="muted" style="margin-left:auto">${t}</span></button>`).join("") || '<p class="second" style="padding:8px 12px">Nothing in this drawing has this name.</p>';
}
function windows() {
  if (S.win === "settings") return settings();
  if (S.win === "find") return `<div id="shade" class="clear" data-do="shade"><div class="float window" role="dialog" aria-label="Find" style="--w:480px"><div style="padding:8px;border-bottom:1px solid var(--line)"><input class="field" id="find-q" style="border:0;background:none;font-size:15px;height:34px" placeholder="Find a part, state, drawing, or command" aria-label="Find" value="bv"></div><div id="find-r" style="padding:6px">${findResults("bv")}</div></div></div>`;
  if (S.win === "overwrite") return win("Revision 2 is in use", `<p class="second">These schematics contain revision 2 of Filter skid.</p><ul style="margin:11px 0;display:grid;gap:7px"><li style="display:flex;justify-content:space-between"><span>Cooling water loop</span><span class="muted">1 copy</span></li><li style="display:flex;justify-content:space-between"><span>Hydraulic test stand</span><span class="muted">2 copies</span></li></ul><p class="second">Your change removes the air port, so one line in each schematic becomes loose.</p><p class="note">FluidDraw checks only the drawings in this browser.</p>`, `<button type="button" class="btn" data-do="soon">Overwrite revision 2</button><button type="button" class="btn" data-do="soon">See the changes</button><button type="button" class="btn main" data-do="closewin">Save as revision 4</button>`, 480);
  if (S.win === "badfile") return win("The file did not open", `<p class="second">pump-skid.fluid.json has 2 errors. Your open drawing did not change.</p><ul style="margin-top:12px;display:grid;gap:9px">${[[18, 'The line "b4" ends at the part "a9", which is not in the file.'], [31, 'The state "Drain mode" gives the part "a1" the position "half". A pump has only "running" and "stopped".']].map(([n, t]) => `<li style="display:flex;gap:12px"><span class="muted" style="flex:none;width:46px">Line ${n}</span><span>${esc(t)}</span></li>`).join("")}</ul>`, `<button type="button" class="btn" data-do="soon">Copy the list</button><button type="button" class="btn main" data-do="closewin">Close</button>`, 500);
  if (S.win === "shortcuts") return win("Shortcuts", `<div class="pair" style="gap:4px 28px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))">${[["Move a part", "Drag"], ["Draw a line", "Drag from a dot"], ["Connect two dots", "Click, click"], ["Pan", "Drag the page"], ["Zoom", "Wheel"], ["No snapping", "Hold Alt"], ["Select a box", "Shift + drag"], ["Turn", "[ and ]"], ["Find", "Ctrl + K"], ["Next state", "Alt + right arrow"], ["Parts library", "P"], ["Hide all panels", "Ctrl + \\"], ["Undo", "Ctrl + Z"], ["Download", "Ctrl + S"]].map(([a, b]) => `<div style="display:flex;justify-content:space-between;min-height:25px"><span>${a}</span><kbd>${b}</kbd></div>`).join("")}</div>`, "", 560);
  return "";
}
function editor() {
  const big = `<svg viewBox="-44 -32 88 64" aria-label="Ball valve symbol on the editing grid"><defs><pattern id="eg" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M5 0H0V5" fill="none" stroke="var(--line)" stroke-width=".15"/></pattern></defs><rect x="-200" y="-200" width="400" height="400" fill="url(#eg)"/><path d="M-200 0H200M0-200V200" stroke="var(--line-2)" stroke-width=".2"/><g class="sym" style="stroke-width:1;fill:${S.edpos === "open" ? "var(--go-fill)" : "var(--stop-fill)"}">${SYMBOLS.ball}</g><circle r="6.6" class="halo" style="stroke-width:.4;opacity:1"/>${[["a", -20], ["b", 20]].map(([n, x]) => `<circle cx="${x}" r="1.3" fill="var(--panel)" stroke="var(--sand)" stroke-width=".5"/><text x="${x * 1.17}" y="1.1" style="font-size:3px;fill:var(--sand);text-anchor:${x < 0 ? "end" : "start"}">${n}</text>`).join("")}</svg>`;
  const color = (id) => `<select class="field" style="width:104px" aria-label="Fill color"><option>${id === "open" ? "Green" : "Red"}</option><option>No fill</option></select>`;
  return `<div id="editor"><header><h3 style="margin:0;font-size:14px;font-weight:600">Ball valve</h3><span class="muted wide">Your copy. The original stays in the library.</span><span class="grow"></span>${ib("undo", "Undo", "soon")}<button type="button" class="btn" data-do="done">Cancel</button><button type="button" class="btn main" data-do="done">Save symbol</button></header>
    <div class="tools">${[["select", "Select"], ["line", "Line"], ["rect", "Rectangle"], ["circle", "Circle"], ["arc", "Arc"], ["text", "Text"], ["port", "Port"]].map(([c, n], at) => ib(c, n, "soon", "", at ? "" : 'aria-pressed="true"')).join("")}</div><div class="board">${big}</div>
    <aside><section><h4>Circle</h4><div class="pair"><div><label class="lab" for="er">Radius</label><input class="field" id="er" value="5"></div><div><label class="lab" for="ef">Fill</label><select class="field" id="ef"><option>By position</option><option>No fill</option></select></div></div></section>
    <section><h4>Positions</h4>${[["open", "Open"], ["closed", "Closed"]].map(([id, n]) => `<div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><label class="check grow"><input type="radio" name="ep" data-edpos="${id}" ${S.edpos === id ? "checked" : ""}>${n}</label>${color(id)}</div>`).join("")}<button type="button" class="link" data-do="soon">Add position</button></section>
    <section><h4>Ports</h4><ul class="rows">${["a", "b"].map((n) => `<li><button type="button" data-do="soon"><span>${n}</span><span class="end muted">${n === "a" ? "Left" : "Right"}</span></button></li>`).join("")}</ul><p class="note">Flow passes between a and b.</p></section>
    <section><h4>Real size</h4><svg viewBox="0 0 200 50" style="width:100%;display:block"><path d="M10 25H180" stroke="var(--water)" stroke-width="2"/><g transform="translate(60 25)" class="sym" style="fill:var(--go-fill)">${SYMBOLS.ball}</g><g transform="translate(135 25)" class="sym" style="fill:var(--stop-fill)">${SYMBOLS.ball}</g></svg></section></aside></div>`;
}

// ----------------------------------------------------------------- render
function render() {
  app.dataset.ui = S.theme;
  if (S.hidden) { app.innerHTML = canvas(); return; }
  const scroll = app.querySelector("#side .scroll")?.scrollTop ?? 0, lib = app.querySelector("#parts .scroll")?.scrollTop ?? 0;
  const empty = S.empty ? `<div id="empty"><p>Drag a symbol from the left to start.</p><div style="display:flex;gap:8px"><button type="button" class="btn" data-do="soon">Open file</button><button type="button" class="btn" data-do="scene" data-arg="start">Open the sample drawing</button></div></div>` : "";
  const toast = S.paste ? `<div class="float" id="toast"><span>${S.got.length ? `${S.got.length} ${S.got.length === 1 ? "line has" : "lines have"} the new data` : "Click each line that gets the size, material, and pressure rating"}</span><button type="button" class="btn" data-do="done">Done</button></div>`
    : S.toast ? `<div class="float" id="toast" role="status"><span>${esc(S.toast[0])}</span>${S.toast[1] ? `<button type="button" class="btn" data-do="${S.toast[1] === "Undo" ? "undo" : "hidetoast"}">${S.toast[1]}</button>` : ib("close", "Close", "hidetoast")}</div>` : "";
  app.innerHTML = canvas() + (S.editor ? editor() : empty + top() + library() + side() + statesBar() + corners() + toast);
  if (!S.editor) app.insertAdjacentHTML("beforeend", menu() + windows());
  const s = app.querySelector("#side .scroll"); if (s) s.scrollTop = scroll;
  const p = app.querySelector("#parts .scroll"); if (p) p.scrollTop = lib;
}
const set = (patch) => { Object.assign(S, patch); render(); };
let timer = 0;
function say(text, button) {
  clearTimeout(timer);
  set({ toast: [text, button] });
  timer = setTimeout(() => set({ toast: null }), 5000);
}

// ------------------------------------------------- the list of the menus
const SCENES = {
  topbar: {}, states: { state: "s2" }, view: { menu: "units" }, problems: { menu: "problems" },
  part: { sel: ["v2"] }, line: { sel: ["l7"] }, value: { sel: ["l7"], value: "pressure" }, paste: { paste: "l7", got: ["l5", "l6"] },
  several: { sel: ["v1", "v2", "v3"] }, context: { sel: ["v2"], menu: "context" },
  statemenu: { state: "s2", menu: "state" }, compare: { compare: true, from: "s1", to: "s2", state: "s2" }, revisions: { panel: "revisions" }, diff: { diff: true },
  child: { sel: ["sk"] }, full: { sel: ["sk"], full: true }, inside: { inside: true }, overwrite: { win: "overwrite", inside: true },
  mainmenu: { menu: "main" }, drawings: { menu: "drawings" }, find: { win: "find" }, export: { menu: "export" },
  names: { win: "settings", tab: "names" }, numbers: { win: "settings", tab: "numbers", area: "2" }, fluids: { win: "settings", tab: "fluids" }, units: { win: "settings", tab: "units" }, symbols: { win: "settings", tab: "symbols" },
  editor: { editor: true }, shortcuts: { win: "shortcuts" }, empty: { empty: true }, message: { toast: ["Backflush was deleted", "Undo"] }, badfile: { win: "badfile" },
};
const ALL = MENUS.flatMap((g) => g.items);
function scene(id) {
  clearTimeout(timer);
  const m = ALL.find((x) => x.id === id) ?? ALL[0];
  Object.assign(S, CLEAN, { state: "s1", full: false, lib: app.clientWidth >= 520, got: [], area: "1", raw: false, hidden: false, query: "", scene: m.id }, SCENES[m.id]);
  if (m.id === "context") { S.menu = null; render(); S.menu = "context"; const b = app.querySelector('[data-part="v2"]').getBoundingClientRect(), a = app.getBoundingClientRect(); S.at = [b.right - a.left + 6, b.top - a.top - 120]; }
  render();
  if (S.menu === "state") render();
  document.getElementById("about-name").textContent = m.name;
  document.getElementById("about-text").innerHTML = [["Where", m.where], ["Opens", m.opens], ["Closes", m.closes], ["Looks like", m.look]].map(([a, b]) => `<div><dt>${a}</dt><dd>${esc(b)}</dd></div>`).join("");
  document.getElementById("guide-select").value = m.id;
  for (const b of document.querySelectorAll("#guide-list button")) {
    b.toggleAttribute("aria-current", b.dataset.arg === m.id);
    if (b.dataset.arg === m.id) b.scrollIntoView({ block: "nearest" });
  }
  try { history.replaceState(null, "", `#menu-${m.id}`); } catch { /* the address stays */ }
}

// ---------------------------------------------------------------- actions
// Close every menu and panel, and stay in the same drawing.
const closeAll = () => ({ ...CLEAN, empty: S.empty, inside: S.inside });
// Change one value list. With several parts selected, every selected part gets the result.
function editValues(path, change) {
  const [kind, key, at, last] = path.split("."), [first, ...rest] = S.sel, entry = valuesOf(kind, first)[key];
  change(entry[1], +at, last);
  for (const id of rest) valuesOf(kind, id)[key] = structuredClone(entry);
  render();
}
const DO = {
  soon() { say("This control does nothing in the mockup"); },
  step(n) { const at = ALL.findIndex((m) => m.id === S.scene); scene(ALL[(at + +n + ALL.length) % ALL.length].id); },
  scene,
  menu(id) { set({ menu: S.menu === id ? null : id }); if (S.menu === "state") render(); },
  win(id) { set({ menu: null, win: id }); document.getElementById("find-q")?.select(); },
  closewin() { set({ win: null }); },
  shade(_, e) { if (e.target.id === "shade") set({ win: null }); },
  lib() { set({ lib: !S.lib }); },
  panel(id) { const on = S.panel !== id; set({ ...closeAll(), panel: on ? id : null }); },
  done() { set({ ...closeAll(), got: [] }); },
  tile(n) { say("In the app, the symbol now follows the pointer"); },
  state(id) {
    const flash = changesBetween(S.state, id).map((p) => p.id);
    if (flash.includes("i1") && !S.full) flash.push("sk");
    set({ state: id, flash, menu: null, win: null });
    S.flash = [];
  },
  addstate() { const n = states.length + 1; states.push({ id: `s${Date.now()}`, name: `State ${n}`, set: {} }); S.state = states.at(-1).id; S.menu = null; say(`State ${n} starts the same as Default State`); },
  dupstate() { const at = states.findIndex((s) => s.id === S.state), from = states[at], copy = { id: `s${Date.now()}`, name: `${from.name} copy`, set: { ...from.set } }; states.splice(at + 1, 0, copy); S.state = copy.id; S.menu = null; say(`${copy.name} was added`); },
  delstate() { const at = states.findIndex((s) => s.id === S.state), [gone] = states.splice(at, 1); S.gone = [gone, at]; S.menu = null; S.state = "s1"; S.to = states[1]?.id ?? "s1"; say(`${gone.name} was deleted`, "Undo"); },
  undo() { if (S.gone.length) { states.splice(S.gone[1], 0, S.gone[0]); S.state = S.gone[0].id; S.gone = []; } set({ toast: null }); },
  hidetoast() { set({ toast: null }); },
  compare() { set({ ...closeAll(), compare: true, from: "s1", to: S.state === "s1" ? (states[1]?.id ?? "s1") : S.state }); },
  swap() { set({ from: S.to, to: S.from }); },
  diff() { set({ ...closeAll(), inside: false, diff: true }); },
  raw(v) { set({ raw: v === "raw" }); },
  saverev() { set({ panel: null }); say("In the app, this saves revision 4"); },
  downloaded() { set({ menu: null }); say("In the app, this downloads the file"); },
  units(u) { set({ units: u, menu: null }); },
  pos(id) { const s = states.find((x) => x.id === S.state); for (const p of S.sel) if (POSITIONS[findPart(p)?.kind]) s.set[p] = id; set({ menu: null }); },
  value(k) { set({ value: S.value === k ? null : k }); app.querySelector(".edit input")?.select(); },
  second(path) { editValues(path, (l) => l.push([l[0][0], l[0][1], []])); },
  onevalue(path) { editValues(path, (l) => l.pop()); },
  paste() { set({ paste: S.sel[0], menu: null, value: null, got: [] }); },
  select(id) { const inner = INNER.some((p) => p.id === id); set({ ...closeAll(), empty: false, inside: S.inside && inner, full: S.full || (inner && !S.inside), sel: [id] }); },
  full(v) { set({ full: v === "full", menu: null }); },
  inside() { set({ ...closeAll(), empty: false, inside: true }); },
  leave(id) { set({ ...closeAll(), inside: false, sel: [id || "sk"] }); },
  editor() { set({ ...closeAll(), editor: true }); },
  theme() { set({ theme: S.theme === "dark" ? "light" : "dark", menu: null }); },
  tab(t) { set({ tab: t }); },
  naming(n) { set({ naming: n }); },
  symbols(n) { set({ symbols: n }); say("The mockup has one symbol style"); },
  renumber() { set({ win: null }); say("In the app, 4 names change now", "Undo"); },
};

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-do]");
  if (el) { DO[el.dataset.do]?.(el.dataset.arg, e); return; }
  if (!e.target.closest("#app") || e.target.closest(".float,#top,#editor")) return;
  const part = e.target.closest("[data-part]")?.dataset.part, line = e.target.closest("[data-line]")?.dataset.line;
  if (S.paste) {
    if (!line || line === S.paste || S.got.includes(line)) return;
    const { size, rating } = structuredClone(valuesOf("line", S.paste));
    Object.assign(valuesOf("line", line), { size, rating });
    delete MISSING[line];
    set({ got: [...S.got, line] });
    return;
  }
  if (S.compare || S.diff) return;
  // A click draws the page again, so a dblclick event would reach an element that is gone. Count the clicks here.
  if (part === "sk" && e.detail === 2) { DO.inside(); return; }
  const id = part ?? line;
  if (S.menu && !id) { set({ menu: null }); return; }
  if (e.shiftKey && part) { set({ sel: S.sel.includes(part) ? S.sel.filter((x) => x !== part) : [...S.sel, part], menu: null, panel: null }); return; }
  set({ sel: id ? [id] : [], menu: null, panel: null, value: null });
});
app.addEventListener("contextmenu", (e) => {
  const tab = e.target.closest(".tab[data-arg]");
  if (tab) { e.preventDefault(); set({ state: tab.dataset.arg, menu: "state" }); render(); return; }
  if (e.target.closest(".float,#top,#editor") || S.compare || S.diff) return;
  e.preventDefault();
  const id = e.target.closest("[data-part]")?.dataset.part ?? e.target.closest("[data-line]")?.dataset.line, a = app.getBoundingClientRect();
  set({ sel: id ? [id] : [], panel: null, menu: "context", at: [e.clientX - a.left, e.clientY - a.top] });
});
document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.id === "q") { S.query = t.value; render(); const q = document.getElementById("q"); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  if (t.id === "find-q") document.getElementById("find-r").innerHTML = findResults(t.value);
});
document.addEventListener("change", (e) => {
  const t = e.target, d = t.dataset;
  if (t.id === "guide-select") scene(t.value);
  if (d.pick) set({ [d.pick]: t.value });
  if (d.flag) set({ [d.flag]: t.checked });
  if (d.edpos) set({ edpos: d.edpos });
  if (d.val) editValues(d.val, (l, at, field) => { l[at][+field] = esc(t.value); });
  if (d.mark) editValues(d.mark, (l, at, m) => { l[at][2] = t.checked ? [...l[at][2], m] : l[at][2].filter((x) => x !== m); });
});
document.addEventListener("keydown", (e) => {
  const typing = e.target.matches("input,select,textarea");
  if ((e.ctrlKey || e.metaKey) && e.key === "k") { e.preventDefault(); DO.win("find"); return; }
  if ((e.ctrlKey || e.metaKey) && e.key === "\\") { e.preventDefault(); set({ hidden: !S.hidden }); return; }
  if (e.key === "Escape") { if (S.menu) set({ menu: null }); else if (S.win) set({ win: null }); else if (S.value) set({ value: null }); else DO.done(); return; }
  if (e.key === "Enter" && e.target.id === "find-q") { document.querySelector("#find-r .result")?.click(); return; }
  if (e.key === "Enter" && e.target.matches(".edit input")) { e.target.blur(); set({ value: null }); return; }
  if (typing || e.ctrlKey || e.metaKey) return;
  if (e.key === "p") DO.lib();
  if (e.key === "?") DO.win("shortcuts");
});

const about = document.querySelectorAll("#about-head .icon");
about[0].innerHTML = i("left"); about[1].innerHTML = i("right");
document.getElementById("guide-list").innerHTML = MENUS.map((g) => `<h3>${g.group}</h3>${g.items.map((m) => `<button type="button" data-do="scene" data-arg="${m.id}">${m.name}</button>`).join("")}`).join("");
document.getElementById("guide-select").innerHTML = MENUS.map((g) => `<optgroup label="${g.group}">${g.items.map((m) => `<option value="${m.id}">${m.name}</option>`).join("")}</optgroup>`).join("");
const fromHash = () => scene(location.hash.replace("#menu-", "") || "start");
new ResizeObserver(() => render()).observe(app);
window.addEventListener("hashchange", fromHash);
fromHash();
}
