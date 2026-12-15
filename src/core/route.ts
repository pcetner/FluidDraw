// The routes of all lines of a document.
//
// A user-routed line keeps its bends. An automatic line gets the cheapest of
// a fixed set of simple routes. The cost includes everything near the line:
// the bodies of parts and the lines that were routed before it. Only if the
// cheapest simple route still has a severe conflict, a shortest-path search
// on a sparse grid looks for a clear route.
//
// The order of routing is: user-routed lines, then automatic lines that are
// one straight segment, then the other automatic lines. In each group the
// order is the order of doc.lines. A line keeps clear of the lines before it.
//
// A route depends only on the two ends of the line and on what is near the
// line. Routes are cached by that content, so a drag computes only the
// routes of the lines near the change.

import type { Document, End, Line, Rect, Vec } from "./model";
import { isJunctionEnd, isPortEnd } from "./model";
import type { RouteEnd } from "./geometry";
import {
  GRID, STUB, add, fixedRoute, grow, inRect, middle, partBounds, partPort, rectOf, rectsOverlap, resolveEnd,
  routeBetween, routeCandidates, routeCost, routeIsBroken, routeLength, same, scale, simplify,
} from "./geometry";

/** A route through the body of a part. */
const BODY = 5000;
/** A route that lies on another line, or touches it where the two do not connect. */
const OVERLAP = 3000;
/** A crossing of a line that shares a junction with this line. It reads as a connection. */
const RELATED_CROSSING = 600;
/** A crossing of any other line. */
const CROSSING = 120;
/** From this much in the cost of a route by itself, the route goes through its own part or leaves a port the wrong way. */
const OWN_SEVERE = 5000;
/** A route looks at parts and lines this far around its two ends. */
const REACH = 60;
const TURN = 30;
const GREED = 1.5;
const MAX_NODES = 250000;
/** The search gives up after this many steps. A route that needs more is not worth the wait in a drag. */
const MAX_STEPS = 4000;

/** One segment of a line that is already routed. */
interface Wall { readonly rect: Rect; readonly horizontal: boolean; readonly related: boolean }

/** All that the route of one line depends on. */
interface Scene {
  readonly a: RouteEnd;
  readonly b: RouteEnd;
  /** The bodies of the other parts near the line. */
  readonly bodies: readonly Rect[];
  readonly walls: readonly Wall[];
  readonly region: Rect;
}

// ------------------------------------------------------------------- cost

/** The cost of the conflicts of a route with the parts and lines around it. With `notes`, each conflict is named. */
function conflictCost(route: readonly Vec[], scene: Scene, tally: { hard: number }, notes?: string[]): number {
  const { a, b } = scene;
  const ownEnd = (x: number, y: number): boolean =>
    (x === a.at[0] && y === a.at[1]) || (x === b.at[0] && y === b.at[1]);
  let cost = 0;
  for (let i = 0; i + 1 < route.length; i++) {
    const p = route[i]!, q = route[i + 1]!;
    if (same(p, q)) continue;
    const r = rectOf([p, q]);
    const horizontal = p[1] === q[1];
    for (const body of scene.bodies) {
      if (!rectsOverlap(r, body)) continue;
      cost += BODY; tally.hard++;
      notes?.push(`through a body at ${body.x0},${body.y0}`);
    }
    for (const w of scene.walls) {
      if (!rectsOverlap(r, w.rect)) continue;
      if (w.horizontal === horizontal) {
        const length = horizontal
          ? Math.min(r.x1, w.rect.x1) - Math.max(r.x0, w.rect.x0)
          : Math.min(r.y1, w.rect.y1) - Math.max(r.y0, w.rect.y0);
        // Two lines that meet end to end at an end of this line do not conflict.
        const x = Math.max(r.x0, w.rect.x0), y = Math.max(r.y0, w.rect.y0);
        if (length > 0) { cost += OVERLAP; tally.hard++; notes?.push(`on a line from ${x},${y}`); }
        else if (!ownEnd(x, y)) { cost += OVERLAP; tally.hard++; notes?.push(`touches a line at ${x},${y}`); }
      } else {
        const x = horizontal ? w.rect.x0 : r.x0, y = horizontal ? r.y0 : w.rect.y0;
        const through = horizontal
          ? x > r.x0 && x < r.x1 && y > w.rect.y0 && y < w.rect.y1
          : y > r.y0 && y < r.y1 && x > w.rect.x0 && x < w.rect.x1;
        if (through) cost += w.related ? RELATED_CROSSING : CROSSING;
        else if (!ownEnd(x, y)) { cost += OVERLAP; tally.hard++; notes?.push(`touches a line at ${x},${y}`); }
      }
    }
  }
  return cost;
}

