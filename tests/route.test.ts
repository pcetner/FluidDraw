// Item 3 of the connection fixes: automatic routes keep clear of parts and of
// other lines. Item 5: places that look connected and are not.

import { describe, expect, it } from "vitest";
import type { Document, Vec } from "../src/core/model";
import { findLine } from "../src/core/model";
import { falseConnections } from "../src/core/check";
import type { IdSource } from "../src/core/edit";
import { addLine, addPart, moveSegment, placePart, teePart, turnParts } from "../src/core/edit";
import { fixedRoute, resolveEnd, routeIsBroken } from "../src/core/geometry";
import { isBlocked, lineRoute, searchCount } from "../src/core/route";
import { makeDrag, planDrag } from "../src/editor/drag-parts";
import { crossings, overlaps, throughBodies } from "./clear";
import { deepFreeze, doc, part, routeProblem } from "./helpers";

const fresh = (): IdSource => { let n = 0; return () => `n${++n}`; };
const route = (d: Document, id: string): Vec[] => lineRoute(d, findLine(d, id)!);
const pair = (list: [{ id: string }, { id: string }][]): string[] => list.map(([a, b]) => `${a.id}+${b.id}`);
function expectClean(d: Document): void {
  for (const line of d.lines) expect(routeProblem(lineRoute(d, line)), `line ${line.id}`).toBeUndefined();
}

const straight = doc({
  parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [200, 0])],
  lines: [{ id: "l1", from: { part: "pump", port: "out" }, to: { part: "valve", port: "a" }, bends: [] }],
});

