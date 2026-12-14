// Item 6 of the connection fixes: random sequences of edits through the
// planning functions that the gestures use. After every edit the document
// must keep the rules below. A failure prints the seed and the shortest
// sequence found that still fails.
//
// Step 5: between the edits, the sequence gives lines a fluid, types names,
// and changes the letters, the name style and the number range. After every
// operation all names are different, and a typed name is as the user typed it.
//
// FUZZ_SEEDS=2000 npm test   runs more sequences.
// FUZZ_FROM=1234 FUZZ_SEEDS=1 npm test   runs one seed again.

import { describe, expect, it } from "vitest";
import type { Document, End, Line, PartTypeId, PortEnd, Vec } from "../src/core/model";
import { emptyDocument, isPortEnd } from "../src/core/model";
import { linesAt, sameEnd } from "../src/core/connect";
import { idSource } from "../src/core/edit";
import { partBounds, resolveEnd, routeIsBroken, routeLength, same, simplify } from "../src/core/geometry";
import type { NameStyleId, Names } from "../src/core/names";
import {
  NEW_DRAWING_FLUIDS, DEFAULT_NAMING, namesProblem, numberAgain, partNameProblem, setArea, setFluid, setLetters, setNameStyle, setPartName, settle,
} from "../src/core/names";
import { partType, partTypes } from "../src/core/parts";
import { conflictsOf, isBlocked, isUserRouted, lineRoute } from "../src/core/route";
import { runPoints, tapOf } from "../src/core/slide";
import { clearRouteExists, entersRect, overlaps, throughBodies } from "./clear";
import { deepFreeze, routeProblem } from "./helpers";
import type { Op, State } from "./random-ops";
import { apply, fillNewPipes, pickFrom, random, randomOps, somePorts } from "./random-ops";
import { LINE_FIELDS } from "../src/core/values";
import { cross, threeWay } from "./access-fixtures";

// ------------------------------------------------- names and fluids (step 5)

/** An operation on the names: the fluid of a line, a typed name, or a setting of the names. */
type NameOp =
  | { readonly kind: "fluid"; readonly pick: number; readonly fluid: string | undefined }
  | { readonly kind: "type-name"; readonly pick: number; readonly text: string }
  | { readonly kind: "suggested-name"; readonly pick: number }
  | { readonly kind: "letters"; readonly type: PartTypeId; readonly text: string }
  | { readonly kind: "name-style"; readonly style: NameStyleId }
  | { readonly kind: "area"; readonly area: number }
  | { readonly kind: "number-again" };
type Step = Op | NameOp;

const NAME_KINDS = new Set<string>(["fluid", "type-name", "suggested-name", "letters", "name-style", "area", "number-again"]);
const isNameOp = (op: Step): op is NameOp => NAME_KINDS.has(op.kind);

// Names that are the suggested names of other parts now or later, and letters that two types then share.
const TYPED = ["Main", "main", "BV-002", "WBV-001", "PU-001", "APG-001", "0V1", "0V2", "P-001", "FL-0100"];
const LETTERS = ["BV", "PU", "V", "X", "PG", "TK"];

/** The operations of a seed, with operations on the names between them. The same seed gives the same list. */
function withNameOps(seed: number): Step[] {
  const r = random(seed * 7919 + 13);
  const int = (n: number): number => Math.floor(r() * n);
  const out: Step[] = [];
  for (const [i, op] of randomOps(seed).entries()) {
    out.push(op);
    if (i < 3 || r() > 0.45) continue;
    const roll = r();
    if (roll < 0.34) out.push({ kind: "fluid", pick: r(), fluid: NEW_DRAWING_FLUIDS[int(NEW_DRAWING_FLUIDS.length + 1)]?.id });
    else if (roll < 0.58) out.push({ kind: "type-name", pick: r(), text: TYPED[int(TYPED.length)]! });
    else if (roll < 0.66) out.push({ kind: "suggested-name", pick: r() });
    else if (roll < 0.80) out.push({ kind: "letters", type: partTypes[int(partTypes.length)]!.type, text: LETTERS[int(LETTERS.length)]! });
    else if (roll < 0.88) out.push({ kind: "name-style", style: (["fluiddraw", "isa", "iso"] as const)[int(3)]! });
    else if (roll < 0.94) out.push({ kind: "area", area: int(10) });
    else out.push({ kind: "number-again" });
  }
  return out;
}

