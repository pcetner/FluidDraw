// Items 1, 2 and 4 of the connection fixes: a tap slides along its run, a
// one-port part keeps one line, and an in-line part stays between its neighbours.

import { describe, expect, it } from "vitest";
import type { Document, Vec } from "../src/core/model";
import { findJunction, findLine, findPart } from "../src/core/model";
import { linesAt, looseEnds, nets } from "../src/core/connect";
import type { IdSource } from "../src/core/edit";
import { addLine, addPart, teePart, turnParts } from "../src/core/edit";
import { partPort } from "../src/core/geometry";
import { lineRoute } from "../src/core/route";
import { inlineRun, slideJunction, slideTap, tapOf } from "../src/core/slide";
import { lineToMove, planConnect, planLooseEnd, reconnectBase } from "../src/editor/drag-lines";
import { makeDrag, planDrag } from "../src/editor/drag-parts";
import { deepFreeze, doc, part, routeProblem } from "./helpers";

const fresh = (): IdSource => { let n = 0; return () => `n${++n}`; };
const route = (d: Document, id: string): Vec[] => lineRoute(d, findLine(d, id)!);
const ctx = (scale = 1) => ({ view: { scale }, ids: fresh() });
const gaugePort = (d: Document): Vec => partPort(findPart(d, "g")!, "process")!.at;

/** Drag one part through these pointer positions, as the move gesture does, and release. */
function dragPart(d: Document, id: string, path: readonly Vec[], scale = 1): Document {
  const drag = makeDrag(d, { parts: [id], junctions: [], lines: [] }, { kind: "part", id });
  let plan = planDrag(ctx(scale), drag, path[0]!, false);
  for (const at of path.slice(1)) plan = planDrag(ctx(scale), drag, at, false);
  return deepFreeze(plan.commit());
}
function dragJunction(d: Document, id: string, path: readonly Vec[], scale = 1): Document {
  const drag = makeDrag(d, { parts: [], junctions: [id], lines: [] }, { kind: "junction", id });
  let plan = planDrag(ctx(scale), drag, path[0]!, false);
  for (const at of path.slice(1)) plan = planDrag(ctx(scale), drag, at, false);
  return deepFreeze(plan.commit());
}

// The reproduction: pump at [0,0] joined to valve at [160,0], gauge teed at [110,0].
const main = addLine(
  doc({ parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [160, 0])] }),
  "main", { part: "pump", port: "out" }, { part: "valve", port: "a" });
if (!main.ok) throw new Error("fixture");
const teed = deepFreeze(teePart(addPart(main.doc, part("g", "pressure-gauge", [110, -30])), "g", "main", [110, 0], fresh())!);
const J = teed.junctions[0]!.id;
const [A, B, S] = teed.lines.map((l) => l.id) as [string, string, string];
const shape = (d: Document) => ({
  parts: d.parts.map((p) => p.id), junctions: d.junctions.map((j) => j.id), lines: d.lines.map((l) => l.id),
});
/** The run from the pump to the valve, through the junction. */
const run = (d: Document): Vec[] => [...route(d, A), ...route(d, B).slice(1)];

