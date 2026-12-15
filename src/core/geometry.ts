// Positions, routes and distances. Pure functions of the document.

import type { TypeContext, Angle, Document, Line, End, EndUse, Part, PartType, Port, Rect, Vec } from "./model";
import { findJunction, findPart, isJunctionEnd, isPortEnd } from "./model";
import { partType } from "./parts";
import { exitDirection } from "./section-end";

export const GRID = 10;
/** The length of line that leaves a port before the first corner. */
export const STUB = 20;
export const ANGLES: readonly Angle[] = [0, 90, 180, 270];

// ---------------------------------------------------------------- vectors

export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1]];
export const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k];
export const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1];
export const same = (a: Vec, b: Vec): boolean => a[0] === b[0] && a[1] === b[1];
export const distance = (a: Vec, b: Vec): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** The triangle stays inside the last segment, including on a very short pipe. */
export function endTriangle(route: readonly Vec[], which: "from" | "to", use: EndUse): Vec[] {
  const start = which === "from", end = route[start ? 0 : route.length-1], next = route[start ? 1 : route.length-2];
  if (!end || !next || same(end,next)) return [];
  const length = distance(end,next), along = scale(sub(next,end), Math.min(8,length) / length);
  const width: Vec = [-along[1]/2, along[0]/2];
  const inside = add(end,along), base = use === "supply" ? end : inside;
  return [use === "supply" ? inside : end, add(base,width), sub(base,width)];
}
/** The nearest grid value. The `+ 0` turns -0 into 0. */
export const snapToGrid = (v: number): number => Math.round(v / GRID) * GRID + 0;
export const snapPoint = (p: Vec): Vec => [snapToGrid(p[0]), snapToGrid(p[1])];

/** Turn a vector clockwise on the page (y points down). `0 - v` avoids -0. */
export function rotate(v: Vec, angle: Angle): Vec {
  switch (angle) {
    case 0: return v;
    case 90: return [0 - v[1], v[0]];
    case 180: return [0 - v[0], 0 - v[1]];
    case 270: return [v[1], 0 - v[0]];
  }
}

export function turn(angle: Angle, by: number): Angle {
  return ((((angle + by) % 360) + 360) % 360) as Angle;
}

// ------------------------------------------------------------- rectangles

export function rectOf(points: readonly Vec[]): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]);
    x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
  }
  return { x0, y0, x1, y1 };
}

export const grow = (r: Rect, by: number): Rect =>
  ({ x0: r.x0 - by, y0: r.y0 - by, x1: r.x1 + by, y1: r.y1 + by });

export const inRect = (p: Vec, r: Rect): boolean =>
  p[0] >= r.x0 && p[0] <= r.x1 && p[1] >= r.y0 && p[1] <= r.y1;

export const rectsOverlap = (a: Rect, b: Rect): boolean =>
  a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;

/** True if an axis-aligned segment has a point inside the rectangle (edges count). */
export function segmentInRect(p: Vec, q: Vec, r: Rect): boolean {
  return rectsOverlap(rectOf([p, q]), r);
}

// ------------------------------------------------------------------ parts

export interface WorldPort { readonly name: string; readonly at: Vec; readonly direction: Vec }

/** Opposite, outward-facing ports on a straight line in one internal fluid path. */
export function throughPairs(type: PartType, ports = type.ports): [Port, Port][] {
  const pairs: [Port, Port][] = [];
  for (const [i, a] of ports.entries()) for (const b of ports.slice(i + 1)) {
    const across = a.direction[0] ? 1 : 0;
    if (a.at[across] !== b.at[across] || !same(a.direction, scale(b.direction, -1))) continue;
    if (dot(sub(b.at, a.at), b.direction) <= 0) continue;
    if (!type.paths || type.paths.some(path => path.includes(a.name) && path.includes(b.name))) pairs.push([a, b]);
  }
  return pairs;
}

interface WorldGeometry {
  readonly library: TypeContext["library"];
  readonly ports: readonly WorldPort[];
  readonly bounds: Rect;
}

const worldCache = new WeakMap<Part, WorldGeometry>();