/** The cost of a route, and whether it has a severe conflict. Crossings cost, but they are never severe. */
interface Verdict { readonly cost: number; readonly severe: boolean }

function judge(route: readonly Vec[], scene: Scene, own = routeCost(route, scene.a, scene.b)): Verdict {
  const tally = { hard: 0 };
  const cost = own + conflictCost(route, scene, tally);
  // In its own cost, 5000 and more is a body of one of its two parts, or a port left the wrong way.
  return { cost, severe: tally.hard > 0 || own - routeLength(route) - TURN * (route.length - 2) >= OWN_SEVERE };
}

// ----------------------------------------------------------------- search

/** A binary heap of states, smallest priority first. */
class Heap {
  private readonly keys: number[] = [];
  private readonly values: number[] = [];
  get size(): number { return this.keys.length; }
  push(key: number, value: number): void {
    const { keys, values } = this;
    let i = keys.length;
    keys.push(key); values.push(value);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (keys[up]! <= key) break;
      keys[i] = keys[up]!; values[i] = values[up]!;
      i = up;
    }
    keys[i] = key; values[i] = value;
  }
  pop(): number {
    const { keys, values } = this;
    const top = values[0]!;
    const key = keys.pop()!, value = values.pop()!;
    const n = keys.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= n) break;
        if (child + 1 < n && keys[child + 1]! < keys[child]!) child++;
        if (keys[child]! >= key) break;
        keys[i] = keys[child]!; values[i] = values[child]!;
        i = child;
      }
      keys[i] = key; values[i] = value;
    }
    return top;
  }
}

const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
const directionIndex = (d: Vec | null): number =>
  !d ? 4 : d[0] > 0 ? 0 : d[1] > 0 ? 1 : d[0] < 0 ? 2 : 3;

/**
 * The cheapest orthogonal route that goes through no body, lies on no line
 * and touches no line. It leaves each port along a stub of the given length.
 * Gives undefined if there is no such route in the region.
 */
