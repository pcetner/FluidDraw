import type { Schematic } from "../file";
import { partBounds, partPorts, rectOf, routeBetween } from "../geometry";
import { builtInType, findPart, type End, type Line, type Part, type Rect, type Vec } from "../model";
import { fluidColor, partNames } from "../names";
import { partType } from "../parts";
import { positionOf } from "../states";
import { readCapacity, writeValue } from "../units";
import { LINE_FIELDS, partFields, type Values, type Field } from "../values";
import { light, symbolGraphics, type Graphic } from "./graphics";
import { drawingPrefix, exportView, hasDrawingNotes } from "./drawing";
import { connectorKey, systemsOf, portKey } from "./network";

type Kind = "equipment" | "instrument" | "fitting" | "connector";
interface Mapping { kind: Kind; cls: string; general?: boolean }
const fitting = (cls: string, general = false): Mapping => ({kind: "fitting", cls, general});
const instrument = (cls: string): Mapping => ({kind: "instrument", cls});
export const classifications: Readonly<Record<string, Mapping>> = {
  pump: {kind: "equipment", cls: "Pump"}, tank: {kind: "equipment", cls: "Tank"},
  "aodd-pump": {kind:"equipment", cls:"Pump"}, "three-way-ball-valve": fitting("BallValve"),
  orifice: fitting("PipeFitting", true), muffler: fitting("PipeFitting", true),
  filter: {kind: "equipment", cls: "LiquidFilter"},
  "ball-valve": fitting("BallValve"), "solenoid-valve": fitting("OperatedValve"),
  "check-valve": fitting("CheckValve"), "relief-valve": fitting("SafetyValveOrFitting"),
  "last-chance-filter": fitting("Strainer"), "water-softener": fitting("PipeFitting", true), "automated-ball-valve": fitting("BallValve"),
  "pressure-reducing-valve": fitting("OperatedValve"),
  "pressure-gauge": instrument("OfflineMeasuringElement"), "temperature-gauge": instrument("OfflineMeasuringElement"),
  "conductivity-sensor": instrument("OfflineMeasuringElement"), "level-transmitter": instrument("Transmitter"),
  "pressure-transducer": instrument("Transmitter"), "differential-pressure-sensor": instrument("Transmitter"), "flow-meter": fitting("FlowMeasuringElement"),
  "flow-sensor": fitting("FlowMeasuringElement"), "flexible-hose": fitting("Hose"),
  "pipe-cap": fitting("PipeFitting", true), reducer: fitting("PipeReducer"), "hose-reel": fitting("PipeFitting", true),
  "reverse-osmosis-unit": fitting("PipeFitting", true), "qd-coupling": fitting("PipeCoupling"), "off-page-connector": {kind: "connector", cls: "FlowInPipeOffPageConnector"},
};

export type Fields = Record<string, string | readonly string[]>;
function values(source: Values, keys: readonly Field[]): Fields {
  const result: Fields = {};
  for (const key of keys) {
    const entries = source[key];
    if (entries?.length) result[key] = entries.map(e => e.value + (e.marks.length ? " [" + e.marks.join(", ") + "]" : ""));
  }
  return result;
}

export interface Port {id: string; name: string; at: Vec; owner: string; index: number; size?: string}
export interface Item extends Mapping {
  id: string; name: string; at: Vec; ports: Port[]; fields: Fields & {sourceId?:string}; graphics: Graphic[];
  partners: string[]; connectorName?: string;
}
export interface Segment {
  id: string; name: string; fluid?: string; ink?: string; size?: string; fields: Fields; route: Vec[];
  from?: Port; to?: Port; items: Item[];
}
export interface Plant {
  items: Item[]; systems: Segment[][]; notes: string[]; bounds: Rect;
}

