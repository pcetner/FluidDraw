// Four design choices. The sample drawing and the symbols come from ../drawing.js.
const $ = (s, r = document) => r.querySelector(s);
const ICONS = { more: "M3 8h.01M8 8h.01M13 8h.01", plus: "M8 3v10M3 8h10", down: "M4 6l4 4 4-4", pen: "M3 13l.6-2.6L11 3l2 2-7.4 7.4z", copy: "M6 6h7v7H6zM10 6V3H3v7h3", left: "M10 3L5 8l5 5", right: "M6 3l5 5-5 5", bin: "M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" };
const icon = (n) => `<svg class="i" viewBox="0 0 16 16" aria-hidden="true"${n === "more" ? ' style="stroke-width:2"' : ""}><path d="${ICONS[n]}"/></svg>`;
const REC = '<span class="rec">recommended</span>';

// ------------------------------------------------- 1. what changed
const DESIGNS = [
  ["now", "Now: circles", "A circle flashes over each part that changed."],
  ["A", "A: the rest fades", "The parts that changed stay bright while their color turns from old to new. Everything else fades for one second. Compare uses the same idea."],
  ["B", "B: the outline lights up", "A soft outline in the shape of the part lights up and fades. The rest of the drawing does not change."],
  ["C", "C: a label with the old position", "Each part that changed says what it was, such as “was Open”. The labels stay for 4 seconds."],
];
let design = "A", shown = "s1", timer = 0, runs = 0;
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
  const before = shown, diff = changed(before, next), box = $("#draw"), run = ++runs;
  shown = next;
  clearTimeout(timer);
  $("#over").innerHTML = $("#under").innerHTML = "";
  box.className = design === "A" ? "A" : "";
  for (const n of box.querySelectorAll(".part")) n.classList.toggle("hot", diff.some((p) => p.id === n.dataset.id));
  const at = (p, body, cls = "") => `<g class="${cls}" transform="translate(${p.x} ${p.y})">${body}</g>`;
  if (design === "A" && diff.length) {
    box.classList.add("run");
    // The rest fades first. Then the colors turn.
    setTimeout(() => { if (run === runs) setRoles(); }, 160);
    timer = setTimeout(() => box.classList.remove("run"), 1150);
  } else setRoles();
  if (design === "now") $("#over").innerHTML = diff.map((p) => at(p, '<circle class="ring" r="32"/>')).join("");
  if (design === "B") $("#under").innerHTML = diff.map((p) => at(p, `<g class="halo">${SYMBOLS[p.kind]}</g>`)).join("");
  if (design === "C") {
    $("#over").innerHTML = diff.map((p) => {
      const text = `was ${posOf(p.kind, position(before, p.id))[1]}`, w = text.length * 6.3 + 14, y = p.kind === "pump" ? -38 : -28;
      return at(p, `<rect x="${-w / 2}" y="${y - 10}" width="${w}" height="20" rx="5"/><text y="${y + 4}">${text}</text>`, "was");
    }).join("");
    timer = setTimeout(() => { $("#over").innerHTML = ""; }, 4000);
  }
  drawStates();
}
function drawStates() {
  $("#change-states").innerHTML = states.map((s) => `<button type="button" class="tab ${s.id === shown ? "on" : ""}" data-state="${s.id}" aria-pressed="${s.id === shown}">${s.name}</button>`).join("");
}
function drawPick() {
  $("#change-pick").innerHTML = DESIGNS.map(([id, name]) => `<button type="button" data-design="${id}" aria-pressed="${id === design}">${name}${id === "A" ? ` ${REC}` : ""}</button>`).join("");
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
  ["A", "A: an arrow inside the box", "The state name and its arrow are one box. A click anywhere on the open state opens its menu. The main menu and the drawing title already use the same arrow."],
  ["B", "B: the dots inside the box", "The dots move into the box. Only the dots open the menu."],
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
  if (id === "A") return `<button ${act} class="tab on one" ${menu}>${name}${icon("down")}</button>`;
  return `<span class="joined"><button ${act} class="tab on">${name}</button><button ${act} class="open" ${menu} aria-label="Menu for ${name}">${icon("more")}</button></span>`;
}
// focus: the selector of the control that gets the keyboard after the bars are drawn again.
function drawBars(focus) {
  $("#bars").innerHTML = BARS.map(([id, name, text]) => `<div class="barcase"><h3>${name}${id === "A" ? ` ${REC}` : ""}</h3><p>${text}</p><div class="demo float" data-demo="${id}"><span class="lead">System state</span>${bars[id].list.map((s) => drawTab(id, s)).join("")}<span class="icon idle">${icon("plus")}</span><i class="vbar"></i><span class="tab idle">Compare</span></div></div>`).join("");
  if (pop) {
    const demo = $(`[data-demo=${pop}]`), opener = $("[data-menu]", demo), node = document.createElement("div"), { list, open } = bars[pop];
    const at = list.findIndex((s) => s.id === open), off = { left: at === 0, right: at === list.length - 1, remove: list.length === 1 };
    node.className = "float pop";
    node.setAttribute("role", "menu");
    node.style.left = `${(opener.closest(".joined") ?? opener).offsetLeft}px`;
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
// The membrane runs from corner to corner. Feed, reject and flush are below it. Product is above it.
const MEMBRANE = '<path class="n" stroke-dasharray="5 4.5" d="M-40-30 80 30"/>';
const ROS = [
  ["now", "Now", "The words have two sizes, and the short slash looks like a part of “Reject / Flush”.",
    BOX + '<path class="n" d="M11 23 28 4"/>' + word(20, -14, "RO", 18, 600) + word(-24, -3, "Feed", 10, 600) + word(57, -3, "Product", 10, 600) + word(-7, 13, "Reject", 10, 600) + word(42, 13, "Flush", 10, 600)],
  ["A", "A: membrane only", "The dashed line is the membrane, as in the filter symbol. Feed, reject, and flush are on one side of it, and product is on the other. Point at the unit to see the port names.", BOX + MEMBRANE],
  ["B", "B: membrane with port names", "The same symbol with four names in one size. Each name is beside its pipe, so a printed drawing also shows which pipe is which. The names are small on a normal drawing.",
    BOX + MEMBRANE + word(-25, 1, "Feed", 8.5, 400) + word(61, 1, "Product", 8.5, 400) + word(-24.5, 21, "Reject", 8.5, 400) + word(37, 21, "Flush", 8.5, 400)],
  ["C", "C: letters only", "A plain box with RO in the middle. It is the simplest, but it does not show what the unit does. Point at the unit to see the port names.", BOX + word(20, 0, "RO", 20, 600)],
];
const PORTS = [[-58, -8, "Feed"], [100, -8, "Product"], [-27, 42, "Reject"], [66, 42, "Flush"]].map(([x, y, t]) => `<text class="pn" x="${x}" y="${y}">${t}</text>`).join("")
  + [[-40, 0], [80, 0], [-10, 30], [50, 30]].map(([x, y]) => `<circle class="dot" cx="${x}" cy="${y}" r="2.6"/>`).join("");
$("#ros").innerHTML = ROS.map(([id, name, text, shapes]) => `<div class="ro"><h3>${name}${id === "A" ? ` ${REC}` : ""}</h3><p>${text}</p>
  <svg class="big" tabindex="0" viewBox="-85 -38 210 94" role="img" aria-label="${name}"><path class="pipe" d="M-78 0H-40M80 0H118M-10 30V52M50 30V52"/><g class="sym">${shapes}</g>${id === "A" || id === "C" ? PORTS : ""}</svg>
  <svg viewBox="-220 -40 480 100" style="max-width:480px;margin-inline:auto" aria-hidden="true"><path class="pipe" d="M-210 0H250M-10 30V60M50 30V60"/><g class="sym" transform="translate(-130 0)">${SYMBOLS.filter}</g><g class="sym">${shapes}</g><g class="sym go" style="fill:var(--go-fill)" transform="translate(160 0)">${SYMBOLS.ball}</g><text class="nm" x="-130" y="32">Prefilter</text><text class="nm" x="20" y="43">RO 1</text><text class="nm" x="160" y="24">V-102</text></svg></div>`).join("");

// ------------------------------------------------------------ 4. units
const KINDS = {
  capacity: { label: "Capacity", common: ["gal", "L", "m³"], more: ["ft³", "mL"],
    size: { gal: 3.785411784, L: 1, "m³": 1000, "ft³": 28.316846592, mL: 0.001 }, also: { m3: "m³", ft3: "ft³", gallon: "gal", gallons: "gal" } },
  rating: { label: "Pressure rating", common: ["psig", "bar g", "kPa g"], more: ["psia", "bar a", "MPa g"],
    size: { psig: 6894.757, "bar g": 1e5, "kPa g": 1e3, "MPa g": 1e6, psia: 6894.757, "bar a": 1e5 }, also: { psi: "psig", bar: "bar g", kpa: "kPa g", mpa: "MPa g" } },
};
const SIZES = ["1/4 in", "3/8 in", "1/2 in", "3/4 in", "1 in", "1 1/4 in", "1 1/2 in", "2 in", "3 in", "4 in", "6 in"];
const V = { capacity: { text: "5000", unit: "gal" }, rating: { text: "150", unit: "psig" }, size: "1 in", other: { text: "", unit: "in" } };
const isAbsolute = (unit) => unit === "psia" || unit === "bar a";
function number(text) {
  const t = text.trim().replace(/^\u2212/, "-").replace(/,(?=\d{3}(\D|$))/g, ""), f = /^(?:(\d+)[ -])?(\d+)\/(\d+)$/.exec(t);
  if (f) return Number(f[3]) ? Number(f[1] ?? 0) + f[2] / f[3] : NaN;
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
}
function convert(kind, n, from, to) {
  let base = n * kind.size[from];
  if (isAbsolute(from) !== isAbsolute(to)) base += isAbsolute(from) ? -101325 : 101325;
  return Number((base / kind.size[to]).toPrecision(4)).toString();
}
const typed = (v) => {
  const n = number(v.text);
  return Number.isNaN(n) ? "" : `${v.text.includes("/") ? v.text.trim() : n.toLocaleString("en-US", { maximumFractionDigits: 6 })} ${v.unit}`;
};
function field(key) {
  const k = KINDS[key], v = V[key], options = (list) => list.map((u) => `<option${u === v.unit ? " selected" : ""}>${u}</option>`).join("");
  return `<div data-key="${key}"><label for="f-${key}">${k.label}</label><div class="vu"><input id="f-${key}" inputmode="decimal" autocomplete="off" value="${v.text}"><select aria-label="Unit for ${k.label.toLowerCase()}"><optgroup label="Common">${options(k.common)}</optgroup><optgroup label="More">${options(k.more)}</optgroup></select></div><p class="msg" role="status"></p></div>`;
}
$("#unit-panel").innerHTML = `${field("capacity")}${field("rating")}<div data-key="size"><label for="f-size">Pipe size</label><div class="vu single"><select id="f-size">${SIZES.map((s) => `<option${s === V.size ? " selected" : ""}>${s}</option>`).join("")}<option>Other size</option></select></div><div class="vu" id="other" hidden><input inputmode="decimal" aria-label="Other pipe size" autocomplete="off"><select aria-label="Unit for the other pipe size"><option>in</option><option>mm</option><option>DN</option></select></div><p class="msg" role="status"></p></div>`;
function tell(key, html, wrong = false) {
  const box = $(`[data-key=${key}]`), m = $(".msg", box);
  m.className = wrong ? "msg err" : "msg";
  m.innerHTML = html;
  (key === "size" ? $("#other") : $(".vu", box)).classList.toggle("bad", wrong);
}
function drawUnits() {
  const other = typed(V.other), size = V.size !== "Other size" ? V.size : V.other.unit === "DN" && other ? `DN ${V.other.text}` : other;
  $("#unit-drawing").innerHTML = `<svg viewBox="0 0 520 190" role="img" aria-label="A tank and a valve with the values from the panel"><path d="M170 130H330M370 130H500" fill="none" stroke="var(--water)" stroke-width="2"/><g transform="translate(110 94)" class="sym"><path d="M-60-58Q0-76 60-58V66H-60Z"/><path class="n" d="M-60-20H60"/></g><text x="110" y="18">Product tank</text><text class="strong" x="110" y="110">${typed(V.capacity)}</text><g transform="translate(350 130)" class="sym" style="fill:var(--go-fill)">${SYMBOLS.ball}</g><text x="350" y="156">V-101</text><text class="strong" x="350" y="173">${typed(V.rating)}</text><text class="strong" x="250" y="121">${size}</text></svg>`;
}
// Only a gauge pressure can be below zero.
function problem(key, text, unit = V[key]?.unit) {
  const n = number(text);
  if (Number.isNaN(n)) return "Enter a number or a fraction, such as 2 1/2.";
  return n < 0 && (key !== "rating" || isAbsolute(unit)) ? "Enter a number of zero or more." : "";
}
const keyOf = (e) => e.target.closest("[data-key]").dataset.key;
$("#unit-panel").addEventListener("input", (e) => {
  if (e.target.tagName !== "INPUT") return;
  const key = keyOf(e), text = e.target.value.trim();
  const v = key === "size" ? V.other : V[key], k = KINDS[key];
  // A unit that is typed after the number goes to the unit list.
  const both = k && /^([\d.,/ -]*\d)\s*([a-z].*)$/i.exec(text);
  if (both) {
    const plain = (s) => s.toLowerCase().replace(/ /g, ""), unit = [...k.common, ...k.more].find((u) => plain(u) === plain(both[2])) ?? k.also[plain(both[2])];
    const wrong = problem(key, both[1], unit);
    v.text = unit && !wrong ? both[1] : "";
    if (unit && wrong) tell(key, wrong, true);
    else if (unit) { v.unit = unit; $("select", e.target.parentNode).value = unit; tell(key, `The unit is now ${unit}.`); }
    else tell(key, `This is not a unit for ${k.label.toLowerCase()}. Pick a unit from the list.`, true);
  } else {
    v.text = text;
    const wrong = text === "" ? "" : problem(key, text);
    if (wrong) v.text = "";
    tell(key, wrong, wrong !== "");
  }
  drawUnits();
});
$("#unit-panel").addEventListener("change", (e) => {
  const key = keyOf(e), v = key === "size" ? V.other : V[key];
  if (e.target.tagName === "INPUT") {
    // The unit is in the list now, so the field keeps only the number.
    if (v.text) e.target.value = v.text;
    return;
  }
  if (e.target.id === "f-size") {
    V.size = e.target.value;
    $("#other").hidden = V.size !== "Other size";
    tell("size", "");
    if (V.size === "Other size") $("#other input").focus();
  } else {
    const old = v.unit, n = number(v.text);
    v.unit = e.target.value;
    if (key !== "size" && !Number.isNaN(n)) {
      const to = convert(KINDS[key], n, old, v.unit);
      tell(key, `The number is still ${v.text}. <button type="button" data-convert="${to}">Convert ${v.text} ${old} to ${to} ${v.unit}</button>`);
    }
  }
  drawUnits();
});
$("#unit-panel").addEventListener("click", (e) => {
  const b = e.target.closest("[data-convert]");
  if (!b) return;
  const key = keyOf(e);
  V[key].text = $(`#f-${key}`).value = b.dataset.convert;
  tell(key, `Converted to ${V[key].text} ${V[key].unit}.`);
  $(`#f-${key}`).focus();
  drawUnits();
});
drawUnits();