describe("item 1: a connected tap slides", () => {
  it("has the fixture of the reproduction", () => {
    expect(findPart(teed, "g")!.at).toEqual([110, -60]);
    expect(gaugePort(teed)).toEqual([110, -40]);
    expect(findJunction(teed, J)!.at).toEqual([110, 0]);
    expect(tapOf(teed, "g")?.junction.id).toBe(J);
  });

  it("reproduction: the gauge moved by [-40, 30] takes its junction along the pipe", () => {
    const d = dragPart(teed, "g", [[100, -50], [80, -40], [70, -30]]);
    // One straight line from the port to the pipe. It does not cross the pipe or come back to [110, 0].
    expect(findJunction(d, J)!.at).toEqual([70, 0]);
    expect(route(d, S)).toEqual([gaugePort(d), [70, 0]]);
    expect(route(d, S)).not.toEqual([[70, -10], [70, 10], [110, 10], [110, 0]]);
    // The stub is 20 units: the gauge does not come nearer to the pipe than that.
    expect(findPart(d, "g")!.at).toEqual([70, -40]);
    expect(gaugePort(d)).toEqual([70, -20]);
    // Same parts, junction and lines. The run has the same shape.
    expect(shape(d)).toEqual(shape(teed));
    expect(route(d, A)).toEqual([[20, 0], [70, 0]]);
    expect(route(d, B)).toEqual([[70, 0], [140, 0]]);
    expect(nets(d)).toEqual(nets(teed));
  });

  it("depends on the last position only, not on the path", () => {
    const direct = dragPart(teed, "g", [[60, -80]]);
    const wandering = dragPart(teed, "g", [[200, 90], [30, 40], [110, 0], [60, -80]]);
    expect(wandering).toEqual(direct);
  });

  it("slides both ways and keeps the line straight", () => {
    for (const x of [40, 60, 90, 120, 130]) {
      const d = dragPart(teed, "g", [[x, -70]]);
      expect(findJunction(d, J)!.at).toEqual([x, 0]);
      expect(route(d, S)).toEqual([[x, -50], [x, 0]]);
      expect(run(d)).toEqual([[20, 0], [x, 0], [140, 0]]);
    }
  });

  it("turns to face the pipe from the other side", () => {
    const d = dragPart(teed, "g", [[90, -30], [90, 10], [90, 50]]);
    expect(findPart(d, "g")).toEqual({ id: "g", type: "pressure-gauge", at: [90, 50], angle: 180 });
    expect(route(d, S)).toEqual([[90, 30], [90, 0]]);
    // Just across the pipe: the stub is still 20 units.
    const near = dragPart(teed, "g", [[90, 10]]);
    expect(findPart(near, "g")!.at).toEqual([90, 40]);
    expect(route(near, S)).toEqual([[90, 20], [90, 0]]);
  });

  it("stops the junction 10 units from the end of the run, and the line bends", () => {
    const left = dragPart(teed, "g", [[-30, -70]]);
    expect(findJunction(left, J)!.at).toEqual([30, 0]);
    expect(findPart(left, "g")!.at).toEqual([-30, -70]);
    expect(routeProblem(route(left, S))).toBeUndefined();
    expect(route(left, S).length).toBeGreaterThan(2);
    const right = dragPart(teed, "g", [[220, -70]]);
    expect(findJunction(right, J)!.at).toEqual([130, 0]);
    expect(run(right)).toEqual([[20, 0], [130, 0], [140, 0]]);
  });

  it("keeps a sideways angle that the user chose", () => {
    const turned = deepFreeze({ ...teed, parts: teed.parts.map((p) => (p.id === "g" ? { ...p, angle: 90 as const } : p)) });
    const d = dragPart(turned, "g", [[80, -60]]);
    expect(findPart(d, "g")!.angle).toBe(90);
    expect(shape(d)).toEqual(shape(teed));
    expect(routeProblem(route(d, S))).toBeUndefined();
    expect(run(d)[0]).toEqual([20, 0]);
  });

  it("slides round a corner of the run", () => {
    // pump -> [100,0] -> [100,100] -> valve, with the gauge on the first segment
    const bent = addLine(
      doc({ parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [200, 100])] }),
      "main", { part: "pump", port: "out" }, { part: "valve", port: "a" });
    if (!bent.ok) throw new Error("fixture");
    const t = deepFreeze(teePart(addPart(bent.doc, part("g", "pressure-gauge", [60, -30])), "g", "main", [60, 0], fresh())!);
    const j = t.junctions[0]!.id;
    const whole = (d: Document): Vec[] => {
      const [a, b] = d.lines;
      return [...lineRoute(d, a!), ...lineRoute(d, b!).slice(1)];
    };
    expect(whole(t)).toEqual([[20, 0], [60, 0], [100, 0], [100, 100], [180, 100]]);
    // Past the corner, above the last segment: the junction goes round the corner to it.
    const d = dragPart(t, "g", [[150, 50]]);
    expect(findJunction(d, j)!.at).toEqual([150, 100]);
    expect(findPart(d, "g")).toEqual({ id: "g", type: "pressure-gauge", at: [150, 50], angle: 0 });
    expect(lineRoute(d, d.lines[2]!)).toEqual([[150, 70], [150, 100]]);
    expect(whole(d)).toEqual([[20, 0], [100, 0], [100, 100], [150, 100], [180, 100]]);
    expect(shape(d)).toEqual(shape(t));
    // A gauge that points left faces the vertical segment from the right.
    const left = dragPart(deepFreeze(turnParts(t, ["g"], 90)), "g", [[150, 50]]);
    expect(findJunction(left, j)!.at).toEqual([100, 50]);
    expect(findPart(left, "g")!.angle).toBe(90);
    expect(lineRoute(left, left.lines[2]!)).toEqual([[130, 50], [100, 50]]);
    expect(whole(left)).toEqual([[20, 0], [100, 0], [100, 50], [100, 100], [180, 100]]);
    // Below the first segment and pointing away from it: it turns round.
    const under = dragPart(t, "g", [[50, 40]]);
    expect(findPart(under, "g")).toEqual({ id: "g", type: "pressure-gauge", at: [50, 40], angle: 180 });
    expect(lineRoute(under, under.lines[2]!)).toEqual([[50, 20], [50, 0]]);
    // Dropped on the vertical segment: the body moves off it, on the grid, and the run keeps its shape.
    const on = dragPart(t, "g", [[100, 60]]);
    expect(findPart(on, "g")).toEqual({ id: "g", type: "pressure-gauge", at: [130, 60], angle: 0 });
    expect(findJunction(on, j)!.at).toEqual([130, 100]);
    expect(lineRoute(on, on.lines[2]!)).toEqual([[130, 80], [130, 100]]);
    expect(whole(on)).toEqual([[20, 0], [100, 0], [100, 100], [130, 100], [180, 100]]);
    // Just left of it, it faces the first segment from below and keeps off the vertical segment.
    const beside = dragPart(t, "g", [[90, 60]]);
    expect(findPart(beside, "g")).toEqual({ id: "g", type: "pressure-gauge", at: [70, 60], angle: 180 });
    expect(findJunction(beside, j)!.at).toEqual([70, 0]);
    expect(lineRoute(beside, beside.lines[2]!)).toEqual([[70, 40], [70, 0]]);
    expect(whole(beside)).toEqual([[20, 0], [70, 0], [100, 0], [100, 100], [180, 100]]);
  });

  it("dragging the junction slides it along the run and takes the gauge with it", () => {
    const d = dragJunction(teed, J, [[100, 6], [62, 14]]);
    expect(findJunction(d, J)!.at).toEqual([60, 0]);
    expect(findPart(d, "g")!.at).toEqual([60, -60]);
    expect(route(d, S)).toEqual([[60, -40], [60, 0]]);
    expect(run(d)).toEqual([[20, 0], [60, 0], [140, 0]]);
    expect(shape(d)).toEqual(shape(teed));
  });

  it("the junction leaves the run beyond 40 px and returns under 28 px", () => {
    const drag = makeDrag(teed, { parts: [], junctions: [J], lines: [] }, { kind: "junction", id: J });
    const at = (p: Vec): Vec => findJunction(planDrag(ctx(), drag, p, false).preview, J)!.at;
    expect(at([100, 39])).toEqual([100, 0]);       // on the run
    expect(at([100, 50])).toEqual([100, 50]);      // off the run
    expect(at([100, 30])).toEqual([100, 30]);      // still off: 30 px is not under 28 px
    expect(at([100, 20])).toEqual([100, 0]);       // back on the run
    // The limits are in screen pixels: at zoom 2, 25 units is 50 px.
    const zoomed = makeDrag(teed, { parts: [], junctions: [J], lines: [] }, { kind: "junction", id: J });
    expect(findJunction(planDrag(ctx(2), zoomed, [100, 25], false).preview, J)!.at).toEqual([100, 30]);
  });

  it("a junction with a pipe branch slides and the branch follows", () => {
    const start = addLine(addPart(main.doc, part("v2", "ball-valve", [100, 100], 90)), "x", { part: "v2", port: "a" }, { point: [100, 40] });
    if (!start.ok) throw new Error("fixture");
    const p = planLooseEnd(ctx(), start.doc, "x", "to", { page: [100, 1], alt: false }).commit();
    if (!p?.ok) throw new Error("fixture");
    const t = deepFreeze(p.doc);
    const j = t.junctions[0]!.id;
    expect(tapOf(t, "v2")).toBeUndefined();
    const d = dragJunction(t, j, [[70, 4]]);
    expect(findJunction(d, j)!.at).toEqual([70, 0]);
    expect(findPart(d, "v2")!.at).toEqual([100, 100]);           // a two-port part does not move with the junction
    for (const line of d.lines) expect(routeProblem(lineRoute(d, line))).toBeUndefined();
    expect(route(d, "main")).toEqual([[20, 0], [70, 0]]);
    expect(route(d, "x")[0]).toEqual([100, 80]);
    expect(route(d, "x").at(-1)).toEqual([70, 0]);
  });

  it("a selection of the gauge and its run moves as one piece", () => {
    const sel = { parts: ["pump", "valve", "g"], junctions: [J], lines: [A, B, S] };
    const drag = makeDrag(teed, sel, { kind: "part", id: "g" });
    const d = planDrag(ctx(), drag, [150, -30], false).commit();
    expect(findJunction(d, J)!.at).toEqual([150, 30]);
    expect(findPart(d, "pump")!.at).toEqual([40, 30]);
    expect(route(d, S)).toEqual([[150, -10], [150, 30]]);
  });

  it("slideTap and slideJunction refuse what is not a tap or a tee", () => {
    expect(slideTap(teed, "pump", [0, 0])).toBeUndefined();
    expect(slideJunction(teed, "nothing", [0, 0])).toBeUndefined();
  });
});

