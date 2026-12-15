import type { Vec } from "../model";
import { channels, light, type Graphic } from "./graphics";
import type { Fields, Item, Plant, Port, Segment } from "./plant";
import { declaration, escaped, xml } from "./xml";

const object = (type: string, id: string | undefined, body = "") => xml("Object", {type, id}, body);
const components = (property: string, body: string) => body ? xml("Components", {property}, body) : "";
const data = (property: string, body: string) => xml("Data", {property}, body);
const value = (property: string, v: string | number, kind = "String") => data(property, xml(kind, {}, escaped(v)));
const aggregate = (type: string, body: string) => xml("AggregatedDataValue", {type}, body);
const ref = (property: string, id: string) => xml("References", {property, objects: "#" + id});
const diagramType = (type: string) => "Core/Diagram." + type;
function color(hex: string) {
  const [r, g, b] = channels(hex);
  return aggregate(diagramType("Color"), value("R", r, "Integer") + value("G", g, "Integer") + value("B", b, "Integer"));
}
const point = (p: Vec) => aggregate(diagramType("Point"), value("X", p[0], "Double") + value("Y", -p[1], "Double"));
const enumeration = (property: string, key: string) => data(property, xml("DataReference", {data: diagramType(key)}));
const stroke = (ink: string, dash = false) => data("Stroke", aggregate(diagramType("Stroke"), data("Color", color(ink)) +
  enumeration("DashStyle", dash ? "DashStyle.Dash" : "DashStyle.Solid") + value("Width", 1, "Double")));
const outline = stroke(light("ink"));
const multilingual = (s: string) => aggregate("Core/DataTypes.MultiLanguageString", data("SingleLanguageStrings",
  aggregate("Core/DataTypes.SingleLanguageString", value("Language", "en") + value("Value", s))));

function drawing(title: string, plant: Plant) {
  const {x0, x1, y0, y1} = plant.bounds;
  function primitive(g: Graphic) {
    if ("points" in g) {
      if (g.points.length < 2) return "";
      const points = data("Points", g.points.map(point).join(""));
      const fill = g.fill && g.points.length >= 3 ? object(diagramType("Polygon"), undefined,
        points + enumeration("FillStyle", "FillStyle.Solid") + stroke(g.fill)) : "";
      return fill + object(diagramType("PolyLine"), undefined, points + (g.ink || g.dash ? stroke(g.ink ?? light("ink"), g.dash) : outline));
    }
    return object(diagramType("Text"), undefined, value("Text", g.text) + data("Position", point(g.at)) +
      value("Font", "Arial") + value("Size", g.size, "Double") + value("Rotation", 0, "Double") +
      data("Color", color(light("ink"))) + enumeration("Alignment", "TextAlignment.CenterCenter"));
  }
  function group(id: string, graphics: Graphic[], ports: Port[] = []) {
    const nodes = ports.map(p => object("Plant/Diagram.PipingNodePosition", undefined, ref("Node", p.id) + data("Position", point(p.at))));
    return object(diagramType("RepresentationGroup"), undefined, ref("Represents", id) + components("NodePositions", nodes.join("")) +
      components("Groups", object(diagramType("Symbol"), undefined, components("Elements", graphics.map(primitive).join("")))));
  }
  const groups = plant.items.map(i => group(i.id, i.graphics, i.ports));
  for (const segments of plant.systems) for (const s of segments) if (s.route.length >= 2) groups.push(group(s.id + "Pipe", [{points: s.route, ink: s.ink}]));
  return object(diagramType("Diagram"), undefined, ref("Represents", "PlantModel") + value("Name", title) +
    data("BackgroundColor", color(light("paper"))) + value("MinX", x0 - 10, "Double") + value("MaxX", x1 + 10, "Double") +
    value("MinY", -y1 - 10, "Double") + value("MaxY", -y0 + 10, "Double") + components("Groups", groups.join("")));
}

