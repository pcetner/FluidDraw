import { childState } from "./child";
import { hasChildren, isUse } from "./child-geometry";
import { expanded } from "./child-path";
import { linesAt, sameEnd } from "./connect";
import { drawingPrefix } from "./export/drawing";
import { connectorKey } from "./export/network";
import type { Schematic } from "./file";
import type { FlowResult } from "./flow";
import { builtInType, childLink, type End } from "./model";
import { partType } from "./parts";
import { flowsIn } from "./states";
import { displayValue, litresPerSecond, readFlowRate, writeValue, type DisplayChoice, type FlowUnit } from "./units";

interface Conflict { id: string; incoming: number; outgoing: number; unit: FlowUnit }
export interface FlowRates {
  /** All known rates in liters per second. Only entered rates have labels. */
  rates: Record<string,number>;
  units: Record<string,FlowUnit>;
  entered: Record<string,string>;
  conflicts: Conflict[];
}

export function rateText(rate: number, unit: FlowUnit, choice: DisplayChoice = "as typed") {
  const value = {value:String(Number((rate/litresPerSecond[unit]).toPrecision(6))),unit,marks:[]};
  const shown = displayValue("flow",value,choice);
  return shown.ok ? shown.value.text : writeValue(value);
}

/** True if the state, or a child drawing in its own state, has an entered rate. */
export function hasFlowRates(file: Schematic, stateId: string): boolean {
  return !!flowsIn(file.states,stateId) || file.doc.parts.some(p => isUse(p) && hasFlowRates(p[childLink].copy,childState(p,stateId)));
}

/** Balance each open path separately. Pipes of a child drawing have IDs such as "A/in". A newly known rate can complete a path at either end. */
export function flowRates(file: Schematic, stateId: string, flow: FlowResult): FlowRates {
  const rates: Record<string,number> = Object.create(null), units: Record<string,FlowUnit> = Object.create(null);
  const entered: Record<string,string> = Object.create(null), conflicts: Conflict[] = [];
  const result = {rates,units,entered,conflicts};
  const flowing = (id: string) => flow.lines[id] === "forward" || flow.lines[id] === "backward";
  const enter = (prefix: string, {states}: Schematic, state: string) => {
    for (const [line,text] of Object.entries(flowsIn(states,state) ?? {})) {
      const id = prefix+line;
      if (!flowing(id)) continue;
      const {rate,unit} = readFlowRate(text);
      rates[id] = rate;
      units[id] = unit;
      if (!prefix) entered[id] = text;
    }
  };
  enter("",file,stateId);
  const settings = {...file.states[0]!.set,...file.states.find(s => s.id === stateId)?.set};
  const {doc,positions} = hasChildren(file.doc) ? expanded(file.doc,stateId,settings,undefined,
    {keepConnectors:true,topologyOnly:true,onChild:enter}) : {doc:file.doc,positions:settings};
  if (!Object.keys(rates).length) return result;

  interface Pipe { id: string; incoming: boolean }
  interface Path { id: string; pipes: Pipe[] }
  const queue = new Set<Path>(), at = new Map<string,Path[]>();
  function add(id: string, ends: End[], vents = false) {
    const pipes: Pipe[] = [];
    for (const end of ends) {
      const lines = linesAt(doc,end);
      if (vents && !lines.length) return;
      for (const line of lines) if (flowing(line.id)) {
        const destination = flow.lines[line.id] === "forward" ? line.to : line.from;
        pipes.push({id:line.id,incoming:sameEnd(end,destination)});
      }
    }
    if (pipes.length < 2) return;
    const path = {id,pipes};
    queue.add(path);
    for (const pipe of pipes) {
      const list = at.get(pipe.id);
      if (list) list.push(path);
      else at.set(pipe.id,[path]);
    }
  }
  for (const j of doc.junctions) add(j.id,[{junction:j.id}]);
  const connectors = new Map<string,string[]>(), vented = new Set<string>(), joined = new Set<string>();
  for (const part of doc.parts) {
    const type = partType(part,doc), builtin = builtInType(part.type,doc);
    if (type.endsPath || builtin === "tank" || builtin === "muffler") continue;
    if (builtin === "off-page-connector") {
      // A connector can be a port of a child drawing. The pipe of the parent then starts at the same place.
      const outside = part.parentPort && linesAt(doc,{part:part.id,port:"port"}).some(l => drawingPrefix(l.id) !== drawingPrefix(part.id));
      const name = part.connectorName ? connectorKey(part) : part.id;
      if (outside) joined.add(name);
      else if (part.parentPort) vented.add(name);
      const ids = connectors.get(name);
      if (ids) ids.push(part.id);
      else connectors.set(name,[part.id]);
      continue;
    }
    const current = type.positions?.find(p => p.id === positions[part.id]) ?? type.positions?.[0];
    if (current?.role === "stop") continue;
    for (const group of current?.paths ?? type.paths ?? [type.ports.map(p => p.name)]) {
      if (group.length > 1) add(part.id,group.map(port => ({part:part.id,port})),type.group === "valves" || builtin === "qd-coupling");
    }
  }
  for (const [name,ids] of connectors) if ((ids.length > 1 || joined.has(name)) && !vented.has(name))
    add(ids[0]!,ids.map(part => ({part,port:"port"})));

  // Deleting the current path lets the other end of a pipe queue it again later.
  for (const path of queue) {
    queue.delete(path);
    let incoming = 0, outgoing = 0;
    let unit: FlowUnit | undefined;
    const missing: Pipe[] = [];
    for (const pipe of path.pipes) {
      const rate = rates[pipe.id];
      unit ??= units[pipe.id];
      if (rate === undefined) missing.push(pipe);
      else if (pipe.incoming) incoming += rate;
      else outgoing += rate;
    }
    if (!unit || missing.length > 1) continue;
    const largest = Math.max(incoming,outgoing);
    const pipe = missing[0];
    if (!pipe) {
      if (Math.abs(incoming-outgoing) > (.02+Number.EPSILON)*largest)
        conflicts.push({id:path.id,incoming,outgoing,unit});
      continue;
    }
    const rate = pipe.incoming ? outgoing-incoming : incoming-outgoing;
    if (rate <= Number.EPSILON*largest || !Number.isFinite(rate)) continue;
    rates[pipe.id] = rate;
    units[pipe.id] = unit;
    for (const other of at.get(pipe.id)!) if (other !== path) queue.add(other);
  }
  return result;
}