function search(scene: Scene, stub: number): Vec[] | undefined {
  const { a, b, region, walls } = scene;
  const start = a.dir ? add(a.at, scale(a.dir, stub)) : a.at;
  const goal = b.dir ? add(b.at, scale(b.dir, stub)) : b.at;
  if (same(start, goal)) return undefined;

  // The grid: lines through the two ends, and lines that pass each part and each line at 10 units.
  const xSet = new Set<number>(), ySet = new Set<number>();
  const addX = (x: number): void => { if (x >= region.x0 && x <= region.x1) xSet.add(x); };
  const addY = (y: number): void => { if (y >= region.y0 && y <= region.y1) ySet.add(y); };
  // Beside each edge: the nearest grid line outside it, and the next one if that leaves less than 10 units of room.
  const low = (v: number, add: (c: number) => void): void => {
    const c = Math.ceil(v / GRID) * GRID - GRID;
    add(c + 0);
    if (v - c < GRID) add(c - GRID + 0);
  };
  const high = (v: number, add: (c: number) => void): void => {
    const c = Math.floor(v / GRID) * GRID + GRID;
    add(c + 0);
    if (c - v < GRID) add(c + GRID + 0);
  };
  const around = (r: Rect): void => { low(r.x0, addX); high(r.x1, addX); low(r.y0, addY); high(r.y1, addY); };
  for (const p of [start, goal]) { addX(p[0]); addY(p[1]); }
  addX(middle(start[0], goal[0])); addY(middle(start[1], goal[1]));
  const inner: Rect[] = [];
  for (const body of [a.body, b.body]) if (body) { around(body); inner.push(grow(body, -1)); }
  for (const body of scene.bodies) around(body);
  for (const w of walls) around(w.rect);
  const xs = [...xSet].sort((u, v) => u - v), ys = [...ySet].sort((u, v) => u - v);
  const nx = xs.length, ny = ys.length;
  if (nx * ny > MAX_NODES) return undefined;

  const ownEnd = (x: number, y: number): boolean =>
    (x === a.at[0] && y === a.at[1]) || (x === b.at[0] && y === b.at[1]);

  // What lies on each grid line. A search looks at few grid lines, so these lists are made when needed.
  interface Row { readonly blocks: Rect[]; readonly along: Rect[]; readonly across: Wall[]; readonly all: Wall[] }
  const rows: (Row | undefined)[] = [], columns: (Row | undefined)[] = [];
  const rowAt = (horizontal: boolean, index: number): Row => {
    const list = horizontal ? rows : columns;
    let row = list[index];
    if (row) return row;
    const c = horizontal ? ys[index]! : xs[index]!;
    const has = (r: Rect): boolean => (horizontal ? r.y0 <= c && r.y1 >= c : r.x0 <= c && r.x1 >= c);
    row = { blocks: [], along: [], across: [], all: [] };
    for (const body of scene.bodies) if (has(body)) row.blocks.push(body);
    for (const body of inner) if (has(body)) row.blocks.push(body);
    for (const w of walls) {
      if (!has(w.rect)) continue;
      row.all.push(w);
      if (w.horizontal === horizontal) row.along.push(w.rect); else row.across.push(w);
    }
    list[index] = row;
    return row;
  };

  /** The cost of the piece of line between two neighbouring grid points, or Infinity. */
  const edgeCost = (horizontal: boolean, index: number, from: number, to: number): number => {
    const row = rowAt(horizontal, index);
    const c = horizontal ? ys[index]! : xs[index]!;
    const lo = Math.min(from, to), hi = Math.max(from, to);
    for (const r of row.blocks) if (horizontal ? r.x0 <= hi && r.x1 >= lo : r.y0 <= hi && r.y1 >= lo) return Infinity;
    for (const r of row.along) {
      const r0 = horizontal ? r.x0 : r.y0, r1 = horizontal ? r.x1 : r.y1;
      if (r0 > hi || r1 < lo) continue;
      // A line that lies on this one. Two lines can meet end to end at a shared end only.
      const meet = Math.max(lo, r0);
      if (Math.min(hi, r1) > meet || !(horizontal ? ownEnd(meet, c) : ownEnd(c, meet))) return Infinity;
    }
    let cost = hi - lo;
    for (const w of row.across) {
      const at = horizontal ? w.rect.x0 : w.rect.y0;
      if (at < lo || at > hi) continue;
      const inside = horizontal ? c > w.rect.y0 && c < w.rect.y1 : c > w.rect.x0 && c < w.rect.x1;
      if (!inside) { if (!(horizontal ? ownEnd(at, c) : ownEnd(c, at))) return Infinity; continue; }
      // A crossing at a grid point is counted half on each side of the point.
      cost += (w.related ? RELATED_CROSSING : CROSSING) * (at > lo && at < hi ? 1 : 0.5);
    }
    return cost;
  };
  /** True if a grid point is on a line. A route can cross there, but it cannot turn there. */
  const onWall = (ix: number, iy: number): boolean => {
    const x = xs[ix]!, y = ys[iy]!;
    return !ownEnd(x, y) && rowAt(true, iy).all.some((w) => w.rect.x0 <= x && w.rect.x1 >= x);
  };

  const sx = xs.indexOf(start[0]), sy = ys.indexOf(start[1]);
  const gx = xs.indexOf(goal[0]), gy = ys.indexOf(goal[1]);
  if (sx < 0 || sy < 0 || gx < 0 || gy < 0) return undefined;
  const goalNode = gx * ny + gy;
  const bDir = directionIndex(b.dir);

  // A goal with no free way in has no route. Find that out before the search goes everywhere.
  const gxv = xs[gx]!, gyv = ys[gy]!;
  const open = (gx > 0 && edgeCost(true, gy, xs[gx - 1]!, gxv) < Infinity) || (gx + 1 < nx && edgeCost(true, gy, gxv, xs[gx + 1]!) < Infinity)
    || (gy > 0 && edgeCost(false, gx, ys[gy - 1]!, gyv) < Infinity) || (gy + 1 < ny && edgeCost(false, gx, gyv, ys[gy + 1]!) < Infinity);
  if (!open) return undefined;

  const best = new Map<number, number>();
  const previous = new Map<number, number>();
  const done = new Set<number>();
  const pinned = new Map<number, boolean>();
  const heap = new Heap();
  const first = (sx * ny + sy) * 5 + directionIndex(a.dir);
  best.set(first, 0);
  heap.push(GREED * (Math.abs(start[0] - goal[0]) + Math.abs(start[1] - goal[1])), first);

  let found = -1;
  let steps = 0;
  while (heap.size > 0) {
    const state = heap.pop();
    if (done.has(state)) continue;
    done.add(state);
    const node = (state / 5) | 0, d = state % 5;
    if (node === goalNode) { found = state; break; }
    if (++steps > MAX_STEPS) break;
    const ix = (node / ny) | 0, iy = node % ny;
    const x = xs[ix]!, y = ys[iy]!;
    const soFar = best.get(state)!;
    for (let nd = 0; nd < 4; nd++) {
      if (d < 4 && nd === (d + 2) % 4) continue;
      const turning = d < 4 && nd !== d;
      if (turning) {
        let pin = pinned.get(node);
        if (pin === undefined) { pin = onWall(ix, iy); pinned.set(node, pin); }
        if (pin) continue;
      }
      const jx = ix + DX[nd]!, jy = iy + DY[nd]!;
      if (jx < 0 || jy < 0 || jx >= nx || jy >= ny) continue;
      const next = jx * ny + jy;
      const tx = xs[jx]!, ty = ys[jy]!;
      let cost = soFar + (nd % 2 === 0 ? edgeCost(true, iy, x, tx) : edgeCost(false, ix, y, ty)) + (turning ? TURN : 0);
      if (next === goalNode && bDir < 4) {
        if (nd === bDir) continue;                       // it would turn back on the stub
        if (nd !== (bDir + 2) % 4) cost += TURN;
      }
      if (!(cost < Infinity)) continue;
      const to = next * 5 + nd;
      const known = best.get(to);
      if (known !== undefined && cost >= known) continue;
      best.set(to, cost);
      previous.set(to, state);
      heap.push(cost + GREED * (Math.abs(tx - goal[0]) + Math.abs(ty - goal[1])), to);
    }
  }
  if (found < 0) return undefined;
  const points: Vec[] = [];
  for (let state: number | undefined = found; state !== undefined; state = previous.get(state)) {
    const node = (state / 5) | 0;
    points.push([xs[(node / ny) | 0]!, ys[node % ny]!]);
  }
  points.reverse();
  return simplify([a.at, ...points, b.at]);
}

