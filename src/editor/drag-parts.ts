// Dragging parts, junctions and whole selections: snapping, docking a port on
// a loose end or on another port, inserting into a line, and the gauge tee.
// The same plan serves a part that moves and a new part from the library.

import { fold, isSectionBox } from "../core/section";
import { exitArrowAt } from "../core/section-focus";
import type { Document, Part, PartTypeId, Selection, Vec } from "../core/model";
import { findJunction, findPart, isPortEnd } from "../core/model";
import { looseEnds, partIsFree, portIsFree } from "../core/connect";
import type { LooseEnd } from "../core/connect";
import { addPart, dockPorts, idSource, insertPart, moveItems, setEnd, teePart } from "../core/edit";
import { moveGroup, withJunctions } from "../core/group-drag";
import { GRID, add, distance, nearestOnRoute, partBounds, partPorts, snapPoint, snapToGrid, sub } from "../core/geometry";
import { floatParts, lineRoute } from "../core/route";
import type { WorldPort } from "../core/geometry";
import { partType } from "../core/parts";
import { configurePart } from "../core/part-settings";
import type { InlineRun } from "../core/slide";
import { distanceToRun, inlineRun, slideJunction, slideTap, tapOf, teeAt } from "../core/slide";
import type { App, Overlay } from "./app";
import { noOverlay } from "./app";
import type { Planner } from "./drag-lines";
import type { Gesture, Pointer } from "./gesture";
import type { AlignState } from "./snap";
import { ACQUIRE, freeDrag, alignedSnap, alignmentPoints } from "./snap";

export interface Anchor { readonly kind: "part" | "junction"; readonly id: string }

/** What stays the same during one drag. */
export interface Drag {
  readonly base: Document;
  readonly moved: Selection;
  /** The item under the pointer. It snaps, and the rest of the selection follows. */
  readonly anchor: Anchor | null;
  /** The position of the anchor in `base`. */
  readonly origin: Vec;
  /** The points of the anchor that can align, relative to its position. */
  readonly offsets: readonly Vec[];
  readonly statics: readonly Vec[];
  readonly align: AlignState;
  /** The part, if the drag moves one part and nothing else. Only such a part docks, inserts or tees. */
  readonly single: Part | null;
  /** True if the single part has no lines. Lines do not keep clear of it during the drag, so it can drop on a line. */
  readonly free: boolean;
  /** The base document as the lines are drawn during the drag of a free part. */
  readonly still: Document;
  /** True if the single part is a tap: its junction slides along the run. */
  readonly tap: boolean;
  /** The straight run through a pair of opposite ports, including a run with one free end. */
  readonly inline: InlineRun | null;
  /** The junction, if the drag moves one junction of three lines and nothing else. It slides along its run. */
  readonly tee: string | null;
  /** True after the pointer left the run. The item then moves freely until the pointer comes back. */
  offRun: boolean;
}

/** The pointer leaves a run at this distance in screen pixels, and returns at the smaller one. */
const LEAVE_RUN = 40;
const RETURN_TO_RUN = 28;

/** Update and return whether the pointer is off the run, at `distance` screen pixels from it. */
function leftRun(drag: Drag, distancePx: number): boolean {
  if (drag.offRun ? distancePx < RETURN_TO_RUN : distancePx > LEAVE_RUN) drag.offRun = !drag.offRun;
  return drag.offRun;
}

export interface Plan {
  readonly preview: Document;
  readonly overlay: Overlay;
  /** The document to commit if the pointer is released now. */
  commit(): Document;
}

export function makeDrag(base: Document, selected: Selection, anchor: Anchor | null): Drag {
  const moved = withJunctions(base, selected);
  const part = anchor?.kind === "part" ? findPart(base, anchor.id) : undefined;
  const junction = anchor?.kind === "junction" ? findJunction(base, anchor.id) : undefined;
  const origin: Vec = part?.at ?? junction?.at ?? [0, 0];
  const offsets: Vec[] = part ? [[0, 0], ...partPorts(part, base).map((port) => sub(port.at, part.at))] : [[0, 0]];
  const alone = !moved.notes?.length && moved.parts.length === 1 && moved.junctions.length === 0 && moved.lines.length === 0;
  const single = part && alone && !isSectionBox(part) ? part : null;
  const free = !!single && partIsFree(base, single.id);
  const onlyJunction = !moved.notes?.length && junction && moved.junctions.length === 1 && moved.parts.length === 0 && moved.lines.length === 0;
  return {
    base, moved, anchor, origin, offsets,
    statics: alignmentPoints(base, moved),
    align: { x: null, y: null },
    single,
    free,
    still: single && free ? floatParts(base, [single.id]) : base,
    tap: !!single && !!tapOf(base, single.id),
    inline: single ? inlineRun(base, single.id) ?? null : null,
    tee: onlyJunction && teeAt(base, junction.id) ? junction.id : null,
    offRun: false,
  };
}

