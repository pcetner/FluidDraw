// Item 6 of the connection fixes: random sequences of edits through the
// planning functions that the gestures use. After every edit the document
// must keep the rules below. A failure prints the seed and the shortest
// sequence found that still fails.
//
// FUZZ_SEEDS=2000 npm test   runs more sequences.
// FUZZ_FROM=1234 FUZZ_SEEDS=1 npm test   runs one seed again.

import { describe, expect, it } from "vitest";
import type { Document, End, Line, PortEnd, Vec } from "../src/core/model";
import { emptyDocument, isPortEnd } from "../src/core/model";
import { linesAt, sameEnd } from "../src/core/connect";
import { idSource } from "../src/core/edit";
import { partBounds, resolveEnd, routeIsBroken, routeLength, same, simplify } from "../src/core/geometry";
import { partType } from "../src/core/parts";
import { conflictsOf, isBlocked, isUserRouted, lineRoute } from "../src/core/route";
import { runPoints, tapOf } from "../src/core/slide";
import { clearRouteExists, entersRect, overlaps, throughBodies } from "./clear";
import { deepFreeze, routeProblem } from "./helpers";
import type { Op, State } from "./random-ops";
import { apply, pickFrom, randomOps, somePorts } from "./random-ops";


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

/** How often the known flaw of a tap showed: its line bends and comes to its junction along the run. */
let tapsAlongRun = 0;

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
        // A known flaw, also with the three parts of step 1 (found in step 4 by seed 266): the body of another part is in
        // the way of the straight line of the tap. The automatic line of the tap then bends and comes to the junction
        // along the run, and a line of the run goes round it.
        const own = lineRoute(doc, after.branch);
        const atJunction = same(own[0]!, j) ? [own[0]!, own[1]!] : [own.at(-1)!, own.at(-2)!];
        // The exception is only for a straight way that another part blocks.
        const straight: [Vec, Vec] = [own[0]!, own.at(-1)!];
        const blocked = (straight[0][0] === straight[1][0] || straight[0][1] === straight[1][1])
          && doc.parts.some((p) => p.id !== part.id && entersRect(straight, partBounds(p), 0));
        const alongRun = blocked && own.length > 2 && was.slice(1).some((q, i) => {
          const p = was[i]!, [s, e] = atJunction as [Vec, Vec];
          // The two segments are on one line, and they share more than a point.
          const k: 0 | 1 | undefined = p[0] === q[0] && s[0] === e[0] && s[0] === p[0] ? 1 : p[1] === q[1] && s[1] === e[1] && s[1] === p[1] ? 0 : undefined;
          return k !== undefined && Math.min(Math.max(p[k], q[k]), Math.max(s[k], e[k])) > Math.max(Math.min(p[k], q[k]), Math.min(s[k], e[k]));
        });
        if (alongRun) tapsAlongRun++;
        if (!body && !alongRun && !routeIsBroken(head, farA, here) && !routeIsBroken(tail, here, farB)) {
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
      + `(${(100 * stats.blocked / Math.max(1, stats.lines)).toFixed(1)}%). Junction states ${stats.junctions}. Why no clear route: ${JSON.stringify(stats.why)}. The line of a tap came to its junction along the run (a known flaw): ${tapsAlongRun} times.`);
    if (failures.length) throw new Error(`\n${failures.join("\n\n")}`);
    expect(tapsAlongRun).toBeLessThanOrEqual(Math.ceil(count / 200));
  }, 60_000 + count * 200);

  it("the same seed gives the same sequence", () => {
    expect(randomOps(7)).toEqual(randomOps(7));
    expect(randomOps(7)).not.toEqual(randomOps(8));
  });
});
