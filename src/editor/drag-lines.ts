// Gestures on lines: draw a line from a port, drag a loose end, and move a segment.

import type { Document, End, PortEnd, Vec } from "../core/model";
import { findLine } from "../core/model";
import type { EditResult, Refusal, Which } from "../core/edit";
import { addLine, joinLooseEnds, moveSegment, setEnd, splitLine } from "../core/edit";
import { same, snapPoint, snapToGrid } from "../core/geometry";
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

type Target =
  | { readonly kind: "port"; readonly end: PortEnd; readonly at: Vec }
  | { readonly kind: "junction"; readonly end: End; readonly at: Vec }
  | { readonly kind: "loose"; readonly line: string; readonly which: Which; readonly at: Vec }
  | { readonly kind: "line"; readonly line: string; readonly at: Vec }
  | { readonly kind: "point"; readonly at: Vec };

/** What a dragged line end would connect to at this pointer position. */
function findTarget(app: App, doc: Document, p: Pointer, skipLine?: string): Target {
  const px = 1 / app.view.scale;
  const port = nearestPort(doc, p.page, TARGET_REACH * px);
  if (port) return { kind: "port", end: { part: port.part, port: port.port }, at: port.at };
  const junction = nearestJunction(doc, p.page, TARGET_REACH * px);
  if (junction) return { kind: "junction", end: { junction: junction.id }, at: junction.at };
  const loose = nearestLooseEnd(doc, p.page, TARGET_REACH * px, skipLine);
  if (loose) return { kind: "loose", line: loose.line, which: loose.which, at: loose.at };
  const line = nearestLine(doc, p.page, LINE_TARGET_REACH * px, (id) => id === skipLine);
  if (line) return { kind: "line", line: line.id, at: p.alt ? line.point : alongSegment(line) };
  return { kind: "point", at: p.alt ? p.page : snapPoint(p.page) };
}

/** The hit point moved to the grid along its segment, and kept on the segment. */
function alongSegment(hit: LineHit): Vec {
  const k = hit.horizontal ? 0 : 1;
  const lo = Math.min(hit.from[k], hit.to[k]), hi = Math.max(hit.from[k], hit.to[k]);
  const c = Math.max(lo, Math.min(hi, snapToGrid(hit.point[k])));
  return k === 0 ? [c, hit.point[1]] : [hit.point[0], c];
}

function marks(target: Target): Overlay {
  if (target.kind === "line") return { ...noOverlay, targetLines: [target.line] };
  if (target.kind === "point") return noOverlay;
  return { ...noOverlay, targets: [target.at] };
}

const refusals: Record<Refusal, string> = {
  "duplicate": "A line already joins these two ends.",
  "same-end": "A line cannot start and end at the same place.",
  "missing": "That end is gone.",
};

/** Commit a result, or say why it was refused. */
function settle(app: App, result: EditResult, select?: Iterable<string>): void {
  if (result.ok) app.commit(result.doc, select);
  else app.message(refusals[result.reason]);
}

/** Drag from a port to draw a line. */
export function connectGesture(app: App, from: PortEnd, fromAt: Vec): Gesture {
  const base = app.doc;
  let target: Target = { kind: "point", at: fromAt };
  return {
    cursor: "crosshair",
    update(p: Pointer) {
      target = findTarget(app, base, p);
      const self = target.kind === "port" && target.end.part === from.part && target.end.port === from.port;
      const to: End = target.kind === "port" || target.kind === "junction" ? target.end : { point: target.at };
      // A refused line is still drawn to the pointer, so the hand sees where it is.
      const drawn = addLine(base, PREVIEW_ID, from, to);
      const fallback = addLine(base, PREVIEW_ID, from, { point: target.at });
      const preview = drawn.ok ? drawn.doc : fallback.ok ? fallback.doc : base;
      app.show(self || same(target.at, fromAt) ? base : preview, self ? noOverlay : marks(target));
    },
    finish() {
      const id = (): string => app.ids("line");
      switch (target.kind) {
        case "port":
          if (target.end.part === from.part && target.end.port === from.port) return; // released on its own port
          return settle(app, addLine(base, id(), from, target.end));
        case "junction":
          return settle(app, addLine(base, id(), from, target.end));
        case "loose":
          // The loose end of another line comes to this port.
          return settle(app, setEnd(base, target.line, target.which, from));
        case "line": {
          const split = splitLine(base, target.line, target.at, app.ids);
          if (split) settle(app, addLine(split.doc, id(), from, { junction: split.junction }));
          return;
        }
        case "point":
          if (!same(target.at, fromAt)) settle(app, addLine(base, id(), from, { point: target.at }));
      }
    },
  };
}

/** Drag a loose end to a port, a junction, a line, another loose end, or a new position. */
export function looseEndGesture(app: App, lineId: string, which: Which): Gesture {
  const base = app.doc;
  let target: Target | null = null;
  return {
    cursor: "crosshair",
    update(p: Pointer) {
      target = findTarget(app, base, p, lineId);
      const to: End = target.kind === "port" || target.kind === "junction" ? target.end : { point: target.at };
      const drawn = setEnd(base, lineId, which, to);
      const fallback = setEnd(base, lineId, which, { point: target.at });
      app.show(drawn.ok ? drawn.doc : fallback.ok ? fallback.doc : base, marks(target));
    },
    finish() {
      if (!target) return;
      switch (target.kind) {
        case "port":
        case "junction":
          return settle(app, setEnd(base, lineId, which, target.end));
        case "loose":
          return settle(app, joinLooseEnds(base, lineId, which, target.line, target.which));
        case "line": {
          const split = splitLine(base, target.line, target.at, app.ids);
          if (split) settle(app, setEnd(split.doc, lineId, which, { junction: split.junction }));
          return;
        }
        case "point":
          return settle(app, setEnd(base, lineId, which, { point: target.at }));
      }
    },
  };
}

/** Drag one segment of a line across itself. */
export function segmentGesture(app: App, hit: LineHit, grab: Vec): Gesture {
  const base = app.doc;
  const axis = hit.horizontal ? 1 : 0;          // a horizontal segment moves in y
  const start = hit.from[axis];
  let preview = base;
  return {
    cursor: hit.horizontal ? "ns-resize" : "ew-resize",
    update(p: Pointer) {
      const raw = start + p.page[axis] - grab[axis];
      const offset = (p.alt ? raw : snapToGrid(raw)) - start;
      preview = findLine(base, hit.id) ? moveSegment(base, hit.id, hit.segment, offset) : base;
      app.show(preview);
    },
    finish() { app.commit(preview); },
  };
}