const scratch = idSource(); // IDs for trial edits that are thrown away

/** The nearest line to a point within `reach`, among lines that the part is not on. */
function lineNear(doc: Document, p: Vec, reach: number, excludePart?: string): string | undefined {
  const arrow = exitArrowAt(doc,p);
  let best: string | undefined, bestD = reach;
  for (const line of doc.lines) {
    if (line.id === arrow || [line.from, line.to].some(end => isPortEnd(end) && end.part === excludePart)) continue;
    const hit = nearestOnRoute(lineRoute(doc, line), p);
    if (hit && hit.distance <= bestD) { best = line.id; bestD = hit.distance; }
  }
  return best;
}

/** `rawAt` is where the pointer puts the anchor. Without an anchor it is the offset of the drag. */
export function planDrag(app: Planner, drag: Drag, rawAt: Vec, alt: boolean): Plan {
  const freePosition = freeDrag(alt);
  const round = freePosition ? Math.round : snapToGrid;
  if (freePosition) rawAt = [Math.round(rawAt[0]), Math.round(rawAt[1])];
  const { base, moved, single } = drag;
  const scale = app.view.scale;
  const reach = ACQUIRE / scale;

  // A junction of three lines slides along its run while the pointer is near the run.
  if (drag.tee) {
    const off = distanceToRun(base, drag.tee, rawAt);
    const slid = off !== undefined && !leftRun(drag, off * scale) ? slideJunction(base, drag.tee, rawAt, freePosition) : undefined;
    if (slid) return { preview: slid, overlay: noOverlay, commit: () => slid };
  }
  // A part in a straight run slides between its neighbors.
  if (drag.inline?.both && !leftRun(drag, Math.abs(rawAt[drag.inline.axis === 0 ? 1 : 0] - drag.inline.across) * scale)) {
    const run = drag.inline;
    const along = Math.max(run.lo, Math.min(run.hi, round(rawAt[run.axis])));
    const at: Vec = run.axis === 0 ? [along, run.across] : [run.across, along];
    const slid = moveItems(base, moved, sub(at, drag.origin));
    return { preview: slid, overlay: noOverlay, commit: () => slid };
  }

  let snapped: { at: Vec; guides: Overlay["guides"] } = drag.anchor
    ? alignedSnap(rawAt, drag.offsets, drag.statics, scale, drag.align, freePosition)
    : { at: freePosition ? rawAt : snapPoint(rawAt), guides: [] };
  // A part at the end of a straight line stops 20 units before the far end of the line.
  const end = drag.inline && !drag.inline.both ? drag.inline : null;
  if (end && snapped.at[end.axis === 0 ? 1 : 0] === end.across) {
    const along = Math.max(end.lo, Math.min(end.hi, snapped.at[end.axis]));
    snapped = { ...snapped, at: end.axis === 0 ? [along, end.across] : [end.across, along] };
  }
  let delta = sub(snapped.at,drag.origin);
  if (moved.parts.some(id => base.sections?.some(s => s.collapsed && s.id === id))) delta = snapPoint(delta);
  const preview = moveGroup(base, moved, delta);
  const float = (d: Document): Document => (single && drag.free ? floatParts(d, [single.id]) : d);
  const shown = float(preview);
  const plain: Plan = { preview: shown, overlay: { ...noOverlay, guides: snapped.guides }, commit: () => preview };
  if (!single) return plain;
  // A tap takes its junction with it along the run. It follows the grid only: its place depends on the run.
  if (drag.tap) {
    const slid = slideTap(base, single.id, freePosition ? rawAt : snapPoint(rawAt), freePosition ? 1 : GRID);
    if (slid) return { preview: slid, overlay: noOverlay, commit: () => slid };
  }

  const rawPorts = partPorts({ ...single, at: rawAt }, base);
  const free = rawPorts.filter((port) => portIsFree(base, single.id, port.name));

  // 1. A free port on a loose end: the part snaps so the port is on the end.
  let loose: { port: WorldPort; end: LooseEnd; d: number } | undefined;
  for (const port of free) {
    for (const end of looseEnds(base)) {
      const d = distance(port.at, end.at);
      if (d <= reach && (!loose || d < loose.d)) loose = { port, end, d };
    }
  }
  if (loose) {
    const { port, end } = loose;
    const docked = moveItems(base, moved, sub(sub(end.at, sub(port.at, rawAt)), drag.origin));
    return {
      preview: float(docked),
      overlay: { ...noOverlay, targets: [end.at] },
      commit: () => {
        const joined = setEnd(docked, end.line, end.which, { part: single.id, port: port.name });
        return joined.ok ? joined.doc : docked;
      },
    };
  }

  // 2. A free port on a free port of another part: a 40-unit line joins them on release.
  let dock: { port: WorldPort; part: string; other: WorldPort; d: number } | undefined;
  for (const port of free) {
    for (const part of base.parts) {
      if (part.id === single.id) continue;
      for (const other of partPorts(part, base)) {
        const d = distance(port.at, other.at);
        if (d <= reach && (!dock || d < dock.d) && portIsFree(base, part.id, other.name)) dock = { port, part: part.id, other, d };
      }
    }
  }
  if (dock) {
    const { port, part, other } = dock;
    return {
      preview: shown,
      overlay: { ...noOverlay, targets: [other.at] },
      commit: () => dockPorts(preview, single.id, port.name, part, other.name, app.ids) ?? preview,
    };
  }

  // 3. Preview and commit the same pair, turn, and split as the insertion operation.
  const ports = partType(single, base).ports.length;
  if (free.length >= 2) {
    const clear = drag.free ? drag.still : floatParts(preview,[single.id]);
    const line = lineNear(clear, rawAt, reach, single.id);
    let second = "";
    const inserted = line && insertPart(preview, single.id, line, rawAt, () => {
      do { second = "preview-" + scratch("line"); } while (preview.lines.some(l => l.id === second));
      return second;
    },round);
    if (line && inserted) {
      return {
        preview: inserted,
        overlay: { ...noOverlay, targetLines: [line, second] },
        commit: () => insertPart(preview, single.id, line, rawAt, app.ids,round) ?? preview,
      };
    }
  }

  // 4. The free port of a one-port part on a line: a tee on release.
  const only = free[0];
  if (ports === 1 && only) {
    const line = lineNear(drag.still, only.at, reach);
    if (line && teePart(preview, single.id, line, only.at, scratch,round)) {
      return {
        preview: shown,
        overlay: { ...noOverlay, targetLines: [line] },
        commit: () => teePart(preview, single.id, line, only.at, app.ids,round) ?? preview,
      };
    }
  }
  return plain;
}

