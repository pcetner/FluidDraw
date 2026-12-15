// Things that slide along a run of line: a junction with a branch, a one-port
// part teed into a line (a tap), and a part with opposite ports in a straight run.
// Every function works from the document it is given, so a drag that calls it
// with the document from the start of the drag gets a result that depends
// only on where the pointer is now.

import type { Angle, Document, Junction, Line, Part, Rect, Vec } from "./model";
import { findJunction, findPart, isJunctionEnd, isPortEnd } from "./model";
import { linesAt, sameEnd } from "./connect";
import type { LineJoin, Which } from "./edit";
import { bendsOf, cleanUpJunctions, normalise, relax, replaceLine, replacePart, withEnd } from "./edit";
import type { WorldPort } from "./geometry";
import {
  ANGLES, GRID, STUB, add, distance, dot, nearestOnRoute, partBounds, partPorts, rectOf, rectsOverlap, rotate, same, sameRoute,
  simplify, snapToGrid, sub, throughPairs, turn,
} from "./geometry";
import { lineRoute } from "./route";
import { partType } from "./parts";

/** A tap that has no room on its run looks this far for a place that has room. */
const ROOM_SEARCH = 80;

/** A junction keeps this distance from the two ends of its run. */
export const RUN_MARGIN = 10;

/** A junction of three lines: two lines make the run, and the third is the branch. */
export interface Tee {
  readonly junction: Junction;
  readonly a: Line;
  readonly b: Line;
  readonly branch: Line;
  /** The one-port part at the far end of the branch, if the branch is its only line. */
  readonly tapped: Part | undefined;
}

/** A one-port part whose only line goes to a tee. */
export interface Tap extends Tee { readonly part: Part }

const otherEnd = (line: Line, junction: string): Which =>
  (isJunctionEnd(line.from) && line.from.junction === junction ? "to" : "from");

/** The one-port part at the far end of a branch, if that line is all the part has. */
function tappedPart(doc: Document, line: Line, junction: string): Part | undefined {
  const far = line[otherEnd(line, junction)];
  if (!isPortEnd(far)) return undefined;
  const part = findPart(doc, far.part);
  if (!part || partType(part, doc).ports.length !== 1) return undefined;
  return linesAt(doc, far).length === 1 ? part : undefined;
}

const heading = (a: Vec, b: Vec): Vec => [Math.sign(b[0] - a[0]) + 0, Math.sign(b[1] - a[1]) + 0];

/** The direction in which a line leaves a junction. */
function leaves(doc: Document, line: Line, junction: string): Vec {
  const route = lineRoute(doc, line);
  const n = route.length;
  if (n < 2) return [0, 0];
  return otherEnd(line, junction) === "to" ? heading(route[0]!, route[1]!) : heading(route[n - 1]!, route[n - 2]!);
}

export function teeAt(doc: Document, junctionId: string): Tee | undefined {
  const junction = findJunction(doc, junctionId);
  if (!junction) return undefined;
  const lines = linesAt(doc, { junction: junctionId });
  if (lines.length !== 3) return undefined;
  // The branch is the line to a tapped part. Else it is the line that has no line opposite to it.
  let branch = lines.find((line) => tappedPart(doc, line, junctionId));
  if (!branch) {
    const out = lines.map((line) => leaves(doc, line, junctionId));
    const opposite = (i: number, j: number): boolean => same(out[i]!, [0 - out[j]![0], 0 - out[j]![1]]);
    branch = opposite(0, 1) ? lines[2] : opposite(0, 2) ? lines[1] : opposite(1, 2) ? lines[0] : lines[2];
  }
  const run = lines.filter((line) => line !== branch);
  const a = run[0], b = run[1];
  if (!branch || !a || !b) return undefined;
  return { junction, a, b, branch, tapped: tappedPart(doc, branch, junctionId) };
}