/** Static parts keep their world geometry across all previews of a drag. */
function worldGeometry(part: Part, doc?: TypeContext): WorldGeometry {
  const library = doc?.library, cached = worldCache.get(part);
  if (cached && cached.library === library) return cached;
  const type = partType(part, doc), b = type.bounds;
  const corners: Vec[] = [[b.x0, b.y0], [b.x1, b.y1]];
  const world = {
    library,
    bounds: rectOf(corners.map((c) => add(part.at, rotate(c, part.angle)))),
    ports: type.ports.map((p) => ({
      name: p.name, at: add(part.at, rotate(p.at, part.angle)), direction: rotate(p.direction, part.angle),
    })),
  };
  worldCache.set(part, world);
  return world;
}

export function partPorts(part: Part, doc?: TypeContext): readonly WorldPort[] {
  return worldGeometry(part, doc).ports;
}

export function partPort(part: Part, name: string, doc?: TypeContext): WorldPort | undefined {
  return partPorts(part, doc).find((port) => port.name === name);
}

export function portPosition(part: Part, name: string, doc?: TypeContext): Vec | undefined {
  return partPort(part, name, doc)?.at;
}

export function partBounds(part: Part): Rect;
export function partBounds(part: Part, doc: TypeContext): Rect;
export function partBounds(part: Part, doc?: TypeContext): Rect {
  return worldGeometry(part, doc).bounds;
}

// ------------------------------------------------------------------- ends

/** What a route needs to know about one end of a line. */
export interface RouteEnd {
  readonly at: Vec;
  /** The outward direction of the port, or null for a junction or a free point. */
  readonly dir: Vec | null;
  /** The body of the part at this end, or null. */
  readonly body: Rect | null;
}

export function resolveEnd(doc: Document, end: End): RouteEnd | undefined {
  if (isPortEnd(end)) {
    const part = findPart(doc, end.part);
    const port = part && partPort(part, end.port, doc);
    if (!part || !port) return undefined;
    return { at: port.at, dir: port.direction, body: partBounds(part, doc) };
  }
  if (isJunctionEnd(end)) {
    const junction = findJunction(doc, end.junction);
    return junction && { at: junction.at, dir: null, body: null };
  }
  return { at: end.point, dir: exitDirection(end) ?? null, body: null };
}

export function endPosition(doc: Document, end: End): Vec | undefined {
  return resolveEnd(doc, end)?.at;
}

// ----------------------------------------------------------------- routes

const aligned = (a: Vec, b: Vec): boolean => a[0] === b[0] || a[1] === b[1];

/** Remove repeated points and the middle point of three points on one axis line. */
export function simplify(points: readonly Vec[]): Vec[] {
  const out: Vec[] = [];
  for (const p of points) {
    out.push(p);
    for (;;) {
      const n = out.length;
      const c = out[n - 1], b = out[n - 2], a = out[n - 3];
      if (c && b && same(b, c)) { out.pop(); continue; }
      if (a && b && c && ((a[0] === b[0] && b[0] === c[0]) || (a[1] === b[1] && b[1] === c[1]))) {
        out.splice(n - 2, 1);
        continue;
      }
      break;
    }
  }
  // A line of zero length still has two ends.
  const last = points[points.length - 1];
  if (out.length === 1 && points.length > 1 && last) out.push(last);
  return out;
}

export function isOrthogonal(route: readonly Vec[]): boolean {
  for (let i = 0; i + 1 < route.length; i++) if (!aligned(route[i]!, route[i + 1]!)) return false;
  return true;
}

export function sameRoute(a: readonly Vec[], b: readonly Vec[]): boolean {
  return a.length === b.length && a.every((p, i) => same(p, b[i]!));
}

export function routeLength(route: readonly Vec[]): number {
  let total = 0;
  for (let i = 0; i + 1 < route.length; i++) total += distance(route[i]!, route[i + 1]!);
  return total;
}

export function middle(u: number, v: number): number {
  const m = (u + v) / 2;
  const g = snapToGrid(m);
  return g > Math.min(u, v) && g < Math.max(u, v) ? g : m;
}

