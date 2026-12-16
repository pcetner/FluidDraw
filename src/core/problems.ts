import { isLiquidPump } from "./part-types/pump";
import { optionalGaugePort } from "./part-types/last-chance-filter";
import { isUse } from "./child";
import { partAtPath } from "./child-path";
import { childProblems } from "./child-problems";
import { connectorPartners } from "./part-settings";
import type { Schematic } from "./file";
import { linesAt, looseEnds, portIsFree } from "./connect";
import { GRID, partBounds } from "./geometry";
import { canSeparate, connectedLines, duplicatePartNames, findFluid, partNames } from "./names";
import { coveredNames, nameSize, wantedNames, type CoveredName } from "./labels";
import { drawingLabels } from "./capacity-labels";
import { drawingTextWidth } from "./notes";
import { fold } from "./section";
import { stateMarks } from "./state-marks";
import { outlineBoxes } from "./outlines";
import { partType } from "./parts";
import { flowRateOf, positionOf } from "./states";
import { flowOf } from "./flow";
import { flowRates, hasFlowRates, rateText } from "./flow-rates";
import { falseConnections } from "./check";
import { closedBoundary, opposingCheck } from "./outlet";
import { label, lineInfo, partInfo } from "./references";
import { operatingPressure } from "./part-types/fields";
import { atmospherePsia, fields } from "./values";
import { convertPressure, readValue, unitsFor } from "./units";
import type { PressureUnit } from "./units";
import { builtInType, findLine, findPart } from "./model";

export interface Problem {
  kind: "loose-end" | "isolated-part" | "open-port" | "duplicate-name" | "mixed-fluids" | "overlap"
    | "child-content" | "false-connection" | "blocked-outlet" | "reversed-check" | "overpressure" | "unpaired-connector"
    | "flow-conflict" | "no-flow" | "covered-name";
  severity: "warning" | "error";
  items: {id: string; name: string}[];
  state?: string;
  message: string;
}

function pressure(text: string, atmosphere: number) {
  const p = readValue(text, "pressure", undefined, atmosphere);
  if (!p.ok) return;
  const unit = p.value.unit as PressureUnit;
  if (unitsFor("pressure").find((u) => u.id === unit)?.reference === "not stated") return;
  const n = convertPressure(p.value.value, unit, unit, atmosphere);
  if (n.ok) return {unit, value: n.value};
}

/** The part or the junction with this ID. An ID such as "A/v" is part "v" in the child drawing "A", and "A/@port/in" is a port of that child. */
function flowPlace(file: Schematic, id: string): {id: string; name: string} {
  const keys = id.split("/"), port = keys.findIndex(k => k.startsWith("@")), path = port < 0 ? id : keys.slice(0,port).join("/");
  const part = partAtPath(file,path);
  if (part) return {id:path,name:part.fullName};
  return {id,name:"junction "+keys.at(-1)!};
}

export function problems(file: Schematic): Problem[] {
  const result = file.doc.parts.some(isUse) ? childProblems(file,inspect) : inspect(file,true,true);
  for (const state of file.states) {
    if (!hasFlowRates(file,state.id)) continue;
    const flow = flowOf(file,state.id);
    for (const {id,incoming,outgoing,unit} of flowRates(file,state.id,flow).conflicts) {
      const item = flowPlace(file,id);
      result.push({kind:"flow-conflict",severity:"warning",state:state.id,items:[item],
        message:`In ${state.name}, the flow into ${item.name} is ${rateText(incoming,unit)} and the flow out is ${rateText(outgoing,unit)}.`});
    }
    for (const line of file.doc.lines) {
      if (flow.lines[line.id] !== "none" || !flowRateOf(file.states,state.id,line.id)) continue;
      result.push({kind:"no-flow",severity:"warning",state:state.id,items:[lineInfo(file,line)],
        message:`In ${state.name}, pipe ${line.id} has a flow rate but carries no flow.`});
    }
  }
  return result;
}

// The export uses a fixed size. Reuse the check across state and view changes.
const checked = new WeakMap<Schematic["doc"],{names: ReadonlyMap<string,string>; style: Schematic["style"]; states: Schematic["states"]; hits: CoveredName[]}>();
function nameProblems(file: Schematic) {
  const doc = fold(file.doc), names = partNames(file.doc,file), saved = checked.get(doc);
  if (saved?.names === names && saved.style === file.style && saved.states === file.states) return saved.hits;
  const size = nameSize(1), marks = stateMarks(doc,file.states);
  const wanted = wantedNames(doc,names,size,drawingTextWidth).filter(w => !isUse(w.part));
  const hits = wanted.length ? coveredNames(doc,drawingLabels(doc,wanted,file.style,size,undefined,undefined,undefined,marks),file.style,marks,outlineBoxes(doc,0)) : [];
  checked.set(doc,{names,style:file.style,states:file.states,hits});
  return hits;
}