/** Drag the selection. `grab` is the page point where the drag started. */
export function moveGesture(app: App, grab: Vec, moved: Selection, anchor: Anchor | null): Gesture {
  const drag = makeDrag(app.canvasDoc, moved, anchor);
  let plan: Plan | null = null;
  return {
    cursor: "grabbing",
    update(p: Pointer) {
      plan = planDrag(app, drag, add(drag.origin, sub(p.page, grab)), p.alt);
      app.show(plan.preview, plan.overlay);
    },
    finish() { if (plan) app.commitDrop(plan.commit(),moved.parts); },
  };
}

/** Drag the name of a part to one of its sides. Over the part itself the name keeps its place. */
export function nameGesture(app: App, id: string): Gesture {
  const base = app.canvasDoc, part = findPart(base, id)!, body = partBounds(part, base);
  let next = base;
  return {
    cursor: "grabbing",
    update(p: Pointer) {
      const [x, y] = p.page;
      const dx = Math.max(body.x0 - x, x - body.x1), dy = Math.max(body.y0 - y, y - body.y1);
      next = Math.max(dx, dy) <= 0 ? base : configurePart(base, part, {namePosition:
        dx > dy ? x < body.x0 ? "left" : "right" : y < body.y0 ? "above" : "below"}).doc;
      app.show(next);
    },
    finish() { if (next !== base) app.commit(next); },
  };
}

/** A new part that follows the pointer. It is not in the document until `commit`. */
export interface NewPart {
  readonly id: string;
  readonly type: PartTypeId;
  /** The document that the part will go into. */
  readonly doc: Document;
  plan(at: Vec, alt: boolean): Plan;
}

export function newPart(app: Planner & { readonly doc: Document; viewOf?: App["viewOf"] }, type: PartTypeId, doc = app.doc): NewPart {
  const id = app.ids("part");
  const base = addPart(app.viewOf?.(doc) ?? fold(doc), { id, type, at: [0, 0], angle: 0 });
  const drag = makeDrag(base, { parts: [id], junctions: [], lines: [] }, { kind: "part", id });
  return { id, type, doc, plan: (at, alt) => planDrag(app, drag, at, alt) };
}