export function tapOf(doc: Document, partId: string): Tap | undefined {
  const part = findPart(doc, partId);
  if (!part) return undefined;
  const ports = partType(part, doc).ports;
  const port = ports[0];
  if (ports.length !== 1 || !port) return undefined;
  const own = { part: partId, port: port.name };
  const lines = linesAt(doc, own);
  const line = lines[0];
  if (lines.length !== 1 || !line) return undefined;
  const far = sameEnd(line.from, own) ? line.to : line.from;
  if (!isJunctionEnd(far)) return undefined;
  const tee = teeAt(doc, far.junction);
  return tee && tee.tapped === part && tee.branch === line ? { ...tee, part } : undefined;
}

// -------------------------------------------------------------------- runs

/** The polyline of a run: line `a` to the junction, then line `b` away from it. */
export function runPoints(doc: Document, tee: Tee): Vec[] {
  const id = tee.junction.id;
  const ra = lineRoute(doc, tee.a), rb = lineRoute(doc, tee.b);
  const head = otherEnd(tee.a, id) === "from" ? ra : [...ra].reverse();
  const tail = otherEnd(tee.b, id) === "to" ? rb : [...rb].reverse();
  return simplify([...head, ...tail]);
}

const total = (points: readonly Vec[]): number => {
  let sum = 0;
  for (let i = 0; i + 1 < points.length; i++) sum += distance(points[i]!, points[i + 1]!);
  return sum;
};

/** The point at distance t along a polyline. */
function pointAt(points: readonly Vec[], t: number): Vec {
  let left = t;
  for (let i = 0; i + 1 < points.length; i++) {
    const p = points[i]!, q = points[i + 1]!;
    const d = distance(p, q);
    if (left <= d || i + 2 === points.length) {
      const f = d === 0 ? 0 : Math.max(0, Math.min(1, left / d));
      return [p[0] === q[0] ? p[0] : p[0] + (q[0] - p[0]) * f, p[1] === q[1] ? p[1] : p[1] + (q[1] - p[1]) * f];
    }
    left -= d;
  }
  return points[0] ?? [0, 0];
}

/** The index of the segment that holds the point at distance t. A corner belongs to the segment before it. */
function segmentAt(points: readonly Vec[], t: number): number {
  let left = t;
  for (let i = 0; i + 1 < points.length; i++) {
    const d = distance(points[i]!, points[i + 1]!);
    if (left <= d) return i;
    left -= d;
  }
  return Math.max(0, points.length - 2);
}

/** The distance along a polyline to the start of segment i. */
function startOf(points: readonly Vec[], i: number): number {
  let sum = 0;
  for (let j = 0; j < i; j++) sum += distance(points[j]!, points[j + 1]!);
  return sum;
}

/** The limits for a junction on a run, or undefined if the run has no room. */
function limits(points: readonly Vec[]): [number, number] | undefined {
  const length = total(points);
  return length >= 2 * RUN_MARGIN ? [RUN_MARGIN, length - RUN_MARGIN] : undefined;
}

/**
 * Put the junction of a tee at distance t along its run. The two lines of the
 * run get bends that keep the shape of the run. Use `settleRun` on the
 * finished document to make them automatic again where that is the same.
 */
function placeOnRun(doc: Document, tee: Tee, points: readonly Vec[], t: number): Document {
  const id = tee.junction.id;
  const at = pointAt(points, t);
  const i = segmentAt(points, t);
  const head = [...points.slice(0, i + 1), at], tail = [at, ...points.slice(i + 1)];
  const a: Line = { ...tee.a, bends: bendsOf(otherEnd(tee.a, id) === "from" ? head : [...head].reverse()) };
  const b: Line = { ...tee.b, bends: bendsOf(otherEnd(tee.b, id) === "to" ? tail : [...tail].reverse()) };
  const next: Document = {
    ...doc,
    junctions: doc.junctions.map((j) => (j.id === id ? { ...j, at } : j)),
    lines: doc.lines.map((l) => (l.id === a.id ? a : l.id === b.id ? b : l)),
  };
  return next;
}

