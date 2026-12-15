// Random sequences of edits, made through the planning functions that the
// gestures use. The same seed always gives the same sequence. Several tests
// use them to get documents that the editor can make.

import type { Document, PartTypeId, PortEnd, Selection, Vec } from "../src/core/model";
import { emptyDocument } from "../src/core/model";
import { linesAt, looseEnds } from "../src/core/connect";
import type { IdSource } from "../src/core/edit";
import { deleteItems, idSource, moveSegment, turnParts } from "../src/core/edit";
import { grow, partBounds, partPorts, rectsOverlap } from "../src/core/geometry";
import { partType, partTypes, styles } from "../src/core/parts";
import { lineRoute } from "../src/core/route";
import { NEW_DRAWING_FLUIDS } from "../src/core/names";
import { lineToMove, planConnect, planLooseEnd, reconnectBase } from "../src/editor/drag-lines";
import { normalPositionsOf, positionsOf } from "../src/core/parts";
import type { App } from "../src/editor/app";
import { makeDrag, newPart, planDrag } from "../src/editor/drag-parts";
import { chooseStyle } from "../src/editor/style-actions";
import { addNewState, duplicate, followAgain, move, remove, rename, setNormalPosition, setPositions } from "../src/editor/state-actions";

// ------------------------------------------------------------- operations

/** Where a dragged line end is released. "free-port" is a port with no line, if there is one. */
type Target =
  | { readonly on: "port" | "free-port" | "junction" | "line" | "loose"; readonly pick: number; readonly t: number }
  | { readonly on: "page"; readonly at: Vec };

export type Op =
  /** With `clear`, the part goes to the first place to the right that is not on another part. */
  | { readonly kind: "add"; readonly type: PartTypeId; readonly at: Vec; readonly clear: boolean }
  | { readonly kind: "drop"; readonly type: PartTypeId; readonly pick: number; readonly t: number }
  | { readonly kind: "move-part"; readonly pick: number; readonly path: readonly Vec[] }
  | { readonly kind: "move-junction"; readonly pick: number; readonly path: readonly Vec[] }
  /** A drag from a port: any port, a port with no line, or the port of a one-port part that has its line. */
  | { readonly kind: "connect"; readonly from: "any" | "free" | "tap"; readonly pick: number; readonly to: Target }
  | { readonly kind: "move-end"; readonly pick: number; readonly to: Target }
  | { readonly kind: "segment"; readonly pick: number; readonly t: number; readonly offset: number }
  | { readonly kind: "turn"; readonly pick: number; readonly by: 90 | -90 }
  | { readonly kind: "delete"; readonly what: "part" | "junction" | "line"; readonly pick: number }
  | { readonly kind: "undo" };

/** A small random number generator with a seed (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Every part type. */
const TYPES: readonly PartTypeId[] = partTypes.map((type) => type.type);
const WIDTH = 360, HEIGHT = 240;

