// Dragging parts, junctions and whole selections: snapping, docking a port on
// a loose end or on another port, inserting into a line, and the gauge tee.
// The same plan serves a part that moves and a new part from the palette.

import type { Document, Part, PartTypeId, Selection, Vec } from "../core/model";
import { findJunction, findPart } from "../core/model";
import { looseEnds, partIsFree, portIsFree } from "../core/connect";
import type { LooseEnd } from "../core/connect";
import { addPart, dockPorts, idSource, insertPart, moveItems, setEnd, teePart } from "../core/edit";
import { add, distance, lineRoute, nearestOnRoute, partPorts, snapPoint, sub } from "../core/geometry";
import type { WorldPort } from "../core/geometry";
import { partType } from "../core/parts";
import type { App, Overlay } from "./app";
import { noOverlay } from "./app";
import type { Gesture, Pointer } from "./gesture";
import type { AlignState } from "./snap";
import { ACQUIRE, alignedSnap, alignmentPoints } from "./snap";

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
}

export interface Plan {
  readonly preview: Document;
  readonly overlay: Overlay;
  /** The document to commit if the pointer is released now. */
  commit(): Document;
}

export function makeDrag(base: Document, moved: Selection, anchor: Anchor | null): Drag {
  const part = anchor?.kind === "part" ? findPart(base, anchor.id) : undefined;
  const junction = anchor?.kind === "junction" ? findJunction(base, anchor.id) : undefined;
  const origin: Vec = part?.at ?? junction?.at ?? [0, 0];
  const offsets: Vec[] = part ? [[0, 0], ...partPorts(part).map((port) => sub(port.at, part.at))] : [[0, 0]];
  const alone = moved.parts.length === 1 && moved.junctions.length === 0 && moved.lines.length === 0;
  return {
    base, moved, anchor, origin, offsets,
    statics: alignmentPoints(base, moved),
    align: { x: null, y: null },
    single: part && alone ? part : null,
  };
}

const scratch = idSource(); // IDs for trial edits that are thrown away

/** The nearest line to a point within `reach`, among lines that the part is not on. */
function lineNear(doc: Document, p: Vec, reach: number): string | undefined {
  let best: string | undefined, bestD = reach;
  for (const line of doc.lines) {
    const hit = nearestOnRoute(lineRoute(doc, line), p);
    if (hit && hit.distance <= bestD) { best = line.id; bestD = hit.distance; }
  }
  return best;
}

/** `rawAt` is where the pointer puts the anchor. Without an anchor it is the offset of the drag. */
export function planDrag(app: App, drag: Drag, rawAt: Vec, alt: boolean): Plan {
  const { base, moved, single } = drag;
  const scale = app.view.scale;
  const reach = ACQUIRE / scale;
  const snapped = drag.anchor
    ? alignedSnap(rawAt, drag.offsets, drag.statics, scale, drag.align, alt)
    : { at: alt ? rawAt : snapPoint(rawAt), guides: [] };
  const preview = moveItems(base, moved, sub(snapped.at, drag.origin));
  const plain: Plan = { preview, overlay: { ...noOverlay, guides: snapped.guides }, commit: () => preview };
  if (!single) return plain;

  const rawPorts = partPorts({ ...single, at: rawAt });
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
      preview: docked,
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
      for (const other of partPorts(part)) {
        const d = distance(port.at, other.at);
        if (d <= reach && (!dock || d < dock.d) && portIsFree(base, part.id, other.name)) dock = { port, part: part.id, other, d };
      }
    }
  }
  if (dock) {
    const { port, part, other } = dock;
    return {
      preview,
      overlay: { ...noOverlay, targets: [other.at] },
      commit: () => dockPorts(preview, single.id, port.name, part, other.name, app.ids) ?? preview,
    };
  }

  // 3. A two-port part with no connections on a line: it goes into the line on release.
  const ports = partType(single.type).ports.length;
  if (ports === 2 && partIsFree(base, single.id)) {
    const line = lineNear(base, rawAt, reach);
    if (line && insertPart(preview, single.id, line, rawAt, scratch)) {
      return {
        preview,
        overlay: { ...noOverlay, targetLines: [line] },
        commit: () => insertPart(preview, single.id, line, rawAt, app.ids) ?? preview,
      };
    }
  }

  // 4. The free port of a one-port part on a line: a tee on release.
  const only = free[0];
  if (ports === 1 && only) {
    const line = lineNear(base, only.at, reach);
    if (line && teePart(preview, single.id, line, only.at, scratch)) {
      return {
        preview,
        overlay: { ...noOverlay, targetLines: [line] },
        commit: () => teePart(preview, single.id, line, only.at, app.ids) ?? preview,
      };
    }
  }
  return plain;
}

/** Drag the selection. `grab` is the page point where the drag started. */
export function moveGesture(app: App, grab: Vec, moved: Selection, anchor: Anchor | null): Gesture {
  const drag = makeDrag(app.doc, moved, anchor);
  let plan: Plan | null = null;
  return {
    cursor: "grabbing",
    update(p: Pointer) {
      plan = planDrag(app, drag, add(drag.origin, sub(p.page, grab)), p.alt);
      app.show(plan.preview, plan.overlay);
    },
    finish() { if (plan) app.commit(plan.commit()); },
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

export function newPart(app: App, type: PartTypeId): NewPart {
  const id = app.ids("part");
  const base = addPart(app.doc, { id, type, at: [0, 0], angle: 0 });
  const drag = makeDrag(base, { parts: [id], junctions: [], lines: [] }, { kind: "part", id });
  return { id, type, doc: app.doc, plan: (at, alt) => planDrag(app, drag, at, alt) };
}
