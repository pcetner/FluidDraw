import { isLiquidPump } from "./part-types/pump";
import { optionalGaugePort } from "./part-types/last-chance-filter";
import { expanded } from "./child-path";
import { hasChildren } from "./child-geometry";
import { connectorPartners } from "./part-settings";
import type { Schematic } from "./file";
import type { End, Line, Part } from "./model";
import { builtInType, findPart } from "./model";
import { linesAt, sameEnd } from "./connect";
import { openPorts, sharedPorts } from "./names";
import { partType } from "./parts";
import { positionOf } from "./states";

interface Step { line: Line; end: End }
function leaving(file: Schematic, end: End, except?: Line): Step[] {
  return linesAt(file.doc, end).filter((line) => line !== except).map((line) => ({
    line, end: sameEnd(end, line.from) ? line.to : line.from,
  }));
}

// Follow a single route through pipe and passive two-port parts. A branch,
// another source, or a second directional device makes the direction uncertain.
// A selector valve gives one route for each of its positions.
export function opposingCheck(file: Schematic, pump: Part): Part | undefined {
  return checkOnRoute(file, leaving(file, {part: pump.id, port: "out"}), new Set());
}

function checkOnRoute(file: Schematic, route: Step[], seen: Set<Line>): Part | undefined {
  while (route.length === 1) {
    const {line, end} = route[0]!;
    if (seen.has(line)) return;
    seen.add(line);
    if ("point" in end) return;
    route = leaving(file, end, line);
    if ("junction" in end) continue;
    if (route.length) return;
    const part = findPart(file.doc, end.part)!;
    const builtin = builtInType(part.type,file.doc);
    if (builtin === "off-page-connector") {
      route = connectorPartners(file.doc,part).flatMap(p => leaving(file,{part:p.id,port:"port"}));
      continue;
    }
    if (builtin === "check-valve") return end.port === "out" ? part : undefined;
    const type = partType(part, file.doc);
    if (type.endsPath) return;
    if (type.positions?.some(p => p.paths)) {
      for (const {id} of type.positions) {
        const exits = openPorts(type, id, end.port, file.doc).filter(port => port !== end.port);
        const check = checkOnRoute(file, exits.flatMap(port => leaving(file, {part: part.id, port})), new Set(seen));
        if (check) return check;
      }
      return;
    }
    if (builtin && !["orifice", "filter", "last-chance-filter", "water-softener", "flow-meter", "ball-valve", "automated-ball-valve", "solenoid-valve", "flexible-hose", "reducer", "flow-sensor", "hose-reel", "qd-coupling"].includes(builtin)) return;
    for (const port of sharedPorts(type, end.port)) {
      if (port !== end.port) route.push(...leaving(file, {part: part.id, port}));
    }
  }
}

// Return the closed boundary only when every outlet branch can be accounted
// for. A gauge tap consumes no flow. A cycle or an unfinished path is uncertain.
export function closedBoundary(file: Schematic, pump: Part, state: string): Part[] {
  if (hasChildren(file.doc)) {
    const graph = expanded(file.doc,state,{...file.states[0]!.set,...file.states.find(s=>s.id===state)?.set},file);
    return closedBoundary({...file,doc:graph.doc,states:[{id:state,name:state,set:graph.positions}]},pump,state);
  }
  const queue = leaving(file, {part: pump.id, port: "out"});
  const seen = new Set<Line>(), closed = new Set<Part>();
  for (let i = 0; i < queue.length; i++) {
    const {line, end} = queue[i]!;
    if (seen.has(line) || "point" in end) return [];
    seen.add(line);
    const onward = leaving(file, end, line);
    if ("part" in end) {
      const part = findPart(file.doc, end.part)!;
      const type = partType(part, file.doc);
      const builtin = builtInType(part.type,file.doc);
      if (type.endsPath || isLiquidPump(builtin)) return [];
      const id = positionOf(file.states, state, part, file.doc)?.position;
      const ports = openPorts(type, id, end.port, file.doc);
      if (builtin === "off-page-connector") {
        const exits = connectorPartners(file.doc,part).flatMap(p => leaving(file,{part:p.id,port:"port"}));
        if (!exits.length) return [];
        onward.push(...exits);
      } else if (!ports.length) {
        closed.add(part);
      } else if (type.ports.length > 1) {
        if ((builtin === "check-valve" || builtin === "pressure-reducing-valve") && end.port !== "in") return [];
        for (const port of ports) {
          if (port === end.port) continue;
          const exits = leaving(file, {part: part.id, port});
          if (!exits.length && !optionalGaugePort(builtin, port)) return [];
          onward.push(...exits);
        }
      }
    } else if (!onward.length) return [];
    queue.push(...onward);
  }
  return [...closed];
}