interface Detours { left: number; right: number; top: number; bottom: number }

/** Ways to join p to q with at most two corners. */
function middles(p: Vec, q: Vec, d: Detours): Vec[][] {
  const out: Vec[][] = [];
  if (aligned(p, q)) out.push([]);
  // On equal cost the first one wins, so the step in the middle comes first.
  out.push([[middle(p[0], q[0]), p[1]], [middle(p[0], q[0]), q[1]]]);
  out.push([[p[0], middle(p[1], q[1])], [q[0], middle(p[1], q[1])]]);
  out.push([[q[0], p[1]]], [[p[0], q[1]]]);
  for (const x of [d.left, d.right]) out.push([[x, p[1]], [x, q[1]]]);
  for (const y of [d.top, d.bottom]) out.push([[p[0], y], [q[0], y]]);
  return out;
}

/** The stub that a route has at its ports. Two ports that face each other share the space between them. */
function wantedStub(a: RouteEnd, b: RouteEnd): number {
  if (!a.dir || !b.dir || !same(a.dir, sub([0, 0], b.dir))) return STUB;
  const gap = dot(sub(b.at, a.at), a.dir);
  return gap > 0 ? Math.min(STUB, gap / 2) : STUB;
}

function endCost(at: Vec, next: Vec, end: RouteEnd, straight: boolean, stub: number): number {
  if (!end.dir) return 0;
  const along = dot(sub(next, at), end.dir);
  if (along <= 0) return 10000;                         // leaves the port sideways or backward
  if (!straight && along < stub) return (stub - along) * 20; // stub shorter than wanted
  return 0;
}

/** The cost of a route by itself: length, corners, how it leaves its ports, and the bodies of its two end parts. */
export function routeCost(route: readonly Vec[], a: RouteEnd, b: RouteEnd): number {
  const n = route.length;
  const straight = n === 2, stub = wantedStub(a, b);
  let cost = routeLength(route) + 30 * (n - 2);
  cost += endCost(route[0]!, route[1]!, a, straight, stub);
  cost += endCost(route[n - 1]!, route[n - 2]!, b, straight, stub);
  for (const body of [a.body, b.body]) {
    if (!body) continue;
    const inner = grow(body, -1);
    for (let i = 0; i + 1 < n; i++) {
      // A lead from an internal port (the reel hub) must cross its own body once.
      if (i === 0 && body === a.body && inRect(a.at,inner) ||
          i === n-2 && body === b.body && inRect(b.at,inner)) continue;
      if (segmentInRect(route[i]!,route[i+1]!,inner)) cost += 5000;
    }
  }
  return cost;
}

/**
 * The routes that the automatic router tries first, in order of preference
 * on equal cost. Each has a stub out of each port, or none, and at most two
 * corners between the stubs. Each includes both end points and has no
 * repeated or collinear points.
 */
export function routeCandidates(a: RouteEnd, b: RouteEnd): Vec[][] {
  if (same(a.at, b.at)) return [[a.at, b.at]];
  const starts = a.dir ? [add(a.at, scale(a.dir, STUB)), a.at] : [a.at];
  const ends = b.dir ? [add(b.at, scale(b.dir, STUB)), b.at] : [b.at];
  const box = rectOf([
    a.at, b.at,
    ...(a.body ? [[a.body.x0, a.body.y0] as Vec, [a.body.x1, a.body.y1] as Vec] : []),
    ...(b.body ? [[b.body.x0, b.body.y0] as Vec, [b.body.x1, b.body.y1] as Vec] : []),
  ]);
  const detours: Detours = {
    left: snapToGrid(box.x0 - STUB), right: snapToGrid(box.x1 + STUB),
    top: snapToGrid(box.y0 - STUB), bottom: snapToGrid(box.y1 + STUB),
  };
  const out: Vec[][] = [];
  for (const p of starts) {
    for (const q of ends) {
      for (const mid of middles(p, q, detours)) out.push(simplify([a.at, p, ...mid, q, b.at]));
    }
  }
  return out;
}