// ------------------------------------------------------------- one route

// The key of a scene is a hash of its numbers. Two 32-bit hashes give 53 bits,
// and the cache checks the ends and the counts too, so a wrong hit is out of the question in practice.
const bits = new Float64Array(1), words = new Uint32Array(bits.buffer);
let h1 = 0, h2 = 0;
function mix(v: number): void {
  if ((v | 0) === v) {
    h1 = Math.imul(h1 ^ v, 0x01000193);
    h2 = Math.imul((h2 ^ (h2 >>> 15)) + v, 0x85ebca6b);
  } else {
    bits[0] = v;
    mix(words[0]! | 0); mix(words[1]! | 0); mix(0x5bd1e995);
  }
}
const mixRect = (r: Rect): void => { mix(r.x0); mix(r.y0); mix(r.x1); mix(r.y1); };
function mixEnd(e: RouteEnd): void {
  mix(e.at[0]); mix(e.at[1]);
  mix(e.dir ? e.dir[0] * 3 + e.dir[1] + 7 : 0);
  if (e.body) mixRect(e.body); else mix(0x7fffffff);
}

function sceneKey(scene: Scene): number {
  h1 = 0x811c9dc5 | 0; h2 = 0x1b873593;
  mixEnd(scene.a); mixEnd(scene.b);
  mix(scene.bodies.length);
  for (const body of scene.bodies) mixRect(body);
  mix(scene.walls.length);
  for (const w of scene.walls) { mixRect(w.rect); mix(w.related ? 1 : 2); }
  return (h1 >>> 0) * 0x200000 + (h2 >>> 11);
}

