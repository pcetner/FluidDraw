import type { Document, End, Line, Vec } from "./model";
import { GRID, STUB, endPosition, nearestOnRoute, partPorts, same, snapToGrid } from "./geometry";
import { connectionCost, lineRoute } from "./route";

// Inclusive grid coordinates along one straight segment.
interface Span {axis: 0 | 1; fixed: number; lo: number; hi: number}
const pointAt = (s: Span, n: number): Vec => s.axis === 0 ? [n, s.fixed] : [s.fixed, n];
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const nearest = (s: Span, p: Vec) => pointAt(s, clamp(p[s.axis], s.lo, s.hi));
const length = (a: Vec, b: Vec) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);

function teeSpans(doc: Document, line: Line, includeCorners = true): Span[] {
  const route = lineRoute(doc, line);
  const spans: Span[] = [];
  for (let i = 1; i < route.length; i++) {
    const a = route[i-1]!, b = route[i]!;
    const axis = a[1] === b[1] ? 0 : 1, fixed = a[1-axis]!;
    if (fixed % GRID !== 0 || fixed !== b[1-axis] || same(a, b)) continue;
    // A branch may continue straight out of a corner. A side placement
    // needs a straight-through segment. Preserve the stub at either port.
    const gridLimit = (index: number, sign: number) => {
      const value = sign * route[index]![axis];
      const end = index === 0 ? line.from : index === route.length-1 ? line.to : undefined;
      if (end && "part" in end) return sign * Math.ceil((value + STUB)/GRID) * GRID;
      const grid = !end && includeCorners ? Math.ceil(value/GRID) : Math.floor(value/GRID) + 1;
      return sign * grid * GRID;
    };
    const increasing = a[axis] < b[axis];
    const lo = gridLimit(increasing ? i-1 : i, 1), hi = gridLimit(increasing ? i : i-1, -1);
    if (lo <= hi) spans.push({axis, fixed, lo, hi});
  }
  return spans;
}

/** A side branch must start on a grid point in a segment perpendicular to the chosen side. */
export function sideTee(doc: Document, line: Line, dir: Vec, at?: Vec): Vec {
  const spans = teeSpans(doc, line, false).filter((s) => dir[s.axis] === 0);
  if (at) {
    if (at.every((n) => n % GRID === 0) && spans.some((s) => same(at, nearest(s, at)))) return at;
  } else if (spans.length) {
    const s = spans.reduce((best, s) => s.hi-s.lo > best.hi-best.lo ? s : best);
    return pointAt(s, snapToGrid((s.lo+s.hi)/2));
  }
  throw new Error(`Choose a grid point inside a straight segment of ${line.id}, at least ${STUB} units from its ports, and a side across that segment.`);
}

export type BranchEnd = {end: End} | {line: Line; at?: Vec};

function fixedPoint(p: Vec): Span { return {axis: 0, fixed: p[1], lo: p[0], hi: p[0]}; }
function choices(doc: Document, end: BranchEnd): Span[] {
  if ("end" in end) return [fixedPoint(endPosition(doc, end.end)!)];
  if (end.at) {
    const hit = nearestOnRoute(lineRoute(doc, end.line), end.at);
    if (hit) return [fixedPoint(hit.point)];
  }
  return teeSpans(doc, end.line);
}

/** Visit grid points outwards from the closest point. Once the caller's lower
 * bound exceeds its best cost, the rest of that half-segment can be skipped. */
function visit(span: Span, near: Vec, tryPoint: (p: Vec) => boolean) {
  const mid = clamp(snapToGrid(near[span.axis]), span.lo, span.hi);
  if (!tryPoint(pointAt(span, mid))) return;
  for (let n = mid-GRID; n >= span.lo; n -= GRID) {
    if (!tryPoint(pointAt(span, n))) break;
  }
  for (let n = mid+GRID; n <= span.hi; n += GRID) {
    if (!tryPoint(pointAt(span, n))) break;
  }
}

/** Score each possible tee (or tee pair) using the same route costs as the editor. */
export function branchPoints(doc: Document, from: BranchEnd, to: BranchEnd): [Vec, Vec] {
  const heads = choices(doc, from), tails = choices(doc, to);
  const teeLines = [from, to].flatMap((end) => "line" in end ? [end.line.id] : []);
  const ports = doc.parts.flatMap((part) => partPorts(part, doc));
  const clearsPorts = (p: Vec) => ports.every((port) => Math.hypot(port.at[0]-p[0], port.at[1]-p[1]) >= STUB);
  let best = Infinity, pair: [Vec, Vec] | undefined;
  for (const head of heads) for (const tail of tails) {
    const near = nearest(tail, pointAt(head, (head.lo+head.hi)/2));
    visit(head, near, (a) => {
      if (length(a, nearest(tail, a)) >= best) return false;
      if ("line" in from && !from.at && !clearsPorts(a)) return true;
      visit(tail, a, (b) => {
        if (length(a, b) >= best) return false;
        if ("line" in to && !to.at && !clearsPorts(b)) return true;
        const cost = connectionCost(doc, "end" in from ? from.end : {point: a}, "end" in to ? to.end : {point: b}, teeLines);
        if (cost < best) { best = cost; pair = [a, b]; }
        return true;
      });
      return true;
    });
  }
  if (!pair) throw new Error(`No grid point fits the tee. Lengthen a straight segment to leave ${STUB} units clear of the ports, or specify at.`);
  return pair;
}