/**
 * The automatic route between two ends when nothing else is on the page:
 * orthogonal, with a stub out of each port where space allows, and around the
 * bodies of the two parts.
 */
export function autoRoute(a: RouteEnd, b: RouteEnd): Vec[] {
  let best: Vec[] = [a.at, b.at];
  let bestCost = Infinity;
  for (const route of routeCandidates(a, b)) {
    const cost = routeCost(route, a, b);
    if (cost < bestCost) { best = route; bestCost = cost; }
  }
  return best;
}

/** True if two segments of a route cross or lie on each other. Neighbouring segments may share their corner. */
function crossesItself(route: readonly Vec[]): boolean {
  for (let i = 0; i + 1 < route.length; i++) {
    const r1 = rectOf([route[i]!, route[i + 1]!]);
    for (let j = i + 2; j + 1 < route.length; j++) {
      if (rectsOverlap(r1, rectOf([route[j]!, route[j + 1]!]))) return true;
    }
  }
  return false;
}

/**
 * True if a user route is no longer usable: it leaves a port backward or
 * sideways, goes through the body of a part at its ends, or doubles back on itself.
 */
export function routeIsBroken(route: readonly Vec[], a: RouteEnd, b: RouteEnd): boolean {
  return route.length < 2 || routeCost(route, a, b) - routeLength(route) >= 5000 || crossesItself(route);
}

/**
 * The route through the points that the user fixed. After a part turns, the
 * plain route can leave its port sideways or cross its body. The route then
 * gets a stub out of the port, with a step to the side where the stub alone
 * is not sufficient.
 */
export function fixedRoute(a: RouteEnd, bends: readonly Vec[], b: RouteEnd): Vec[] {
  const plain = throughBends(a, bends, b);
  const bad = (route: readonly Vec[]): boolean => routeCost(route, a, b) - routeLength(route) >= 5000;
  if (plain.length < 2 || !bad(plain)) return plain;
  let best = plain, bestCost = routeCost(plain, a, b);
  for (const head of stubs(a)) {
    for (const tail of stubs(b)) {
      const from = head[head.length - 1] ?? a.at, to = tail[tail.length - 1] ?? b.at;
      const inner = throughBends(
        head.length ? { at: from, dir: null, body: null } : a, bends,
        tail.length ? { at: to, dir: null, body: null } : b);
      const route = simplify([a.at, ...head, ...inner, ...[...tail].reverse(), b.at]);
      if (route.length < 2) continue;
      const cost = routeCost(route, a, b);
      if (cost < bestCost) { best = route; bestCost = cost; }
    }
  }
  return best;
}

/** Ways to leave an end: directly, along a stub, or along a stub and a step to one side. */
function stubs(end: RouteEnd): Vec[][] {
  if (!end.dir) return [[]];
  const out = add(end.at, scale(end.dir, STUB));
  const side = scale([-end.dir[1], end.dir[0]], 2 * STUB);
  return [[], [out], [out, add(out, side)], [out, sub(out, side)]];
}

/**
 * The plain route through fixed points. Where an end moved and a
 * segment is no longer orthogonal, one corner is inserted. The corner continues
 * the neighbouring segment where it can, so the old corner slides instead of
 * making a new step.
 */
function throughBends(a: RouteEnd, bends: readonly Vec[], b: RouteEnd): Vec[] {
  const pts: Vec[] = [a.at, ...bends, b.at];
  const out: Vec[] = [a.at];
  const last = pts.length - 2;
  for (let i = 0; i <= last; i++) {
    const p = pts[i]!, q = pts[i + 1]!;
    if (!aligned(p, q)) {
      const next = pts[i + 2];
      const prev = out[out.length - 2];
      let horizontalFirst = true;
      if (next && !same(q, next) && aligned(q, next)) horizontalFirst = q[0] === next[0];
      else if (prev && !same(prev, p) && aligned(prev, p)) horizontalFirst = prev[1] === p[1];
      else if (i === 0 && a.dir) horizontalFirst = a.dir[0] !== 0;
      else if (i === last && b.dir) horizontalFirst = b.dir[0] === 0;
      out.push(horizontalFirst ? [q[0], p[1]] : [p[0], q[1]]);
    }
    out.push(q);
  }
  return simplify(out);
}

