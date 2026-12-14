// The sample drawing for the mockup: symbols, parts, lines and states. Sample data only.
const H = 17.3;
const SYMBOLS = {
  ball: '<path d="M-20-10 0 0-20 10ZM20-10 0 0 20 10Z"/><circle r="5"/>',
  gate: '<path d="M-20-10 0 0-20 10ZM20-10 0 0 20 10Z"/>',
  needle: '<path d="M-20-10 0 0-20 10ZM20-10 0 0 20 10Z"/><path class="n" d="M0 0V-16M-5-16H5"/>',
  check: '<path d="M-14-11 14 0-14 11Z"/><path class="n" d="M14-12V12M-20 0H-14M14 0H20"/>',
  relief: '<path d="M-10 18 0 0 10 18ZM18-10 0 0 18 10Z"/><path class="n" d="M0 0V-17M-6-5 6-9M-6-10 6-14"/>',
  solenoid: '<path d="M-20-4 0 6-20 16ZM20-4 0 6 20 16Z"/><path class="n" d="M0 6V-5"/><rect x="-8" y="-18" width="16" height="13"/>',
  pump: `<circle r="20"/><path class="s" d="M-10-${H} 20 0-10 ${H}Z"/>`,
  compressor: '<circle r="20"/><path class="n" d="M-14-14 18-8M-14 14 18 8"/>',
  pgauge: '<path class="n" d="M0 14V20"/><circle r="14"/><path class="n" d="M0 0 7-8"/><circle class="f" r="1.6"/>',
  tgauge: '<path class="n" d="M0 14V20"/><circle r="14"/><path class="n" d="M-4-6H4M0-6V7"/>',
  flow: '<circle r="18"/><path class="n" d="M-10 5C-5-9 3 11 10-5"/>',
  filter: '<path d="M0-19 20 0 0 19-20 0Z"/><path class="n" stroke-dasharray="4 4" d="M0-19V19"/>',
  hx: '<circle r="22"/><path class="n" d="M-22 0H-10L-4-11 5 11 10 0H22"/>',
  tank: '<path d="M-30-38Q0-56 30-38V50H-30Z"/><path class="n" d="M-30-8H30"/>',
  skid: '<rect x="-24" y="-15" width="48" height="30" rx="2"/><path class="n" d="M-11 0 0-8 11 0 0 8Z"/>',
};
const LIB = [
  ["Valves", [["ball", "Ball valve"], ["gate", "Gate valve"], ["needle", "Needle valve"], ["check", "Check valve"], ["relief", "Relief valve"], ["solenoid", "Solenoid valve"]]],
  ["Pumps", [["pump", "Pump"], ["compressor", "Compressor"]]],
  ["Meters and gauges", [["pgauge", "Pressure gauge"], ["tgauge", "Temperature gauge"], ["flow", "Flow meter"]]],
  ["Equipment", [["tank", "Tank"], ["filter", "Filter"], ["hx", "Heat exchanger"]]],
  ["Other schematics", [["skid", "Filter skid"]]],
];
const sym = (k, box = "-26 -22 52 44") => `<svg viewBox="${k === "tank" ? "-50 -52 100 104" : box}" aria-hidden="true"><g class="sym"${k === "tank" ? ' style="stroke-width:3.4"' : ""}>${SYMBOLS[k]}</g></svg>`;

const POSITIONS = {
  ball: [["open", "Open", "go"], ["closed", "Closed", "stop"]],
  pump: [["running", "Running", "go"], ["stopped", "Stopped", "stop"]],
};
const posOf = (kind, id) => POSITIONS[kind]?.find((p) => p[0] === id);

const states = [
  { id: "s1", name: "Default State", set: { v1: "open", p1: "running", v2: "closed", v3: "open", av: "closed", i1: "open", i2: "open" } },
  { id: "s2", name: "Drain mode", set: { p1: "stopped", v1: "closed", v2: "open" } },
  { id: "s3", name: "Backflush", set: { p1: "stopped", v3: "closed", av: "open", i1: "closed" } },
];
const position = (sid, pid) => states.find((s) => s.id === sid)?.set[pid] ?? states[0].set[pid];

