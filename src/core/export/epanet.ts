import { isLiquidPump } from "../part-types/pump";
import type { Schematic } from "../file";
import { partPorts } from "../geometry";
import { builtInType, type End, type Line, type Part, type Vec } from "../model";
import { openPorts, partNames, sharedPorts } from "../names";
import { partType } from "../parts";
import { stateRef } from "../references";
import { positionOf } from "../states";
import { convertPressure, litresPerSecond, millimetres, numericValue, readValue, standardFlow, unitsFor, type PressureUnit, type UnitSystem } from "../units";
import { atmospherePsia, type ValueEntry } from "../values";
import { drawingPrefix, exportView, hasDrawingNotes } from "./drawing";
import { connectorKey, endpointKey, systemsOf, portKey } from "./network";

export interface SimulationOptions {state?: string; system?: string; units?: UnitSystem}
const scale: Readonly<Record<string, number>> = {...millimetres, DN: 1, NPS: millimetres.in};
const plain = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").trim();
const number = (n: number) => String(Number(n.toPrecision(12)));
const valves = new Set(["ball-valve", "automated-ball-valve", "three-way-ball-valve", "solenoid-valve", "relief-valve", "pressure-reducing-valve", "qd-coupling"]);
const pipeParts = new Set(["flexible-hose", "check-valve"]);
const hasLink = (type: string) => isLiquidPump(type) || valves.has(type) || pipeParts.has(type);

// EPANET 2.2 allows 255 bytes per input line. Keep each numeric row intact.
function wrapComment(line: string): string {
  if (line.length < 60 || !line.includes(";")) return line;
  const bytes = new TextEncoder();
  if (bytes.encode(line).length <= 250) return line;
  const start = line.indexOf(";") + 1;
  let result = line.slice(0, start), used = bytes.encode(result).length;
  for (const char of line.slice(start)) {
    const width = bytes.encode(char).length;
    if (used + width > 250) { result += "\n; "; used = 2; }
    result += char;
    used += width;
  }
  return result;
}

function typedUnits(lines: Line[]): UnitSystem {
  for (const field of ["length", "size"] as const) for (const line of lines) {
    const text = line[field]?.[0]?.value;
    if (text) {
      const result = readValue(text, field);
      if (result.ok) return unitsFor(field).find(u => u.id === result.value.unit)!.system;
    }
  }
  return "US";
}

