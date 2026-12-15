// Grid and alignment snapping for a dragged part or junction.
// A moving point takes the x or y of a still point within 12 screen pixels,
// and keeps it until the pointer is 20 pixels away. Alignment wins over the grid.
// Both distances have a limit in page units. Without the limit, a part near
// another part could not stop on the next grid line, because the alignment
// would hold the part for more than one grid step.

import { options } from "./options";
import type { Document, Selection, Vec } from "../core/model";
import { partPorts, snapToGrid } from "../core/geometry";

export const freeDrag = (alt: boolean) => options.get().snap === alt;
export function dragPoint(point: Vec, alt: boolean): Vec {
  const round = freeDrag(alt) ? Math.round : snapToGrid;
  return [round(point[0]),round(point[1])];
}

export const ACQUIRE = 12;
export const RELEASE = 20;
const ACQUIRE_LIMIT = 6;
const RELEASE_LIMIT = 10;

interface Hold { readonly value: number; readonly offset: number }
/** The alignment held on each axis. One gesture keeps one state. */
export interface AlignState { x: Hold | null; y: Hold | null }

export interface Guide { readonly from: Vec; readonly to: Vec }
export interface Snapped { readonly at: Vec; readonly guides: Guide[] }

/** The points that a drag can align with: ports and centres of parts that stay, and junctions that stay. */
export function alignmentPoints(doc: Document, moved: Selection): Vec[] {
  const parts = new Set(moved.parts), junctions = new Set(moved.junctions);
  const points: Vec[] = [];
  for (const part of doc.parts) {
    if (parts.has(part.id)) continue;
    points.push(part.at, ...partPorts(part, doc).map((port) => port.at));
  }
  for (const junction of doc.junctions) if (!junctions.has(junction.id)) points.push(junction.at);
  return points;
}

/**
 * Snap the position of the dragged item.
 * `raw` is where the pointer puts the item. `offsets` are the points of the
 * item that can align, relative to `raw`. `free` turns all snapping off.
 */
export function alignedSnap(
  raw: Vec, offsets: readonly Vec[], statics: readonly Vec[], scale: number, state: AlignState, free: boolean,
): Snapped {
  if (free) { state.x = null; state.y = null; return { at: raw, guides: [] }; }
  const acquire = Math.min(ACQUIRE / scale, ACQUIRE_LIMIT);
  const release = Math.min(RELEASE / scale, RELEASE_LIMIT);
  const pick = (axis: 0 | 1): Hold | null => {
    const held = axis === 0 ? state.x : state.y;
    if (held && Math.abs(raw[axis] + held.offset - held.value) < release) return held;
    let best: Hold | null = null, bestD = acquire;
    for (const offset of offsets) {
      for (const point of statics) {
        const d = Math.abs(raw[axis] + offset[axis] - point[axis]);
        if (d < bestD) { best = { value: point[axis], offset: offset[axis] }; bestD = d; }
      }
    }
    return best;
  };
  state.x = pick(0);
  state.y = pick(1);
  const at: Vec = [
    state.x ? state.x.value - state.x.offset : snapToGrid(raw[0]),
    state.y ? state.y.value - state.y.offset : snapToGrid(raw[1]),
  ];

  // One guide for each aligned axis, through every point on that line.
  const guides: Guide[] = [];
  const moving = offsets.map((o): Vec => [at[0] + o[0], at[1] + o[1]]);
  for (const axis of [0, 1] as const) {
    const hold = axis === 0 ? state.x : state.y;
    if (!hold) continue;
    const other = axis === 0 ? 1 : 0;
    const on = [...statics, ...moving].filter((p) => p[axis] === hold.value).map((p) => p[other]);
    const lo = Math.min(...on) - 20 / scale, hi = Math.max(...on) + 20 / scale;
    guides.push(axis === 0
      ? { from: [hold.value, lo], to: [hold.value, hi] }
      : { from: [lo, hold.value], to: [hi, hold.value] });
  }
  return { at, guides };
}