describe("item 2: one line per one-port part when dragging from it", () => {
  const moved = dragPart(teed, "g", [[70, -30]]);
  const port = { part: "g", port: "process" };

  it("reproduction: a drag from the gauge port to the pipe at [80, 0] moves the connection", () => {
    const move = lineToMove(moved, port)!;
    expect(move).toEqual({ line: S, which: "to" });
    const base = reconnectBase(moved, move.line, move.which, gaugePort(moved));
    // The old junction is gone and the pipe is one line again.
    expect(base.junctions).toEqual([]);
    expect(route(base, A)).toEqual([[20, 0], [140, 0]]);
    const result = planLooseEnd(ctx(), base, move.line, move.which, { page: [81, 2], alt: false }).commit();
    expect(result?.ok).toBe(true);
    if (!result?.ok) return;
    const d = result.doc;
    expect(d.junctions.map((j) => j.at)).toEqual([[80, 0]]);
    expect(d.lines).toHaveLength(3);
    expect(linesAt(d, port).map((l) => l.id)).toEqual([S]);
    expect(route(d, S)[0]).toEqual([70, -20]);
    expect(route(d, S).at(-1)).toEqual([80, 0]);
    expect(looseEnds(d)).toEqual([]);
    expect(nets(d)).toEqual(nets(teed));
    for (const line of d.lines) expect(routeProblem(lineRoute(d, line))).toBeUndefined();
  });

  it("a release on its own port changes nothing", () => {
    const move = lineToMove(moved, port)!;
    const base = reconnectBase(moved, move.line, move.which, gaugePort(moved));
    const result = planLooseEnd(ctx(), base, move.line, move.which, { page: [72, -18], alt: false }).commit();
    expect(result).toEqual({ ok: false, reason: "same-end" });
  });

  it("a release on the empty page leaves a loose end", () => {
    const move = lineToMove(moved, port)!;
    const base = reconnectBase(moved, move.line, move.which, gaugePort(moved));
    const result = planLooseEnd(ctx(), base, move.line, move.which, { page: [42, -78], alt: false }).commit();
    expect(result?.ok).toBe(true);
    if (!result?.ok) return;
    expect(result.doc.lines).toHaveLength(2);
    expect(result.doc.junctions).toEqual([]);
    expect(looseEnds(result.doc)).toEqual([{ line: S, which: "to", at: [40, -80] }]);
  });

  it("a part with a free port, and a two-port part, still draw a new line", () => {
    expect(lineToMove(main.doc, { part: "pump", port: "out" })).toBeUndefined();
    expect(lineToMove(addPart(main.doc, part("g", "pressure-gauge", [0, -100])), port)).toBeUndefined();
  });

  it("a drag from elsewhere to the port of the gauge still adds a line", () => {
    const start = addPart(moved, part("p2", "pump", [-100, -100]));
    const from = { part: "p2", port: "out" };
    const result = planConnect(ctx(), start, from, [-80, -100], { page: [70, -20], alt: false }).commit();
    expect(result?.ok).toBe(true);
    if (result?.ok) expect(linesAt(result.doc, port)).toHaveLength(2);
  });
});