export function epanet(source: Schematic, options: SimulationOptions = {}) {
  const state = stateRef(source, options.state ?? source.states[0]!.id);
  const view = exportView(source, state.id), {file} = view;
  const systems = systemsOf(file, source), water = systems.filter(s => s.water);
  const choices = water.map(s => s.id + " for " + s.label).join(", ");
  let selected = options.system === undefined ? water.length === 1 ? water[0] : undefined : systems.find(s => s.id === options.system);
  // Two former system IDs can now lead into the same child circuit.
  if (!selected && options.system && view.sources.size && source.doc.lines.some(l => l.id === options.system)) {
    const previous = systemsOf(source);
    if (previous.some(s => s.id === options.system)) selected = systems.find(s => s.lines.some(l => l.id === options.system));
  }
  if (!selected) {
    if (!water.length) throw new Error("EPANET needs water lines. This drawing has " + (systems.map(s => s.label).join(", ") || "no fluid systems") + ".");
    throw new Error("Choose one water system. Use " + choices + ".");
  }
  if (!selected.water) throw new Error("EPANET cannot simulate " + selected.label + ". Choose a water system.");
  const {doc} = file, names = partNames(doc, file);
  const units = options.units ?? typedUnits(selected.lines), metric = units === "metric";
  const lengthUnit = metric ? "m" : "ft", sizeUnit = metric ? "mm" : "in", flowUnit = metric ? "LPS" : "GPM";
  const notes: string[] = [], missing = new Map<string, {count: number; field: string; replacement: string}>();
  const sections = {JUNCTIONS: [] as string[], TANKS: [] as string[], PIPES: [] as string[], PUMPS: [] as string[],
    VALVES: [] as string[], STATUS: [] as string[], CURVES: [] as string[], COORDINATES: [] as string[], VERTICES: [] as string[]};
  for (const system of systems) if (system !== selected) {
    const count = system.lines.length;
    notes.push("The export leaves out " + system.label + ". It contains " + count + (count === 1 ? " line." : " lines."));
  }
  const parts = new Map(doc.parts.map(p => [p.id, p])), junctions = new Map(doc.junctions.map(j => [j.id, j.at]));
  const ports = new Map<string, Vec>(), active = new Set<string>(), incident = new Map<string, Line>();
  for (const l of selected.lines) for (const end of [l.from, l.to]) if ("part" in end) {
    active.add(end.part);
    incident.set(portKey(end.part, end.port), l);
  }
  const nodes = new Map<string, string>(), reservoirs: string[] = [];
  function node(key: string, at: Vec, label: string, tank = false, supply = false) {
    let id = nodes.get(key);
    if (id) return id;
    id = (supply ? "R" : tank ? "T" : "J") + (nodes.size + 1);
    nodes.set(key, id);
    sections.COORDINATES.push([id, number(at[0]), number(-at[1])].join(" "));
    if (tank) sections.TANKS.push(id + " 0 1 0 2 1 0 ; " + plain(label) + " | placeholder elevation, levels, diameter, and minimum volume");
    else if (supply) {
      reservoirs.push(id + " 5 ; " + plain(label) + " | placeholder head");
      notes.push("The supply at " + plain(label) + " became a reservoir with a placeholder head of 5 " + lengthUnit + ".");
    } else sections.JUNCTIONS.push(id + " 0 0 ; " + plain(label) + " | placeholder elevation and demand");
    return id;
  }
  function endNode(end: End, line: string, side: string) {
    if ("point" in end) return node(endpointKey(end, line, side), end.point, line + " " + (end.use ?? "loose") + " " + side, false, end.use === "supply");
    if ("junction" in end) return node("junction:" + end.junction, junctions.get(end.junction)!, end.junction);
    const p = parts.get(end.part)!, type = builtInType(p.type, doc) ?? "", name = names.get(p.id)!;
    if (type === "tank" && p.tank?.holdsLiquid !== false) return node("tank:" + p.id, p.at, name, true);
    if (type === "off-page-connector" && p.connectorName) return node(connectorKey(p), p.at, p.id.includes("/") ? name : p.connectorName);
    const path = hasLink(type) ? end.port : sharedPorts(partType(p, doc), end.port)[0]!;
    return node(portKey(p.id, path), ports.get(portKey(p.id, end.port))!, name + " " + path);
  }
  function dimension(entries: readonly ValueEntry[] | undefined, field: "length" | "size", kind: "pipe" | "valve", comments: string[]) {
    const text = entries?.[0]?.value, parsed = text && readValue(text, field);
    if (entries && entries.length > 1) comments.push("the file uses the first " + field + " value");
    if (parsed && parsed.ok) {
      const n = numericValue(parsed.value.value), unit = parsed.value.unit;
      const divisor = field === "size" ? metric ? 1 : 25.4 : metric ? 1000 : 304.8;
      const result = n.ok ? n.value * (scale[unit]! / divisor) : NaN;
      if (Number.isFinite(result) && result > 0) {
        if (unit === "DN" || unit === "NPS") comments.push("the file uses nominal size " + text + " as the inside diameter");
        return number(result);
      }
    }
    const replacement = field === "size" ? metric ? 25 : 1 : 1;
    const label = field === "size" ? "diameter" : field;
    const description = replacement + " " + (field === "size" ? sizeUnit : lengthUnit);
    if (text) comments.push("the " + label + " value " + text + " cannot be used as a positive dimension");
    const key = kind + label, m = missing.get(key) ?? {count: 0, field: label, replacement: description};
    m.count++; missing.set(key, m);
    comments.push("placeholder " + label + " " + description);
    return String(replacement);
  }
  function linkRow(id: string, values: string[], label: string, comments: string[]) {
    for (const comment of comments) if (!comment.startsWith("placeholder ")) notes.push("For " + plain(label) + ", " + comment + ".");
    return [id, ...values].join(" ") + " ; " + plain([label, ...comments].join(" | "));
  }
  function pipe(id: string, a: string, b: string, source: Pick<Line, "size" | "length">, label: string, status = "OPEN") {
    const comments: string[] = [];
    const length = dimension(source.length, "length", "pipe", comments), diameter = dimension(source.size, "size", "pipe", comments);
    comments.push("placeholder roughness 100 and minor loss 0");
    sections.PIPES.push(linkRow(id, [a, b, length, diameter, "100", "0", status], label, comments));
  }
  for (const p of doc.parts) {
    if (!active.has(p.id)) { notes.push("The export leaves out " + names.get(p.id) + ". It has no line in the selected water system."); continue; }
    for (const port of partPorts(p, doc)) ports.set(portKey(p.id, port.name), port.at);
  }
  let count = 0, looseEnds = 0, drains = 0;
  let hasThrottleValve = false, placeholderCurves = 0;
  function pumpRating(entries: Part["ratedFlow"], kind: "flow" | "head") {
    const factors: Readonly<Record<string,number>> = kind === "flow" ? litresPerSecond : millimetres;
    const target = kind === "head" ? lengthUnit : metric ? "L/s" : "gpm";
    for (const entry of entries ?? []) {
      const parsed = readValue(entry.value,kind);
      if (!parsed.ok || standardFlow(parsed.value.unit)) continue;
      const n = numericValue(parsed.value.value);
      if (!n.ok) continue;
      const result = n.value * (factors[parsed.value.unit]! / factors[target]!);
      if (Number.isFinite(result) && result > 0) return number(result);
    }
  }
  function outletPressure(entries: Part["setPressure"], atmosphere?: string) {
    const atm = atmospherePsia(atmosphere);
    if (!atm.ok) return;
    for (const entry of entries ?? []) {
      const parsed = readValue(entry.value,"setPressure",undefined,atm.value);
      if (!parsed.ok) continue;
      const p = convertPressure(parsed.value.value,parsed.value.unit as PressureUnit,metric ? "mH2Og" : "psig",atm.value);
      if (p.ok && p.value >= 0) return number(p.value);
    }
  }
  function throttle(id: string, a: string, b: string, diameter: string, name: string, comments: string[]) {
    hasThrottleValve = true;
    comments.push("placeholder throttle setting 0 and minor loss 0");
    sections.VALVES.push(linkRow(id, [a, b, diameter, "TCV", "0", "0"], name, comments));
  }
  for (const l of selected.lines) {
    for (const end of [l.from,l.to]) if ("point" in end) {
      if (end.use === "drain") drains++;
      else if (!end.use) looseEnds++;
    }
    const a = endNode(l.from, l.id, "from"), b = endNode(l.to, l.id, "to");
    if (a === b) { notes.push("Pipe " + l.id + " was left out because both ends reach the same simulation node."); continue; }
    const id = "L" + ++count;
    pipe(id, a, b, l, l.id);
    for (const [x, y] of l.bends) sections.VERTICES.push([id, number(x), number(-y)].join(" "));
  }
  for (const p of doc.parts) {
    if (!active.has(p.id)) continue;
    const type = builtInType(p.type, doc) ?? "", name = names.get(p.id)!;
    if (!hasLink(type)) {
      if (type === "tank" && p.tank?.holdsLiquid === false) notes.push(name + " is a vessel that holds no liquid. Each connected port is a terminal junction.");
      else if (type !== "tank" && type !== "off-page-connector") notes.push("The file joins the ports of " + name + " without flow resistance.");
      continue;
    }
    const partDefinition = partType(p, doc);
    const position = positionOf(file.states, state.id, p, doc)?.position;
    const portNode = (port: string) => endNode({part: p.id, port}, p.id, port);
    const lineAt = (port: string) => incident.get(portKey(p.id, port));
    if (type === "three-way-ball-valve") {
      const open = openPorts(partDefinition, position, "common", doc);
      for (const leg of ["a", "b"]) {
        const id = "L" + ++count, label = name + " " + leg;
        if (!lineAt(leg) || !lineAt("common")) notes.push(label + " has a port without a selected water line. The file uses a terminal junction there.");
        const comments: string[] = [];
        const size = dimension(lineAt(leg)?.size ?? lineAt("common")?.size ?? p.size, "size", "valve", comments);
        throttle(id, portNode(leg), portNode("common"), size, label, comments);
        sections.STATUS.push(id + (open.includes(leg) ? " OPEN" : " CLOSED") + " ; " + plain(label));
      }
      continue;
    }
    const [inlet, outlet] = partDefinition.ports;
    if (isLiquidPump(type) && !lineAt("in") && !lineAt("out")) continue;
    const a = portNode(inlet!.name), b = portNode(outlet!.name), id = "L" + ++count;
    const first = lineAt(inlet!.name), second = lineAt(outlet!.name);
    if (!first || !second) notes.push(name + " has a port without a selected water line. The file uses a terminal junction there.");
    const status = ["stopped", "closed", "disconnected"].includes(position ?? "") ? "CLOSED" : "OPEN";
    if (isLiquidPump(type)) {
      const curve = "C" + count;
      const flow = type === "pump" && pumpRating(p.ratedFlow,"flow");
      const head = type === "pump" && pumpRating(p.ratedHead,"head");
      const point = flow && head ? flow+" "+head : undefined;
      if (!point) placeholderCurves++;
      sections.PUMPS.push(linkRow(id, [a, b, "HEAD", curve], name, point ? [] : ["placeholder pump curve"]));
      sections.CURVES.push(curve+" "+(point ?? "1 1")+" ; "+plain(name)+(point ? "" : " | placeholder design point"));
    } else if (valves.has(type)) {
      const comments: string[] = [];
      const diameter = dimension(first?.size ?? second?.size ?? p.size, "size", "valve", comments);
      if (type === "pressure-reducing-valve") {
        const setting = metric ? "1 m of head" : "1 psi";
        const owner = view.sources.get(drawingPrefix(p.id))?.file.doc ?? doc;
        const pressure = outletPressure(p.setPressure,owner.atmosphericPressure);
        if (pressure === undefined) {
          comments.push("placeholder outlet pressure " + setting + " and minor loss 0");
          notes.push(name + " uses a placeholder outlet pressure of " + setting + " and zero minor loss.");
        } else comments.push("placeholder minor loss 0");
        sections.VALVES.push(linkRow(id, [a, b, diameter, "PRV", pressure ?? "1", "0"], name, comments));
        // A fixed OPEN or CLOSED status would disable pressure regulation.
        continue;
      }
      throttle(id, a, b, diameter, name, comments);
    } else {
      pipe(id, a, b, {size: first?.size ?? second?.size ?? p.size, length: p.length}, name, type === "check-valve" ? "CV" : "OPEN");
      continue;
    }
    sections.STATUS.push(id + " " + status + " ; " + plain(name));
  }
  for (const [key, m] of missing) {
    const kind = key.startsWith("pipe") ? "pipe" : "valve", many = m.count !== 1;
    notes.push(m.count + " " + kind + (many ? "s have" : " has") + " no " + m.field + ". The file uses " + m.replacement + (many ? " for them." : " for it."));
  }
  if (!count) throw new Error("The selected water system has no link between two different simulation nodes.");
  if (looseEnds) notes.push(looseEnds + (looseEnds === 1 ? " loose end became a terminal junction." : " loose ends became terminal junctions."));
  if (drains) notes.push(drains + (drains === 1 ? " drain became a terminal junction." : " drains became terminal junctions."));
  if (sections.PIPES.length) notes.push("Pipes have no roughness or minor loss data. The file uses a Hazen-Williams coefficient of 100 and zero minor loss.");
  if (nodes.size) notes.push("Nodes have no elevation. The file uses 0 " + lengthUnit + ". Junction demand is set to zero.");
  if (placeholderCurves) notes.push((placeholderCurves === sections.PUMPS.length ? "Pumps have no pump curve. " : "") + "Each placeholder curve supplies 1 " + lengthUnit + " of head at 1 " + flowUnit + ".");
  if (hasThrottleValve) notes.push("Throttle valves represent ball valves, solenoid valves, relief valves and couplings. Their selected positions are fixed and their loss is zero.");
  if (sections.TANKS.length) notes.push("Tanks have no storage dimensions. In " + lengthUnit + ", initial level is 1, minimum level is 0, maximum level is 2, and diameter is 1. Minimum volume is zero.");
  else if (!reservoirs.length) notes.push("The selected system has no tank or reservoir. Add a water supply before running the simulation.");
  if (file.states.length > 1) notes.push("The file uses only the " + state.name + " state.");
  if (selected.lines.some(l => l.material || l.pressure || l.pressureRating)) notes.push("Line material, pressure and pressure rating are omitted from the hydraulic model.");
  // Preserve the historical input header for drawings without child uses.
  const legacyHeader = !view.sources.size && (doc.notes?.length || file.children.length)
    ? [...notes, "The simulation leaves out drawing notes and child drawing contents."] : undefined;
  if (hasDrawingNotes(view)) notes.push("The simulation leaves out drawing notes.");
  const header = ["[TITLE]", "; " + plain(file.title), "; State: " + plain(state.name), "; System: " + plain(selected.label),
    ...(legacyHeader ?? notes).map(n => "; " + plain(n)), "", "[OPTIONS]", "UNITS " + flowUnit, "HEADLOSS H-W"];
  for (const [name, rows] of Object.entries(sections)) {
    header.push("", "[" + name + "]", ...rows);
    if (name === "JUNCTIONS" && reservoirs.length) header.push("", "[RESERVOIRS]", ...reservoirs);
  }
  return {text: [...header, "", "[END]", ""].map(wrapComment).join("\n"), notes};
}