/**
 * Return the two lines of a run to the automatic route, if the automatic
 * routes draw the run exactly as it is. If not, both keep their bends, so
 * that the run does not change its shape.
 */
function settleRun(doc: Document, tee: Tee): Document {
  const ids = [tee.a.id, tee.b.id];
  const routes = (d: Document): Vec[][] => ids.map((id) => {
    const line = d.lines.find((l) => l.id === id);
    return line ? lineRoute(d, line) : [];
  });
  const relaxed = relax(doc, ids);
  if (relaxed === doc) return doc;
  const want = routes(doc);
  return routes(relaxed).every((route, i) => sameRoute(route, want[i]!)) ? relaxed : doc;
}

/** A repaired route can fold back at the tee. Keep the last valid position if it does. */
function finishSlide(before: Document, placed: Document, tee: Tee): Document {
  const next = settleRun(normalise(placed), tee);
  const junction = findJunction(next, tee.junction.id)!;
  const a = next.lines.find(line => line.id === tee.a.id)!;
  const b = next.lines.find(line => line.id === tee.b.id)!;
  const run = runPoints(next, { ...tee, junction, a, b });
  return nearestOnRoute(run, junction.at)?.distance === 0 ? next : before;
}

// -------------------------------------------------------------------- taps

/**
 * Move a tap to `at`. Its junction slides along the run to stay under the
 * port, so the line of the tap stays straight. The part keeps a stub of 20
 * units and turns round when it is on the far side of the run. Past the end
 * of the run the junction stops and the line bends.
 * Gives undefined if the part is not a tap.
 */
