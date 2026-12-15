import type { Vec } from "../model";
import { version } from "../../../package.json";
import { channels, light, type Graphic } from "./graphics";
import type { Fields, Item, Plant, Port, Segment } from "./plant";
import { declaration, xml } from "./xml";

const rdl = "http://sandbox.dexpi.org/rdl/";
const identifiers: Readonly<Record<string, number>> = {
  Pump: 327239, Tank: 445139, Nozzle: 415214, BallValve: 416654, OperatedValve: 11141590, CheckValve: 292229,
  Strainer: 422504, Hose: 302174, PipeReducer: 416294, PipeCoupling: 415664, PipeTee: 427724, Transmitter: 267929,
  PipingNetworkSystem: 270359, PipingNetworkSegment: 267704,
};
const classified = (ID: string, cls: string) => ({ID, ComponentClass: cls, ComponentClassURI:
  identifiers[cls] ? "http://data.posccaesar.org/rdl/RDS" + identifiers[cls] : rdl + cls});
const xy = (p: Vec) => ({X: p[0], Y: -p[1]});
const position = (p: Vec) => xml("Position", {}, xml("Location", xy(p)) + xml("Axis", {X: 0, Y: 0, Z: 1}) + xml("Reference", {X: 1, Y: 0, Z: 0}));
const coordinates = (points: Vec[]) => points.map(p => xml("Coordinate", xy(p))).join("");
function paint(hex: string, dash = false) {
  const [r, g, b] = channels(hex);
  return xml("Presentation", {R: r / 255, G: g / 255, B: b / 255, LineType: dash ? "Dash" : "Solid", LineWeight: 1});
}
const presentation = paint(light("ink"));
const association = (Type: string, ItemID: string) => xml("Association", {Type, ItemID});

function attributes(fields: Fields, standard = false) {
  const attrs = Object.entries(fields).flatMap(([key, entries]) => {
    const Name = standard ? key + "AssignmentClass" : key;
    return (typeof entries === "string" ? [entries] : entries).map(Value => xml("GenericAttribute", {Name, Value, Format: "string", AttributeURI: standard ? rdl + Name : "urn:fluiddraw:field:" + key,
      Type: standard ? undefined : "String", TypeURI: standard ? undefined : rdl + "String"}));
  });
  return attrs.length ? xml("GenericAttributes", {Set: standard ? "DexpiAttributes" : "DexpiCustomAttributes", Number: attrs.length}, attrs.join("")) : "";
}

function graphic(g: Graphic) {
  if ("points" in g) {
    if (g.points.length < 2) return "";
    const coords = coordinates(g.points), NumPoints = g.points.length;
    const fill = g.fill && NumPoints >= 3 ? xml("Shape", {NumPoints, Filled: "Solid"}, paint(g.fill) + coords) : "";
    return fill + xml("PolyLine", {NumPoints}, (g.dash ? paint(light("ink"), true) : presentation) + coords);
  }
  return xml("Text", {String: g.text, Font: "Arial", Height: g.size, Width: g.size * g.text.length * 0.65, Justification: "CenterCenter"},
    presentation + position(g.at));
}

const symbolName = (i: Item) => "Symbol_" + i.id;
function catalogue(i: Item) {
  const local = (p: Vec): Vec => [p[0] - i.at[0], p[1] - i.at[1]];
  const shapes = i.graphics.map(g => graphic("points" in g ? {...g, points: g.points.map(local)} : {...g, at: local(g.at)}));
  const tag = {equipment: "Equipment", instrument: "ProcessInstrumentationFunction", fitting: "PipingComponent", connector: "PipeOffPageConnector"}[i.kind];
  return xml(tag, {ID: i.id + "Shape", ComponentName: symbolName(i)}, shapes.join(""));
}

function points(id: string, at: Vec, ports: Port[]) {
  if (!ports.length) return "";
  const origin = xml("Node", {ID: id + "Origin"}, position(at));
  const nodes = ports.map(p => xml("Node", {ID: p.id, Name: p.name, Type: "process"}, position(p.at) +
    (p.size ? attributes({NominalDiameterRepresentation: p.size}, true) : "")));
  return xml("ConnectionPoints", {NumPoints: nodes.length + 1}, origin + nodes.join(""));
}

function equipment(i: Item) {
  const nozzles = i.ports.map(p => xml("Nozzle", {...classified(p.owner, "Nozzle"), TagName: p.name},
    attributes({SubTagName: p.name}, true) + points(p.owner, p.at, [p])));
  return xml("Equipment", {...classified(i.id, i.cls), TagName: i.name, ComponentName: symbolName(i)}, position(i.at) +
    attributes({TagName: i.name}, true) + attributes(i.fields) + nozzles.join(""));
}

