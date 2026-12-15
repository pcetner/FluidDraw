// The marker at the outside end of a pipe in a focused sub-schematic.
import type { Document, End, Line, Rect, Vec } from "./model";
import type { Boundary, SectionLayout } from "./section";
import { portName } from "./section";
import { linesAt } from "./connect";
import { drawingTextWidth } from "./notes";
import type { PortWay } from "./section-ports";

export interface Exit extends Boundary {
  readonly part?: string;
  readonly name: string;
  readonly width: number;
  readonly at: Vec;
  readonly box: Rect;
}

export const EXIT_FONT = 12;
const GAP = 40;

export function exitLabel(exit: Exit, way?: PortWay) {
  return (way === "out" ? "To " : way === "in" ? "From " : "") + exit.name;
}

// Stop at parts. A branch to two ports of the same part still has one destination.
function farPart(doc: Document, start: End, boundary: ReadonlySet<Line>) {
  if ("part" in start) return start.part;
  const pending: End[] = [start], seen = new Set<string>(), found = new Set<string>();
  while (pending.length) {
    const end = pending.pop()!;
    if ("part" in end) found.add(end.part);
    if (found.size > 1) return undefined;
    if (!("junction" in end) || seen.has(end.junction)) continue;
    seen.add(end.junction);
    for (const line of linesAt(doc,end)) {
      if (boundary.has(line)) continue;
      pending.push(line.from,line.to);
    }
  }
  return found.values().next().value;
}

export function sectionExits(doc: Document, info: SectionLayout, names: ReadonlyMap<string,string>) {
  const exits = new Map<string,Exit>(), r = info.footprint;
  const boundary = new Set(info.boundary.map(b => b.line));
  for (const side of ["left","right","top","bottom"] as const) {
    const horizontal = side === "left" || side === "right";
    const start = horizontal ? r.y0 : r.x0, end = horizontal ? r.y1 : r.x1;
    const row = info.boundary.filter(b => b.side === side).sort((a,b) => a.order-b.order || a.line.id.localeCompare(b.line.id));
    let edge = -Infinity;
    const places = row.map(b => {
      const far = b.which === "from" ? b.line.to : b.line.from;
      const part = farPart(doc,far,boundary);
      const fallback = "point" in far ? far.parentPort?.name ?? (far.use === "supply" ? "Supply" : far.use === "drain" ? "Drain" : "Open end") : "Junction";
      const name = portName(info.section,b.line.id) || (part ? names.get(part) || part : fallback);
      const width = Math.ceil(drawingTextWidth("From "+name,EXIT_FONT)*1.1);
      const half = horizontal ? 12 : width/2+8;
      const wanted = Math.max(start,Math.min(b.order,end));
      const position = Math.max(wanted,edge+half);
      edge = position+half;
      return {b,part,name,width,half,wanted,position};
    });
    // Balance the two passes. Crossings with space on both sides stay put.
    edge = Infinity;
    for (let i=places.length-1;i>=0;i--) {
      const p = places[i]!, back = Math.min(p.wanted,edge-p.half);
      p.position = (p.position+back)/2;
      edge = back-p.half;
    }
    for (const {b,part,name,width,position} of places) {
      const along = Math.round(position*1e6)/1e6;
      const x = horizontal ? (side === "left" ? r.x0-GAP : r.x1+GAP) : along;
      const y = horizontal ? along : (side === "top" ? r.y0-GAP : r.y1+GAP);
      const box = {x0:x-9,x1:x+9,y0:y-9,y1:y+9};
      if (horizontal) {
        if (side === "left") box.x0 -= width+6;
        else box.x1 += width+6;
      } else {
        box.x0 = x-width/2-3;
        box.x1 = x+width/2+3;
        if (side === "top") box.y0 -= 20;
        else box.y1 += 20;
      }
      exits.set(b.line.id,{...b,part,name,width,at:[x,y],box});
    }
  }
  return exits;
}

/** Arrow and caption in page units. An open arrow marks an unknown direction. */
export function exitMark(exit: Exit, way?: PortWay) {
  const [x,y] = exit.at;
  const dx = exit.side === "left" ? -1 : exit.side === "right" ? 1 : 0;
  const dy = exit.side === "top" ? -1 : exit.side === "bottom" ? 1 : 0;
  const point = (along: number, across: number): Vec => {
    const n = way === "in" ? -along : along;
    return [x+dx*n+dy*across,y+dy*n+dx*across];
  };
  return {
    arrow:[point(-5,-5),point(6,0),point(-5,5),point(-2,0)],
    x:x+dx*13, y:y+dy*18, anchor:dx < 0 ? "end" : dx > 0 ? "start" : "middle",
    text:exitLabel(exit,way),
  };
}
