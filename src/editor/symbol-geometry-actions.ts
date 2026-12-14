import type { OwnType, Port, Rect, Shape, Step, Vec } from "../core/model";
import { add, distance, inRect, nearestOnSegment, rectOf, scale, sub } from "../core/geometry";
import { arcCentre, fillOf, outline } from "../core/shapes";
import type { View } from "./view";

export function fitSymbol(t: OwnType, width: number, height: number): View | null {
  if (width <= 48 || height <= 48) return null;
  const b = t.bounds;
  const points: Vec[] = [[b.x0,b.y0],[b.x1,b.y1],...t.ports.map(p=>p.at),...t.shapes.flatMap(outline)];
  const ext = rectOf(points.filter(p=>p.every(Number.isFinite)));
  const scale = Math.min(8,(width-48)/Math.max(1,ext.x1-ext.x0),(height-48)/Math.max(1,ext.y1-ext.y0));
  return {scale,x:width/2-(ext.x0+ext.x1)*scale/2,y:height/2-(ext.y0+ext.y1)*scale/2};
}

export type Side = "Left" | "Right" | "Top" | "Bottom";
export const sides: readonly Side[] = ["Left", "Right", "Top", "Bottom"];
export const sideOf = (p: Port): Side => p.direction[0] < 0 ? "Left" : p.direction[0] > 0 ? "Right" : p.direction[1] < 0 ? "Top" : "Bottom";
export const snap = (p: Vec, alt: boolean): Vec => alt ? p : [Math.round(p[0]), Math.round(p[1])];

/** Place the measured label in a clear strip outside the symbol, nearest its port. */
export function portLabelBox(port: Port, size: Vec, view: Rect, body: Rect, used: Rect[], gap: number): Rect | undefined {
  const [w,h] = size, [x,y] = port.at;
  const xmin = view.x0 + gap, xmax = view.x1 - gap - w, ymin = view.y0 + gap, ymax = view.y1 - gap - h;
  if (xmin > xmax || ymin > ymax || !inRect(port.at, view)) return;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi,v));
  let best: Rect | undefined, score = Infinity;
  const consider = (left: number, top: number) => {
    if (left < xmin || left > xmax || top < ymin || top > ymax) return;
    const box = {x0:left,y0:top,x1:left+w,y1:top+h};
    if (used.some(r => box.x0 < r.x1+gap && box.x1 > r.x0-gap && box.y0 < r.y1+gap && box.y1 > r.y0-gap)) return;
    const d = Math.hypot(left+w/2-x,top+h/2-y);
    if (d < score) { best = box; score = d; }
  };
  // Try the outward side first. If a long name will not fit there, try either adjacent side.
  const sides = [sideOf(port), "Top", "Bottom", "Left", "Right"] as const;
  for (const side of new Set(sides)) {
    if (side === "Left" || side === "Right") {
      const left = side === "Left" ? Math.min(xmax,body.x0-gap-w) : Math.max(xmin,body.x1+gap);
      for (const top of [clamp(y-h/2,ymin,ymax),...used.flatMap(r=>[r.y0-gap-h,r.y1+gap])]) consider(left,top);
    } else {
      const top = side === "Top" ? Math.min(ymax,body.y0-gap-h) : Math.max(ymin,body.y1+gap);
      for (const left of [clamp(x-w/2,xmin,xmax),...used.flatMap(r=>[r.x0-gap-w,r.x1+gap])]) consider(left,top);
    }
    if (side === sideOf(port) && best) break;
  }
  return best;
}

/** Some built-in bodies, such as a round gauge, have only one edge on the port grid. */
export function portSides(b: Rect): Side[] {
  if (b.x1 <= b.x0 || b.y1 <= b.y0) return [];
  const across = Math.ceil(b.x0/10) <= Math.floor(b.x1/10);
  const down = Math.ceil(b.y0/10) <= Math.floor(b.y1/10);
  return sides.filter(side => {
    if (side === "Left" || side === "Right") return down && (side === "Left" ? b.x0 : b.x1) % 10 === 0;
    return across && (side === "Top" ? b.y0 : b.y1) % 10 === 0;
  });
}

/** A copy prefers the next free grid point on its original side. */
export function portCopyPlace(b: Rect, port: Port, used: readonly Port[]) {
  const original = sideOf(port);
  const available = portSides(b).sort((a,b) => Number(b === original)-Number(a === original));
  const occupied = new Set(used.map(p=>p.at.join(",")));
  for (const side of available) {
    const place = border(b,port.at,side);
    const along: Vec = place.direction[0] ? [0,10] : [10,0];
    for (let step = 0; step <= used.length; step++) {
      for (const offset of step ? [step,-step] : [0]) {
        const at = add(place.at,scale(along,offset));
        if (inRect(at,b) && !occupied.has(at.join(","))) return {...place,at};
      }
    }
  }
  return border(b,port.at);
}