export function slideTap(doc: Document, partId: string, at: Vec, step = GRID): Document | undefined {
  const tap = tapOf(doc, partId);
  if (!tap) return undefined;
  const points = runPoints(doc, tap);
  const range = limits(points);
  const port = partType(tap.part, doc).ports[0];
  if (!range || !port) return undefined;

  interface Choice { rank: number; score: number; t: number; at: Vec; angle: Angle }
  // The best place of the part and the junction for one position of the pointer. From rank 2, the body is on the run.
  const choose = (at: Vec): Choice | undefined => {
    let best: Choice | undefined;
    for (let i = 0; i + 1 < points.length; i++) {
      const p = points[i]!, q = points[i + 1]!;
      if (same(p, q)) continue;
      const k = p[1] === q[1] ? 0 : 1, m = k === 0 ? 1 : 0;     // the segment runs along k
      const start = startOf(points, i);
      const lo = Math.max(start, range[0]), hi = Math.min(start + distance(p, q), range[1]);
      if (lo > hi) continue;
      // The side of the run that the part is on. On the run itself: the side that it came from.
      const side = Math.sign(at[m] - p[m]) || Math.sign(tap.part.at[m] - p[m]) || -1;
      const toward: Vec = m === 0 ? [0 - side, 0] : [0, 0 - side];
      // Only an angle that faces directly away from the run changes.
      const away = dot(rotate(port.direction, tap.part.angle), toward) < 0;
      const angle = away ? ANGLES.find((a) => same(rotate(port.direction, a), toward)) ?? tap.part.angle : tap.part.angle;
      const direction = rotate(port.direction, angle), offset = rotate(port.at, angle);
      const facing = dot(direction, toward) > 0;
      const pos: [number, number] = [at[0], at[1]];
      const body = (): Rect => partBounds({ ...tap.part, at: pos, angle }, doc);
      // Move the part along `axis` until its body is `room` clear of the run segment at `line`, on the side `to`.
      const clear = (axis: 0 | 1, line: number, to: number, room: number): void => {
        const r = body();
        const near = to > 0 ? (axis === 0 ? r.x0 : r.y0) : (axis === 0 ? r.x1 : r.y1);
        const gap = to * (near - line);
        if (gap >= room) return;
        // Round outward so the body keeps enough clearance.
        const moved = pos[axis] + to * (room - gap);
        pos[axis] = (to > 0 ? Math.ceil(moved / step) : Math.floor(moved / step)) * step;
      };
      if (facing && side * (pos[m] + offset[m] - p[m]) < STUB) pos[m] = p[m] + side * STUB - offset[m];
      if (!facing) clear(m, p[m], side, GRID);
      // The body also keeps off the other segments of the run. Round a corner, the part moves along this segment.
      const touched = (): number[] => points.slice(1).flatMap((end, j) =>
        (j !== i && rectsOverlap(rectOf([points[j]!, end]), body()) ? [j] : []));
      for (const j of touched()) {
        const c = points[j]!, d = points[j + 1]!;
        if (c[k] !== d[k]) continue;
        clear(k, c[k], Math.sign(pos[k] - c[k]) || Math.sign((p[k] + q[k]) / 2 - c[k]) || 1, GRID);
      }
      const onRun = touched().length > 0 ? 2 : 0;
      const portAt = add(pos, offset);
      const wanted = facing ? portAt[k] : portAt[k] + direction[k] * STUB;
      const raw = start + (wanted - p[k]) * Math.sign(q[k] - p[k]);
      const t = Math.max(lo, Math.min(hi, raw));
      const reached = facing && t === raw;
      const choice: Choice = reached
        ? { rank: onRun, score: Math.abs(portAt[m] - p[m]), t, at: pos, angle }
        : { rank: onRun + 1, score: distance(portAt, pointAt(points, t)), t, at: pos, angle };
      if (!best || choice.rank < best.rank || (choice.rank === best.rank && choice.score < best.score)) best = choice;
    }
    return best;
  };

  let best = choose(at);
  if (!best) return undefined;
  if (best.rank >= 2) {
    // The run leaves no room for the part here. The part stops at the nearest place that has room.
    let near: Choice | undefined, nearest = Infinity;
    for (let dx = -ROOM_SEARCH; dx <= ROOM_SEARCH; dx += GRID) {
      for (let dy = -ROOM_SEARCH; dy <= ROOM_SEARCH; dy += GRID) {
        const d = dx * dx + dy * dy;
        if (d >= nearest) continue;
        const other = choose([at[0] + dx, at[1] + dy]);
        if (other && other.rank < 2) { near = other; nearest = d; }
      }
    }
    best = near ?? choose(tap.part.at) ?? best;
  }
  const moved = replacePart(doc, { ...tap.part, at: best.at, angle: best.angle });
  const placed = placeOnRun(moved, tap, points, best.t);
  return finishSlide(doc, replaceLine(placed, { ...tap.branch, bends: [] }), tap);
}

// --------------------------------------------------------------- junctions

/**
 * Slide the junction of a tee along its run to the point nearest to `target`.
 * A tapped one-port part moves with the junction. A branch to anything else
 * follows with its route. Gives undefined if the junction is not a tee.
 */
export function slideJunction(doc: Document, junctionId: string, target: Vec, free = false): Document | undefined {
  const tee = teeAt(doc, junctionId);
  if (!tee) return undefined;
  const points = runPoints(doc, tee);
  const range = limits(points);
  const hit = nearestOnRoute(points, target);
  if (!range || !hit) return undefined;
  const p = points[hit.segment]!, q = points[hit.segment + 1]!;
  const k = p[1] === q[1] ? 0 : 1;
  const c = free ? hit.point[k] : Math.max(Math.min(p[k], q[k]), Math.min(Math.max(p[k], q[k]), snapToGrid(hit.point[k])));
  const raw = startOf(points, hit.segment) + Math.abs(c - p[k]);
  const t = Math.max(range[0], Math.min(range[1], raw));
  let next = placeOnRun(doc, tee, points, t);

  const part = tee.tapped;
  if (part) {
    // The part keeps its place as seen from the run: beside the junction, on the same side.
    const from = tee.junction.at, to = pointAt(points, t);
    const before = nearestOnRoute(points, from)?.segment ?? 0, after = segmentAt(points, t);
    const u0 = heading(points[before]!, points[before + 1]!), u1 = heading(points[after]!, points[after + 1]!);
    const by = ANGLES.find((a) => same(rotate(u0, a), u1)) ?? 0;
    const carry = (v: Vec): Vec => add(to, rotate(sub(v, from), by));
    next = replacePart(next, { ...part, at: carry(part.at), angle: turn(part.angle, by) });
    next = replaceLine(next, { ...tee.branch, bends: tee.branch.bends.map(carry) });
  }
  return finishSlide(doc, next, tee);
}