interface Entry { readonly scene: Scene; readonly route: Vec[] }
const cache = new Map<number, Entry>();
const CACHE_LIMIT = 20000;
let searches = 0;

/** How many searches ran since the start. For tests and measurements. */
export const searchCount = (): number => searches;

/** True if an end of the line is on or in the body of another part. Then no route is clear. */
const enclosed = (scene: Scene): boolean =>
  scene.bodies.some((body) => inRect(scene.a.at, body) || inRect(scene.b.at, body));

/** The cheapest route in a scene. Only if the cheapest simple route has a severe conflict, the search runs. */
function solve(scene: Scene): Vec[] {
  const { a, b } = scene;
  let route: Vec[] = [a.at, b.at];
  if (same(a.at, b.at)) return route;
  let best: Verdict = { cost: Infinity, severe: true };
  for (const candidate of routeCandidates(a, b)) {
    // Conflicts only add to the cost. A route that costs more by itself than the best so far is out.
    const own = routeCost(candidate, a, b);
    if (own >= best.cost) continue;
    const verdict = judge(candidate, scene, own);
    if (verdict.cost < best.cost) { route = candidate; best = verdict; }
  }
  if (best.severe && !enclosed(scene)) {
    // With a short stub the route can leave a port that has something 20 units in front of it.
    // The stub of half a grid unit is for parts placed close together with Alt, off the grid.
    for (const stub of a.dir || b.dir ? [STUB, GRID, GRID / 2] : [STUB]) {
      searches++;
      const found = search(scene, stub);
      if (!found || found.length < 2) continue;
      const verdict = judge(found, scene);
      if (verdict.cost < best.cost) { route = found; best = verdict; }
      if (!best.severe) break;
    }
  }
  return route;
}

function routeIn(scene: Scene): Vec[] {
  const key = sceneKey(scene);
  const known = cache.get(key);
  if (known && same(known.scene.a.at, scene.a.at) && same(known.scene.b.at, scene.b.at)
    && known.scene.bodies.length === scene.bodies.length && known.scene.walls.length === scene.walls.length) return known.route;
  const route = solve(scene);
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(key, { scene, route });
  return route;
}

// ---------------------------------------------------------- the document

/** A segment of a routed line, and the junctions at the ends of that line. */
interface Placed extends Wall {
  readonly line: string;
  readonly j1: string | undefined;
  readonly j2: string | undefined;
  /** The same segment for a line that shares no junction with it. */
  readonly plain: Wall;
}
interface Body { readonly id: string; readonly rect: Rect }

const floating = new WeakMap<Document, ReadonlySet<string>>();

/**
 * A copy of the document in which lines do not keep clear of these parts.
 * A drag shows such a copy while a part with no lines moves, so that the line
 * under the part stays where it is and the part can drop on it.
 */
export function floatParts(doc: Document, ids: readonly string[]): Document {
  const copy: Document = { ...doc };
  floating.set(copy, new Set(ids));
  return copy;
}

