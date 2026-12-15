import type { End } from "../src/core/model";
// Checks on the routes of a document, written apart from the router, so that
// the tests do not judge the router with its own code.

import type { Document, Line, Rect, Vec } from "../src/core/model";
import { isPortEnd } from "../src/core/model";
import { partBounds, resolveEnd } from "../src/core/geometry";
import { lineRoute } from "../src/core/route";

type Segment = readonly [Vec, Vec];
const segments = (route: readonly Vec[]): Segment[] => route.slice(1).map((q, i) => [route[i]!, q] as const);
const span = (s: Segment, k: 0 | 1): [number, number] => [Math.min(s[0][k], s[1][k]), Math.max(s[0][k], s[1][k])];

/** The length that two segments share along one axis line. Zero if they only touch or cross. */
export function sharedLength(s: Segment, t: Segment): number {
  for (const k of [0, 1] as const) {
    const m = k === 0 ? 1 : 0;
    if (s[0][m] !== s[1][m] || t[0][m] !== t[1][m] || s[0][m] !== t[0][m]) continue;
    const [a0, a1] = span(s, k), [b0, b1] = span(t, k);
    return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
  }
  return 0;
}

/** True if a segment has a point in the rectangle. With `margin`, the rectangle shrinks by that much first. */
export function entersRect(s: Segment, r: Rect, margin = 0): boolean {
  const [x0, x1] = span(s, 0), [y0, y1] = span(s, 1);
  return x0 <= r.x1 - margin && x1 >= r.x0 + margin && y0 <= r.y1 - margin && y1 >= r.y0 + margin;
}

/** The pairs of lines that lie on each other over some length. */
export function overlaps(doc: Document): [Line, Line][] {
  const out: [Line, Line][] = [];
  doc.lines.forEach((a, i) => {
    for (const b of doc.lines.slice(i + 1)) {
      const hit = segments(lineRoute(doc, a)).some((s) => segments(lineRoute(doc, b)).some((t) => sharedLength(s, t) > 0));
      if (hit) out.push([a, b]);
    }
  });
  return out;
}

/** The lines that go through a body: any other part, or the inside of a part at one of their ends. */
export function throughBodies(doc: Document): { line: Line; part: string }[] {
  const out: { line: Line; part: string }[] = [];
  for (const line of doc.lines) {
    const own = [line.from, line.to].flatMap((end) => (isPortEnd(end) ? [end.part] : []));
    for (const part of doc.parts) {
      const margin = own.includes(part.id) ? 1 : 0;
      const route = segments(lineRoute(doc,line));
      const hub = (end: End) => isPortEnd(end) && end.part === part.id && end.port === "in" && part.type === "hose-reel";
      if (route.some((s,i) => !(i === 0 && hub(line.from) || i === route.length-1 && hub(line.to))
        && entersRect(s,partBounds(part,doc),margin))) out.push({line,part:part.id});
    }
  }
  return out;
}

/** The pairs of lines that cross at a point inside both. */
export function crossings(doc: Document): [Line, Line][] {
  const out: [Line, Line][] = [];
  const crosses = (s: Segment, t: Segment): boolean => {
    const sh = s[0][1] === s[1][1], th = t[0][1] === t[1][1];
    if (sh === th) return false;
    const [h, v] = sh ? [s, t] : [t, s];
    const [hx0, hx1] = span(h, 0), [vy0, vy1] = span(v, 1);
    return v[0][0] > hx0 && v[0][0] < hx1 && h[0][1] > vy0 && h[0][1] < vy1;
  };
  doc.lines.forEach((a, i) => {
    for (const b of doc.lines.slice(i + 1)) {
      if (segments(lineRoute(doc, a)).some((s) => segments(lineRoute(doc, b)).some((t) => crosses(s, t)))) out.push([a, b]);
    }
  });
  return out;
}

const DIRS: readonly Vec[] = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const dirIndex = (d: Vec): number => DIRS.findIndex((e) => e[0] === d[0] && e[1] === d[1]);

/**
 * True if a route exists for this line that goes through no body, lies on no
 * other line and touches no other line, with every other line where it is now.
 * It leaves each port in the direction of the port.
 *
 * This is a plain search over every grid point within 60 units of the line.
 * It shares no code with the router, so it can judge a router that says
 * "no clear route".
 */