function inspect(file: Schematic, geometry: boolean, flow: boolean): Problem[] {
  const {doc} = file;
  const result: Problem[] = [];
  const report = (kind: Problem["kind"], items: Problem["items"], message: string,
    severity: Problem["severity"] = "warning", state?: string) => result.push({kind, items, message, severity, ...(state && {state})});
  if (geometry) for (const end of looseEnds(doc)) {
    const point = findLine(doc,end.line)![end.which];
    if ("point" in point && (point.parentPort || point.use)) continue;
    const item = lineInfo(file, doc.lines.find((l) => l.id === end.line)!);
    report("loose-end", [item], `The ${end.which} end of ${label(item)} at (${end.at.join(", ")}) is loose, so connect it to a port or junction.`);
  }
  if (geometry) for (const j of doc.junctions) {
    const lines = linesAt(doc, {junction: j.id});
    if (lines.length !== 1) continue;
    const item = lineInfo(file, lines[0]!);
    report("loose-end", [item], `${label(item)} ends alone at junction ${j.id}, so connect another line there.`);
  }
  const touching = new Map((geometry ? falseConnections(doc) : []).map((flaw) => [flaw.at.join(", "), flaw]));
  for (const [at, flaw] of touching) {
    const line = flaw.line === undefined ? undefined : lineInfo(file, findLine(doc, flaw.line)!);
    report("false-connection", line ? [line] : [], line
      ? `A port or a line end touches ${label(line)} at (${at}) with no connection there, so connect the two or move one of them.`
      : `Two ports or line ends touch at (${at}) with no connection between them, so connect them or move one of them.`);
  }
  for (const [index, part] of doc.parts.entries()) {
    const info = partInfo(file, part), name = label(info);
    const builtin = builtInType(part.type,doc);
    if (geometry && !isUse(part)) {
      const ports = partType(part, doc).ports;
      const open = ports.filter((port) => portIsFree(doc, part.id, port.name));
      const paired = connectorPartners(doc,part).length > 0;
      if (builtin === "off-page-connector" && !paired && !part.parentPort)
        report("unpaired-connector", [info], part.connectorName ? `Connector "${part.connectorName}" has no partner with the same name.` : "Give this connector a name and a partner with the same name.");
      if (!paired && open.length === ports.length) report("isolated-part", [info], `${name} has no connections, so connect it or remove it.`);
      else if (ports.length === 2 || isLiquidPump(builtin) || builtin === "three-way-ball-valve" || builtin === "reverse-osmosis-unit" || builtin === "last-chance-filter") for (const port of open) {
        if (!optionalGaugePort(builtin, port.name)) report("open-port", [info], `Port ${port.displayName ?? port.name} on ${name} is open, so connect it if this path should continue.`);
      }
    }
    if (geometry) {
      const a = partBounds(part, doc);
      for (const other of doc.parts.slice(0, index)) {
        const b = partBounds(other, doc);
        if (builtin === "tank" && other.type === "tank" &&
          Math.min(Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0), Math.min(a.y1,b.y1)-Math.max(a.y0,b.y0)) <= GRID) continue;
        if (a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0) {
          const second = partInfo(file, other);
          report("overlap", [info, second], `${name} overlaps ${label(second)}, so move one of the parts.`);
        }
      }
    }
    if (!flow || !isLiquidPump(builtin)) continue;
    const check = opposingCheck(file, part);
    if (check) {
      const valve = partInfo(file, check);
      report("reversed-check", [info, valve], `The outlet of ${name} leads to the outlet of ${label(valve)}, so check which port should face the pump.`);
    }
    for (const state of file.states) {
      if (positionOf(file.states, state.id, part, doc)?.position !== "running") continue;
      const closed = closedBoundary(file, part, state.id).map((p) => partInfo(file, p));
      if (closed.length) {
        const separated = closed.map(item => findPart(doc,item.id)!).filter(p => canSeparate(p.type,doc));
        const joint = separated.some(p => builtInType(p.type,doc) === "qd-coupling") ? "coupling" : "hose";
        const closedLeg = closed.some(item => partType(findPart(doc,item.id)!,doc).positions?.some(p => p.paths));
        const message = builtin === "aodd-pump"
          ? `In "${state.name}", ${name} stalls safely with its outlet blocked at ${closed.map(label).join(", ")}.`
          : 'In "' + state.name + '", running pump ' + name + ' has no outlet past the '
          + (separated.length || closedLeg ? 'closed path' : 'closed valves') + ' (' + closed.map(label).join(", ") + '), so review the '
          + (separated.length ? 'pump and ' + joint + ' positions.' : 'pump and valve positions.');
        report("blocked-outlet", [info, ...closed], message, "warning", state.id);
      }
    }
  }
  if (geometry) for (const group of duplicatePartNames(doc, file)) {
    const items = group.parts.map((id) => partInfo(file, findPart(doc, id)!));
    report("duplicate-name", items, `Parts ${items.map((i) => i.id).join(", ")} share the name "${items[0]!.name}", so give each part a distinct name.`, "error");
  }

  // A coupling or a hose can join two fluids in one state while isolating them in another.
  const couplings = doc.parts.filter(part => canSeparate(part.type,doc));
  const configurations = new Set<string>(), reportedPaths = new Set<string>();
  if (flow) for (const state of file.states) {
    const positions = {...file.states[0]!.set,...state.set};
    const configuration = couplings.map(p => positions[p.id] === "disconnected" ? "0" : "1").join("");
    if (configurations.has(configuration)) continue;
    configurations.add(configuration);
    const seen = new Set<string>();
    for (const line of doc.lines) {
      if (seen.has(line.id)) continue;
      const path = connectedLines(doc,line.id,positions);
      path.forEach(l => seen.add(l.id));
      const fluids = new Set(path.flatMap(l => l.fluid ? [l.fluid] : []));
      if (fluids.size < 2) continue;
      const key = JSON.stringify(path.map(l => l.id).sort());
      if (reportedPaths.has(key)) continue;
      reportedPaths.add(key);
      const items = path.filter(l => l.fluid).map(l => lineInfo(file,l));
      const names = [...fluids].map(id => findFluid(file.fluids,id)?.name ?? id);
      const where = state === file.states[0] ? "" : ' in state "' + state.name + '"';
      report("mixed-fluids",items,"Lines " + items.map(i => i.id).join(", ") + " join " + names.join(" and ")
        + " in one path" + where + ", so separate the paths or correct their fluids.","error",where ? state.id : undefined);
    }
  }

  if (!geometry) return result;
  for (const {part,covers} of nameProblems(file)) {
    const info = partInfo(file,findPart(doc,part)!);
    const what = covers === "text" ? "other text" : covers === "mark" ? "the dot of a part that a state changes" : covers === "outline" ? "an outline" : "a "+covers;
    const move = covers === "part" || covers === "mark" ? "one of the parts" : covers === "port" ? "the part" : covers === "outline" ? "the part or the outline" : "the part or the "+covers;
    report("covered-name",[info],`The name of ${info.name} covers ${what}. Move ${move} to make room.`);
  }
  const atm = atmospherePsia(doc.atmosphericPressure);
  if (!atm.ok) return result;
  const hasPartPressure = doc.parts.some(p => p.setPressure?.length || p.dischargePressure?.length);
  for (const line of doc.lines) {
    if (!hasPartPressure && !line.pressure?.length) continue;
    const source = lineInfo(file, line);
    const pressures = (line.pressure ?? []).map(entry => ({entry, description:"pressure", item:source}));
    const owners = new Set<typeof line | typeof doc.parts[number]>([line]);
    for (const end of [line.from,line.to]) {
      if (!("part" in end)) continue;
      const part = findPart(doc,end.part)!;
      const type = builtInType(part.type,doc);
      if (type === "off-page-connector") continue;
      owners.add(part);
      const key = operatingPressure(type,end.port);
      if (key) for (const entry of part[key] ?? []) pressures.push({entry,description:fields[key].name.toLowerCase(),item:partInfo(file,part)});
    }
    for (const owner of owners) for (const rating of owner.pressureRating ?? []) {
      const limit = pressure(rating.value, atm.value);
      if (!limit) continue;
      for (const {entry,description,item} of pressures) {
        const p = pressure(entry.value, atm.value);
        if (!p) continue;
        const converted = convertPressure(p.value, p.unit, limit.unit, atm.value);
        if (!converted.ok || converted.value - limit.value <= Math.max(Math.abs(converted.value), Math.abs(limit.value)) * 1e-12) continue;
        const target = "type" in owner ? partInfo(file, owner) : source;
        report("overpressure", [...new Map([source,item,target].map(i => [i.id,i])).values()],
          `The ${description} of ${entry.value} on ${label(item)} exceeds the ${rating.value} rating of ${label(target)}, so verify the pressure and rating.`, "error");
      }
    }
  }
  return result;
}

export const problemText = (list: readonly Problem[]) => list.length
  ? list.map((p) => `${p.severity === "error" ? "Error" : "Warning"}: ${p.message}`).join("\n") : "No problems found.";