/** Repair the stored corners when a pipe endpoint moves. */
export function repairLine(doc: Document, line: Line): Line {
  if (!line.bends.length) return line;
  const a = resolveEnd(doc,line.from), b = resolveEnd(doc,line.to);
  if (!a || !b) return line;
  const route = fixedRoute(a,line.bends,b);
  const bends = routeIsBroken(route,a,b) ? [] : route.slice(1,-1);
  return sameRoute(bends,line.bends) ? line : {...line,bends};
}

/** Keep the first corner ahead of an open end or a junction that moves past it. The corner and the segment after it
 *  move along, so the pipe does not turn back. `old` is the line in the drawing before the move. */
export function keepCorners(before: Document, old: Line, doc: Document, line: Line): Line {
  // The corners already moved with the whole pipe.
  if (line.bends !== old.bends) return line;
  for (const which of ["from","to"] as const) {
    if (isPortEnd(old[which]) || isPortEnd(line[which]) || line.bends.length < 2) continue;
    const was = resolveEnd(before,old[which])?.at, now = resolveEnd(doc,line[which])?.at;
    const far = resolveEnd(doc,line[which === "from" ? "to" : "from"])?.at;
    const bends = which === "from" ? [...line.bends] : [...line.bends].reverse(), [first,second] = bends;
    if (!was || !now || !far || same(was,now) || same(was,first!)) continue;
    const k = was[0] === first![0] ? 1 : 0;
    if (was[1-k] !== first![1-k] || first![k] !== second![k]) continue;
    const lead = first![k]!-was[k]!;
    if ((first![k]!-now[k]!)*lead > 0) continue;
    const level = now[k]!+lead, place = (across: number): Vec => k ? [across,level] : [level,across];
    const next = bends[2] ?? far;
    // The moved segment would pass the corner after it. Then the automatic route is better.
    if ((next[k]!-second![k]!)*(next[k]!-level) <= 0) return {...line,bends:[]};
    bends.splice(0,2,place(now[1-k]!),place(second![1-k]!));
    line = {...line,bends:which === "from" ? bends : bends.reverse()};
  }
  return line;
}

/** The route of a user-routed line, or the plain automatic route, with nothing else on the page. */
export function routeBetween(doc: Document, from: End, to: End, bends: readonly Vec[]): Vec[] {
  const a = resolveEnd(doc, from), b = resolveEnd(doc, to);
  if (!a || !b) return [];
  return bends.length > 0 ? fixedRoute(a, bends, b) : autoRoute(a, b);
}

// -------------------------------------------------------------- distances

export interface RouteHit {
  readonly distance: number;
  /** Index of the segment: it runs from route[segment] to route[segment + 1]. */
  readonly segment: number;
  /** The nearest point on the route. */
  readonly point: Vec;
}

export function nearestOnSegment(p: Vec, a: Vec, b: Vec): Vec {
  // On an orthogonal pipe the projected coordinate is exactly the input
  // coordinate (or an endpoint). Interpolation can move it off the grid.
  const clamp = (v: number, x: number, y: number) => Math.max(Math.min(x,y), Math.min(Math.max(x,y), v));
  if (a[0] === b[0]) return [a[0], clamp(p[1], a[1], b[1])];
  if (a[1] === b[1]) return [clamp(p[0], a[0], b[0]), a[1]];
  const ab = sub(b, a);
  const len2 = dot(ab, ab);
  if (len2 === 0) return a;
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / len2));
  if (t === 0) return a;
  if (t === 1) return b;
  return add(a, scale(ab, t));
}

/** The hit distance from a point to a route. */
export function nearestOnRoute(route: readonly Vec[], p: Vec): RouteHit | undefined {
  let best: RouteHit | undefined;
  for (let i = 0; i + 1 < route.length; i++) {
    const point = nearestOnSegment(p, route[i]!, route[i + 1]!);
    const d = distance(p, point);
    if (!best || d < best.distance) best = { distance: d, segment: i, point };
  }
  return best;
}
