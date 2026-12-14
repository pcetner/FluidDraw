// Item 6 of the connection fixes: random sequences of edits through the
// planning functions that the gestures use. After every edit the document
// must keep the rules below. A failure prints the seed and the shortest
// sequence found that still fails.
//
// FUZZ_SEEDS=2000 npm test   runs more sequences.
// FUZZ_FROM=1234 FUZZ_SEEDS=1 npm test   runs one seed again.

import { describe, expect, it } from "vitest";
import type { Document, End, Line, PartTypeId, PortEnd, Selection, Vec } from "../src/core/model";
import { emptyDocument, isPortEnd } from "../src/core/model";
import { linesAt, looseEnds, sameEnd } from "../src/core/connect";
import type { IdSource } from "../src/core/edit";
import { deleteItems, idSource, moveSegment, turnParts } from "../src/core/edit";
import { grow, partBounds, partPorts, rectsOverlap, resolveEnd, routeIsBroken, routeLength, same, simplify } from "../src/core/geometry";
import { partType } from "../src/core/parts";
import { conflictsOf, isBlocked, isUserRouted, lineRoute } from "../src/core/route";
import { runPoints, tapOf } from "../src/core/slide";
import { lineToMove, planConnect, planLooseEnd, reconnectBase } from "../src/editor/drag-lines";
import { makeDrag, newPart, planDrag } from "../src/editor/drag-parts";
import { clearRouteExists, entersRect, overlaps, throughBodies } from "./clear";
import { deepFreeze, routeProblem } from "./helpers";

// ------------------------------------------------------------- operations

/** Where a dragged line end is released. "free-port" is a port with no line, if there is one. */
type Target =
  | { readonly on: "port" | "free-port" | "junction" | "line" | "loose"; readonly pick: number; readonly t: number }
  | { readonly on: "page"; readonly at: Vec };

type Op =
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
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TYPES: readonly PartTypeId[] = ["pump", "ball-valve", "pressure-gauge"];
const WIDTH = 360, HEIGHT = 240;

