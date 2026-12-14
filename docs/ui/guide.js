// The guide over the mockup. The first view puts a labeled box around each part of
// the page. Every other view shows one menu, with a box around it and a card beside it.
{
const { S, ALL, app, scene, render } = MOCK;
const layer = document.getElementById("guide");
const STEPS = ALL.filter((m) => m.id !== "start");
const OVERVIEW = [["topbar", "#top", "below"], ["parts", "#parts", "right"], ["part", "#side", "left"], ["states", "#states", "above"], ["view", "#view", "above"], ["problems", "#problems", "above"]];
// What the box goes around, for each menu. A menu can have more than one box.
const part = (id) => `[data-part="${id}"]`, line = (id) => `[data-line="${id}"]`;
const TARGET = {
  topbar: ["#top"], parts: ["#parts"], states: ["#states"], view: ["#view", ".menu"], problems: ["#problems", ".menu"],
  part: ["#side", part("v2")], line: ["#side", line("l7")], value: ["li:has(>.edit)"], paste: ["#toast", line("l5"), line("l6")],
  several: ["#side", part("v1"), part("v2"), part("v3")], context: [".menu", part("v2")], statemenu: [".menu", ".tab.on"],
  compare: ["#side", "#states", "#world"], revisions: ["#side", "#top [data-arg=revisions]"], diff: ["#side", "#states", "#world"],
  child: [part("sk"), "#side"], full: [".region", "#side"], inside: ["#world", "#path"], overwrite: [".window"],
  mainmenu: [".menu", "#brand"], drawings: [".menu", "#title"], find: [".window", "#top [data-arg=find]"], export: [".menu", "#top [data-arg=export]"],
  names: [".window"], numbers: [".window"], fluids: [".window"], units: [".window"], symbols: [".window"],
  editor: ["#editor"], shortcuts: [".window"], empty: ["#empty p", "#empty div"], message: ["#toast"], badfile: [".window"],
};
// The symbol editor fills the page, so its card must keep clear of these parts of the editor.
const AVOID = { editor: ["#editor>aside", "#editor>header", "#editor>.tools", "#editor .board .sym"] };
let on = true, list = false, at = "start";

const close = '<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
const text = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const W = () => app.clientWidth, H = () => app.clientHeight;

function rectOf(selector, pad = 5) {
  const el = app.querySelector(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  // A line on the drawing is thin. Its box is at least 26 pixels in each direction.
  const px = Math.max(pad, 13 - r.width / 2), py = Math.max(pad, 13 - r.height / 2);
  return { x: Math.max(2, r.left - px), y: Math.max(2, r.top - py), r: Math.min(W() - 2, r.right + px), b: Math.min(H() - 2, r.bottom + py) };
}
// Two boxes that touch become one box.
function boxes(selectors) {
  const out = [];
  for (const b of selectors.map((s) => rectOf(s)).filter(Boolean)) {
    const near = out.find((o) => b.x < o.r && o.x < b.r && b.y < o.b + 4 && o.y < b.b + 4);
    if (near) Object.assign(near, { x: Math.min(near.x, b.x), y: Math.min(near.y, b.y), r: Math.max(near.r, b.r), b: Math.max(near.b, b.b) });
    else out.push(b);
  }
  return out;
}
const overlap = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.y, b.y));

// Put the card beside the first box, where it covers the least of every box.
function place(card, all) {
  const w = card.offsetWidth, h = card.offsetHeight, gap = 12, t = all[0];
  const clampX = (x) => Math.max(10, Math.min(x, W() - w - 10)), clampY = (y) => Math.max(46, Math.min(y, H() - h - (W() <= 1000 ? 56 : 10)));
  const spots = [];
  if (t) {
    const mx = (t.x + t.r - w) / 2;
    spots.push([t.r + gap, t.y], [t.x - w - gap, t.y], [mx, t.b + gap], [mx, t.y - h - gap], [t.r + gap, t.b - h], [t.x - w - gap, t.b - h]);
  }
  spots.push([W() - w - 10, H() - h - 70], [10, H() - h - 70], [W() - w - 10, 54], [(W() - w) / 2, H() - h - 70], [62, H() - h - 12]);
  let best = null;
  spots.forEach(([x, y], order) => {
    const c = { x: clampX(x), y: clampY(y) };
    Object.assign(c, { r: c.x + w, b: c.y + h });
    const cost = all.reduce((sum, b, n) => sum + overlap(c, b) * (n ? 1 : 3), 0) + order;
    if (!best || cost < best.cost) best = { ...c, cost };
  });
  card.style.left = `${best.x}px`;
  card.style.top = `${best.y}px`;
}