/** The distance from a point to the run of a tee, or undefined if the junction is not a tee. */
export function distanceToRun(doc: Document, junctionId: string, p: Vec): number | undefined {
  const tee = teeAt(doc, junctionId);
  return tee && nearestOnRoute(runPoints(doc, tee), p)?.distance;
}

// ----------------------------------------------------------- in-line parts

/** Where a part can slide along a connected pair of ports. */
export interface InlineRun {
  /** The axis that the run lies along: 0 for x, 1 for y. */
  readonly axis: 0 | 1;
  /** The position of the run on the other axis. */
  readonly across: number;
  /** The limits for the part position along the axis. Each side keeps 20 units of line. */
  readonly lo: number;
  readonly hi: number;
  /** True if both ports have a line. If only one port has a line, the other side has no limit. */
  readonly both: boolean;
}

/**
 * The straight run that a part sits in, or at the end of. A port
 * with a line has one line, and the line leaves the port straight along the
 * axis of the part. Gives undefined if no port has a line.
 */
export function inlineRun(doc: Document, partId: string): InlineRun | undefined {
  const part = findPart(doc, partId);
  if (!part) return undefined;
  let partial: InlineRun | undefined;
  for (const pair of throughPairs(partType(part, doc), partPorts(part, doc))) {
    const run = runBetween(doc, part, pair);
    if (run?.both) return run;
    partial ??= run;
  }
  return partial;
}

function runBetween(doc: Document, part: Part, pair: [WorldPort, WorldPort]): InlineRun | undefined {
  const axis = pair[0].direction[0] !== 0 ? 0 : 1, m = axis === 0 ? 1 : 0;
  let lo = -Infinity, hi = Infinity, sides = 0;
  for (const port of pair) {
    const own = { part: part.id, port: port.name };
    const lines = linesAt(doc, own);
    const line = lines[0];
    if (lines.length === 0) continue;
    if (lines.length !== 1 || !line) return undefined;
    sides++;
    const route = lineRoute(doc, line);
    const forward = sameEnd(line.from, own);
    const n = route.length;
    if (n < 2) return undefined;
    const next = forward ? route[1]! : route[n - 2]!;
    if (!same(heading(port.at, next), port.direction)) return undefined;
    const offset = port.at[axis] - part.at[axis];
    if (port.direction[axis] > 0) hi = Math.min(hi, next[axis] - STUB - offset);
    else lo = Math.max(lo, next[axis] + STUB - offset);
  }
  if (sides === 0) return undefined;
  if (lo > hi) lo = hi = part.at[axis];
  return { axis, across: part.at[m], lo, hi, both: sides === 2 };
}

// -------------------------------------------------------------- reconnect

/**
 * Take one end of a line off what it is connected to and put it at a free
 * point. A junction that it leaves is cleaned up: two lines left become one line.
 */
export function detachEnd(doc: Document, lineId: string, which: Which, point: Vec, onJoin?: (join: LineJoin) => void): Document {
  const line = doc.lines.find((l) => l.id === lineId);
  if (!line) return doc;
  const old = line[which];
  const next = replaceLine(doc, { ...withEnd(line, which, { point }), bends: [] });
  return isJunctionEnd(old) ? cleanUpJunctions(next, [old.junction], onJoin) : next;
}