function randomOps(seed: number): Op[] {
  const r = random(seed);
  const int = (lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
  const type = (): PartTypeId => TYPES[int(0, 2)]!;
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

interface State { doc: Document; readonly history: Document[]; readonly ids: IdSource }

const pickFrom = <T>(list: readonly T[], pick: number): T | undefined => list[Math.floor(pick * list.length)];
const allPorts = (doc: Document): { end: PortEnd; at: Vec }[] =>
  doc.parts.flatMap((part) => partPorts(part).map((port) => ({ end: { part: part.id, port: port.name }, at: port.at })));

/** The ports of one kind. If there is none of that kind, all ports. */
function somePorts(doc: Document, kind: "any" | "free" | "tap"): { end: PortEnd; at: Vec }[] {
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
function apply(state: State, op: Op): Document {
  const { doc, ids } = state;
  const ctx = { view: { scale: 1 }, ids, doc };
  switch (op.kind) {
    case "add": {
      let at = op.at;
      const bounds = partType(op.type).bounds;
      const covered = (p: Vec): boolean => doc.parts.some((part) =>
        rectsOverlap(grow(partBounds(part), 10), { x0: p[0] + bounds.x0, y0: p[1] + bounds.y0, x1: p[0] + bounds.x1, y1: p[1] + bounds.y1 }));
      for (let tries = 0; op.clear && tries < 12 && covered(at); tries++) at = [at[0] + 60, at[1]];
      return newPart(ctx, op.type).plan(at, false).commit();
    }
    case "drop": {
      const line = pickFrom(doc.lines, op.pick);
      const point = line && along(lineRoute(doc, line), op.t);
      if (!point) return doc;
      // A gauge is dropped with its port on the line. Other parts are dropped with their middle on it.
      const at: Vec = op.type === "pressure-gauge" ? [point[0], point[1] - 20] : point;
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

// ------------------------------------------------------------------ rules

const describeLine = (doc: Document, id: string): string => {
  const line = doc.lines.find((l) => l.id === id)!;
  return `${id} ${JSON.stringify(line.from)} -> ${JSON.stringify(line.to)} bends ${JSON.stringify(line.bends)} route ${JSON.stringify(lineRoute(doc, line))}`;
};

/** The document in words, for a failure report. */
function dump(doc: Document): string {
  return [
    ...doc.parts.map((p) => `  part ${p.id} ${p.type} at ${p.at} angle ${p.angle}`),
    ...doc.junctions.map((j) => `  junction ${j.id} at ${j.at}`),
    ...doc.lines.map((l) => `  line ${describeLine(doc, l.id)}${isUserRouted(doc, l) ? " (user route)" : ""}${isBlocked(doc, l) ? " (no clear route)" : ""}`),
  ].join("\n");
}

/** The first rule that the document breaks, or undefined. */
function problem(doc: Document, before: Document, op: Op): string | undefined {
  // Every ID is used once.
  const idList = [...doc.parts, ...doc.junctions, ...doc.lines].map((item) => item.id);
  if (new Set(idList).size !== idList.length) return `an ID is used twice: ${idList.join(" ")}`;

  for (const line of doc.lines) {
    // Every line end resolves.
    const a = resolveEnd(doc, line.from), b = resolveEnd(doc, line.to);
    if (!a || !b) return `an end of line ${line.id} does not resolve`;
    // Routes are orthogonal and clean, and go from end to end.
    const route = lineRoute(doc, line);
    if (same(a.at, b.at)) {
      if (route.length !== 2 || !same(route[0]!, a.at) || !same(route[1]!, a.at)) return `line of no length is not drawn as a point: ${describeLine(doc, line.id)}`;
      continue;
    }
    const flaw = routeProblem(route);
    if (flaw) return `route with a ${flaw}: ${describeLine(doc, line.id)}`;
    if (!same(route[0]!, a.at) || !same(route.at(-1)!, b.at)) return `route does not go from end to end: ${describeLine(doc, line.id)}`;
  }

  // A junction has three lines or more.
  for (const junction of doc.junctions) {
    const count = linesAt(doc, { junction: junction.id }).length;
    if (count < 3) return `junction ${junction.id} has ${count} lines`;
  }

  // A one-port part is connected only through its own port, and a drag from that port adds no second line.
  for (const part of doc.parts) {
    const ports = partType(part.type).ports;
    const own = ports[0];
    if (ports.length !== 1 || !own) continue;
    const end: PortEnd = { part: part.id, port: own.name };
    for (const line of doc.lines) {
      for (const e of [line.from, line.to] as End[]) {
        if (isPortEnd(e) && e.part === part.id && e.port !== own.name) return `line ${line.id} ends on ${part.id} at "${e.port}", which is not its port`;
      }
    }
    const count = linesAt(doc, end).length;
    const had = before.parts.some((p) => p.id === part.id) ? linesAt(before, end).length : 0;
    const fromOther = op.kind === "connect" || op.kind === "move-end" || op.kind === "undo";
    if (count > Math.max(1, had) && !fromOther) return `${part.id} got a second line on its port by "${op.kind}"`;
    if (op.kind === "connect" && had >= 1 && count > had) {
      // The only way to a second line is a drag from another port to this port.
      const from = pickFrom(somePorts(before, op.from), op.pick);
      if (from && sameEnd(from.end, end)) return `a drag from the port of ${part.id} added a second line`;
    }
  }

  // A tap that is dragged slides: the same parts, junctions and lines, and the run keeps its shape.
  if (op.kind === "move-part") {
    const part = pickFrom(before.parts, op.pick);
    const tap = part && tapOf(before, part.id);
    if (part && tap && routeLength(runPoints(before, tap)) >= 20) {
      const names = (d: Document): string => [...d.parts, ...d.junctions, ...d.lines].map((item) => item.id).join(" ");
      if (names(doc) !== names(before)) return `the drag of tap ${part.id} changed the IDs: ${names(before)} -> ${names(doc)}`;
      const after = tapOf(doc, part.id);
      if (!after || after.junction.id !== tap.junction.id) return `${part.id} is not a tap on ${tap.junction.id} after its drag`;
      const was = runPoints(before, tap), is = runPoints(doc, after);
      const j = after.junction.at;
      const on = (run: readonly Vec[]): number => run.slice(1).findIndex((q, i) => {
        const p = run[i]!;
        return (p[0] === q[0] && j[0] === p[0] && j[1] >= Math.min(p[1], q[1]) && j[1] <= Math.max(p[1], q[1]))
          || (p[1] === q[1] && j[1] === p[1] && j[0] >= Math.min(p[0], q[0]) && j[0] <= Math.max(p[0], q[0]));
      });
      if (on(is) < 0) return `the junction of tap ${part.id} is not on its run`;
      // The part does not sit on the run.
      const moved = doc.parts.find((p) => p.id === part.id)!;
      const sits = was.slice(1).some((q, i) => entersRect([was[i]!, q], partBounds(moved)));
      if (sits) return `tap ${part.id} at ${moved.at} sits on its run ${JSON.stringify(was)}`;
      if (JSON.stringify(was) !== JSON.stringify(is)) {
        // One case is allowed: with the junction at its new place, the old shape takes one of the two
        // lines through the body of its own part, or back over itself. Such a route is repaired.
        const at = on(was);
        if (at < 0) return `the junction of tap ${part.id} left the run: ${JSON.stringify(was)} -> ${JSON.stringify(j)}`;
        const farA = resolveEnd(doc, sameEnd(after.a.from, { junction: after.junction.id }) ? after.a.to : after.a.from)!;
        const farB = resolveEnd(doc, sameEnd(after.b.from, { junction: after.junction.id }) ? after.b.to : after.b.from)!;
        const here = { at: j, dir: null, body: null };
        const head = simplify([...was.slice(0, at + 1), j]), tail = simplify([j, ...was.slice(at + 1)]);
        // Another is that the old shape goes through the body of a part. The automatic route then keeps clear.
        const enters = (route: readonly Vec[], line: Line): boolean => doc.parts.some((p) => {
          const own = [line.from, line.to].some((end) => isPortEnd(end) && end.part === p.id);
          return route.slice(1).some((q, i) => entersRect([route[i]!, q], partBounds(p), own ? 1 : 0));
        });
        const body = enters(head, after.a) || enters(tail, after.b);
        if (!body && !routeIsBroken(head, farA, here) && !routeIsBroken(tail, here, farB)) {
          return `the drag of tap ${part.id} changed the run: ${JSON.stringify(was)} -> ${JSON.stringify(is)}`;
        }
      }
    }
  }

  // An automatic line does not lie on another line or go through a body, unless the router found no clear route.
  for (const [x, y] of overlaps(doc)) {
    const excused = (isUserRouted(doc, x) && isUserRouted(doc, y)) || isBlocked(doc, x) || isBlocked(doc, y);
    if (!excused) return `lines lie on each other:\n  ${describeLine(doc, x.id)}\n  ${describeLine(doc, y.id)}`;
  }
  for (const { line, part } of throughBodies(doc)) {
    // A line of no length, between two ports at one place, has no route to choose.
    if (same(resolveEnd(doc, line.from)!.at, resolveEnd(doc, line.to)!.at)) continue;
    if (!isUserRouted(doc, line) && !isBlocked(doc, line)) return `line goes through ${part}: ${describeLine(doc, line.id)}`;
  }
  // Where the router found no clear route, there is none: a plain search over every grid point finds none too.
  for (const line of doc.lines) {
    if (isBlocked(doc, line) && clearRouteExists(doc, line)) {
      return `the router found no clear route (${conflictsOf(doc, line).join("; ")}) and one exists: ${describeLine(doc, line.id)}\n`
        + `  parts ${JSON.stringify(doc.parts.map((q) => [q.id, q.type, q.at, q.angle]))}\n`
        + `  other routes ${doc.lines.filter((l) => l !== line).map((l) => JSON.stringify(lineRoute(doc, l))).join(" ")}`;
    }
  }
  return undefined;
}

/** Run a sequence. Gives the first problem, with the step at which it shows, or undefined. */
const env = (name: string, fallback: number): number => {
  const value = Number((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

interface Stats { lines: number; blocked: number; steps: number; changed: number; junctions: number; user: number; why: Record<string, number> }

function run(ops: readonly Op[], stats?: Stats): string | undefined {
  const state: State = { doc: deepFreeze({ ...emptyDocument }), history: [], ids: idSource() };
  for (const [step, op] of ops.entries()) {
    const before = state.doc;
    let next: Document;
    try {
      // Every document is frozen, so an operation that changes its input throws here.
      next = deepFreeze(apply(state, op));
    } catch (error) {
      return `step ${step} ${JSON.stringify(op)} threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`;
    }
    if (op.kind !== "undo" && next !== before) state.history.push(before);
    state.doc = next;
    let flaw: string | undefined;
    try {
      flaw = problem(next, before, op);
    } catch (error) {
      flaw = `the check threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`;
    }
    if (flaw) return `step ${step} ${JSON.stringify(op)}: ${flaw}\nbefore the step:\n${dump(before)}\nafter the step:\n${dump(next)}`;
    if (stats) {
      stats.steps++;
      if (next !== before) stats.changed++;
      stats.junctions += next.junctions.length;
      stats.user += next.lines.filter((line) => isUserRouted(next, line)).length;
      stats.lines += next.lines.length;
      for (const line of next.lines) {
        if (!isBlocked(next, line)) continue;
        stats.blocked++;
        for (const why of new Set(conflictsOf(next, line).map((note) => note.replace(/ (at|from) .*/, "")))) {
          stats.why[why] = (stats.why[why] ?? 0) + 1;
        }
      }
    }
  }
  return undefined;
}

/** Take operations away while the sequence still fails. */
function shorten(ops: readonly Op[]): Op[] {
  let current = [...ops];
  for (let changed = true; changed;) {
    changed = false;
    for (let i = current.length - 1; i >= 0; i--) {
      const trial = [...current.slice(0, i), ...current.slice(i + 1)];
      if (run(trial)) { current = trial; changed = true; }
    }
  }
  return current;
}

describe("item 6: random sequences of edits", () => {
  const from = env("FUZZ_FROM", 1), count = env("FUZZ_SEEDS", 400);

  it(`keeps the rules through ${count} sequences of 15 to 25 operations`, () => {
    const stats: Stats = { lines: 0, blocked: 0, steps: 0, changed: 0, junctions: 0, user: 0, why: {} };
    const failures: string[] = [];
    for (let seed = from; seed < from + count && failures.length < 3; seed++) {
      const ops = randomOps(seed);
      expect(ops.length).toBeGreaterThanOrEqual(15);
      expect(ops.length).toBeLessThanOrEqual(25);
      if (!run(ops, stats)) continue;
      const short = shorten(ops);
      failures.push(`seed ${seed}, shortened from ${ops.length} to ${short.length} operations:\n${short.map((op) => `  ${JSON.stringify(op)}`).join("\n")}\n${run(short)}`);
    }
    console.log(`random edits: ${count} sequences, ${stats.steps} operations of which ${stats.changed} changed the document. `
      + `Line states ${stats.lines}: ${stats.user} user-routed, ${stats.blocked} with no clear route `
      + `(${(100 * stats.blocked / Math.max(1, stats.lines)).toFixed(1)}%). Junction states ${stats.junctions}. Why no clear route: ${JSON.stringify(stats.why)}`);
    if (failures.length) throw new Error(`\n${failures.join("\n\n")}`);
  }, 60_000 + count * 200);

  it("the same seed gives the same sequence", () => {
    expect(randomOps(7)).toEqual(randomOps(7));
    expect(randomOps(7)).not.toEqual(randomOps(8));
  });
});