describe("item 4: a two-port part in a straight run", () => {
  // pump - valve v - junction with a gauge - valve
  const withValve = addPart(teed, part("v", "ball-valve", [60, 40]));
  const drag0 = makeDrag(withValve, { parts: ["v"], junctions: [], lines: [] }, { kind: "part", id: "v" });
  const inRun = deepFreeze(planDrag(ctx(), drag0, [60, 3], false).commit());

  it("has the valve in the run", () => {
    expect(findPart(inRun, "v")!.at).toEqual([60, 0]);
    expect(inlineRun(inRun, "v")).toEqual({ axis: 0, across: 0, lo: 60, hi: 70, both: true });
  });

  it("stops 20 units of line before its neighbours when it is dragged along the run", () => {
    const right = dragPart(inRun, "v", [[80, 0], [130, 5], [200, 10]]);
    expect(findPart(right, "v")!.at).toEqual([70, 0]);            // port b at 90, the junction at 110
    const left = dragPart(inRun, "v", [[-100, -10]]);
    expect(findPart(left, "v")!.at).toEqual([60, 0]);             // port a at 40, the pump port at 20
    for (const d of [right, left]) {
      for (const line of d.lines) {
        const r = lineRoute(d, line);
        expect(routeProblem(r)).toBeUndefined();
        expect(r).toHaveLength(2);                                // no line folds back
      }
    }
  });

  it("leaves the run beyond 40 px and returns under 28 px", () => {
    const drag = makeDrag(inRun, { parts: ["v"], junctions: [], lines: [] }, { kind: "part", id: "v" });
    const at = (p: Vec): Vec => findPart(planDrag(ctx(), drag, p, false).preview, "v")!.at;
    expect(at([70, 40])).toEqual([70, 0]);
    expect(at([70, 50])).toEqual([70, 50]);
    expect(at([70, 30])).toEqual([70, 30]);
    expect(at([70, 20])).toEqual([70, 0]);
    const off = planDrag(ctx(), drag, [70, 60], false).commit();
    for (const line of off.lines) expect(routeProblem(lineRoute(off, line))).toBeUndefined();
  });

  it("a part at the end of a straight line stops 20 units before the junction", () => {
    const d = dragPart(teed, "valve", [[100, 0]]);
    expect(findPart(d, "valve")!.at).toEqual([150, 0]);           // port a at 130, the junction at 110
    expect(route(d, B)).toEqual([[110, 0], [130, 0]]);
    // Across the line it moves freely.
    expect(findPart(dragPart(teed, "valve", [[160, 20]]), "valve")!.at).toEqual([160, 20]);
  });
});