// dx: how far the parts after the filter skid move when the skid opens in place.
function parts(full) {
  const dx = full ? 130 : 0;
  const list = [
    { id: "tk", kind: "tank", type: "Tank", name: "WTK-001", x: 120, y: 280, ly: -54, lx: 10, w: 32, h: 54 },
    { id: "v1", kind: "ball", type: "Ball valve", name: "WBV-001", x: 210, y: 300, normal: "Normally open" },
    { id: "p1", kind: "pump", type: "Pump", name: "WPU-001", x: 300, y: 300, ly: 37, cy: -29 },
    { id: "g1", kind: "pgauge", type: "Pressure gauge", name: "WPG-001", x: 370, y: 250, ly: -22 },
    { id: "c1", kind: "check", type: "Check valve", name: "WCK-001", x: 440, y: 300 },
    { id: "f1", kind: "flow", type: "Flow meter", name: "WFM-001", x: 680 + dx, y: 300, ly: 34 },
    { id: "hx", kind: "hx", type: "Heat exchanger", name: "WHX-001", x: 780 + dx, y: 300, ly: 38 },
    { id: "v3", kind: "ball", type: "Ball valve", name: "WBV-003", x: 480, y: 130, normal: "Normally open" },
    { id: "v2", kind: "ball", type: "Ball valve", name: "WBV-002", x: 210, y: 420, normal: "Normally closed" },
    { id: "ag", kind: "pgauge", type: "Pressure gauge", name: "APG-001", x: 440, y: 410, ly: -22 },
    { id: "av", kind: "ball", type: "Ball valve", name: "ABV-001", x: 500, y: 460, normal: "Normally closed" },
  ];
  return full ? [...list, ...INNER] : [...list, { id: "sk", kind: "skid", type: "Child schematic", name: "Filter skid", x: 555, y: 300 }];
}
const INNER = [
  { id: "i1", kind: "ball", type: "Ball valve", name: "WBV-101", x: 570, y: 262, ly: -18, normal: "Normally open" },
  { id: "k1", kind: "filter", type: "Filter", name: "WFL-101", x: 650, y: 262, ly: -27 },
  { id: "i2", kind: "ball", type: "Ball valve", name: "WBV-102", x: 570, y: 338, ly: -18, normal: "Normally open" },
  { id: "k2", kind: "filter", type: "Filter", name: "WFL-102", x: 650, y: 338, ly: -27 },
];
const INNER_LINES = [
  { id: "n1", fluid: "water", a: "c1", b: "i1", d: "M500 300H525V262H550" },
  { id: "n2", fluid: "water", a: "i1", b: "k1", d: "M590 262H630" },
  { id: "n3", fluid: "water", a: "k1", b: "f1", d: "M670 262H715V300H740" },
  { id: "n4", fluid: "water", a: "c1", b: "i2", d: "M525 300V338H550", dot: [525, 300] },
  { id: "n5", fluid: "water", a: "i2", b: "k2", d: "M590 338H630" },
  { id: "n6", fluid: "water", a: "k2", b: "f1", d: "M670 338H715V300", dot: [715, 300] },
  { id: "n7", fluid: "air", a: "av", b: "k2", d: "M650 385V357" },
];
function lines(full) {
  const dx = full ? 130 : 0, sk = full ? "k1" : "sk", air = full ? "k2" : "sk", ax = full ? 650 : 555;
  const list = [
    { id: "l1", fluid: "water", a: "tk", b: "v1", d: "M150 300H190" },
    { id: "l2", fluid: "water", a: "v1", b: "p1", d: "M230 300H280" },
    { id: "l3", fluid: "water", a: "p1", b: "c1", d: "M320 300H420" },
    { id: "l4", fluid: "water", a: "p1", b: "g1", d: "M370 300V270", dot: [370, 300] },
    { id: "l5", fluid: "water", a: "c1", b: full ? "i1" : sk, d: "M460 300H500" },
    { id: "l6", fluid: "water", a: sk, b: "f1", d: `M${610 + dx} 300H${662 + dx}` },
    { id: "l7", fluid: "water", a: "f1", b: "hx", d: `M${698 + dx} 300H${758 + dx}` },
    { id: "l8", fluid: "water", a: "hx", b: "v3", d: `M${802 + dx} 300H${850 + dx}V130H500` },
    { id: "l9", fluid: "water", a: "v3", b: "tk", d: "M460 130H120V233" },
    { id: "l10", fluid: "water", a: "tk", b: "v2", d: "M120 330V420H190" },
    { id: "l11", fluid: "water", a: "v2", b: null, d: "M230 420H290M284 415 290 420 284 425", end: ["Drain", 316, 424] },
    { id: "a1", fluid: "air", a: null, b: "av", d: "M400 460H480", end: ["Air supply", 366, 464] },
    { id: "a2", fluid: "air", a: "av", b: "ag", d: "M440 460V430", dot: [440, 460] },
    { id: "a3", fluid: "air", a: "av", b: air, d: `M520 460H${ax}V${full ? 385 : 335}` },
  ];
  return full ? [...list, ...INNER_LINES] : list;
}

const LINE_VALUES = {
  size: ["Size", [["1", "in", []]]],
  pressure: ["Pressure", [["150", "psig", ["Design"]], ["142", "psig", ["Measured"]]]],
  rating: ["Pressure rating", [["300", "psig", []]]],
  length: ["Length", [["2.4", "m", ["Approximate"]]]],
};
const PART_VALUES = {
  size: ["Size", [["1", "in", []]]],
  rating: ["Pressure rating", [["1000", "psig", ["Design"]]]],
};
const UNITS = { in: ["mm", 25.4, 1], psig: ["bar (gauge)", 0.0689476, 2], m: ["ft", 3.28084, 2] };
// Metric converts in and psig. US converts m. A typed value never changes.
function showValue([n, u], mode) {
  const convert = (mode === "metric" && u !== "m") || (mode === "us" && u === "m");
  if (!convert || !UNITS[u]) return `${n} ${u}`;
  const [to, f, digits] = UNITS[u];
  return `${+(n * f).toFixed(digits)} ${to}`;
}