/** Do one operation on the names as the page does it. `changed` is the part whose typed name the operation can change. */
function applyName(doc: Document, names: Names, op: NameOp): { doc: Document; names: Names; changed?: string } {
  switch (op.kind) {
    case "fluid": {
      const line = pickFrom(doc.lines, op.pick);
      return { doc: line ? setFluid(doc, line.id, op.fluid).doc : doc, names };
    }
    case "type-name": {
      const part = pickFrom(doc.parts, op.pick);
      // The page refuses a name that another part has.
      if (!part || partNameProblem(doc, names, part.id, op.text)) return { doc, names };
      return { doc: setPartName(doc, part.id, op.text), names, changed: part.id };
    }
    case "suggested-name": {
      const part = pickFrom(doc.parts, op.pick);
      return part ? { doc: setPartName(doc, part.id, undefined), names, changed: part.id } : { doc, names };
    }
    case "letters": return { doc, names: { ...names, naming: setLetters(names.naming, op.type, op.text) } };
    case "name-style": return { doc, names: { ...names, naming: setNameStyle(names.naming, op.style) } };
    case "area": return { doc, names: { ...names, naming: setArea(names.naming, op.area) } };
    case "number-again": return { doc: numberAgain(doc, names), names };
  }
}

/** The first rule of the names that the document breaks, or undefined. `changed`: the part whose typed name the operation changed. */
function nameFlaw(doc: Document, names: Names, before: Document, changed: string | undefined): string | undefined {
  const flaw = namesProblem(doc, names);
  if (flaw) return flaw;
  const old = new Map(before.parts.map((part) => [part.id, part]));
  for (const part of doc.parts) {
    const was = old.get(part.id);
    if (was && part.id !== changed && was.name !== part.name) return `the typed name of part ${part.id} changed from ${JSON.stringify(was.name)} to ${JSON.stringify(part.name)}`;
  }
  return undefined;
}


// ------------------------------------------------------------------ rules

/** Check inheritance before a new pipe gets its test values. This oracle uses ends and IDs, never the value edit helpers. */
function valueFlaw(before: Document, after: Document): string | undefined {
  const old = new Map(before.lines.map((line) => [line.id, line]));
  const removed = before.lines.filter((line) => !after.lines.some((l) => l.id === line.id));
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const at = (end: End) => "part" in end ? end.part : "junction" in end ? end.junction : undefined;
  for (const [index, line] of after.lines.entries()) {
    const was = old.get(line.id);
    if (!was || was === line) continue;
    const sibling = after.lines[index + 1];
    const tail = sibling && !old.has(sibling.id) && was.to !== line.to && at(line.to) !== undefined && at(line.to) === at(sibling.from) ? sibling : undefined;
    // Joining loose ends takes the far end of a removed pipe. Junction cleanup joins its neighbours.
    const partners = removed.filter((l) => [l.from, l.to].includes(tail?.to ?? line.to));
    for (const key of LINE_FIELDS) {
      const expected = (tail || partners.length) && key === "length" ? undefined : was[key];
      if (expected || !partners.length || key === "length") {
        if (!same(line[key], expected)) return `line ${line.id} changed ${key}: ${JSON.stringify(expected)} -> ${JSON.stringify(line[key])}`;
      } else if (partners.length === 1 && !same(line[key], partners[0]![key])) {
        return `line ${line.id} did not take ${key} of joined line ${partners[0]!.id}`;
      } else if (line[key] && !removed.some((l) => same(l[key], line[key]))) return `line ${line.id} acquired an unrelated ${key}`;
      if (tail) {
        const inherited = key === "length" ? [] : line[key]?.filter((e) => !e.marks.includes("measured")) ?? [];
        if (!same(tail[key] ?? [], inherited)) return `second half ${tail.id} lost or changed ${key} of ${was.id}`;
      }
    }
  }
  return undefined;
}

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
    const ports = partType(part.type, doc).ports;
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
    const sits = was.slice(1).some((q, i) => entersRect([was[i]!, q], partBounds(moved,doc)));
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
          return route.slice(1).some((q, i) => entersRect([route[i]!, q], partBounds(p,doc), own ? 1 : 0));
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

interface Stats {
  lines: number; blocked: number; steps: number; changed: number; junctions: number; user: number; why: Record<string, number>;
  nameOps: number; nameChanges: number; typed: number; fluidLines: number;
}