function overview() {
  layer.innerHTML = `<div class="card" style="width:min(430px,calc(100% - 20px))"><h1>This is a mockup of the FluidDraw page</h1>
    <p>The pipes and valves are a sample drawing. Each white box is one part of the page. Click a box to see what it is for.</p>
    <div class="go-row"><button type="button" class="gb main" data-g="next">Show each menu</button><button type="button" class="gb" data-g="list">List of menus</button></div>
    <button type="button" class="gx" data-g="hide" title="Hide the guide" aria-label="Hide the guide">${close}</button></div>`;
  const card = layer.firstElementChild, room = card.offsetHeight + 34;
  if (S.room !== room) { S.room = room; render(); }
  card.style.left = `${(W() - card.offsetWidth) / 2}px`;
  card.style.top = "86px";
  const world = rectOf("#world", 12);
  if (world && W() > 1000) layer.insertAdjacentHTML("beforeend", `<div class="spot open" style="left:${world.x}px;top:${world.y}px;width:${world.r - world.x}px;height:${world.b - world.y}px"></div><span class="chip" style="left:${world.x + 14}px;top:${world.b - 13}px">Sample drawing</span>`);
  for (const [id, selector, side] of OVERVIEW) {
    const b = rectOf(selector, 3);
    if (!b) continue;
    const name = STEPS.find((m) => m.id === id).name;
    layer.insertAdjacentHTML("beforeend", `<button type="button" class="spot" data-g="go" data-id="${id}" aria-label="${name}" style="left:${b.x}px;top:${b.y}px;width:${b.r - b.x}px;height:${b.b - b.y}px"></button><button type="button" class="chip" data-g="go" data-id="${id}">${name}</button>`);
    const chip = layer.lastElementChild, w = chip.offsetWidth, h = chip.offsetHeight;
    const [x, y] = { below: [(b.x + b.r - w) / 2, b.b - h / 2 + 2], right: W() > 1000 ? [b.r - 12, b.y + 44] : [b.r - 12, b.b - 70], left: [b.x - w + 12, b.y + 44], above: [(b.x + b.r - w) / 2, b.y - h / 2 - 4] }[side];
    chip.style.left = `${Math.max(6, Math.min(x, W() - w - 6))}px`;
    chip.style.top = `${y}px`;
  }
}

function step() {
  const m = STEPS.find((x) => x.id === at), n = STEPS.indexOf(m), all = boxes(TARGET[at]);
  const shape = (b, cls, extra = "") => `<rect class="${cls}" ${extra} x="${b.x}" y="${b.y}" width="${b.r - b.x}" height="${b.b - b.y}" rx="11"/>`;
  layer.innerHTML = `<svg aria-hidden="true"><mask id="holes"><rect width="100%" height="100%" fill="#fff"/>${all.map((b) => shape(b, "", 'fill="#000"')).join("")}</mask>${S.win ? "" : '<rect class="dim" width="100%" height="100%" mask="url(#holes)"/>'}${all.map((b) => shape(b, "box")).join("")}</svg>
    <div class="card"><span class="count">${n + 1} of ${STEPS.length}</span><h1>${m.name}</h1><p>${text(m.what)}</p>
    <dl><dt>Opens</dt><dd>${text(m.opens)}</dd><dt>Closes</dt><dd>${text(m.closes)}</dd></dl>
    <div class="go-row"><button type="button" class="gb" data-g="back">Back</button><button type="button" class="gb main" data-g="next">${n === STEPS.length - 1 ? "Start again" : "Next"}</button><span style="flex:1"></span><button type="button" class="gb" data-g="list">List of menus</button></div>
    <button type="button" class="gx" data-g="hide" title="Hide the guide and use the mockup" aria-label="Hide the guide and use the mockup">${close}</button></div>`;
  place(layer.lastElementChild, AVOID[at] ? AVOID[at].map((s) => rectOf(s)) : all);
}

function menuList() {
  layer.innerHTML = `<div class="card all"><h1>List of menus</h1><div class="cols"><section><button type="button" data-g="go" data-id="start" ${at === "start" ? "aria-current" : ""}>Overview of the page</button></section>${MENUS.map((g) => `<section><h2>${g.group}</h2>${g.items.filter((m) => m.id !== "start").map((m) => `<button type="button" data-g="go" data-id="${m.id}" ${m.id === at ? "aria-current" : ""}>${m.name}</button>`).join("")}</section>`).join("")}</div>
    <button type="button" class="gx" data-g="closelist" title="Close the list" aria-label="Close the list">${close}</button></div>`;
}

function draw() {
  document.body.classList.toggle("guide-on", on);
  if (!on) layer.innerHTML = '<button type="button" id="show-guide" data-g="show">Show guide</button>';
  else if (list) menuList();
  else if (at === "start") overview();
  else step();
}
function go(id) {
  at = ALL.some((m) => m.id === id) ? id : "start";
  on = true;
  list = false;
  S.room = 0;
  scene(at);
  // A narrow window has no room for the properties panel in the overview.
  if (at === "start" && W() <= 1000) { S.sel = []; render(); }
  draw();
  try { history.replaceState(null, "", `#menu-${at}`); } catch { /* the address stays */ }
}
function hide() {
  on = false;
  // Draw later, because the click that hides the guide must still find its element.
  if (S.room) { S.room = 0; requestAnimationFrame(render); }
  draw();
}
function move(by) {
  const n = STEPS.findIndex((m) => m.id === at) + by;
  go(n < 0 || n >= STEPS.length ? "start" : STEPS[n].id);
}
const ACT = { next: () => move(1), back: () => move(-1), list: () => { list = true; draw(); }, closelist: () => { list = false; draw(); }, hide, show: () => go(at), go: (id) => go(id) };

layer.addEventListener("click", (e) => {
  const b = e.target.closest("[data-g]");
  if (b) ACT[b.dataset.g](b.dataset.id);
});
// A click or a right-click on the mockup hides the guide, and the mockup then does its own work.
for (const type of ["click", "contextmenu"]) app.addEventListener(type, () => { if (on) hide(); }, true);
document.addEventListener("keydown", (e) => {
  if (!on || e.ctrlKey || e.metaKey || e.altKey || e.target.matches("input,select,textarea")) return;
  const act = { ArrowRight: "next", ArrowLeft: "back", Escape: list ? "closelist" : "hide" }[e.key];
  if (!act) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  ACT[act]();
}, true);
const fromHash = () => go(location.hash.replace("#menu-", ""));
new ResizeObserver(() => { if (on) go(at); }).observe(app);
window.addEventListener("hashchange", fromHash);
fromHash();
document.fonts?.ready.then(() => { if (on && !list) draw(); });
}