function sceneFor(line: Pick<Line, "from" | "to">, a: RouteEnd, b: RouteEnd, bodies: readonly Body[], placed: readonly Placed[],
  teeLines?: readonly string[]): Scene {
  let x0 = Math.min(a.at[0], b.at[0]), y0 = Math.min(a.at[1], b.at[1]);
  let x1 = Math.max(a.at[0], b.at[0]), y1 = Math.max(a.at[1], b.at[1]);
  for (const body of [a.body, b.body]) {
    if (!body) continue;
    x0 = Math.min(x0, body.x0); y0 = Math.min(y0, body.y0); x1 = Math.max(x1, body.x1); y1 = Math.max(y1, body.y1);
  }
  const region: Rect = { x0: x0 - REACH, y0: y0 - REACH, x1: x1 + REACH, y1: y1 + REACH };
  const outside = (r: Rect): boolean => r.x0 > region.x1 || r.x1 < region.x0 || r.y0 > region.y1 || r.y1 < region.y0;
  const fromPart = isPortEnd(line.from) ? line.from.part : undefined;
  const toPart = isPortEnd(line.to) ? line.to.part : undefined;
  const near: Rect[] = [];
  for (const body of bodies) {
    if (body.id !== fromPart && body.id !== toPart && !outside(body.rect)) near.push(body.rect);
  }
  const ja = isJunctionEnd(line.from) ? line.from.junction : undefined;
  const jb = isJunctionEnd(line.to) ? line.to.junction : undefined;
  const walls: Wall[] = [];
  for (const s of placed) {
    if (outside(s.rect)) continue;
    const related = teeLines?.includes(s.line) || (ja !== undefined && (ja === s.j1 || ja === s.j2)) || (jb !== undefined && (jb === s.j1 || jb === s.j2));
    walls.push(related ? s : s.plain);
  }
  return { a, b, bodies: near, walls, region };
}

const isStraight = (a: RouteEnd, b: RouteEnd): boolean =>
  !same(a.at, b.at) && (a.at[0] === b.at[0] || a.at[1] === b.at[1]) &&
  routeCost([a.at, b.at], a, b) === routeLength([a.at, b.at]);

/** Each strip holds the bodies or pipe segments whose bounds intersect it. */
function obstacles<T extends {rect:Rect}>(rows:T[], extent:Rect) {
  const wide = extent.x1-extent.x0 >= extent.y1-extent.y0;
  const low = wide ? "x0" : "y0", high = wide ? "x1" : "y1";
  const step = Math.max(2*REACH,(extent[high]-extent[low])/32);
  const bin = (v:number) => Math.max(0,Math.min(31,Math.floor((v-extent[low])/step)));
  const bins = Array.from({length:32},():T[] => []);
  function add(row:T) {
    const end = bin(row.rect[high]);
    for (let i=bin(row.rect[low]); i<=end; i++) bins[i]!.push(row);
  }
  for (const row of rows) add(row);
  return {add, meets(r:Rect, except?:(row:T) => boolean) {
    const end = bin(r[high]);
    for (let i=bin(r[low]); i<=end; i++) for (const row of bins[i]!) {
      if (rectsOverlap(row.rect,r) && !except?.(row)) return true;
    }
    return false;
  }};
}

interface Result {
  readonly bodies: Body[];
  readonly placed: Placed[];
  readonly routes: Map<Line, Vec[]>;
  /** The scene of each automatic line: what was around it when it was routed. */
  readonly scenes: Map<Line, Scene>;
}

/** The ends of all lines. One pass over the parts and junctions, not one search for each end. */
function resolver(doc: Document): (end: End) => RouteEnd | undefined {
  if (doc.lines.length < 8) return (end) => resolveEnd(doc, end);
  const parts = new Map(doc.parts.map((p) => [p.id, p]));
  const junctions = new Map<string, RouteEnd>();
  for (const j of doc.junctions) if (!junctions.has(j.id)) junctions.set(j.id, { at: j.at, dir: null, body: null });
  return (end) => {
    if (isPortEnd(end)) {
      const part = parts.get(end.part), port = part && partPort(part, end.port, doc);
      return part && port ? { at: port.at, dir: port.direction, body: partBounds(part, doc) } : undefined;
    }
    return isJunctionEnd(end) ? junctions.get(end.junction) : { at: end.point, dir: null, body: null };
  };
}