export function randomOps(seed: number, types = TYPES): Op[] {
  const r = random(seed);
  const int = (lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
  const type = (): PartTypeId => types[int(0, types.length - 1)]!;
  const grid = (): Vec => [int(0, WIDTH / 10) * 10, int(0, HEIGHT / 10) * 10];
  const offsets = (): Vec[] => Array.from({ length: int(1, 4) }, (): Vec => [int(-160, 160), int(-120, 120)]);
  const target = (): Target => {
    const on = (["port", "free-port", "free-port", "junction", "line", "line", "loose", "page"] as const)[int(0, 7)]!;
    return on === "page" ? { on, at: [int(0, WIDTH), int(0, HEIGHT)] } : { on, pick: r(), t: r() };
  };
  const ops: Op[] = [];
  const count = int(15, 25);
  // Three parts and a line first, so that the other operations have something to work on.
  for (let i = 0; i < 3; i++) ops.push({ kind: "add", type: type(), at: grid(), clear: true });
  ops.push({ kind: "connect", from: "free", pick: r(), to: { on: "free-port", pick: r(), t: r() } });
  while (ops.length < count) {
    const roll = r();
    if (roll < 0.10) ops.push({ kind: "add", type: type(), at: grid(), clear: r() < 0.85 });
    else if (roll < 0.25) ops.push({ kind: "drop", type: type(), pick: r(), t: r() });
    else if (roll < 0.45) ops.push({ kind: "move-part", pick: r(), path: offsets() });
    else if (roll < 0.57) ops.push({ kind: "move-junction", pick: r(), path: offsets() });
    else if (roll < 0.75) ops.push({ kind: "connect", from: (["free", "free", "tap", "tap", "any"] as const)[int(0, 4)]!, pick: r(), to: target() });
    else if (roll < 0.80) ops.push({ kind: "move-end", pick: r(), to: target() });
    else if (roll < 0.84) ops.push({ kind: "segment", pick: r(), t: r(), offset: int(-6, 6) * 10 });
    else if (roll < 0.91) ops.push({ kind: "turn", pick: r(), by: r() < 0.5 ? 90 : -90 });
    else if (roll < 0.97) ops.push({ kind: "delete", what: (["part", "junction", "line"] as const)[int(0, 2)]!, pick: r() });
    else ops.push({ kind: "undo" });
  }
  return ops;
}

// ------------------------------------------------------------ application

export interface State { doc: Document; readonly history: Document[]; readonly ids: IdSource }

export const pickFrom = <T>(list: readonly T[], pick: number): T | undefined => list[Math.floor(pick * list.length)];
const allPorts = (doc: Document): { end: PortEnd; at: Vec }[] =>
  doc.parts.flatMap((part) => partPorts(part, doc).map((port) => ({ end: { part: part.id, port: port.name }, at: port.at })));

/** The ports of one kind. If there is none of that kind, all ports. */
export function somePorts(doc: Document, kind: "any" | "free" | "tap"): { end: PortEnd; at: Vec }[] {
  const all = allPorts(doc);
  const chosen = all.filter((port) =>
    kind === "free" ? linesAt(doc, port.end).length === 0 : kind === "tap" ? lineToMove(doc, port.end) !== undefined : true);
  return chosen.length ? chosen : all;
}

/** A point at fraction t along a route. */
function along(route: readonly Vec[], t: number): Vec | undefined {
  const i = Math.min(route.length - 2, Math.floor(t * (route.length - 1)));
  const p = route[i], q = route[i + 1];
  if (!p || !q) return undefined;
  const f = (t * (route.length - 1)) % 1;
  return [Math.round(p[0] + (q[0] - p[0]) * f), Math.round(p[1] + (q[1] - p[1]) * f)];
}

/** Where the pointer is released for a target. Undefined if the document has no such thing. */
function targetPoint(doc: Document, to: Target): Vec | undefined {
  switch (to.on) {
    case "page": return to.at;
    case "port": return pickFrom(allPorts(doc), to.pick)?.at;
    case "free-port": return pickFrom(somePorts(doc, "free"), to.pick)?.at;
    case "junction": return pickFrom(doc.junctions, to.pick)?.at;
    case "loose": return pickFrom(looseEnds(doc), to.pick)?.at;
    case "line": {
      const line = pickFrom(doc.lines, to.pick);
      return line && along(lineRoute(doc, line), to.t);
    }
  }
}

const only = (kind: keyof Selection, id: string): Selection =>
  ({ parts: [], junctions: [], lines: [], [kind]: [id] });

/** Do one operation as the page does it. Gives the new document, or the same one if the operation does not apply. */
export function apply(state: State, op: Op): Document {
  const { doc, ids } = state;
  const ctx = { view: { scale: 1 }, ids, doc };
  switch (op.kind) {
    case "add": {
      let at = op.at;
      const bounds = partType(op.type, doc).bounds;
      const covered = (p: Vec): boolean => doc.parts.some((part) =>
        rectsOverlap(grow(partBounds(part, doc), 10), { x0: p[0] + bounds.x0, y0: p[1] + bounds.y0, x1: p[0] + bounds.x1, y1: p[1] + bounds.y1 }));
      for (let tries = 0; op.clear && tries < 12 && covered(at); tries++) at = [at[0] + 60, at[1]];
      return newPart(ctx, op.type).plan(at, false).commit();
    }
    case "drop": {
      const line = pickFrom(doc.lines, op.pick);
      const point = line && along(lineRoute(doc, line), op.t);
      if (!point) return doc;
      // A part with one port, such as a gauge, is dropped with its port on the line. Other parts are dropped with their middle on it.
      const ports = partType(op.type, doc).ports;
      const at: Vec = ports.length === 1 ? [point[0] - ports[0]!.at[0], point[1] - ports[0]!.at[1]] : point;
      return newPart(ctx, op.type).plan(at, false).commit();
    }
    case "move-part": {
      const part = pickFrom(doc.parts, op.pick);
      if (!part) return doc;
      const drag = makeDrag(doc, only("parts", part.id), { kind: "part", id: part.id });
      let plan = planDrag(ctx, drag, part.at, false);
      for (const offset of op.path) plan = planDrag(ctx, drag, [part.at[0] + offset[0], part.at[1] + offset[1]], false);
      return plan.commit();
    }
    case "move-junction": {
      const junction = pickFrom(doc.junctions, op.pick);
      if (!junction) return doc;
      const drag = makeDrag(doc, only("junctions", junction.id), { kind: "junction", id: junction.id });
      let plan = planDrag(ctx, drag, junction.at, false);
      for (const offset of op.path) plan = planDrag(ctx, drag, [junction.at[0] + offset[0], junction.at[1] + offset[1]], false);
      return plan.commit();
    }
    case "connect": {
      const from = pickFrom(somePorts(doc, op.from), op.pick);
      const page = targetPoint(doc, op.to);
      if (!from || !page) return doc;
      const move = lineToMove(doc, from.end);
      const result = move
        ? planLooseEnd(ctx, reconnectBase(doc, move.line, move.which, from.at), move.line, move.which, { page, alt: false }).commit()
        : planConnect(ctx, doc, from.end, from.at, { page, alt: false }).commit();
      return result?.ok ? result.doc : doc;
    }
    case "move-end": {
      const end = pickFrom(looseEnds(doc), op.pick);
      const page = targetPoint(doc, op.to);
      if (!end || !page) return doc;
      const result = planLooseEnd(ctx, doc, end.line, end.which, { page, alt: false }).commit();
      return result?.ok ? result.doc : doc;
    }
    case "segment": {
      const line = pickFrom(doc.lines, op.pick);
      if (!line) return doc;
      const segments = lineRoute(doc, line).length - 1;
      return segments > 0 ? moveSegment(doc, line.id, Math.floor(op.t * segments), op.offset) : doc;
    }
    case "turn": {
      const part = pickFrom(doc.parts, op.pick);
      return part ? turnParts(doc, [part.id], op.by) : doc;
    }
    case "delete": {
      const kind = op.what === "part" ? "parts" : op.what === "junction" ? "junctions" : "lines";
      const item = pickFrom<{ readonly id: string }>(doc[kind], op.pick);
      return item ? deleteItems(doc, only(kind, item.id)) : doc;
    }
    case "undo":
      return state.history.pop() ?? doc;
  }
}

/** Give a newly drawn pipe a reproducible set of typed values. A split inherits its data in the edit itself. */
export function fillNewPipes(doc: Document, before: Document, seed: number): Document {
  const r = random(seed), ids = new Set(before.lines.map((line) => line.id));
  let changed = false;
  const lines = doc.lines.map((line) => {
    if (ids.has(line.id) || line.size) return line;
    changed = true;
    const n = 1 + Math.floor(r() * 110);
    const fluid = pickFrom(NEW_DRAWING_FLUIDS, r())!.id;
    return {
      ...line, fluid: line.fluid ?? fluid,
      size: [{ value: `${n}.00 mm`, marks: ["design"] }],
      ...(r() < 0.7 ? { material: [{ value: r() < 0.5 ? "Copper" : "316 steel", marks: [] }] } : {}),
      ...(r() < 0.6 ? { pressureRating: [{ value: `${n + 3}.0 bar g`, marks: r() < 0.3 ? ["measured"] : [] }] } : {}),
      pressure: [{ value: `${n}.0 psig`, marks: ["design"] }, { value: `${n - 1}.00 PSI`, marks: ["measured", "approximate"] }],
      length: [{ value: `1 ${n}/128 ft`, marks: [] }],
    };
  });
  return changed ? { ...doc, lines } : doc;
}

/** The document after each operation of the sequence of a seed. Undo steps go back as the page does. */
export function randomDocuments(seed: number, types = TYPES): Document[] {
  const state: State = { doc: { ...emptyDocument }, history: [], ids: idSource() };
  const out: Document[] = [];
  for (const [step, op] of randomOps(seed, types).entries()) {
    const made = apply(state, op);
    const next = op.kind === "undo" ? made : fillNewPipes(made, state.doc, seed * 101 + step);
    if (op.kind !== "undo" && next !== state.doc) state.history.push(state.doc);
    state.doc = next;
    out.push(next);
  }
  return out;
}

// ------------------------------------------------------------------ states

/** An operation on the states. `state` and `pick` are fractions that choose a state and a part. */
export type StateOp =
  | { readonly kind: "set-position"; readonly state: number; readonly pick: number; readonly position: number }
  | { readonly kind: "follow"; readonly state: number; readonly pick: number }
  | { readonly kind: "add-state" }
  | { readonly kind: "duplicate-state"; readonly state: number }
  | { readonly kind: "delete-state"; readonly state: number }
  | { readonly kind: "move-state"; readonly state: number; readonly by: -1 | 1 }
  | { readonly kind: "rename-state"; readonly state: number; readonly name: number }
  | { readonly kind: "normal"; readonly pick: number; readonly value: number }
  /** The choice of a symbol style. It can be the style that the drawing has. */
  | { readonly kind: "style"; readonly pick: number };

export type AnyOp = Op | StateOp;

const STATE_KINDS = new Set(["set-position", "follow", "add-state", "duplicate-state", "delete-state", "move-state", "rename-state", "normal", "style"]);
export const isStateOp = (op: AnyOp): op is StateOp => STATE_KINDS.has(op.kind);

/**
 * The sequence of `randomOps` for the seed, with operations on the states
 * between its operations. The operations on the drawing are the same and in
 * the same order, so the drawing goes through the same documents.
 */
export function randomOpsWithStates(seed: number, types = TYPES): AnyOp[] {
  const r = random((seed * 2654435761) ^ 0x5bd1e995);
  const stateOp = (): StateOp => {
    const roll = r();
    if (roll < 0.34) return { kind: "set-position", state: r(), pick: r(), position: r() };
    if (roll < 0.46) return { kind: "follow", state: r(), pick: r() };
    if (roll < 0.60) return { kind: "add-state" };
    if (roll < 0.68) return { kind: "duplicate-state", state: r() };
    if (roll < 0.76) return { kind: "delete-state", state: r() };
    if (roll < 0.84) return { kind: "move-state", state: r(), by: r() < 0.5 ? -1 : 1 };
    if (roll < 0.89) return { kind: "rename-state", state: r(), name: r() };
    if (roll < 0.95) return { kind: "normal", pick: r(), value: r() };
    return { kind: "style", pick: r() };
  };
  const ops: AnyOp[] = [];
  for (const op of randomOps(seed, types)) {
    ops.push(op);
    // No state operation before the first parts are there.
    if (ops.length < 3) continue;
    for (let more = r(); more < 0.5; more = r() + 0.2) ops.push(stateOp());
  }
  return ops;
}

const NAMES = ["Drain mode", "Fill", "Flush", "Start", "Standby", "Default State", "State 2", " ", ""];

/**
 * Do one operation on the page state, as the page does it: an operation on
 * the drawing is one commit, "undo" is the undo of the page, and an operation
 * on the states runs the command of the state bar or of the position card.
 * Returns the ID of a state that the operation made, if it made one.
 */
export function applyToApp(app: App, op: AnyOp): string | undefined {
  if (!isStateOp(op)) {
    if (op.kind === "undo") app.undo();
    else app.commit(apply({ doc: app.doc, history: [], ids: app.ids }, op));
    return undefined;
  }
  const state = "state" in op ? pickFrom(app.states, op.state) : undefined;
  const withPositions = app.doc.parts.filter((part) => positionsOf(part.type, app.doc).length > 0);
  switch (op.kind) {
    case "set-position": {
      const part = pickFrom(withPositions, op.pick);
      if (!state || !part) return undefined;
      app.showState(state.id);
      const position = pickFrom(positionsOf(part.type, app.doc), op.position)!.id;
      const also = setPositions(app, [part], () => position);
      // Half of the time the user keeps the old position in the states that followed.
      if (also && op.position * 10 % 1 < 0.5) also.keepOld();
      return undefined;
    }
    case "follow": {
      const part = pickFrom(withPositions, op.pick);
      if (!state || !part) return undefined;
      app.showState(state.id);
      followAgain(app, [part]);
      return undefined;
    }
    case "add-state":
      return addNewState(app).id;
    case "duplicate-state":
      return state && duplicate(app, state.id)?.id;
    case "delete-state":
      if (state) remove(app, state.id);
      return undefined;
    case "move-state":
      if (state) move(app, state.id, op.by);
      return undefined;
    case "rename-state":
      if (state) rename(app, state.id, pickFrom(NAMES, op.name)!);
      return undefined;
    case "normal": {
      const valves = app.doc.parts.filter((part) => normalPositionsOf(part.type, app.doc).length > 0);
      const part = pickFrom(valves, op.pick);
      if (!part) return undefined;
      const choices = [null, ...normalPositionsOf(part.type, app.doc).map((position) => position.id)];
      setNormalPosition(app, [part], pickFrom(choices, op.value)!);
      return undefined;
    }
    case "style":
      chooseStyle(app, pickFrom(styles, op.pick)!.id);
      return undefined;
  }
}
