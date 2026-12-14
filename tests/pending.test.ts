// Click to connect: a click on a dot starts a pending connection and the next
// click finishes it, as a drag released there does. A click that cannot
// connect cancels and changes nothing.

import { describe, expect, it } from "vitest";
import type { Document, Vec } from "../src/core/model";
import { findJunction, findLine, findPart } from "../src/core/model";
import { linesAt, looseEnds, nets } from "../src/core/connect";
import type { IdSource } from "../src/core/edit";
import { addLine, addPart, teePart } from "../src/core/edit";
import { partPort } from "../src/core/geometry";
import { lineRoute } from "../src/core/route";
import { planLooseEnd } from "../src/editor/drag-lines";
import { hitTest } from "../src/editor/hit";
import type { Outcome, Pending } from "../src/editor/pending";
import { dotOf, lookAt, secondClick, startPending } from "../src/editor/pending";
import { deepFreeze, doc, part, routeProblem } from "./helpers";

const fresh = (): IdSource => { let n = 0; return () => `n${++n}`; };
/** One source for the whole file, so that a new ID is never an ID of a fixture. */
const ids = fresh();
const ctx = (scale = 1) => ({ view: { scale }, ids });
const route = (d: Document, id: string): Vec[] => lineRoute(d, findLine(d, id)!);
const port = (d: Document, id: string, name: string): Vec => partPort(findPart(d, id)!, name)!.at;

/** The first click: what a plain click at `at` starts. */
function first(d: Document, at: Vec, scale = 1): Pending {
  const dot = dotOf(hitTest(d, at, scale));
  if (!dot) throw new Error(`no dot at ${at}`);
  return startPending(d, dot);
}
/** The second click. */
const second = (pending: Pending, at: Vec, scale = 1): Outcome => secondClick(ctx(scale), pending, { page: at, alt: false });
/** Click a dot, then click another place. */
const clicks = (d: Document, a: Vec, b: Vec, scale = 1): Outcome => second(first(d, a, scale), b, scale);
/** The document after two clicks that connect. */
function connected(d: Document, a: Vec, b: Vec): Document {
  const outcome = clicks(d, a, b);
  if (outcome.kind !== "connect") throw new Error(`the clicks gave "${outcome.kind}"`);
  for (const line of outcome.doc.lines) expect(routeProblem(lineRoute(outcome.doc, line))).toBeUndefined();
  return deepFreeze(outcome.doc);
}

// A pump at [0,0] and a valve at [160,0], and a second valve below that points up.
const parts = doc({
  parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [160, 0]), part("v2", "ball-valve", [100, 100], 90)],
});
const OUT: Vec = [20, 0], A: Vec = [140, 0], V2A: Vec = [100, 80];
const mainLine = addLine(parts, "main", { part: "pump", port: "out" }, { part: "valve", port: "a" });
if (!mainLine.ok) throw new Error("fixture");
/** The pump joined to the valve by the line "main". */
const piped = deepFreeze(mainLine.doc);