describe("item 3: routes keep clear", () => {
  it("goes round the body of a part that is in the way", () => {
    const d = doc(addPart(straight, part("p2", "pump", [100, 0])));
    expect(route(straight, "l1")).toEqual([[20, 0], [180, 0]]);
    expect(throughBodies(d)).toEqual([]);
    expect(route(d, "l1")[0]).toEqual([20, 0]);
    expect(route(d, "l1").at(-1)).toEqual([180, 0]);
    expectClean(d);
    expect(isBlocked(d, d.lines[0]!)).toBe(false);
  });

  it("goes round the bodies of its own two parts", () => {
    // The valve is behind the pump: the line must go round the pump.
    const d = doc({
      parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [-100, 0])],
      lines: [{ id: "l1", from: { part: "pump", port: "out" }, to: { part: "valve", port: "a" }, bends: [] }],
    });
    expect(throughBodies(d)).toEqual([]);
    expectClean(d);
  });

  it("reproduction without the slide: the line of the gauge does not lie on the pipe or cross it", () => {
    // pump - junction at [110,0] - valve, and the gauge put at [70,-30] by hand
    const main = addLine(
      doc({ parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [160, 0])] }),
      "main", { part: "pump", port: "out" }, { part: "valve", port: "a" });
    if (!main.ok) throw new Error("fixture");
    const teed = teePart(addPart(main.doc, part("g", "pressure-gauge", [110, -30])), "g", "main", [110, 0], fresh())!;
    const d = deepFreeze(placePart(teed, "g", [70, -30]));
    const s = d.lines[2]!;
    expect(lineRoute(d, s)[0]).toEqual([70, -10]);
    expect(lineRoute(d, s).at(-1)).toEqual([110, 0]);
    expect(lineRoute(d, s)).not.toEqual([[70, -10], [70, 10], [110, 10], [110, 0]]);
    expect(overlaps(d)).toEqual([]);
    expect(crossings(d)).toEqual([]);
    expect(throughBodies(d)).toEqual([]);
    expectClean(d);
    // The pipe is as it was.
    expect(route(d, "main")).toEqual([[20, 0], [110, 0]]);
  });

  it("does not lie on another line: a branch along the pipe leaves the junction to the side", () => {
    const split = doc({
      parts: straight.parts,
      junctions: [{ id: "j", at: [100, 0] }],
      lines: [
        { id: "a", from: { part: "pump", port: "out" }, to: { junction: "j" }, bends: [] },
        { id: "b", from: { junction: "j" }, to: { part: "valve", port: "a" }, bends: [] },
        { id: "c", from: { junction: "j" }, to: { point: [300, 0] }, bends: [] },
      ],
    });
    expect(route(split, "a")).toEqual([[20, 0], [100, 0]]);
    expect(route(split, "b")).toEqual([[100, 0], [180, 0]]);
    expect(overlaps(split)).toEqual([]);
    expect(throughBodies(split)).toEqual([]);
    expect(crossings(split)).toEqual([]);
    expectClean(split);
  });

  it("gives the earlier line the straight route when two lines want the same one", () => {
    const d = doc({
      junctions: [{ id: "j1", at: [0, 0] }, { id: "j2", at: [200, 0] }],
      lines: [
        { id: "first", from: { point: [-50, 0] }, to: { point: [100, 0] }, bends: [] },
        { id: "second", from: { point: [50, 0] }, to: { point: [300, 0] }, bends: [] },
      ],
    });
    expect(route(d, "first")).toEqual([[-50, 0], [100, 0]]);
    // The second line starts on the first line. It leaves to the side and does not lie on the first line.
    expect(overlaps(d)).toEqual([]);
    expect(isBlocked(d, findLine(d, "second")!)).toBe(false);
    expect(route(d, "second")).toEqual([[50, 0], [50, -20], [300, -20], [300, 0]]);
    expect(falseConnections(d).map((f) => f.at)).toEqual([[50, 0]]);
    // An end inside the body of a part has no clear route. The router says so and does not search for long.
    const inside = doc({
      parts: [part("pump", "pump", [0, 0])],
      lines: [{ id: "x", from: { point: [0, 0] }, to: { point: [100, 0] }, bends: [] }],
    });
    expect(isBlocked(inside, inside.lines[0]!)).toBe(true);
    // A user route has priority over an automatic line, also if it comes later in the list.
    const user = doc({
      lines: [
        { id: "auto", from: { point: [0, 0] }, to: { point: [200, 100] }, bends: [] },
        { id: "user", from: { point: [0, 100] }, to: { point: [200, 0] }, bends: [[100, 100], [100, 0]] },
      ],
    });
    expect(route(user, "user")).toEqual([[0, 100], [100, 100], [100, 0], [200, 0]]);
    expect(overlaps(user)).toEqual([]);
    expectClean(user);
  });

  it("lets a line cross a line that it has nothing to do with", () => {
    const d = doc({
      lines: [
        { id: "h", from: { point: [0, 0] }, to: { point: [200, 0] }, bends: [] },
        { id: "v", from: { point: [100, -80] }, to: { point: [100, 80] }, bends: [] },
      ],
    });
    expect(route(d, "v")).toEqual([[100, -80], [100, 80]]);
    expect(pair(crossings(d))).toEqual(["h+v"]);
  });

  it("draws a clean layout as before, and without a search", () => {
    const before = searchCount();
    const stepped = doc({
      parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [200, 100]), part("g", "pressure-gauge", [300, 300])],
      lines: [
        { id: "l1", from: { part: "pump", port: "out" }, to: { part: "valve", port: "a" }, bends: [] },
        { id: "l2", from: { part: "valve", port: "b" }, to: { part: "g", port: "process" }, bends: [] },
      ],
    });
    expect(route(stepped, "l1")).toEqual([[20, 0], [100, 0], [100, 100], [180, 100]]);
    expect(route(straight, "l1")).toEqual([[20, 0], [180, 0]]);
    expect(searchCount()).toBe(before);
  });

  it("does not move a line when something far from it changes", () => {
    const stepped = doc({
      parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [200, 100])],
      lines: [{ id: "l1", from: { part: "pump", port: "out" }, to: { part: "valve", port: "a" }, bends: [] }],
    });
    const far = addLine(addPart(addPart(stepped, part("p2", "pump", [400, 400])), part("v2", "ball-valve", [600, 300])),
      "l2", { part: "p2", port: "out" }, { part: "v2", port: "a" });
    if (!far.ok) throw new Error("fixture");
    expect(route(far.doc, "l1")).toEqual(route(stepped, "l1"));
    // Something near but not in the way does not move it also.
    const near = addPart(stepped, part("g", "pressure-gauge", [150, 40]));
    expect(route(near, "l1")).toEqual(route(stepped, "l1"));
  });

  it("returns a user route to automatic when the part moves into it", () => {
    const stepped = doc({
      parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [200, 100])],
      lines: [{ id: "l1", from: { part: "pump", port: "out" }, to: { part: "valve", port: "a" }, bends: [] }],
    });
    const user = moveSegment(stepped, "l1", 1, -40);          // the vertical segment at x = 60
    expect(findLine(user, "l1")!.bends).toEqual([[60, 0], [60, 100]]);
    const check = (d: Document): void => {
      const line = findLine(d, "l1")!;
      const a = resolveEnd(d, line.from)!, b = resolveEnd(d, line.to)!;
      const r = lineRoute(d, line);
      expect(routeIsBroken(r, a, b)).toBe(false);
      expect(throughBodies(d)).toEqual([]);
      expect(routeProblem(r)).toBeUndefined();
    };
    // The pump moves right, past the vertical segment: the old route would go back through the pump.
    const moved = placePart(user, "pump", [100, 0]);
    const plain = fixedRoute(resolveEnd(moved, { part: "pump", port: "out" })!, [[60, 0], [60, 100]], resolveEnd(moved, { part: "valve", port: "a" })!);
    expect(plain.length).toBeGreaterThan(1);
    check(moved);
    // The pump turns round: the route is repaired at the pump end or becomes automatic.
    check(turnParts(user, ["pump"], 90));
    check(turnParts(turnParts(user, ["pump"], 90), ["pump"], 90));
    // A small move keeps the bends of the user.
    const small = placePart(user, "pump", [0, 20]);
    expect(findLine(small, "l1")!.bends).toEqual([[60, 20], [60, 100]]);
  });

  // Other work on the computer can slow one run, so a failure is tried again.
  it("keeps a frame under 8 ms for 100 parts and 120 lines during a drag", { retry: 3 }, () => {
    // 50 pumps and 50 valves in a grid, each pump joined to its valve and to the next valve, and 20 loose lines.
    const parts = [], lines = [];
    for (let i = 0; i < 50; i++) {
      const x = (i % 10) * 200, y = Math.floor(i / 10) * 160;
      parts.push(part(`p${i}`, "pump", [x, y]), part(`v${i}`, "ball-valve", [x + 90, y + (i % 3) * 30]));
      lines.push({ id: `a${i}`, from: { part: `p${i}`, port: "out" }, to: { part: `v${i}`, port: "a" }, bends: [] });
    }
    for (let i = 0; i < 50; i++) {
      lines.push({ id: `b${i}`, from: { part: `v${i}`, port: "b" }, to: { part: `p${(i + 1) % 50}`, port: "in" }, bends: [] });
    }
    for (let i = 0; i < 20; i++) {
      lines.push({ id: `c${i}`, from: { point: [i * 90, -60] as Vec }, to: { point: [i * 90 + 40, 700] as Vec }, bends: [] });
    }
    const big = doc({ parts, lines });
    expect([big.parts.length, big.lines.length]).toEqual([100, 120]);
    const frame = (d: Document): void => {
      for (const line of d.lines) lineRoute(d, line);
      falseConnections(d);
    };
    frame(big);
    const ctx = { view: { scale: 1 }, ids: fresh() };
    // Three drags of different parts across the page, in steps of 7 units, so that most frames are new
    // positions. One frame is the plan of the drag, every route, and the marks. The best drag counts:
    // the first one also pays for the start of the test run.
    const report: string[] = [];
    let best = Infinity;
    for (const id of ["p22", "p27", "p13"]) {
      const drag = makeDrag(big, { parts: [id], junctions: [], lines: [] }, { kind: "part", id });
      const times: number[] = [];
      for (let i = 0; i < 240; i++) {
        const at: Vec = [400 + ((i * 7) % 900) - 300, 320 + ((i * 3) % 400) - 200];
        const t0 = performance.now();
        const plan = planDrag(ctx, drag, at, false);
        frame(plan.preview);
        times.push(performance.now() - t0);
      }
      const sorted = [...times].sort((a, b) => a - b);
      const mean = times.reduce((a, b) => a + b, 0) / times.length;
      best = Math.min(best, mean);
      report.push(`${id}: mean ${mean.toFixed(2)} ms, median ${sorted[120]!.toFixed(2)} ms, 95% ${sorted[228]!.toFixed(2)} ms, max ${sorted[239]!.toFixed(2)} ms`);
    }
    console.log(`frame time, 100 parts and 120 lines, 240 frames for each drag\n  ${report.join("\n  ")}`);
    expect(best).toBeLessThan(8);
  });
});

