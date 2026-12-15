import type { Document, Line, Vec } from "./model";
import { distance } from "./geometry";
import { lineRoute } from "./route";

// Two pipes that cross without a connection: one of them has a small bridge over the other.
const RADIUS = 6, SMALLEST = 3, STEPS = 12;

interface Segment { line: Line; from: Vec; to: Vec; bridges: number[] }
/** A straight piece of a pipe between its bends and bridges. `segment` tells which pieces are on one straight run. */
export interface Straight { readonly segment: number; readonly from: Vec; readonly to: Vec }
export interface DrawnLine { readonly points: readonly Vec[]; readonly straights: readonly Straight[] }

function draw(segments: readonly Segment[]): DrawnLine {
  const points: Vec[] = [segments[0]!.from], straights: Straight[] = [];
  segments.forEach(({from,to,bridges},segment) => {
    const length = distance(from,to), u: Vec = [(to[0]-from[0])/length,(to[1]-from[1])/length];
    // The bridge goes up from a horizontal pipe and to the right of a vertical pipe.
    const side: Vec = u[1] === 0 ? [0,-1] : [1,0], at = (along: number, out = 0): Vec =>
      [from[0]+u[0]*along+side[0]*out,from[1]+u[1]*along+side[1]*out];
    const places = [...bridges].sort((a,b) => a-b);
    let start = from;
    places.forEach((place,i) => {
      const gap = Math.min(place,length-place,...[places[i-1],places[i+1]].filter(v => v !== undefined).map(v => Math.abs(v-place)/2));
      const r = Math.min(RADIUS,gap-0.5);
      if (r < SMALLEST) return;
      straights.push({segment,from:start,to:at(place-r)});
      for (let k=0;k<=STEPS;k++) {
        const angle = Math.PI*k/STEPS;
        points.push(at(place-r*Math.cos(angle),r*Math.sin(angle)));
      }
      start = at(place+r);
    });
    straights.push({segment,from:start,to});
    points.push(to);
  });
  return {points,straights};
}

function drawAll(doc: Document): Map<Line,DrawnLine> {
  const lines = doc.lines.map(line => {
    const route = lineRoute(doc,line);
    return {line,segments:route.slice(1).map((to,i): Segment => ({line,from:route[i]!,to,bridges:[]})).filter(s => distance(s.from,s.to) > 0)};
  });
  const all = lines.flatMap(l => l.segments);
  const across = all.filter(s => s.from[1] === s.to[1]), down = all.filter(s => s.from[0] === s.to[0]);
  const room = (s: Segment, at: Vec) => Math.min(distance(s.from,at),distance(s.to,at));
  for (const h of across) {
    const x0 = Math.min(h.from[0],h.to[0]), x1 = Math.max(h.from[0],h.to[0]), y = h.from[1];
    for (const v of down) {
      const x = v.from[0];
      if (v.line === h.line || x <= x0 || x >= x1 || y <= Math.min(v.from[1],v.to[1]) || y >= Math.max(v.from[1],v.to[1])) continue;
      const at: Vec = [x,y], chosen = room(h,at) > RADIUS || room(h,at) >= room(v,at) ? h : v;
      chosen.bridges.push(distance(chosen.from,at));
    }
  }
  return new Map(lines.filter(l => l.segments.length).map(l => [l.line,draw(l.segments)]));
}

const drawings = new WeakMap<Document,Map<Line,DrawnLine>>();
/** The pipe as it is drawn, with its bridges. Use lineRoute() for the true route. */
export function drawnLine(doc: Document, line: Line): DrawnLine {
  let drawn = drawings.get(doc);
  if (!drawn) drawings.set(doc,drawn=drawAll(doc));
  return drawn.get(line) ?? {points:lineRoute(doc,line),straights:[]};
}