export function border(bounds: Rect, p: Vec, side?: Side): Pick<Port, "at" | "direction"> {
  const { x0, x1, y0, y1 } = bounds;
  const onGrid = (v: number, lo: number, hi: number) => Math.max(Math.ceil(lo / 10), Math.min(Math.floor(hi / 10), Math.round(v / 10))) * 10;
  const x = onGrid(p[0], x0, x1), y = onGrid(p[1], y0, y1);
  const options: Record<Side, Pick<Port, "at" | "direction">> = {
    Left: { at: [x0, y], direction: [-1, 0] }, Right: { at: [x1, y], direction: [1, 0] },
    Top: { at: [x, y0], direction: [0, -1] }, Bottom: { at: [x, y1], direction: [0, 1] },
  };
  if (side && portSides(bounds).includes(side)) return options[side];
  const valid = Object.values(options).filter(q => inRect(q.at, bounds) && q.at.every(n => n % 10 === 0));
  return (valid.length ? valid : Object.values(options)).reduce((a, b) => distance(a.at, p) <= distance(b.at, p) ? a : b);
}

export const endpoint = (s: Step): Vec => "to" in s ? s.to : s;
const mid = (a: Vec, b: Vec): Vec => scale(add(a, b), 0.5);

function arcAngles(a: Vec, step: Extract<Step, {to: Vec}>) {
  const c = arcCentre(a, step.to, step.radius, step.clockwise);
  const start = Math.atan2(a[1] - c[1], a[0] - c[0]);
  let sweep = Math.atan2(step.to[1] - c[1], step.to[0] - c[0]) - start;
  if (step.clockwise && sweep < 0) sweep += Math.PI * 2;
  if (!step.clockwise && sweep > 0) sweep -= Math.PI * 2;
  return { c,start,sweep };
}
export function arcPoint(a: Vec, step: Extract<Step, {to: Vec}>, t: number): Vec {
  const { c,start,sweep } = arcAngles(a,step);
  return add(c, [step.radius * Math.cos(start + t * sweep), step.radius * Math.sin(start + t * sweep)]);
}

/** Split at the through point, including when the requested arc exceeds a half turn. */
export function throughArc(a: Vec, b: Vec, via: Vec): Shape | null {
  const [x, y] = sub(via, a), [u, v] = sub(b, a);
  const cross = x * v - y * u;
  if (Math.abs(cross) < 1e-8) return null;
  const d = x*x + y*y, e = u*u + v*v;
  const centre = add(a, [(d*v - e*y)/(2*cross), (x*e - u*d)/(2*cross)]);
  const radius = distance(a, centre), clockwise = cross > 0;
  const steps: Step[] = [];
  function piece(from: Vec, to: Vec) {
    const start = Math.atan2(from[1]-centre[1], from[0]-centre[0]);
    const end = Math.atan2(to[1]-centre[1], to[0]-centre[0]);
    const turn = 2 * Math.PI;
    const sweep = ((clockwise ? end-start : start-end) + turn) % turn;
    if (sweep > Math.PI + 1e-9) {
      const angle = start + (clockwise ? 1 : -1) * sweep / 2;
      steps.push({ to: add(centre, [radius*Math.cos(angle), radius*Math.sin(angle)]), radius, clockwise });
    }
    steps.push({ to, radius, clockwise });
  }
  piece(a, via);
  piece(via, b);
  return { kind: "path", start: a, steps, fill: "none" };
}

export function vertices(s: Shape): readonly Vec[] {
  switch (s.kind) {
    case "polyline": case "polygon": return s.points;
    case "path": return [s.start, ...s.steps.map(endpoint)];
    case "text": return [s.at];
    case "circle": return [s.centre, add(s.centre, [s.radius, 0])];
  }
}

export function middles(s: Shape): Vec[] {
  if (s.kind === "circle" || s.kind === "text") return [];
  const pts = vertices(s);
  const closed = s.kind === "polygon" || (s.kind === "path" && s.closed);
  return pts.slice(0, closed ? pts.length : -1).map((a, i) => {
    const step = s.kind === "path" && s.steps[i];
    return step && "to" in step ? arcPoint(a, step, 0.5) : mid(a, pts[(i+1) % pts.length]!);
  });
}

export function transformShape(s: Shape, map: (p: Vec) => Vec, factor = 1, reflect = false): Shape {
  switch (s.kind) {
    case "polygon": case "polyline": return { ...s, points: s.points.map(map) };
    case "circle": return { ...s, centre: map(s.centre), radius: s.radius * factor };
    case "text": return { ...s, at: map(s.at), size: s.size * factor };
    case "path": return { ...s, start: map(s.start), steps: s.steps.map(step => "to" in step
      ? { ...step, to: map(step.to), radius: step.radius * factor, clockwise: reflect ? !step.clockwise : step.clockwise }
      : map(step)) };
  }
}

