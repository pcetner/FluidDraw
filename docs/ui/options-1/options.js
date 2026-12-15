// The four accepted design changes, each beside the old design. The sample drawing and the symbols come from ../drawing.js.
const $ = (s, r = document) => r.querySelector(s);
const ICONS = { more: "M3 8h.01M8 8h.01M13 8h.01", plus: "M8 3v10M3 8h10", down: "M4 6l4 4 4-4", pen: "M3 13l.6-2.6L11 3l2 2-7.4 7.4z", copy: "M6 6h7v7H6zM10 6V3H3v7h3", left: "M10 3L5 8l5 5", right: "M6 3l5 5-5 5", bin: "M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" };
const icon = (n) => `<svg class="i" viewBox="0 0 16 16" aria-hidden="true"${n === "more" ? ' style="stroke-width:2"' : ""}><path d="${ICONS[n]}"/></svg>`;

// ------------------------------------------------- 1. what changed
const DESIGNS = [
  ["now", "Now: circles", "A circle flashes over each part that changed."],
  ["new", "New: the outline lights up", "The outline of each part that changed lights up for half a second and then fades quickly."],
];
let design = "new", shown = "s1";
const changed = (a, b) => parts(false).filter((p) => POSITIONS[p.kind] && position(a, p.id) !== position(b, p.id));
const roleOf = (p, s) => (POSITIONS[p.kind] ? posOf(p.kind, position(s, p.id))[2] : "");

function drawOnce() {
  const wires = lines(false).map((l) => `<g class="wire ${l.fluid}"><path d="${l.d}"/>${l.dot ? `<circle cx="${l.dot[0]}" cy="${l.dot[1]}" r="3.2" fill="currentColor"/>` : ""}${l.end ? `<text class="tag" x="${l.end[1]}" y="${l.end[2]}">${l.end[0]}</text>` : ""}</g>`);
  const drawn = parts(false).map((p) => p.kind === "skid"
    ? `<g class="part" data-id="sk" transform="translate(${p.x} ${p.y})"><rect x="-55" y="-35" width="110" height="70" rx="3" fill="var(--panel)" stroke="currentColor" stroke-width="1.8"/><text y="4" style="font-weight:600;fill:currentColor">Filter skid</text></g>`
    : `<g class="part ${p.kind} ${roleOf(p, shown)}" data-id="${p.id}" transform="translate(${p.x} ${p.y})"><g class="sym">${SYMBOLS[p.kind]}</g><text y="${p.ly ?? 26}"${p.lx ? ` x="${p.lx}" style="text-anchor:start"` : ""}>${p.name}</text></g>`);
  $("#draw").innerHTML = `<svg viewBox="66 80 800 420" role="img" aria-label="Sample drawing of a cooling water loop"><g>${wires.join("")}</g><g id="under"></g><g>${drawn.join("")}</g><g id="over"></g></svg>`;
}
function setRoles() {
  for (const p of parts(false)) {
    if (!POSITIONS[p.kind]) continue;
    const list = $(`[data-id=${p.id}]`, $("#draw")).classList;
    list.remove("go", "stop");
    list.add(roleOf(p, shown));
  }
}
function show(next) {
  const before = shown, diff = changed(before, next);
  shown = next;
  setRoles();
  const at = (p, body) => `<g transform="translate(${p.x} ${p.y})">${body}</g>`;
  $("#over").innerHTML = design === "now" ? diff.map((p) => at(p, '<circle class="ring" r="32"/>')).join("") : "";
  $("#under").innerHTML = design === "new" ? diff.map((p) => at(p, `<g class="halo">${SYMBOLS[p.kind]}</g>`)).join("") : "";
  drawStates();
}
function drawStates() {
  $("#change-states").innerHTML = states.map((s) => `<button type="button" class="tab ${s.id === shown ? "on" : ""}" data-state="${s.id}" aria-pressed="${s.id === shown}">${s.name}</button>`).join("");
}
function drawPick() {
  $("#change-pick").innerHTML = DESIGNS.map(([id, name]) => `<button type="button" data-design="${id}" aria-pressed="${id === design}">${name}</button>`).join("");
  $("#change-say").textContent = DESIGNS.find((d) => d[0] === design)[2];
}
$("#change-pick").onclick = (e) => {
  const b = e.target.closest("[data-design]");
  if (!b) return;
  design = b.dataset.design;
  drawPick();
  // Switch the state at once, so that the click shows the design.
  show(shown === "s2" ? "s1" : "s2");
};
$("#change-states").onclick = (e) => {
  const b = e.target.closest("[data-state]");
  if (b && b.dataset.state !== shown) show(b.dataset.state);
};
drawPick(); drawOnce(); drawStates();

