import { dragPoint, freeDrag } from "./snap";
// Gestures on lines: draw a line from a port, drag a loose end, and move a segment.

import type { Document, End, PortEnd, Vec } from "../core/model";
import { findLine, findPart } from "../core/model";
import { linesAt, sameEnd } from "../core/connect";
import { exitId } from "../core/section-end";
import { overExit } from "../core/section-focus";
import { partType } from "../core/parts";
import type { EditResult, IdSource, LineJoin, Refusal, Which } from "../core/edit";
import { addLine, joinLooseEnds, moveSegment, setEnd, splitLine } from "../core/edit";
import { besides, mergeMoved } from "../core/merge-pipes";
import { detachEnd } from "../core/slide";
import { distance, same, snapToGrid } from "../core/geometry";
import type { App, Overlay } from "./app";
import { noOverlay } from "./app";
import type { Gesture, Pointer } from "./gesture";
import type { LineHit } from "./hit";
import { nearestJunction, nearestLine, nearestLooseEnd, nearestPort } from "./hit";

/** Radius in screen pixels within which a dragged end takes a port, a junction or a loose end. */
const TARGET_REACH = 14;
/** Distance in screen pixels within which a dragged end takes a line. */
const LINE_TARGET_REACH = 8;
const PREVIEW_ID = "preview-line";

export type Target =
  | { readonly kind: "port"; readonly end: PortEnd; readonly at: Vec }
  | { readonly kind: "junction"; readonly end: End; readonly at: Vec }
  | { readonly kind: "loose"; readonly line: string; readonly which: Which; readonly at: Vec }
  | { readonly kind: "line"; readonly line: string; readonly at: Vec }
  | { readonly kind: "point"; readonly at: Vec };

/** What a plan needs from the page: the zoom and the source of new IDs. */
export interface Planner { readonly view: { readonly scale: number }; readonly ids: IdSource }

/** Where the pointer is on the page, and whether Alt switches the grid off. */
export interface At { readonly page: Vec; readonly alt: boolean }

/** What a dragged line end would connect to at this pointer position. */
export function findTarget(ctx: Planner, doc: Document, p: At, skipLine?: string): Target {
  if (overExit(doc,p.page)) return {kind:"point",at:dragPoint(p.page,p.alt)};
  const px = 1 / ctx.view.scale;
  // The nearest dot wins. At the same distance a port comes before a junction, and a junction before a loose end.
  const dots: Target[] = [];
  const port = nearestPort(doc, p.page, TARGET_REACH * px);
  if (port) dots.push({ kind: "port", end: { part: port.part, port: port.port }, at: port.at });
  const junction = nearestJunction(doc, p.page, TARGET_REACH * px);
  if (junction) dots.push({ kind: "junction", end: { junction: junction.id }, at: junction.at });
  const loose = nearestLooseEnd(doc, p.page, TARGET_REACH * px, skipLine);
  if (loose) dots.push({ kind: "loose", line: loose.line, which: loose.which, at: loose.at });
  const nearest = dots.sort((a, b) => distance(a.at, p.page) - distance(b.at, p.page))[0];
  if (nearest) return nearest;
  const line = nearestLine(doc, p.page, LINE_TARGET_REACH * px, (id) => id === skipLine);
  if (line) return { kind: "line", line: line.id, at: alongSegment(line,p.alt) };
  return { kind: "point", at: dragPoint(p.page,p.alt) };
}

/** The hit point moved to the grid along its segment, and kept on the segment. */
function alongSegment(hit: LineHit, alt: boolean): Vec {
  const k = hit.horizontal ? 0 : 1;
  const lo = Math.min(hit.from[k], hit.to[k]), hi = Math.max(hit.from[k], hit.to[k]);
  const c = Math.max(lo, Math.min(hi, (freeDrag(alt) ? Math.round : snapToGrid)(hit.point[k])));
  return k === 0 ? [c, hit.point[1]] : [hit.point[0], c];
}

function marks(target: Target): Overlay {
  if (target.kind === "line") return { ...noOverlay, targetLines: [target.line] };
  if (target.kind === "point") return noOverlay;
  return { ...noOverlay, targets: [target.at] };
}