/** Preserve arcs as far as their new chord permits. A collapsed arc becomes a straight step. */
function repair(start: Vec, steps: readonly Step[]): Step[] {
  let from = start;
  return steps.map(s => {
    const chord = distance(from, endpoint(s));
    from = endpoint(s);
    return "to" in s ? chord === 0 ? from : { ...s, radius: Math.max(chord/2, s.radius) } : s;
  });
}

export function moveVertex(s: Shape, i: number, at: Vec): Shape {
  switch (s.kind) {
    case "text": return { ...s, at };
    case "circle": return i === 0 ? { ...s, centre: at } : { ...s, radius: Math.max(0.01, distance(s.centre, at)) };
    case "polygon": case "polyline": return { ...s, points: s.points.map((p, j) => i === j ? at : p) };
    case "path": {
      const start = i === 0 ? at : s.start;
      const steps = s.steps.map((p, j) => i !== j+1 ? p : "to" in p ? { ...p, to: at } : at);
      return { ...s, start, steps: repair(start, steps) };
    }
  }
}

export function insertVertex(s: Shape, i: number): Shape {
  const p = middles(s)[i];
  if (!p) return s;
  if (s.kind === "polygon" || s.kind === "polyline") return { ...s, points: [...s.points.slice(0, i+1), p, ...s.points.slice(i+1)] };
  if (s.kind !== "path") return s;
  const step = s.steps[i];
  const extra = step && "to" in step ? { ...step, to: p } : p;
  return { ...s, steps: [...s.steps.slice(0, i), extra, ...s.steps.slice(i)] };
}

export function removeVertex(s: Shape, i: number): Shape | null {
  if (s.kind === "text" || s.kind === "circle") return null;
  if (s.kind === "path") {
    if (s.steps.length <= 1) return null;
    const start = i ? s.start : endpoint(s.steps[0]!);
    return { ...s, start, steps: repair(start, s.steps.filter((_, j) => j !== Math.max(0, i-1))) };
  }
  const points = s.points.filter((_, j) => j !== i);
  if (points.length < 2) return null;
  return s.kind === "polygon" && points.length < 3 ? { kind: "polyline", points, in: s.in, dash: s.dash } : { ...s, points };
}

function perimeter(s: Shape): readonly Vec[] {
  if (s.kind === "path") {
    const points = [s.start];
    for (const step of s.steps) {
      const a = points.at(-1)!;
      if ("to" in step) for (let n = 1; n < 16; n++) points.push(arcPoint(a, step, n/16));
      points.push(endpoint(step));
    }
    if (s.closed) points.push(s.start);
    return points;
  }
  return s.kind === "polygon" ? [...s.points, s.points[0]!] : vertices(s);
}

export function nearShape(s: Shape, p: Vec, tolerance: number, interior = true, position?: string): boolean {
  if (s.kind === "circle") {
    const d = distance(s.centre, p);
    return Math.abs(d - s.radius) <= tolerance || interior && fillOf(s,position) !== "none" && d < s.radius;
  }
  if (s.kind === "text") {
    if (!interior) return false;
    const [a, b] = outline(s);
    return p[0] >= a![0]-tolerance && p[0] <= b![0]+tolerance && p[1] >= a![1]-tolerance && p[1] <= b![1]+tolerance;
  }
  const ends = vertices(s), closed = s.kind === "polygon" || s.kind === "path" && s.closed;
  for (let i = 0; i < ends.length - (closed ? 0 : 1); i++) {
    const a = ends[i]!, b = ends[(i+1)%ends.length]!, step = s.kind === "path" && s.steps[i];
    if (step && "to" in step) {
      if (distance(p,a) <= tolerance || distance(p,b) <= tolerance) return true;
      const {c,start,sweep} = arcAngles(a,step);
      const angle = Math.atan2(p[1]-c[1],p[0]-c[0]);
      const turn = 2*Math.PI;
      const travel = ((step.clockwise ? angle-start : start-angle)+turn)%turn;
      if (travel <= Math.abs(sweep) && Math.abs(distance(p,c)-step.radius) <= tolerance) return true;
    } else if (distance(p, nearestOnSegment(p, a, b)) <= tolerance) return true;
  }
  if (!interior || fillOf(s,position) === "none") return false;
  const pts = perimeter(s);
  let inside = false;
  for (let i = 0, j = pts.length-1; i < pts.length; j = i++) {
    const a = pts[i]!, b = pts[j]!;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0]) inside = !inside;
  }
  return inside;
}