export function clearRouteExists(doc: Document, line: Line): boolean {
  const a = resolveEnd(doc, line.from), b = resolveEnd(doc, line.to);
  if (!a || !b) return false;
  const ownEnd = (x: number, y: number): boolean => (x === a.at[0] && y === a.at[1]) || (x === b.at[0] && y === b.at[1]);
  const own = [line.from, line.to].flatMap((end) => (isPortEnd(end) ? [end.part] : []));
  // Bodies as closed rectangles. The body of a part at an end of the line counts 1 unit inside its edge.
  const bodies: Rect[] = doc.parts.map((part) => {
    const r = partBounds(part, doc), m = own.includes(part.id) ? 1 : 0;
    return { x0: r.x0 + m, y0: r.y0 + m, x1: r.x1 - m, y1: r.y1 - m };
  });
  // An end on a body has no clear route. This needs no search.
  for (const end of [a, b]) {
    if (bodies.some((r) => end.at[0] >= r.x0 && end.at[0] <= r.x1 && end.at[1] >= r.y0 && end.at[1] <= r.y1)) return false;
  }
  interface W { x0: number; y0: number; x1: number; y1: number; horizontal: boolean }
  const walls: W[] = [];
  for (const other of doc.lines) {
    if (other === line) continue;
    for (const [p, q] of segments(lineRoute(doc, other))) {
      if (p[0] === q[0] && p[1] === q[1]) continue;
      walls.push({ x0: Math.min(p[0], q[0]), y0: Math.min(p[1], q[1]), x1: Math.max(p[0], q[0]), y1: Math.max(p[1], q[1]), horizontal: p[1] === q[1] });
    }
  }

  // The same area that the router looks at: 60 units around the two ends and their parts.
  const xsAll = [a.at[0], b.at[0]], ysAll = [a.at[1], b.at[1]];
  for (const end of [a, b]) if (end.body) { xsAll.push(end.body.x0, end.body.x1); ysAll.push(end.body.y0, end.body.y1); }
  const lattice = (all: number[], extra: number[]): number[] => {
    const out = new Set(extra);
    // A grid line that is a rounding error away from an end is the same line as that end.
    const near = (v: number): boolean => extra.some((e) => e !== v && Math.abs(e - v) < 1e-6);
    for (let v = Math.ceil((Math.min(...all) - 60) / 10) * 10; v <= Math.max(...all) + 60; v += 10) if (!near(v)) out.add(v);
    return [...out].sort((u, v) => u - v);
  };
  const xs = lattice(xsAll, [a.at[0], b.at[0]]), ys = lattice(ysAll, [a.at[1], b.at[1]]);

  /** True if a piece of line from (px,py) to (qx,qy), along one axis, is allowed. */
  const free = (px: number, py: number, qx: number, qy: number): boolean => {
    const ex0 = Math.min(px, qx), ex1 = Math.max(px, qx), ey0 = Math.min(py, qy), ey1 = Math.max(py, qy);
    for (const r of bodies) if (ex0 <= r.x1 && ex1 >= r.x0 && ey0 <= r.y1 && ey1 >= r.y0) return false;
    const horizontal = py === qy;
    for (const w of walls) {
      if (ex0 > w.x1 || ex1 < w.x0 || ey0 > w.y1 || ey1 < w.y0) continue;
      if (horizontal === w.horizontal) {
        // On the same axis line: they can only meet end to end, at an end of this line.
        const length = horizontal ? Math.min(ex1, w.x1) - Math.max(ex0, w.x0) : Math.min(ey1, w.y1) - Math.max(ey0, w.y0);
        if (length > 0 || !ownEnd(Math.max(ex0, w.x0), Math.max(ey0, w.y0))) return false;
      } else {
        const x = horizontal ? w.x0 : px, y = horizontal ? py : w.y0;
        const insideWall = horizontal ? y > w.y0 && y < w.y1 : x > w.x0 && x < w.x1;
        if (!insideWall && !ownEnd(x, y)) return false;      // it would touch the end or a corner of the other line
      }
    }
    return true;
  };
  const onWall = (x: number, y: number): boolean =>
    !ownEnd(x, y) && walls.some((w) => x >= w.x0 && x <= w.x1 && y >= w.y0 && y <= w.y1);

  const index = (ix: number, iy: number, d: number): number => (ix * ys.length + iy) * 5 + d;
  const start = index(xs.indexOf(a.at[0]), ys.indexOf(a.at[1]), 4);
  const seen = new Set<number>([start]);
  const queue = [start];
  const aDir = a.dir ? dirIndex(a.dir) : -1, bDir = b.dir ? dirIndex(b.dir) : -1;
  for (let head = 0; head < queue.length; head++) {
    const state = queue[head]!;
    const d = state % 5, node = (state - d) / 5;
    const iy = node % ys.length, ix = (node - iy) / ys.length;
    const px = xs[ix]!, py = ys[iy]!;
    if (d !== 4 && px === b.at[0] && py === b.at[1]) {
      if (bDir < 0 || d === (bDir + 2) % 4) return true;
      continue;
    }
    for (let nd = 0; nd < 4; nd++) {
      if (d === 4 ? aDir >= 0 && nd !== aDir : nd === (d + 2) % 4) continue;
      if (d !== 4 && nd !== d && onWall(px, py)) continue;       // no corner on another line
      const jx = ix + DIRS[nd]![0], jy = iy + DIRS[nd]![1];
      if (jx < 0 || jy < 0 || jx >= xs.length || jy >= ys.length) continue;
      const next = index(jx, jy, nd);
      if (seen.has(next) || !free(px, py, xs[jx]!, ys[jy]!)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return false;
}