type RequestedLines = Pick<ReadonlySet<Line>,"has" | "size">;

/** Route pipes in drawing order within each priority group until every requested pipe has a route. */
function routeAll(doc: Document, requested?: RequestedLines): Result {
  let remaining = requested?.size ?? Infinity;
  const routes = new Map<Line, Vec[]>(), scenes = new Map<Line, Scene>();
  const afloat = floating.get(doc);
  const bodies: Body[] = [];
  for (const part of doc.parts) if (!afloat?.has(part.id)) bodies.push({ id: part.id, rect: partBounds(part, doc) });
  const placed: Placed[] = [];
  const extent = bodies.length >= 64 && doc.lines.length >= 64 && rectOf(bodies.flatMap(({rect:r}) =>
    [[r.x0,r.y0],[r.x1,r.y1]] as Vec[]));
  const bodiesAt = extent ? obstacles(bodies,extent) : undefined, wallsAt = extent ? obstacles(placed,extent) : undefined;
  const place = (line: Line, route: Vec[]): void => {
    routes.set(line, route);
    if (requested?.has(line)) remaining--;
    const j1 = isJunctionEnd(line.from) ? line.from.junction : undefined;
    const j2 = isJunctionEnd(line.to) ? line.to.junction : undefined;
    for (let i = 0; i + 1 < route.length; i++) {
      const p = route[i]!, q = route[i + 1]!;
      if (same(p, q)) continue;
      const rect: Rect = { x0: Math.min(p[0], q[0]), y0: Math.min(p[1], q[1]), x1: Math.max(p[0], q[0]), y1: Math.max(p[1], q[1]) };
      const horizontal = p[1] === q[1];
      const wall = {rect,horizontal,related:true,line:line.id,j1,j2,plain:{rect,horizontal,related:false}};
      placed.push(wall); wallsAt?.add(wall);
    }
  };
  const resolve = resolver(doc);
  // A straight way through the body of another part is no straight way: such a line waits, so that it does
  // not take the place of a line that is straight and clear.
  const blocked = (line: Line, a: RouteEnd, b: RouteEnd): boolean => {
    const span = rectOf([a.at,b.at]);
    const from = isPortEnd(line.from) && line.from.part, to = isPortEnd(line.to) && line.to.part;
    return bodiesAt ? bodiesAt.meets(span,body => body.id === from || body.id === to) :
      bodies.some(({id,rect}) => rectsOverlap(span,rect) && id !== from && id !== to);
  };
  interface Pending { readonly line: Line; readonly a: RouteEnd; readonly b: RouteEnd; readonly straight: boolean }
  const pending: Pending[] = [];
  for (const line of doc.lines) {
    const a = resolve(line.from), b = resolve(line.to);
    if (!a || !b) { place(line,[]); continue; }
    if (line.bends.length > 0) {
      const route = fixedRoute(a, line.bends, b);
      if (!routeIsBroken(route, a, b)) { place(line, route); continue; }
    }
    pending.push({ line, a, b, straight: isStraight(a, b) && !blocked(line, a, b) });
  }
  for (const pass of [true, false]) {
    for (const item of pending) {
      if (!remaining) return {routes,scenes,bodies,placed};
      if (item.straight !== pass) continue;
      if (item.straight && !item.line.bends.length) {
        const direct = [item.a.at,item.b.at], span = rectOf(direct);
        // A single contact at this pipe's endpoint has zero routing cost.
        const atEnd = (w:Placed) => {
          const x = Math.max(span.x0,w.rect.x0), y = Math.max(span.y0,w.rect.y0);
          return x === Math.min(span.x1,w.rect.x1) && y === Math.min(span.y1,w.rect.y1) &&
            (x === item.a.at[0] && y === item.a.at[1] || x === item.b.at[0] && y === item.b.at[1]);
        };
        if (!(wallsAt?.meets(span,atEnd) ?? placed.some(w => rectsOverlap(span,w.rect) && !atEnd(w)))) {
          place(item.line,direct);
          continue;
        }
      }
      const scene = sceneFor(item.line,item.a,item.b,bodies,placed);
      scenes.set(item.line,scene);
      place(item.line,routeIn(scene));
    }
  }
  return { routes, scenes, bodies, placed };
}