function run(ops: readonly Step[], stats?: Stats, initial = emptyDocument): string | undefined {
  const state: State = { doc: deepFreeze({ ...initial }), history: [], ids: idSource() };
  // The fluids and the naming of the drawing. Undo brings them back with the document, as on the page.
  let names: Names = { fluids: NEW_DRAWING_FLUIDS, naming: DEFAULT_NAMING };
  const namesHistory: Names[] = [];
  for (const [step, op] of ops.entries()) {
    const before = state.doc, namesBefore = names;
    let next: Document, renamed: string | undefined;
    try {
      // Every document is frozen, so an operation that changes its input throws here.
      if (op.kind === "undo") {
        const depth = state.history.length;
        next = apply(state, op);
        if (depth > 0) names = namesHistory.pop()!;
      } else {
        let made: Document;
        if (isNameOp(op)) ({ doc: made, names, changed: renamed } = applyName(before, names, op));
        else made = apply(state, op);
        const valueProblem = valueFlaw(before, made);
        if (valueProblem) return `step ${step} ${JSON.stringify(op)}: ${valueProblem}\nbefore:\n${dump(before)}\nafter:\n${dump(made)}`;
        made = fillNewPipes(made, before, step * 7919 + before.lines.length);
        // The page gives new parts their numbers and new lines their fluid at every change.
        next = deepFreeze(settle(deepFreeze(made), names, { doc: before, names: namesBefore }));
        const settledProblem = valueFlaw(made, next);
        if (settledProblem) return `step ${step}: assigning names and fluids: ${settledProblem}`;
      }
    } catch (error) {
      return `step ${step} ${JSON.stringify(op)} threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`;
    }
    if (op.kind !== "undo" && (next !== before || names !== namesBefore)) { state.history.push(before); namesHistory.push(namesBefore); }
    state.doc = next;
    let flaw: string | undefined;
    try {
      flaw = isNameOp(op) ? undefined : problem(next, before, op);
      // After Undo, the typed names are those of the earlier document, so only the names themselves are checked.
      flaw ??= op.kind === "undo" ? namesProblem(next, names) : nameFlaw(next, names, before, renamed);
    } catch (error) {
      flaw = `the check threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`;
    }
    if (flaw) return `step ${step} ${JSON.stringify(op)}: ${flaw}\nbefore the step:\n${dump(before)}\nafter the step:\n${dump(next)}`;
    if (stats) {
      stats.steps++;
      if (next !== before) stats.changed++;
      if (isNameOp(op)) { stats.nameOps++; if (next !== before || names !== namesBefore) stats.nameChanges++; }
      stats.typed += next.parts.filter((part) => part.name !== undefined).length;
      stats.fluidLines += next.lines.filter((line) => line.fluid !== undefined).length;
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
function shorten(ops: readonly Step[]): Step[] {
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
    const stats: Stats = { lines: 0, blocked: 0, steps: 0, changed: 0, junctions: 0, user: 0, why: {}, nameOps: 0, nameChanges: 0, typed: 0, fluidLines: 0 };
    const failures: string[] = [];
    for (let seed = from; seed < from + count && failures.length < 3; seed++) {
      const edits = randomOps(seed);
      expect(edits.length).toBeGreaterThanOrEqual(15);
      expect(edits.length).toBeLessThanOrEqual(25);
      const ops = withNameOps(seed);
      expect(ops.filter((op) => !isNameOp(op))).toEqual(edits);
      if (!run(ops, stats)) continue;
      const short = shorten(ops);
      failures.push(`seed ${seed}, shortened from ${ops.length} to ${short.length} operations:\n${short.map((op) => `  ${JSON.stringify(op)}`).join("\n")}\n${run(short)}`);
    }
    console.log(`random edits: ${count} sequences, ${stats.steps} operations of which ${stats.changed} changed the document. `
      + `Line states ${stats.lines}: ${stats.user} user-routed, ${stats.blocked} with no clear route `
      + `(${(100 * stats.blocked / Math.max(1, stats.lines)).toFixed(1)}%). Junction states ${stats.junctions}. Why no clear route: ${JSON.stringify(stats.why)}. `
      + `Operations on names ${stats.nameOps}, of which ${stats.nameChanges} changed something. Typed-name states ${stats.typed}. Line states with a fluid ${stats.fluidLines}.`);
    if (failures.length) throw new Error(`\n${failures.join("\n\n")}`);
    expect(stats.nameChanges).toBeGreaterThan(count);
    expect(stats.typed).toBeGreaterThan(count);
    expect(stats.fluidLines).toBeGreaterThan(count);
  }, 60_000 + count * 200);

  it("the same seed gives the same sequence", () => {
    expect(randomOps(7)).toEqual(randomOps(7));
    expect(randomOps(7)).not.toEqual(randomOps(8));
    expect(withNameOps(7)).toEqual(withNameOps(7));
    expect(withNameOps(7).some(isNameOp)).toBe(true);
  });

  it("mixes three-way valves and crosses into random drags, turns, connections, deletions and undo",()=>{
    const initial: Document = {...emptyDocument,library:{types:[threeWay,cross],symbols:[]}};
    for (let seed=1;seed<=100;seed++) {
      const ops = randomOps(seed, [threeWay.id,cross.id,"ball-valve","pressure-gauge"]);
      expect(run(ops,undefined,initial),`Seed ${seed}`).toBeUndefined();
    }
  });
});