/** What the page says when an edit is refused. */
export const refusals: Record<Refusal, string> = {
  "section-port": "Each port of a collapsed sub-schematic serves one pipe. Connect to the pipe to add a branch.",
  "duplicate": "A line already joins these two ends.",
  "same-end": "A line cannot start and end at the same place.",
  "missing": "That end is gone.",
};

/** What a line gesture shows now, and what it does if the pointer is released now. */
export interface LinePlan {
  readonly preview: Document;
  readonly overlay: Overlay;
  /** What the end of the line takes at this pointer position. */
  readonly target: Target;
  /** The result of a release now. Null if a release changes nothing. */
  commit(): EditResult | null;
}

/** IDs for the junction and lines of a preview. They never reach the document. */
function previewIds(): IdSource {
  let n = 0;
  return (kind) => (kind === "line" && n++ === 0 ? PREVIEW_ID : `preview-${kind}-${n++}`);
}

/** Draw a line from a port or a junction to the pointer. */
export function planConnect(ctx: Planner, base: Document, from: End, fromAt: Vec, p: At): LinePlan {
  const target = findTarget(ctx, base, p);
  if (overExit(base,p.page)) return {preview:base,overlay:noOverlay,target,commit:() => null};
  const self = (target.kind === "port" || target.kind === "junction") && sameEnd(target.end, from);
  /** What a release does. The new line takes the first line ID. */
  const release = (ids: IdSource): EditResult | null => {
    switch (target.kind) {
      case "port":
      case "junction":
        return self ? null : addLine(base, ids("line"), from, target.end);
      case "loose":
        // The loose end of another line comes to the start of this one.
        return setEnd(base, target.line, target.which, from);
      case "line": {
        const id = ids("line");
        const split = splitLine(base, target.line, target.at, ids);
        return split ? addLine(split.doc, id, from, { junction: split.junction }) : null;
      }
      case "point":
        return same(target.at, fromAt) ? null : addLine(base, ids("line"), from, { point: target.at });
    }
  };
  // The preview is the result of a release now. A refused line is still drawn to the pointer, so the hand sees where it is.
  const result = release(previewIds());
  const fallback = addLine(base, PREVIEW_ID, from, { point: target.at });
  const preview = result?.ok ? result.doc : fallback.ok ? fallback.doc : base;
  return {
    preview: self || same(target.at, fromAt) ? base : preview,
    overlay: self ? noOverlay : marks(target),
    target,
    commit: () => release(ctx.ids),
  };
}

/** Move the loose end of a line to a port, a junction, a line, another loose end, or a new position. */
export function planLooseEnd(ctx: Planner, base: Document, lineId: string, which: Which, p: At): LinePlan {
  const target = findTarget(ctx, base, p, lineId);
  if (overExit(base,p.page)) return {preview:base,overlay:noOverlay,target,commit:() => null};
  const release = (ids: IdSource): EditResult | null => {
    switch (target.kind) {
      case "port":
      case "junction":
        return setEnd(base, lineId, which, target.end);
      case "loose":
        return joinLooseEnds(base, lineId, which, target.line, target.which);
      case "line": {
        const split = splitLine(base, target.line, target.at, ids);
        return split ? setEnd(split.doc, lineId, which, { junction: split.junction }) : null;
      }
      case "point":
        return setEnd(base, lineId, which, { point: target.at });
    }
  };
  // The preview is the result of a release now, so the route does not change at the release.
  const result = release(previewIds());
  const fallback = setEnd(base, lineId, which, { point: target.at });
  return {
    preview: result?.ok ? result.doc : fallback.ok ? fallback.doc : base,
    overlay: marks(target),
    target,
    commit: () => release(ctx.ids),
  };
}

/**
 * The line of a one-port part, if a drag from this port moves that line.
 * A one-port part keeps one line: a drag from its port moves the far end of
 * the line and does not add a second line.
 */
export function lineToMove(doc: Document, port: PortEnd): { line: string; which: Which } | undefined {
  const part = findPart(doc, port.part);
  const line = linesAt(doc, port)[0];
  if (!line || !part || exitId(line.from) || exitId(line.to) || partType(part, doc).ports.length !== 1) return undefined;
  return { line: line.id, which: sameEnd(line.from, port) ? "to" : "from" };
}