export function dexpi(title: string, plant: Plant) {
  const notes: string[] = [];
  function fields(fields: Fields) {
    const refs: string[] = [];
    for (const [name, text] of Object.entries(fields)) {
      const id = "Note" + (notes.length + 1);
      notes.push(object("Core/Note", id, value("LocalNoteIdentifier", name) + data("NoteText", multilingual(text))));
      refs.push("#" + id);
    }
    return refs.length ? xml("References", {property: "ReferencedNotes", objects: refs.join(" ")}) : "";
  }
  const node = (p: Port) => object("Plant/Piping.PipingNode", p.id, fields({port: p.name}) +
    (p.size ? value("NominalDiameterRepresentation", p.size) : ""));
  function equipment(i: Item) {
    const nozzles = i.ports.map(p => object("Plant/ProcessEquipment.Nozzle", p.owner, value("SubTagName", p.name) + components("Nodes", node(p))));
    return object("Plant/ProcessEquipment." + i.cls, i.id, value("TagName", i.name) + fields(i.fields) + components("Nozzles", nozzles.join("")));
  }
  function instrument(i: Item) {
    const transmitter = i.cls === "Transmitter";
    return object("Plant/Instrumentation.MeasuringSystem", i.id, value("MeasuringSystemNumber", i.name) + fields(i.fields) +
      components(transmitter ? "Transmitter" : "MeasuringElement", object("Plant/Instrumentation." + i.cls, i.id + "Sensor", value("SubTagName", i.name))));
  }
  function fitting(i: Item) {
    const tap = i.kind === "instrument";
    let properties = components("Nodes", i.ports.map(node).join("")) + (tap ? "" : fields(i.fields));
    if (i.kind === "connector") {
      if (i.connectorName) properties += value("PipeConnectorNumber", i.connectorName);
      properties += components("ConnectorReference", i.partners.map(other => object("Plant/Piping.PipeOffPageConnectorObjectReference",
        undefined, ref("ReferencedConnector", other))).join(""));
    } else if (i.cls !== "SafetyValveOrFitting") properties += value("PipingComponentName", i.name);
    return object("Plant/Piping." + (tap ? "PipeFitting" : i.cls), i.id + (tap ? "Tap" : ""), properties);
  }
  function segment(s: Segment) {
    let ends = "";
    if (s.from) ends += ref("SourceItem", s.from.owner) + ref("SourceNode", s.from.id);
    if (s.to) ends += ref("TargetItem", s.to.owner) + ref("TargetNode", s.to.id);
    const pipe = s.route.length ? components("Connections", object("Plant/Piping.Pipe", s.id + "Pipe", ends)) : "";
    return object("Plant/Piping.PipingNetworkSegment", s.id, value("SegmentNumber", s.name) +
      (s.fluid ? value("FluidCode", s.fluid) : "") + (s.size ? value("NominalDiameterRepresentation", s.size) : "") +
      fields(s.fields) + components("Items", s.items.map(fitting).join("")) + pipe + ends);
  }
  const sensors = plant.items.filter(i => i.kind === "instrument");
  const functions = sensors.map(i => object("Plant/Instrumentation.ProcessInstrumentationFunction", i.id + "Function",
    value("ProcessInstrumentationFunctionNumber", i.name) + components("ProcessSignalGeneratingFunctions",
      object("Plant/Instrumentation.ProcessSignalGeneratingFunction", undefined, ref("Systems", i.id) + ref("SensingLocation", i.id + "Tap")))));
  const content = components("TaggedPlantItems", plant.items.filter(i => i.kind === "equipment").map(equipment).join("")) +
    components("MeasuringSystems", sensors.map(instrument).join("")) + components("ProcessInstrumentationFunctions", functions.join("")) +
    components("PipingNetworkSystems", plant.systems.map((ss, i) => object("Plant/Piping.PipingNetworkSystem", "System" + (i + 1),
      components("Segments", ss.map(segment).join("")))).join(""));
  const model = object("Core/EngineeringModel", undefined, value("OriginatingSystemName", "FluidDraw") +
    data("OriginatingSystemVersion", xml("Undefined", {})) + data("OriginatingSystemVendorName", xml("Undefined", {})) +
    value("ExportDateTime", new Date().toISOString(), "DateTime") +
    components("ConceptualModel", object("Plant/PlantModel", "PlantModel", content + components("Notes", notes.join("")))) +
    components("Diagram", drawing(title, plant)));
  const imports = ["Core", "Plant"].map(prefix => xml("Import", {prefix, source: "https://data.dexpi.org/models/2.0.1/" + prefix + ".xml"}));
  return declaration + xml("Model", {name: "Drawing", uri: "urn:fluiddraw:" + Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8,"0")).join("")}, imports.join("") + model) + "\n";
}