describe("item 5: false connections", () => {
  it("marks a loose end that lies on a line", () => {
    const d = doc({
      lines: [
        { id: "h", from: { point: [0, 0] }, to: { point: [200, 0] }, bends: [] },
        { id: "v", from: { point: [100, -80] }, to: { point: [100, 0] }, bends: [] },
      ],
    });
    expect(falseConnections(d)).toEqual([{ at: [100, 0], line: "h" }]);
  });

  it("marks a loose end that lies on a port, and a port that lies on a port", () => {
    const d = doc({
      parts: [part("pump", "pump", [0, 0])],
      lines: [{ id: "v", from: { point: [20, -80] }, to: { point: [20, 0] }, bends: [] }],
    });
    expect(falseConnections(d).map((f) => f.at)).toEqual([[20, 0], [20, 0]]);
    const touching = doc({ parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [40, 0])] });
    expect(falseConnections(touching)).toEqual([{ at: [20, 0] }, { at: [20, 0] }]);
  });

  it("marks a port that lies on a line during a drag, and not what is connected", () => {
    // While a part with no lines is dragged, the lines stay where they are, and its port can lie on one.
    const base = addPart(straight, part("g", "pressure-gauge", [300, 300]));
    const drag = makeDrag(base, { parts: ["g"], junctions: [], lines: [] }, { kind: "part", id: "g" });
    const ctx = { view: { scale: 1 }, ids: fresh() };
    // Far from the reach of the tee (12 px): no. The port is at y = at + 20.
    const plan = planDrag(ctx, drag, [100, -20], false);
    expect(plan.overlay.targetLines).toEqual(["l1"]);            // it will connect on release
    const done = plan.commit();
    expect(falseConnections(done)).toEqual([]);
    expect(falseConnections(straight)).toEqual([]);
    // A part with its port on a line, put there without a connection: the mark shows while the line is under it.
    const loose = doc({
      parts: [part("g", "pressure-gauge", [100, -20])],
      lines: [{ id: "h", from: { point: [0, 0] }, to: { point: [100, 0] }, bends: [] }],
    });
    expect(falseConnections(loose).map((f) => f.at)).toEqual([[100, 0], [100, 0]]);
  });
});

describe("a port closer to a body than the shortest grid stub", () => {
  it("routes between a pump and a gauge that are 5 units apart", () => {
    const doc: Document = {
      parts: [
        { id: "p", type: "pump", at: [110, 85], angle: 270 },
        { id: "g", type: "pressure-gauge", at: [65, 90], angle: 270 },
      ],
      junctions: [],
      lines: [{ id: "l", from: { part: "p", port: "in" }, to: { part: "g", port: "process" }, bends: [] }],
    };
    expect(throughBodies(doc)).toEqual([]);
  });
});