describe("click a dot, then another", () => {
  it("has the ports of the fixture where the clicks go", () => {
    expect(port(parts, "pump", "out")).toEqual(OUT);
    expect(port(parts, "valve", "a")).toEqual(A);
    expect(port(parts, "v2", "a")).toEqual(V2A);
  });

  it("only a port, a junction or a loose end starts a connection", () => {
    expect(dotOf(hitTest(piped, OUT, 1))?.kind).toBe("port");
    expect(dotOf(hitTest(piped, [0, 0], 1))).toBeNull();      // the body of the pump
    expect(dotOf(hitTest(piped, [80, 0], 1))).toBeNull();     // the line
    expect(dotOf(hitTest(piped, [80, 60], 1))).toBeNull();    // the empty page
  });

  it("port to port: one new line", () => {
    const d = connected(parts, OUT, [141, 2]);
    expect(d.lines).toHaveLength(1);
    expect(d.junctions).toEqual([]);
    expect(nets(d)).toEqual([["pump.out", "valve.a"]]);
    expect(lineRoute(d, d.lines[0]!)).toEqual([OUT, A]);
    expect(looseEnds(d)).toEqual([]);
  });

  it("port to line: a junction with three lines", () => {
    const d = connected(piped, V2A, [101, 2]);
    expect(d.junctions.map((j) => j.at)).toEqual([[100, 0]]);
    expect(d.lines).toHaveLength(3);
    expect(linesAt(d, { junction: d.junctions[0]!.id })).toHaveLength(3);
    expect(nets(d)).toEqual([["pump.out", "v2.a", "valve.a"]]);
    expect(looseEnds(d)).toEqual([]);
  });

  // The pump, the valve and v2 on one junction at [100, 0], and a free pump above.
  const teed = deepFreeze(addPart(connected(piped, V2A, [101, 2]), part("p2", "pump", [100, -100])));
  const J = teed.junctions[0]!.id;

  it("port to junction: the junction gets a fourth line", () => {
    const d = connected(teed, port(teed, "p2", "out"), [102, -3]);
    expect(d.junctions).toEqual(teed.junctions);
    expect(d.lines).toHaveLength(4);
    expect(linesAt(d, { junction: J })).toHaveLength(4);
    expect(nets(d)).toEqual([["p2.out", "pump.out", "v2.a", "valve.a"]]);
  });

  it("from junction to port: the line starts at the junction", () => {
    const start = first(teed, [100, 0]);
    expect(start.start).toMatchObject({ kind: "junction", id: J });
    const d = connected(teed, [100, 0], port(teed, "p2", "in"));
    expect(d.junctions).toEqual(teed.junctions);
    expect(d.lines).toHaveLength(4);
    const added = d.lines.find((l) => !teed.lines.some((old) => old.id === l.id))!;
    expect(added.from).toEqual({ junction: J });
    expect(added.to).toEqual({ part: "p2", port: "in" });
    expect(nets(d)).toEqual([["p2.in", "pump.out", "v2.a", "valve.a"]]);
  });

  it("from junction to a loose end and to a line", () => {
    const stub = addLine(teed, "stub", { part: "p2", port: "out" }, { point: [160, -60] });
    if (!stub.ok) throw new Error("fixture");
    const stubbed = deepFreeze(stub.doc);
    // The loose end of another line comes to the junction.
    const d = connected(stubbed, [100, 0], [160, -60]);
    expect(findLine(d, "stub")!.to).toEqual({ junction: J });
    expect(looseEnds(d)).toEqual([]);
    // A new junction on another line, and a line between the two junctions.
    const [a, b] = route(stubbed, "stub") as [Vec, Vec];
    const onLine = connected(stubbed, [100, 0], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    expect(onLine.junctions).toHaveLength(2);
    expect(onLine.lines).toHaveLength(stubbed.lines.length + 2);
    expect(linesAt(onLine, { junction: J })).toHaveLength(4);
    // One of its own lines would get a second line to the same junction: refused, as from a port.
    expect(clicks(teed, [100, 0], [50, 1])).toEqual({ kind: "refuse", reason: "duplicate" });
  });

  // The line "x" goes from v2 to a loose end at [100, 40].
  const loose = addLine(parts, "x", { part: "v2", port: "a" }, { point: [100, 40] });
  if (!loose.ok) throw new Error("fixture");
  const withLoose = deepFreeze(loose.doc);

  it("loose end to port: the line moves its end and no line is added", () => {
    expect(first(withLoose, [100, 40]).start).toMatchObject({ kind: "loose", line: "x", which: "to" });
    const d = connected(withLoose, [100, 40], [22, 1]);
    expect(d.lines.map((l) => l.id)).toEqual(["x"]);
    expect(findLine(d, "x")!.to).toEqual({ part: "pump", port: "out" });
    expect(looseEnds(d)).toEqual([]);
    expect(nets(d)).toEqual([["pump.out", "v2.a"]]);
  });

  it("port to loose end: the loose end comes to the port", () => {
    const d = connected(withLoose, OUT, [100, 40]);
    expect(d.lines.map((l) => l.id)).toEqual(["x"]);
    expect(nets(d)).toEqual([["pump.out", "v2.a"]]);
  });

  // The reproduction of slide.test.ts: a gauge teed into the line at [110, 0].
  const gauged = deepFreeze(teePart(addPart(piped, part("g", "pressure-gauge", [110, -30])), "g", "main", [110, 0], ids)!);
  const G = port(gauged, "g", "process");
  const gaugeEnd = { part: "g", port: "process" };

  it("a gauge that has its line moves the connection and keeps one line", () => {
    expect(G).toEqual([110, -40]);
    expect(gauged.junctions.map((j) => j.at)).toEqual([[110, 0]]);
    const own = linesAt(gauged, gaugeEnd).map((l) => l.id);
    expect(own).toHaveLength(1);
    // To another place on the pipe: the junction is there now, and the old junction is gone.
    const onPipe = connected(gauged, G, [61, 1]);
    expect(onPipe.junctions.map((j) => j.at)).toEqual([[60, 0]]);
    expect(onPipe.lines).toHaveLength(3);
    expect(linesAt(onPipe, gaugeEnd).map((l) => l.id)).toEqual(own);
    expect(nets(onPipe)).toEqual(nets(gauged));
    expect(looseEnds(onPipe)).toEqual([]);
    // To a port: the pipe is one line again.
    const toPort = connected(gauged, G, V2A);
    expect(toPort.junctions).toEqual([]);
    expect(toPort.lines).toHaveLength(2);
    expect(linesAt(toPort, gaugeEnd).map((l) => l.id)).toEqual(own);
    expect(route(toPort, "main")).toEqual([OUT, A]);
    expect(nets(toPort)).toEqual([["g.process", "v2.a"], ["pump.out", "valve.a"]]);
  });

  it("a second click on the same dot cancels", () => {
    const onStart: Outcome = { kind: "cancel", onStart: true };
    expect(clicks(parts, OUT, [21, 1])).toEqual(onStart);            // a port
    expect(clicks(teed, [100, 0], [101, 1])).toEqual(onStart);       // a junction
    expect(clicks(withLoose, [100, 40], [101, 41])).toEqual(onStart); // a loose end
    expect(clicks(gauged, G, [111, -41])).toEqual(onStart);          // a gauge that has its line
  });

  it("a second click on an empty place cancels and leaves no loose end", () => {
    const away: Outcome = { kind: "cancel", onStart: false };
    expect(clicks(parts, OUT, [60, -60])).toEqual(away);
    expect(clicks(teed, [100, 0], [40, -60])).toEqual(away);
    expect(clicks(withLoose, [100, 40], [40, 40])).toEqual(away);
    expect(clicks(gauged, G, [40, -80])).toEqual(away);
    // A drag released at the same place still leaves a loose end.
    const drag = first(parts, OUT).plan(ctx(), { page: [60, -60], alt: false }).commit();
    expect(drag?.ok && looseEnds(drag.doc).map((end) => end.at)).toEqual([[60, -60]]);
  });

  it("a second click on a part body away from its ports cancels", () => {
    const away: Outcome = { kind: "cancel", onStart: false };
    expect(hitTest(parts, [160, 0], 2)).toEqual({ kind: "part", id: "valve" });
    expect(clicks(parts, OUT, [160, 0], 2)).toEqual(away);           // another part
    expect(clicks(parts, OUT, [0, 0])).toEqual(away);                // its own part
    expect(clicks(gauged, G, [110, -60])).toEqual(away);             // the body of the gauge
  });

  it("a refused duplicate changes nothing, and the connection stays pending", () => {
    const pending = first(piped, OUT);
    expect(second(pending, A)).toEqual({ kind: "refuse", reason: "duplicate" });
    // The same pending connection still connects elsewhere.
    const next = second(pending, V2A);
    expect(next.kind).toBe("connect");
    if (next.kind === "connect") expect(nets(next.doc)).toEqual([["pump.out", "v2.a", "valve.a"]]);
    // A loose end that goes back to the port of its own line is refused too.
    expect(clicks(withLoose, [100, 40], V2A)).toEqual({ kind: "refuse", reason: "same-end" });
  });

  it("a click takes the port under the pointer at every zoom", () => {
    // At zoom 8 the hit zone of a port is 5 units, wider than the 14 px reach of a line end.
    expect(clicks(parts, OUT, [143, 3], 8).kind).toBe("connect");
    // At zoom 0.25 the reach of a line end is 56 units.
    expect(clicks(parts, OUT, [150, 30], 0.25).kind).toBe("connect");
  });
});

describe("what a pending connection shows", () => {
  const pending = first(piped, V2A);
  const look = (at: Vec) => lookAt(ctx(), pending, { page: at, alt: false });

  it("shows the port dots of every part, and the port under the pointer is hot", () => {
    const dots = look([60, 60]).overlay.portDots;
    expect(dots).toHaveLength(6);
    expect(dots.every((dot) => !dot.hot)).toBe(true);
    expect(look([141, 1]).overlay.portDots.filter((dot) => dot.hot).map((dot) => dot.at)).toEqual([A]);
  });

  it("shows the committed document on the start dot, and the line to the pointer elsewhere", () => {
    const start = look(V2A);
    expect(start.onStart).toBe(true);
    expect(start.preview).toBeNull();
    expect(start.overlay.targets).toEqual([]);
    const free = look([60, 60]);
    expect(free.onStart).toBe(false);
    expect(free.preview!.lines).toHaveLength(2);
    expect(free.overlay.targets).toEqual([]);
    expect(free.overlay.targetLines).toEqual([]);
  });

  it("marks the port or the line that a click connects to, as a drag does", () => {
    expect(look([141, 1]).overlay.targets).toEqual([A]);
    const onLine = look([81, 2]);
    expect(onLine.overlay.targetLines).toEqual(["main"]);
    expect(onLine.preview!.junctions.map((j) => j.at)).toEqual([[80, 0]]);
    // The plan is that of the drag from a loose end.
    const x = addLine(piped, "x", { part: "v2", port: "a" }, { point: [100, 40] });
    if (!x.ok) throw new Error("fixture");
    const d = deepFreeze(x.doc);
    const at = { page: [81, 2] as Vec, alt: false };
    expect(lookAt(ctx(), first(d, [100, 40]), at).preview).toEqual(planLooseEnd(ctx(), d, "x", "to", at).preview);
  });

  it("never changes the document that it started from", () => {
    const before = JSON.stringify(piped);
    for (const at of [V2A, [60, 60], [141, 1], [81, 2], OUT] as Vec[]) { look(at); second(pending, at); }
    expect(JSON.stringify(piped)).toBe(before);
    expect(pending.doc).toBe(piped);
    expect(findJunction(piped, "n1")).toBeUndefined();
  });
});

describe("two dots close together", () => {
  it("connects to the loose end under the pointer, not to a port 10 units away", () => {
    const d = doc({
      parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [130, 0])],
      lines: [{ id: "open", from: { point: [100, 60] }, to: { point: [100, 0] }, bends: [] }],
    });
    const after = connected(d, OUT, [100, 0]);
    expect(after.lines).toHaveLength(1);
    expect(looseEnds(after).map((end) => end.at)).toEqual([[100, 60]]);
    expect(linesAt(after, { part: "valve", port: "a" })).toHaveLength(0);
  });
});