function instrument(i: Item) {
  const signal = i.id + "Signal";
  return xml("MeasuringSystem", classified(i.id, "MeasuringSystem"),
    attributes({MeasuringSystemNumber: i.name}, true) + attributes(i.fields) + association("fulfills", signal) +
    xml("MeasuringSystemComponent", classified(i.id + "Sensor", i.cls), attributes({SubTagName: i.name}, true))) +
    xml("ProcessInstrumentationFunction", {...classified(i.id + "Function", "ProcessInstrumentationFunction"), ComponentName: symbolName(i)},
      position(i.at) + attributes({ProcessInstrumentationFunctionNumber: i.name}, true) + xml("ProcessSignalGeneratingFunction",
        classified(signal, "ProcessSignalGeneratingFunction"), association("is located in", i.id + "Tap") + association("is fulfilled by", i.id)));
}

function component(i: Item, backRefs: Map<string, string[]>) {
  const tap = i.kind === "instrument", connector = i.kind === "connector";
  const id = i.id + (tap ? "Tap" : "");
  const fields: Fields = {};
  if (connector && i.connectorName) fields.PipeConnectorNumber = i.connectorName;
  else if (!connector && i.cls !== "SafetyValveOrFitting") fields.PipingComponentName = i.name;
  let details = position(i.at) + points(id, i.at, i.ports) + attributes(fields, true) +
    (tap ? association("is the location of", i.id + "Signal") : attributes(i.fields));
  for (const other of backRefs.get(id) ?? []) details += association("is referenced by", other);
  for (const other of i.partners) details += xml("PipeOffPageConnectorReference", classified(id + "Partner", "PipeOffPageConnectorObjectReference"),
    association("refers to", other));
  return xml(connector ? "PipeOffPageConnector" : "PipingComponent",
    {...classified(id, tap ? "PipeFitting" : i.cls), TagName: connector ? undefined : i.name,
      ComponentName: !tap && i.graphics.length ? symbolName(i) : undefined}, details);
}

export function proteus(title: string, plant: Plant) {
  const stamp = new Date().toISOString(), backRefs = new Map<string, string[]>();
  for (const i of plant.items) for (const other of i.partners) {
    const refs = backRefs.get(other) ?? [];
    refs.push(i.id + "Partner");
    backRefs.set(other, refs);
  }
  function segment(s: Segment) {
    const fields: Fields = {SegmentNumber: s.name};
    if (s.fluid) fields.FluidCode = s.fluid;
    if (s.size) fields.NominalDiameterRepresentation = s.size;
    const connection = s.from || s.to ? xml("Connection", {FromID: s.from?.owner, FromNode: s.from?.index, ToID: s.to?.owner, ToNode: s.to?.index}) : "";
    const pipe = s.route.length ? xml("CenterLine", {ID: s.id + "Pipe", NumPoints: s.route.length}, paint(s.ink ?? light("ink")) + coordinates(s.route)) : "";
    const inlet = s.items.filter(i => i.ports.some(p => p === s.from));
    const outlet = s.items.filter(i => !inlet.includes(i));
    return xml("PipingNetworkSegment", classified(s.id, "PipingNetworkSegment"), attributes(fields, true) +
      attributes(s.fields) + inlet.map(i => component(i, backRefs)).join("") + pipe + outlet.map(i => component(i, backRefs)).join("") + connection);
  }
  const header = xml("PlantInformation", {SchemaVersion: "4.2", Application: "Dexpi", ApplicationVersion: "1.4",
    OriginatingSystem: "FluidDraw", OriginatingSystemVendor: "FluidDraw", OriginatingSystemVersion: version, ModelName: title,
    Date: stamp.slice(0, 10), Time: stamp.slice(11), Is3D: "no", Units: "mm", Discipline: "PID"}, xml("UnitsOfMeasure", {Distance: "mm"}));
  const systems = plant.systems.map((ss, i) => xml("PipingNetworkSystem", classified("System" + (i + 1), "PipingNetworkSystem"), ss.map(segment).join("")));
  const {x0, x1, y0, y1} = plant.bounds;
  const extent = xml("Extent", {}, xml("Min", {X: x0 - 10, Y: -y1 - 10}) + xml("Max", {X: x1 + 10, Y: -y0 + 10}));
  const shapes = xml("ShapeCatalogue", {Name: "FluidDraw", Units: "mm"}, plant.items.map(catalogue).join(""));
  return declaration + xml("PlantModel", {}, header + shapes + xml("Drawing", {Name: title, Type: "PID"},
    xml("Presentation", {R: 1, G: 1, B: 1}) + extent) +
    plant.items.filter(i => i.kind === "equipment").map(equipment).join("") +
    plant.items.filter(i => i.kind === "instrument").map(instrument).join("") + systems.join("")) + "\n";
}

