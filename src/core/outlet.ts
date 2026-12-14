import type { Schematic } from "./file";
import type { End, Line, Part } from "./model";
import { findPart } from "./model";
import { linesAt, sameEnd } from "./connect";
import { sharedPorts } from "./names";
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
export function opposingCheck(file: Schematic, pump: Part): Part | undefined {
  let route = leaving(file, {part: pump.id, port: "out"});
  const seen = new Set<Line>();
  while (route.length === 1) {
    const {line, end} = route[0]!;
    if (seen.has(line)) return;
    seen.add(line);
    if ("point" in end) return;
    route = leaving(file, end, line);
    if ("junction" in end) continue;
    if (route.length) return;
    const part = findPart(file.doc, end.part)!;
    if (part.type === "check-valve") return end.port === "out" ? part : undefined;
    if (!["filter", "flow-meter", "ball-valve", "solenoid-valve"].includes(part.type)) return;
    for (const port of sharedPorts(partType(part.type), end.port)) {
      if (port !== end.port) route.push(...leaving(file, {part: part.id, port}));
    }
  }
}

// Return the closed boundary only when every outlet branch can be accounted
// for. A gauge tap consumes no flow. A cycle or an unfinished path is uncertain.
export function closedBoundary(file: Schematic, pump: Part, state: string): Part[] {
  const queue = leaving(file, {part: pump.id, port: "out"});
  const seen = new Set<Line>(), closed = new Set<Part>();
  for (let i = 0; i < queue.length; i++) {
    const {line, end} = queue[i]!;
    if (seen.has(line) || "point" in end) return [];
    seen.add(line);
    const onward = leaving(file, end, line);
    if ("part" in end) {
      const part = findPart(file.doc, end.part)!;
      const type = partType(part.type);
      if (part.type === "tank" || part.type === "pump") return [];
      if (type.group === "valves" && positionOf(file.states, state, part)?.position === "closed") {
        closed.add(part);
      } else if (type.ports.length > 1) {
        if (part.type === "check-valve" && end.port !== "in") return [];
        for (const port of sharedPorts(type, end.port)) {
          if (port === end.port) continue;
          const exits = leaving(file, {part: part.id, port});
          if (!exits.length) return [];
          onward.push(...exits);
        }
      }
    } else if (!onward.length) return [];
    queue.push(...onward);
  }
  return [...closed];
}