// -------------------------------------------------- 2. the state bar
const BARS = [
  ["now", "Now", "The three dots are beside the box, so they look like a separate button."],
  ["new", "New", "The state name and its arrow are one box. A click anywhere on the open state opens its menu."],
];
// Each bar has its own list of states, so a change in one bar does not change the others.
const bars = Object.fromEntries(BARS.map(([id]) => [id, { open: "s2", list: states.map((s) => ({ id: s.id, name: s.name })) }]));
const ACTIONS = [["rename", "pen", "Rename"], ["copy", "copy", "Duplicate"], ["left", "left", "Move left"], ["right", "right", "Move right"], null, ["remove", "bin", "Delete"]];
const safe = (t) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
let pop = null, naming = null, copies = 0;
function drawTab(id, s) {
  const name = safe(s.name), act = `type="button" data-bar="${id}"`, menu = `data-menu aria-haspopup="menu" aria-expanded="${pop === id}" title="Menu for ${name}"`;
  if (s.id !== bars[id].open) return `<button ${act} class="tab" data-go="${s.id}">${name}</button>`;
  if (naming === id) return `<input class="field name" data-name="${id}" maxlength="40" aria-label="New name of the state" value="${name}">`;
  if (id === "now") return `<button ${act} class="tab on">${name}</button><button ${act} class="icon" ${menu} aria-label="Menu for ${name}">${icon("more")}</button>`;
  return `<button ${act} class="tab on one" ${menu}>${name}${icon("down")}</button>`;
}
// focus: the selector of the control that gets the keyboard after the bars are drawn again.
function drawBars(focus) {
  $("#bars").innerHTML = BARS.map(([id, name, text]) => `<div class="barcase"><h3>${name}</h3><p>${text}</p><div class="demo float" data-demo="${id}"><span class="lead">System state</span>${bars[id].list.map((s) => drawTab(id, s)).join("")}<span class="icon idle">${icon("plus")}</span><i class="vbar"></i><span class="tab idle">Compare</span></div></div>`).join("");
  if (pop) {
    const demo = $(`[data-demo=${pop}]`), opener = $("[data-menu]", demo), node = document.createElement("div"), { list, open } = bars[pop];
    const at = list.findIndex((s) => s.id === open), off = { left: at === 0, right: at === list.length - 1, remove: list.length === 1 };
    node.className = "float pop";
    node.setAttribute("role", "menu");
    node.style.left = `${opener.offsetLeft}px`;
    node.innerHTML = ACTIONS.map((r) => (r ? `<button type="button" role="menuitem" data-bar="${pop}" data-act="${r[0]}"${off[r[0]] ? " disabled" : ""}>${icon(r[1])}${r[2]}</button>` : "<hr>")).join("");
    demo.append(node);
  }
  if (focus) $(focus)?.focus({ preventScroll: true });
}
const openTab = (id) => `[data-demo=${id}] .tab.on`;
function change(id, act) {
  const bar = bars[id], at = bar.list.findIndex((s) => s.id === bar.open), state = bar.list[at];
  pop = null;
  if (act === "rename") {
    naming = id;
    drawBars("[data-name]");
    return $("[data-name]").select();
  }
  if (act === "copy") {
    const copy = { id: `copy${++copies}`, name: `${state.name} (copy)` };
    bar.list.splice(at + 1, 0, copy);
    bar.open = copy.id;
  }
  if (act === "left" || act === "right") {
    bar.list.splice(at, 1);
    bar.list.splice(at + (act === "left" ? -1 : 1), 0, state);
  }
  if (act === "remove") {
    bar.list.splice(at, 1);
    bar.open = bar.list[Math.max(0, at - 1)].id;
  }
  drawBars(openTab(id));
}
function endName(save, focus) {
  const id = naming, text = $("[data-name]").value.trim();
  naming = null;
  if (save && text) bars[id].list.find((s) => s.id === bars[id].open).name = text;
  drawBars(focus ? openTab(id) : "");
}
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-name]")) return;
  const b = e.target.closest("[data-bar]"), before = pop;
  if (naming) endName(true, false);
  if (!b) { pop = null; if (before) drawBars(); return; }
  const { bar, act, go } = b.dataset;
  if (act) return change(bar, act);
  if ("menu" in b.dataset) {
    pop = before === bar ? null : bar;
    return drawBars(pop ? ".pop button:not(:disabled)" : `[data-demo=${bar}] [data-menu]`);
  }
  pop = null;
  if (go) bars[bar].open = go;
  drawBars(openTab(bar));
});
document.addEventListener("keydown", (e) => {
  if (naming && e.target.matches("[data-name]") && (e.key === "Enter" || e.key === "Escape")) {
    e.preventDefault();
    return endName(e.key === "Enter", true);
  }
  if (!pop) return;
  if (e.key === "Escape") {
    const id = pop;
    pop = null;
    return drawBars(`[data-demo=${id}] [data-menu]`);
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const list = [...document.querySelectorAll(".pop button:not(:disabled)")], at = list.indexOf(document.activeElement);
    e.preventDefault();
    list[(at + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length].focus();
  }
});
drawBars();

// ------------------------------------------------------ 3. the RO unit
const word = (x, y, text, size, weight) => `<text x="${x}" y="${y}" style="font-size:${size}px;font-weight:${weight}">${text}</text>`;
const BOX = '<rect x="-40" y="-30" width="120" height="60" rx="2"/>';
// The membrane runs from corner to corner, with a gap for the letters.
const MEMBRANE = '<path class="n" stroke-dasharray="5 4.5" d="M-40-30-1-10.5M80 30 41 10.5"/>';
const ROS = [
  ["now", "Now", "The words have two sizes, and the short slash looks like a part of “Reject / Flush”.",
    BOX + '<path class="n" d="M11 23 28 4"/>' + word(20, -14, "RO", 18, 600) + word(-24, -3, "Feed", 10, 600) + word(57, -3, "Product", 10, 600) + word(-7, 13, "Reject", 10, 600) + word(42, 13, "Flush", 10, 600)],
  ["new", "New", "RO is always visible, and the dashed line is the membrane. Point at the unit to see the port names.", BOX + MEMBRANE + word(20, 0, "RO", 20, 600)],
];
const PORTS = [[-58, -8, "Feed"], [100, -8, "Product"], [-27, 42, "Reject"], [66, 42, "Flush"]].map(([x, y, t]) => `<text class="pn" x="${x}" y="${y}">${t}</text>`).join("")
  + [[-40, 0], [80, 0], [-10, 30], [50, 30]].map(([x, y]) => `<circle class="dot" cx="${x}" cy="${y}" r="2.6"/>`).join("");
$("#ros").innerHTML = ROS.map(([id, name, text, shapes]) => `<div class="ro"><h3>${name}</h3><p>${text}</p>
  <svg class="big" tabindex="0" viewBox="-85 -38 210 94" role="img" aria-label="${name}"><path class="pipe" d="M-78 0H-40M80 0H118M-10 30V52M50 30V52"/><g class="sym">${shapes}</g>${id === "new" ? PORTS : ""}</svg>
  <svg viewBox="-220 -40 480 100" style="max-width:480px;margin-inline:auto" aria-hidden="true"><path class="pipe" d="M-210 0H250M-10 30V60M50 30V60"/><g class="sym" transform="translate(-130 0)">${SYMBOLS.filter}</g><g class="sym">${shapes}</g><g class="sym go" style="fill:var(--go-fill)" transform="translate(160 0)">${SYMBOLS.ball}</g><text class="nm" x="-130" y="32">Prefilter</text><text class="nm" x="20" y="43">RO 1</text><text class="nm" x="160" y="24">V-102</text></svg></div>`).join("");

// ------------------------------------------------------------ 4. units
// A unit is valid for a value if it measures the same thing. Each list gives the size of a unit in liters, pascals, or millimeters.
const LENGTH = { mm: 1, cm: 10, dm: 100, m: 1000, km: 1e6, in: 25.4, ft: 304.8, yd: 914.4 };
const LENGTH_WORDS = { millimeter: "mm", centimeter: "cm", meter: "m", inch: "in", inches: "in", foot: "ft", feet: "ft", yard: "yd", '"': "in", "'": "ft" };
const VOLUME = { L: 1, mL: 1e-3, "\u00b5L": 1e-6, cL: 0.01, dL: 0.1, hL: 100, kL: 1000, ML: 1e6, gal: 3.785411784, "imp gal": 4.54609, qt: 0.946352946, pt: 0.473176473, "fl oz": 0.0295735295625, cup: 0.2365882365, bbl: 158.987294928, "acre-ft": 1233481.83754752 };
for (const [u, mm] of Object.entries(LENGTH)) VOLUME[`${u}\u00b3`] = mm ** 3 / 1e6;
const VOLUME_WORDS = { liter: "L", litre: "L", milliliter: "mL", millilitre: "mL", gallon: "gal", usgal: "gal", usgallon: "gal", impgallon: "imp gal", imperialgallon: "imp gal", ukgal: "imp gal", quart: "qt", pint: "pt", floz: "fl oz", fluidounce: "fl oz", barrel: "bbl", cc: "cm\u00b3", acrefoot: "acre-ft", acrefeet: "acre-ft", ul: "\u00b5L", "\u03bcl": "\u00b5L" };
const BASES = { psi: 6894.757293168361, bar: 1e5, mbar: 100, Pa: 1, hPa: 100, kPa: 1e3, MPa: 1e6, atm: 101325, ksi: 6894757.293168361, inHg: 3386.389, mmHg: 133.322387415, torr: 133.322368421, inH2O: 249.08891, ftH2O: 2989.06692, mH2O: 9806.65, "kg/cm\u00b2": 98066.5 };
const BASE_WORDS = { kgfcm2: "kg/cm\u00b2", "kgf/cm2": "kg/cm\u00b2", "kg/cm2": "kg/cm\u00b2", "lb/in2": "psi", "lbf/in2": "psi", "lbs/in2": "psi", atmosphere: "atm", millibar: "mbar", pascal: "Pa", kilopascal: "kPa", megapascal: "MPa", "n/mm2": "MPa" };
const PRESSURE = {};
for (const [u, pa] of Object.entries(BASES)) for (const ref of ["", "g", "a", "d"]) PRESSURE[ref ? (u === "psi" ? u + ref : `${u} ${ref}`) : u] = pa;
// Spaces, periods, and ways to write a power make no difference: in^3, in3, cu in, and cubic inches are the same unit.
const plain = (t) => t.trim().replace(/\u00b3|\^3|\*\*3/g, "3").replace(/\u00b2|\^2|\*\*2/g, "2").replace(/[\s.()]/g, "");
function look(list, words, text) {
  const t = plain(text), low = t.toLowerCase(), names = Object.keys(list);
  const exact = names.find((u) => plain(u) === t);
  if (exact) return exact;
  // Big and small letters make no difference, except in the prefixes m (a thousandth) and M (a million).
  // mPa is not MPa, and Ml or Mbar can mean two things, so they are refused. All small or all capital letters are accepted.
  const near = names.filter((u) => plain(u).toLowerCase() === low), mixed = t !== low && t !== t.toUpperCase();
  const same = near.filter((u) => !/^m/i.test(u) || !mixed || u[0] === t[0]);
  if (near.length) return same.length > 1 ? same.find((u) => u[0] === t[0]) : near.length > 1 && mixed ? undefined : same[0];
  // Then try a unit that is written as a word, also in the plural: gallons, cups, acre-feet.
  const one = low.replace(/s$/, "");
  return words[low] ?? words[one] ?? words[low.replace(/-/g, "")] ?? names.find((u) => one.length > 1 && one !== low && plain(u).toLowerCase() === one);
}
const lengthUnit = (text) => look(LENGTH, LENGTH_WORDS, text);
function volumeUnit(text) {
  const cubic = /^(?:cubic|cu\.?)\s*(.+)$/i.exec(text.trim());
  const power = /^(.+?)\s*(?:\^3|\*\*3|3|\u00b3)$/.exec(text.trim()), side = lengthUnit((cubic ?? power)?.[1] ?? "");
  return side ? `${side}\u00b3` : look(VOLUME, VOLUME_WORDS, text);
}
function pressureUnit(text) {
  const whole = look(PRESSURE, BASE_WORDS, text);
  if (whole) return whole;
  const m = /^(.*?)\s*\(?(gauge|gage|absolute|abs|diff|differential|[gad])\)?$/i.exec(text.trim()), base = m && look(BASES, BASE_WORDS, m[1]);
  if (!base) return undefined;
  const ref = m[2][0].toLowerCase();
  return base === "psi" ? base + ref : `${base} ${ref}`;
}
const KINDS = {
  capacity: { label: "Capacity", common: ["gal", "L", "m\u00b3", "ft\u00b3", "in\u00b3"], size: VOLUME, read: volumeUnit, example: "gal, in\u00b3, or bbl" },
  rating: { label: "Pressure rating", common: ["psig", "bar g", "kPa g", "psia", "bar a"], size: PRESSURE, read: pressureUnit, example: "psig, bar, or inHg" },
  size: { label: "Pipe size", common: ["in", "mm", "DN", "NPS"], size: LENGTH, read: (t) => (/^(dn|nps)$/i.test(t.trim()) ? t.trim().toUpperCase() : lengthUnit(t)), example: "in, mm, or DN" },
};
const SIZES = ["1/4 in", "3/8 in", "1/2 in", "3/4 in", "1 in", "1 1/4 in", "1 1/2 in", "2 in", "3 in", "4 in", "6 in"];
const V = { capacity: { text: "5000", unit: "gal" }, rating: { text: "150", unit: "psig" }, pick: "1 in", size: { text: "", unit: "in" } };
const refOf = (unit) => (/^psi[gad]$/.test(unit) ? unit[3] : / [gad]$/.test(unit) ? unit.at(-1) : "");
const isAbsolute = (unit) => refOf(unit) === "a";
function number(text) {
  const t = text.trim().replace(/^\u2212/, "-").replace(/,(?=\d{3}(\D|$))/g, ""), f = /^(?:(\d+)[ -])?(\d+)\/(\d+)$/.exec(t);
  if (f) return Number(f[3]) ? Number(f[1] ?? 0) + f[2] / f[3] : NaN;
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
}
// The absolute pressure in pascals, or null if the reference of the unit is not known.
// A full vacuum is 0. The small limit accepts a rounded full vacuum, such as -14.7 psig.
function absolute(n, unit) {
  const ref = refOf(unit);
  if (ref !== "a" && ref !== "g") return null;
  const pa = n * PRESSURE[unit] + (ref === "g" ? 101325 : 0);
  return Math.abs(pa) < 100 && n < 0 ? 0 : pa;
}
// No result if the two units cannot be compared: a pressure with no stated reference, a difference, or a nominal pipe size.
function convert(key, n, from, to) {
  const size = KINDS[key].size, a = refOf(from), b = refOf(to);
  if (!(from in size) || !(to in size) || (key === "rating" && a !== b && !(a && b && a !== "d" && b !== "d"))) return null;
  const pa = key === "rating" ? absolute(n, from) : null;
  if (pa !== null && pa < 0) return null;
  const base = a === b ? n * size[from] : pa - (b === "g" ? 101325 : 0), out = base / size[to];
  return Math.abs(out) >= 1e15 || (out && Math.abs(out) < 1e-6) ? null : String(Number(out.toPrecision(4)));
}
const typed = (v) => {
  const n = number(v.text);
  return Number.isNaN(n) ? "" : `${v.text.includes("/") ? v.text.trim() : n.toLocaleString("en-US", { maximumFractionDigits: 6 })} ${v.unit}`;
};
function unitList(key) {
  const k = KINDS[key], unit = V[key].unit;
  // A typed unit that is not in the short list joins the list.
  return [...k.common, ...(k.common.includes(unit) ? [] : [unit])].map((u) => `<option${u === unit ? " selected" : ""}>${u}</option>`).join("");
}
const pair = (key, name, id) => `<input ${id} data-n inputmode="text" autocomplete="off" spellcheck="false" aria-label="${name}" value="${V[key].text}"><select data-u aria-label="Unit for ${name.toLowerCase()}">${unitList(key)}</select>`;
const field = (key) => `<div data-key="${key}"><label for="f-${key}">${KINDS[key].label}</label><div class="vu">${pair(key, KINDS[key].label, `id="f-${key}"`)}</div><p class="msg" role="status"></p></div>`;
$("#unit-panel").innerHTML = `${field("capacity")}${field("rating")}<div data-key="size"><label for="f-size">Pipe size</label><div class="vu single"><select id="f-size">${SIZES.map((x) => `<option${x === V.pick ? " selected" : ""}>${x}</option>`).join("")}<option>Other size</option></select></div><div class="vu" id="other" hidden>${pair("size", "Other pipe size", "")}</div><p class="msg" role="status"></p></div>`;
function tell(key, html, wrong = false) {
  const box = $(`[data-key=${key}]`), m = $(".msg", box);
  m.className = wrong ? "msg err" : "msg";
  m.innerHTML = html;
  (key === "size" ? $("#other") : $(".vu", box)).classList.toggle("bad", wrong);
}
// The drawing never shows a value that is not possible.
const valid = (key) => (problem(key, V[key].text) ? "" : typed(V[key]));
function drawUnits() {
  const other = typed(V.size), size = V.pick !== "Other size" ? V.pick : /^(DN|NPS)$/.test(V.size.unit) && other ? `${V.size.unit} ${V.size.text}` : other;
  $("#unit-drawing").innerHTML = `<svg viewBox="0 0 520 190" role="img" aria-label="A tank and a valve with the values from the panel"><path d="M170 130H330M370 130H500" fill="none" stroke="var(--water)" stroke-width="2"/><g transform="translate(110 94)" class="sym"><path d="M-60-58Q0-76 60-58V66H-60Z"/><path class="n" d="M-60-20H60"/></g><text x="110" y="18">Product tank</text><text class="strong" x="110" y="110">${valid("capacity")}</text><g transform="translate(350 130)" class="sym" style="fill:var(--go-fill)">${SYMBOLS.ball}</g><text x="350" y="156">V-101</text><text class="strong" x="350" y="173">${valid("rating")}</text><text class="strong" x="250" y="121">${size}</text></svg>`;
}
// Only a gauge pressure and a pressure difference can be below zero. No pressure can be below a full vacuum.
function problem(key, text, unit = V[key].unit) {
  const n = number(text);
  if (Number.isNaN(n)) return "Enter a number or a fraction, such as 2 1/2.";
  if (n < 0 && (key !== "rating" || isAbsolute(unit))) return "Enter a number of zero or more.";
  if (key === "rating" && absolute(n, unit) < 0) return `A full vacuum is ${convert(key, 0, unit.replace(/g$/, "a"), unit)} ${unit}. Enter a higher pressure.`;
  return "";
}
const keyOf = (e) => e.target.closest("[data-key]").dataset.key;
/** Read "5000", "5000 in^3" or "DN 50". */
function readTyped(key, text) {
  const before = key === "size" && /^(dn|nps)\s*(.+)$/i.exec(text);
  if (before) return { text: before[2], unit: before[1].toUpperCase() };
  const m = /^([-\u2212]?[\d.,][\d.,/ -]*?)\s*([a-z\u00b5\u03bc"'].*)$/i.exec(text);
  return m ? { text: m[1].trim(), word: m[2], unit: KINDS[key].read(m[2]) } : { text };
}
$("#unit-panel").addEventListener("input", (e) => {
  if (!("n" in e.target.dataset)) return;
  const key = keyOf(e), v = V[key], got = readTyped(key, e.target.value.trim());
  const wrong = got.text === "" ? "" : got.word && !got.unit ? `\u201c${got.word.replace(/[&<>]/g, "")}\u201d is not a unit for ${KINDS[key].label.toLowerCase()}. Use a unit such as ${KINDS[key].example}.` : problem(key, got.text, got.unit);
  v.text = wrong ? "" : got.text;
  if (!wrong && got.unit) {
    v.unit = got.unit;
    $("[data-u]", e.target.parentNode).innerHTML = unitList(key);
  }
  tell(key, wrong || (got.unit ? `The unit is now ${got.unit}.` : ""), wrong !== "");
  drawUnits();
});
$("#unit-panel").addEventListener("change", (e) => {
  const key = keyOf(e), v = V[key];
  if ("n" in e.target.dataset) {
    // The unit is in the list now, so the field keeps only the number.
    if (v.text) e.target.value = v.text;
    return;
  }
  if (e.target.id === "f-size") {
    V.pick = e.target.value;
    $("#other").hidden = V.pick !== "Other size";
    tell("size", "");
    if (V.pick === "Other size") $("#other input").focus();
  } else {
    const old = v.unit, n = number(v.text), to = e.target.value, out = Number.isNaN(n) ? null : convert(key, n, old, to);
    v.unit = to;
    if (!Number.isNaN(n)) {
      const wrong = problem(key, v.text);
      tell(key, `${wrong || `The number is still ${v.text}.`}${out === null ? "" : ` <button type="button" data-convert="${out}">Convert ${v.text} ${old} to ${out} ${to}</button>`}`, wrong !== "");
    }
  }
  drawUnits();
});
$("#unit-panel").addEventListener("click", (e) => {
  const b = e.target.closest("[data-convert]");
  if (!b) return;
  const key = keyOf(e);
  const input = $(`[data-key=${key}] [data-n]`);
  V[key].text = input.value = b.dataset.convert;
  tell(key, `Converted to ${V[key].text} ${V[key].unit}.`);
  input.focus();
  drawUnits();
});
drawUnits();