/**
 * The document in which the far end of the line of a one-port part is off
 * what it was connected to, and at `at`. What it leaves is cleaned up, so the
 * run that it was on is one line again. Move the end with `planLooseEnd`.
 */
export const reconnectBase = detachEnd;

/** Keep any joins made by detaching the old end until the user finishes the connection. */
export function reconnectPlan(doc: Document, lineId: string, which: Which, at: Vec) {
  const joins: LineJoin[] = [];
  const base = reconnectBase(doc, lineId, which, at, (join) => joins.push(join));
  return (ctx: Planner, p: At): LinePlan => {
    const plan = planLooseEnd(ctx, base, lineId, which, p);
    if (!joins.length) return plan;
    return { ...plan, commit() {
      const result = plan.commit();
      return result?.ok ? { ...result, joins: [...joins, ...(result.joins ?? [])] } : result;
    } };
  };
}

function lineGesture(app: App, plan: (p: Pointer) => LinePlan, quiet = false): Gesture {
  let last: LinePlan | null = null;
  return {
    cursor: "crosshair",
    update(p: Pointer) {
      last = plan(p);
      app.show(last.preview, last.overlay);
    },
    finish() {
      const result = last?.commit();
      if (!result) return;
      if (result.ok) app.commit(result.doc, undefined, result.joins);
      // A line moved back to its own port is not an error: nothing changes.
      else if (!quiet || result.reason !== "same-end") app.message(refusals[result.reason]);
    },
  };
}

/** Drag from a port to draw a line. */
export function connectGesture(app: App, from: PortEnd, fromAt: Vec): Gesture {
  const base = app.canvasDoc;
  return lineGesture(app, (p) => planConnect(app, base, from, fromAt, p));
}

/** Drag from the port of a one-port part that has its line: the far end of the line follows the pointer. */
export function reconnectGesture(app: App, lineId: string, which: Which, at: Vec): Gesture {
  const plan = reconnectPlan(app.canvasDoc, lineId, which, at);
  return lineGesture(app, (p) => plan(app, p), true);
}

/** Drag a loose end to a port, a junction, a line, another loose end, or a new position. */
export function looseEndGesture(app: App, lineId: string, which: Which): Gesture {
  const base = app.canvasDoc;
  return lineGesture(app, (p) => planLooseEnd(app, base, lineId, which, p));
}

/** What the page says after two pipes became one. */
export const MERGED = "The two pipes are one pipe where they ran along each other.";

/** Drag one segment of a line across itself. On a pipe from the same junction, the two pipes merge. */
export function segmentGesture(app: App, hit: LineHit, grab: Vec): Gesture {
  const base = app.canvasDoc;
  const axis = hit.horizontal ? 1 : 0;          // a horizontal segment moves in y
  const start = hit.from[axis];
  const beside = besides(base, hit.id, Infinity).filter(n => n.segment === hit.segment && n.offset);
  let preview = base, merge: number | undefined;
  return {
    cursor: hit.horizontal ? "ns-resize" : "ew-resize",
    update(p: Pointer) {
      const raw = start + p.page[axis] - grab[axis];
      let offset = (freeDrag(p.alt) ? Math.round(raw) : snapToGrid(raw)) - start;
      // The pipe takes the place of a pipe that it can merge with, also when that pipe is not on the grid.
      const near = beside.filter(n => Math.abs(n.offset - raw + start) <= LINE_TARGET_REACH / app.view.scale)
        .sort((a, b) => Math.abs(a.offset - raw + start) - Math.abs(b.offset - raw + start))[0];
      const merged = near && mergeMoved(base, hit.id, hit.segment, near.offset, previewIds());
      merge = merged && near.offset;
      if (near && merged) offset = near.offset;
      preview = merged ?? (findLine(base, hit.id) ? moveSegment(base, hit.id, hit.segment, offset) : base);
      app.show(preview, merged && findLine(merged, hit.id) ? { ...noOverlay, targetLines: [hit.id] } : noOverlay);
    },
    finish() {
      const joins: LineJoin[] = [];
      const merged = merge !== undefined && mergeMoved(base, hit.id, hit.segment, merge, app.ids, (join) => joins.push(join));
      if (merged) app.commit(merged, undefined, joins, [MERGED]); else app.commit(preview);
    },
  };
}