export function plantGraph(source: Schematic, state: string): Plant {
  const view = exportView(source, state), {file} = view;
  const {doc} = file, names = partNames(doc, file), notes: string[] = [];
  const items: Item[] = [], ports = new Map<string, Port>(), owners = new Map<string, Item>();
  const firstLine = new Map<string, string>(), portSizes = new Map<string, string>(), toParts = new Set<string>();
  for (const l of doc.lines) {
    if ("part" in l.to) toParts.add(l.to.part);
    for (const end of [l.from, l.to]) if ("part" in end) {
      if (!firstLine.has(end.part)) firstLine.set(end.part, l.id);
      if (l.size?.[0]) portSizes.set(portKey(end.part, end.port), l.size[0].value);
    }
  }
  const connectorGroups = new Map<string, Item[]>();
  function makePart(p: Part, i: number) {
    const id = "P" + (i + 1), name = names.get(p.id)!;
    const type = builtInType(p.type, doc), mapping = (type && Object.hasOwn(classifications, type) && classifications[type]) || fitting("PipeFitting", true);
    const prefix = drawingPrefix(p.id), local = view.sources.get(prefix);
    const original = local ? findPart(local.file.doc, p.id.slice(prefix.length))! : p;
    const graphics = local ? symbolGraphics(local.file, {...original, at: p.at, angle: p.angle}, local.state, true) : symbolGraphics(file, p, state);
    const item: Item = {...mapping, id, name, at: p.at, fields: {sourceId: p.id, partType: original.type, tag: name, ...values(p, partFields(p.type, doc,p))},
      ports: [], graphics, partners: []};
    const box = partBounds(p, doc);
    const shown = positionOf(file.states, state, p, doc)?.position;
    if (shown) item.fields.position = shown;
    if (p.normal) item.fields.normal = p.normal;
    if (p.parentPort) item.fields.parentPort = p.parentPort.name;
    if (type === "tank" && p.tank?.capacity) item.fields.capacity = writeValue(readCapacity(p.tank.capacity));
    if (type === "tank" && p.tank) item.fields.holdsLiquid = p.tank.holdsLiquid === false ? "no" : "yes";
    item.graphics.push({text: name, size: 8, at: [(box.x0 + box.x1) / 2, box.y1 + 8]});
    if (mapping.general) notes.push("The " + partType(p, doc).name.toLowerCase() + " " + name + " was exported as a general item.");
    if (mapping.kind === "connector") {
      if (toParts.has(p.id)) item.cls = "FlowOutPipeOffPageConnector";
      item.connectorName = p.connectorName;
      if (p.connectorName) {
        const key = connectorKey(p), group = connectorGroups.get(key) ?? [];
        group.push(item);
        connectorGroups.set(key, group);
      }
    }
    for (const [j, port] of partPorts(p, doc).entries()) {
      const node = id + "N" + (j + 1);
      const owner = mapping.kind === "equipment" ? node + "Z" : mapping.kind === "instrument" ? id + "Tap" : id;
      const point = {id: node, name: port.name, at: port.at, owner, index: mapping.kind === "equipment" ? 1 : j + 1,
        size: (type === "reducer" ? (port.name === "in" ? p.largeEndSize : p.smallEndSize)?.[0]?.value : undefined) ?? portSizes.get(portKey(p.id, port.name)) ?? p.size?.[0]?.value};
      ports.set(portKey(p.id, port.name), point);
      item.ports.push(point);
    }
    return item;
  }
  for (const [i, p] of doc.parts.entries()) {
    const item = makePart(p, i);
    items.push(item);
    owners.set(p.id, item);
  }
  for (const group of connectorGroups.values()) {
    for (const [i, item] of group.entries()) if (group.length > 1) item.partners.push(group[(i + 1) % group.length]!.id);
    if (group.length > 2) notes.push("The off-page connectors named " + group[0]!.connectorName + " refer to one another in drawing order.");
  }

  const junctions = new Map(doc.junctions.map((j, i) => {
    const item: Item = {...fitting("PipeFitting"), id: "J" + (i + 1), name: j.id, at: j.at,
      fields: {}, ports: [], graphics: [], partners: []};
    return [j.id, item];
  }));
  const originalLines = new Map<string,Line>();
  for (const [prefix,source] of view.sources) for (const line of source.file.doc.lines) {
    if ([line.from,line.to].some(end => "point" in end && end.parentPort)) originalLines.set(prefix+line.id,line);
  }
  const segmentByLine = new Map<string, Segment>();
  function endpoint(end: End, segment: Segment): Port | undefined {
    if ("part" in end) return ports.get(portKey(end.part, end.port));
    if (!("junction" in end)) return;
    const j = junctions.get(end.junction)!;
    if (!j.ports.length) segment.items.push(j);
    const index = j.ports.length + 1, node = {id: j.id + "N" + index, index, owner: j.id, name: String(index), at: j.at};
    j.ports.push(node);
    return node;
  }
  let count = 0;
  const systems = systemsOf(file, source).map(system => system.lines.map(line => {
    const fluid = file.fluids.find(f => f.id === line.fluid);
    const segment: Segment = {id: "S" + ++count, name: line.id, fluid: fluid?.name, ink: fluidColor(fluid, light("water"), light("air")) ?? light("ink"),
      size: line.size?.[0]?.value, fields: values(line, LINE_FIELDS), route: routeBetween(doc, line.from, line.to, line.bends), items: []};
    const original = originalLines.get(line.id) ?? line;
    for (const side of ["from","to"] as const) {
      const end = original[side];
      if ("point" in end && end.parentPort) segment.fields[side+"ParentPort"] = end.parentPort.name;
    }
    segment.from = endpoint(line.from, segment);
    segment.to = endpoint(line.to, segment);
    segmentByLine.set(line.id, segment);
    return segment;
  }));
  for (const j of junctions.values()) if (j.ports.length === 3) j.cls = "PipeTee";
  for (const [id, item] of owners) {
    if (item.kind === "equipment") continue;
    const segment = segmentByLine.get(firstLine.get(id) ?? "");
    if (segment) segment.items.push(item);
    else systems.push([{id: "S" + ++count, name: item.name, fields: {}, route: [], items: [item]}]);
  }
  if (hasDrawingNotes(view)) notes.push("The export leaves out drawing notes.");
  if (view.sources.size) notes.push("The diagram shows the contents of each child schematic and omits its block outline.");
  if (items.length) notes.push("Curves in symbols use short straight lines.");
  if (file.states.length > 1) notes.push("The diagram shows " + file.states.find(s => s.id === state)!.name + ". Other states are omitted.");
  if (doc.lines.some(l => !l.bends.length)) notes.push("Automatic pipe routes can differ from the drawing. Port connections stay the same.");
  const points: Vec[] = systems.flatMap(ss => ss.flatMap(s => s.route));
  for (const i of items) for (const g of i.graphics) {
    if ("points" in g) for (const p of g.points) points.push(p);
    else {
      const half = g.size * g.text.length * 0.35;
      points.push([g.at[0] - half, g.at[1] - g.size], [g.at[0] + half, g.at[1] + g.size]);
    }
  }
  return {items, systems, notes, bounds: rectOf(points.length ? points : [[0, 0]])};
}