const results = new WeakMap<Document, Result>();
const geometry = new WeakMap<Document["lines"],Document>();

function resultOf(doc: Document, requested?: RequestedLines): Result {
  let result = results.get(doc);
  if (!result) {
    const prior = geometry.get(doc.lines);
    if (prior && prior.parts === doc.parts && prior.junctions === doc.junctions && prior.library === doc.library &&
        floating.get(prior) === floating.get(doc)) result = results.get(prior);
    if (!result) {
      result = routeAll(doc,requested);
      if (result.routes.size < doc.lines.length) return result;
    }
    results.set(doc,result);
    geometry.set(doc.lines,doc);
  }
  return result;
}

/** Resolve the requested paths and the earlier pipes that affect them in drawing order. */
export function routesFor(doc: Document, lines: RequestedLines): ReadonlyMap<Line, Vec[]> {
  return lines.size ? resultOf(doc,lines).routes : new Map();
}

/** The drawn route of a line, from end to end. Documents never change, so routes are cached. */
export function lineRoute(doc: Document, line: Line): Vec[] {
  return resultOf(doc).routes.get(line) ?? routeBetween(doc, line.from, line.to, line.bends);
}

/** Cost of a proposed branch against all the pipes already drawn. Includes turns and crossings. */
export function connectionCost(doc: Document, from: End, to: End, teeLines: readonly string[]): number {
  const a = resolveEnd(doc, from), b = resolveEnd(doc, to);
  if (!a || !b || same(a.at, b.at)) return Infinity;
  const {bodies, placed} = resultOf(doc);
  const scene = sceneFor({from, to}, a, b, bodies, placed, teeLines);
  return judge(routeIn(scene), scene).cost;
}

/**
 * True if the router found no clear route for this automatic line: its route
 * goes through a body, lies on or touches another line, or leaves a port the
 * wrong way, and the search found nothing better. False for a user-routed line.
 */
export function isBlocked(doc: Document, line: Line): boolean {
  const result = resultOf(doc);
  const scene = result.scenes.get(line), route = result.routes.get(line);
  if (!scene || !route || route.length < 2 || same(scene.a.at, scene.b.at)) return false;
  return judge(route, scene).severe;
}

/** Why an automatic line has no clear route, in words. For tests and for looking into a layout. */
export function conflictsOf(doc: Document, line: Line): string[] {
  const result = resultOf(doc);
  const scene = result.scenes.get(line), route = result.routes.get(line);
  if (!scene || !route) return [];
  const notes: string[] = [];
  conflictCost(route, scene, { hard: 0 }, notes);
  const own = routeCost(route, scene.a, scene.b) - routeLength(route) - TURN * (route.length - 2);
  if (own >= OWN_SEVERE) notes.push(own >= 10000 ? "leaves a port the wrong way" : "through the body of its own part");
  if (enclosed(scene)) notes.push("an end is on the body of another part");
  return notes;
}

/** True if the route of this line comes from its own bends. */
export function isUserRouted(doc: Document, line: Line): boolean {
  const result = resultOf(doc);
  return line.bends.length > 0 && result.routes.has(line) && !result.scenes.has(line);
}

/** The rectangle around everything in the document, or undefined if it is empty. */
export function documentBounds(doc: Document): Rect | undefined {
  const points: Vec[] = [];
  for (const part of doc.parts) {
    const b = partBounds(part, doc);
    points.push([b.x0, b.y0], [b.x1, b.y1]);
  }
  for (const note of doc.notes ?? []) points.push(note.at, [note.at[0]+note.width,note.at[1]+note.height]);
  for (const junction of doc.junctions) points.push(junction.at);
  for (const line of doc.lines) points.push(...lineRoute(doc, line));
  return points.length ? rectOf(points) : undefined;
}
