import { describe, expect, it } from "vitest";
import type { Document, Line, Vec } from "../src/core/model";
import { findLine, findPart } from "../src/core/model";
import { linesAt, looseEnds, nets } from "../src/core/connect";
import {
  addLine, addPart, deleteItems, dockPorts, idSource, insertPart, joinLooseEnds, moveItems, moveSegment,
  placePart, resetRoute, setEnd, splitLine, teePart, turnParts,
} from "../src/core/edit";
import type { IdSource } from "../src/core/edit";
import { isOrthogonal, partPorts, portPosition } from "../src/core/geometry";
import { lineRoute } from "../src/core/route";
import { doc, part, routeProblem } from "./helpers";

/** New IDs n1, n2, ... that do not collide with the IDs written in these tests. */
const fresh = (): IdSource => { let n = 0; return () => `n${++n}`; };
const none = { parts: [], junctions: [], lines: [] };
const route = (d: Document, id: string): Vec[] => lineRoute(d, findLine(d, id)!);
const ids = (d: Document) => ({
  parts: d.parts.map((p) => p.id), junctions: d.junctions.map((j) => j.id), lines: d.lines.map((l) => l.id),
});
function expectClean(d: Document): void {
  for (const line of d.lines) {
    const problem = routeProblem(lineRoute(d, line));
    if (problem) throw new Error(`line ${line.id}: ${problem}: ${JSON.stringify(lineRoute(d, line))}`);
  }
}

// pump -> valve on one line, 200 apart
const straight = doc({
  parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [200, 0])],
  lines: [{ id: "l1", from: { part: "pump", port: "out" }, to: { part: "valve", port: "a" }, bends: [] }],
});

// pump -> valve with a step: [20,0] [100,0] [100,100] [180,100]
const stepped = doc({
  parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [200, 100])],
  lines: [{ id: "l1", from: { part: "pump", port: "out" }, to: { part: "valve", port: "a" }, bends: [] }],
});

describe("adding lines", () => {
  it("refuses a line from a port to itself", () => {
    const r = addLine(straight, "x", { part: "pump", port: "in" }, { part: "pump", port: "in" });
    expect(r).toEqual({ ok: false, reason: "same-end" });
  });

  it("refuses a second line between the same two ends, in either order", () => {
    const end1 = { part: "pump", port: "out" }, end2 = { part: "valve", port: "a" };
    expect(addLine(straight, "x", end1, end2)).toEqual({ ok: false, reason: "duplicate" });
    expect(addLine(straight, "x", end2, end1)).toEqual({ ok: false, reason: "duplicate" });
  });

  it("allows several lines at one port", () => {
    const r = addLine(straight, "x", { part: "pump", port: "out" }, { part: "valve", port: "b" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(linesAt(r.doc, { part: "pump", port: "out" }).map((l) => l.id)).toEqual(["l1", "x"]);
  });

  it("refuses an end that does not exist", () => {
    expect(addLine(straight, "x", { part: "pump", port: "out" }, { part: "nobody", port: "a" })).toEqual({ ok: false, reason: "missing" });
  });
});

describe("insert into a line", () => {
  it("splits the line, connects both ports and keeps the IDs", () => {
    const start = addPart(straight, part("v2", "ball-valve", [103, 4]));
    const d = insertPart(doc(start), "v2", "l1", [103, 4], fresh())!;
    expect(findPart(d, "v2")).toEqual(part("v2", "ball-valve", [100, 0], 0));
    expect(d.lines).toEqual([
      { id: "l1", from: { part: "pump", port: "out" }, to: { part: "v2", port: "a" }, bends: [] },
      { id: "n1", from: { part: "v2", port: "b" }, to: { part: "valve", port: "a" }, bends: [] },
    ]);
    expect(route(d, "l1")).toEqual([[20, 0], [80, 0]]);
    expect(nets(d)).toEqual([["pump.out", "v2.a"], ["v2.b", "valve.a"]]);
    expectClean(d);
  });

  it("turns the part to a vertical segment and keeps the rest of the route", () => {
    const start = doc(addPart(stepped, part("p2", "pump", [100, 50])));
    // The route without the part. With the loose part on it, the line goes round the part.
    const before = route(stepped, "l1");
    expect(routeProblem(route(start, "l1"))).toBeUndefined();
    expect(route(start, "l1")).not.toEqual(before);
    const d = insertPart(start, "p2", "l1", [100, 50], fresh())!;
    const p2 = findPart(d, "p2")!;
    expect(p2.at).toEqual([100, 50]);
    expect(p2.angle).toBe(90);                       // `in` faces the start of the line
    expect(portPosition(p2, "in")).toEqual([100, 30]);
    const second = d.lines[1]!;
    expect(d.lines[0]!.to).toEqual({ part: "p2", port: "in" });
    expect(second.from).toEqual({ part: "p2", port: "out" });
    // the two halves and the part cover the old route exactly
    expect([...route(d, "l1"), ...route(d, second.id)]).toEqual([[20, 0], [100, 0], [100, 30], [100, 70], [100, 100], [180, 100]]);
    expect(before).toEqual([[20, 0], [100, 0], [100, 100], [180, 100]]);
    expectClean(d);
  });

  it("keeps the angle of a part that already lies along the segment", () => {
    const start = doc(addPart(straight, part("v2", "ball-valve", [100, 0], 180)));
    const d = insertPart(start, "v2", "l1", [100, 0], fresh())!;
    expect(findPart(d, "v2")!.angle).toBe(180);
    expect(d.lines[0]!.to).toEqual({ part: "v2", port: "b" });
    expect(d.lines[1]!.from).toEqual({ part: "v2", port: "a" });
  });

  it("keeps 10 units of line on each side of the part", () => {
    const start = doc(addPart(straight, part("v2", "ball-valve", [22, 0])));
    const d = insertPart(start, "v2", "l1", [22, 0], fresh())!;
    expect(findPart(d, "v2")!.at).toEqual([50, 0]);
    expect(route(d, "l1")).toEqual([[20, 0], [30, 0]]);
  });

  it("does not insert into a segment shorter than the part plus 20 units", () => {
    const short = doc({
      parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [90, 0]), part("v2", "ball-valve", [45, 0])],
      lines: [{ id: "l1", from: { part: "pump", port: "out" }, to: { part: "valve", port: "a" }, bends: [] }],
    });
    expect(route(short, "l1")).toEqual([[20, 0], [70, 0]]);   // 50 long; the valve needs 60
    expect(insertPart(short, "v2", "l1", [45, 0], fresh())).toBeUndefined();
  });

  it("does not insert a part that has connections, or a part with one port", () => {
    const d = doc({
      ...straight,
      parts: [...straight.parts, part("v2", "ball-valve", [100, 60]), part("g", "pressure-gauge", [100, 0])],
      lines: [...straight.lines, { id: "l2", from: { part: "v2", port: "a" }, to: { point: [0, 60] }, bends: [] }],
    });
    expect(insertPart(d, "v2", "l1", [100, 0], fresh())).toBeUndefined();
    expect(insertPart(d, "g", "l1", [100, 0], fresh())).toBeUndefined();
  });

  it("keeps a user route on both sides", () => {
    const user = doc({
      ...straight,
      parts: [...straight.parts, part("v2", "ball-valve", [100, -60])],
      lines: [{ ...straight.lines[0]!, bends: [[40, 0], [40, -60], [160, -60], [160, 0]] }],
    });
    const d = insertPart(user, "v2", "l1", [100, -60], fresh())!;
    expect(route(d, "l1")).toEqual([[20, 0], [40, 0], [40, -60], [80, -60]]);
    expect(route(d, d.lines[1]!.id)).toEqual([[120, -60], [160, -60], [160, 0], [180, 0]]);
  });
});

describe("tee into a line", () => {
  it("puts a junction on the line and the gauge 40 units from it", () => {
    const start = doc(addPart(straight, part("g", "pressure-gauge", [97, -18])));
    const d = teePart(start, "g", "l1", [97, 2], fresh())!;
    expect(d.junctions).toEqual([{ id: "n1", at: [100, 0] }]);
    const g = findPart(d, "g")!;
    expect(g.angle).toBe(0);
    expect(portPosition(g, "process")).toEqual([100, -40]);
    expect(g.at).toEqual([100, -60]);
    expect(d.lines.map((l) => [l.id, l.from, l.to])).toEqual([
      ["l1", { part: "pump", port: "out" }, { junction: "n1" }],
      ["n2", { junction: "n1" }, { part: "valve", port: "a" }],
      ["n3", { part: "g", port: "process" }, { junction: "n1" }],
    ]);
    expect(route(d, "n3")).toEqual([[100, -40], [100, 0]]);
    expect(nets(d)).toEqual([["g.process", "pump.out", "valve.a"]]);
    expect(linesAt(d, { junction: "n1" })).toHaveLength(3);
    expectClean(d);
  });

  it("keeps the gauge on its side of the line and turns it to face the line", () => {
    const below = doc(addPart(straight, part("g", "pressure-gauge", [100, 20], 180)));
    const d = teePart(below, "g", "l1", [100, 0], fresh())!;
    expect(findPart(d, "g")).toEqual(part("g", "pressure-gauge", [100, 60], 180));
    const sideways = doc(addPart(stepped, part("g", "pressure-gauge", [120, 50], 90)));
    const d2 = teePart(sideways, "g", "l1", [100, 50], fresh())!;
    const g = findPart(d2, "g")!;
    expect(portPosition(g, "process")).toEqual([140, 50]);
    expect(route(d2, "n3")).toEqual([[140, 50], [100, 50]]);
    expectClean(d2);
  });

  it("does not tee a part with two ports", () => {
    const start = doc(addPart(straight, part("v2", "ball-valve", [100, 0])));
    expect(teePart(start, "v2", "l1", [100, 0], fresh())).toBeUndefined();
  });
});

describe("split a line", () => {
  it("keeps the route of both halves", () => {
    const before = route(stepped, "l1");
    const split = splitLine(stepped, "l1", [100, 60], fresh())!;
    const d = split.doc;
    expect(d.junctions).toEqual([{ id: split.junction, at: [100, 60] }]);
    expect(route(d, "l1")).toEqual([[20, 0], [100, 0], [100, 60]]);
    expect(route(d, d.lines[1]!.id)).toEqual([[100, 60], [100, 100], [180, 100]]);
    expect(before).toEqual([[20, 0], [100, 0], [100, 100], [180, 100]]);
  });

  it("splits at a corner without a repeated point", () => {
    const d = splitLine(stepped, "l1", [100, 100], fresh())!.doc;
    expect(route(d, "l1")).toEqual([[20, 0], [100, 0], [100, 100]]);
    expect(route(d, d.lines[1]!.id)).toEqual([[100, 100], [180, 100]]);
    expectClean(d);
  });

  it("does not split at a port end", () => {
    expect(splitLine(straight, "l1", [20, 0], fresh())).toBeUndefined();
  });
});

describe("lines at a junction", () => {
  it("does not lay a new line on top of the line that it joins", () => {
    // the valve is below the line and its port points away from the junction
    const start = doc(addPart(straight, part("v2", "ball-valve", [100, 150])));
    const split = splitLine(start, "l1", [100, 0], fresh())!;
    const joined = addLine(split.doc, "x", { part: "v2", port: "a" }, { junction: split.junction });
    if (!joined.ok) throw new Error(joined.reason);
    const d = joined.doc;
    const r = route(d, "x");
    expect(r[0]).toEqual([80, 150]);
    expect(r.slice(-2)).toEqual([[100, 80], [100, 0]]);       // it arrives across the line, not along it
    expect(route(d, "l1")).toEqual([[20, 0], [100, 0]]);
    expect(route(d, d.lines[1]!.id)).toEqual([[100, 0], [180, 0]]);
    expectClean(d);
  });

  it("keeps later lines off earlier lines when the junction moves", () => {
    const tee = teePart(doc(addPart(straight, part("g", "pressure-gauge", [100, -20]))), "g", "l1", [100, 0], fresh())!;
    const d = moveItems(doc(tee), { ...none, junctions: ["n1"] }, [0, 30]);
    const out = (id: string): Vec => {                         // the direction of a line as it leaves the junction
      const line = findLine(d, id)!, r = route(d, id);
      const [at, next] = "junction" in line.from ? [r[0]!, r[1]!] : [r[r.length - 1]!, r[r.length - 2]!];
      return [Math.sign(next[0] - at[0]), Math.sign(next[1] - at[1])];
    };
    const directions = d.lines.map((l) => out(l.id).join());
    expect(new Set(directions).size).toBe(3);
    expectClean(d);
  });
});

describe("docking", () => {
  it("moves the part so the ports are 40 units apart and joins them", () => {
    const start = doc({ parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [42, 3])] });
    const d = dockPorts(start, "valve", "a", "pump", "out", fresh())!;
    expect(findPart(d, "valve")!.at).toEqual([80, 0]);
    expect(d.lines).toEqual([{ id: "n1", from: { part: "pump", port: "out" }, to: { part: "valve", port: "a" }, bends: [] }]);
    expect(route(d, "n1")).toEqual([[20, 0], [60, 0]]);
  });

  it("does not dock a port that has a line", () => {
    expect(dockPorts(doc(addPart(straight, part("v2", "ball-valve", [0, 0]))), "v2", "a", "pump", "out", fresh())).toBeUndefined();
  });

  it("joins two free ends into one line", () => {
    const start = doc({
      parts: straight.parts,
      lines: [
        { id: "a", from: { part: "pump", port: "out" }, to: { point: [80, 0] }, bends: [] },
        { id: "b", from: { point: [100, 40] }, to: { part: "valve", port: "a" }, bends: [] },
      ],
    });
    const r = joinLooseEnds(start, "a", "to", "b", "from");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.lines.map((l) => [l.id, l.from, l.to])).toEqual([["a", { part: "pump", port: "out" }, { part: "valve", port: "a" }]]);
    expect(looseEnds(r.doc)).toEqual([]);
    expectClean(r.doc);
  });
});

describe("deletion", () => {
  it("leaves the lines of a deleted part with free ends at the old port positions", () => {
    const d = deleteItems(stepped, { ...none, parts: ["valve"] });
    expect(ids(d)).toEqual({ parts: ["pump"], junctions: [], lines: ["l1"] });
    expect(findLine(d, "l1")!.to).toEqual({ point: [180, 100] });
    expect(route(d, "l1")).toEqual([[20, 0], [100, 0], [100, 100], [180, 100]]);
    expect(looseEnds(d)).toEqual([{ line: "l1", which: "to", at: [180, 100] }]);
  });

  // a tee: pump - j - valve, and a gauge on j
  const tee = doc(teePart(addPart(straight, part("g", "pressure-gauge", [100, -20])), "g", "l1", [100, 0], fresh())!);
  const [first, second, stub] = tee.lines.map((l) => l.id) as [string, string, string];

  it("merges the two lines that are left on a junction into one line", () => {
    const d = deleteItems(tee, { ...none, lines: [stub] });
    expect(d.junctions).toEqual([]);
    expect(d.lines).toEqual([{ id: first, from: { part: "pump", port: "out" }, to: { part: "valve", port: "a" }, bends: [] }]);
    expect(route(d, first)).toEqual([[20, 0], [180, 0]]);
    expect(findPart(d, "g")).toBeDefined();
  });

  it("merges around a corner and keeps the route", () => {
    const d = deleteItems(tee, { ...none, lines: [second] });
    expect(d.junctions).toEqual([]);
    expect(d.lines).toHaveLength(1);
    const merged = d.lines[0]!;
    expect([merged.from, merged.to]).toEqual([{ part: "pump", port: "out" }, { part: "g", port: "process" }]);
    expect(lineRoute(d, merged)).toEqual([[20, 0], [100, 0], [100, -40]]);
  });

  it("turns a junction with one line left into a free end, and removes a junction with none", () => {
    const one = deleteItems(tee, { ...none, lines: [first, second] });
    expect(one.junctions).toEqual([]);
    expect(one.lines).toEqual([{ id: stub, from: { part: "g", port: "process" }, to: { point: [100, 0] }, bends: [] }]);
    const zero = deleteItems(tee, { ...none, lines: [first, second, stub] });
    expect(ids(zero)).toEqual({ parts: ["pump", "valve", "g"], junctions: [], lines: [] });
  });

  it("leaves a junction with three lines alone", () => {
    const four = addLine(addPart(tee, part("v2", "ball-valve", [100, 100], 90)), "x", { junction: "n1" }, { part: "v2", port: "a" });
    if (!four.ok) throw new Error(four.reason);
    const d = deleteItems(doc(four.doc), { ...none, lines: ["x"] });
    expect(d.junctions).toHaveLength(1);
    expect(d.lines.map((l) => l.id)).toEqual([first, second, stub]);
  });

  it("turns the lines of a deleted junction into free ends", () => {
    const d = deleteItems(tee, { ...none, junctions: ["n1"] });
    expect(d.junctions).toEqual([]);
    expect(looseEnds(d).map((e) => e.at)).toEqual([[100, 0], [100, 0], [100, 0]]);
    expect(nets(d)).toEqual([]);
  });

  it("deletes a part and its line together", () => {
    const d = deleteItems(tee, { ...none, parts: ["g"], lines: [stub] });
    expect(ids(d)).toEqual({ parts: ["pump", "valve"], junctions: [], lines: [first] });
  });
});

describe("moving ends", () => {
  const user = doc({
    parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [200, 100])],
    junctions: [{ id: "j", at: [60, 200] }],
    lines: [
      { id: "l1", from: { part: "pump", port: "out" }, to: { part: "valve", port: "a" }, bends: [[60, 0], [60, 100]] },
      { id: "l2", from: { part: "valve", port: "b" }, to: { junction: "j" }, bends: [[260, 100], [260, 200]] },
      { id: "l3", from: { junction: "j" }, to: { point: [0, 300] }, bends: [[60, 300]] },
    ],
  });

  it("keeps user routes orthogonal when a part moves", () => {
    for (const dx of [-170, -30, 0, 10, 45, 300]) for (const dy of [-250, -20, 0, 10, 35, 180]) {
      for (const moved of [["pump"], ["valve"], ["pump", "valve"]]) {
        const d = moveItems(user, { ...none, parts: moved }, [dx, dy]);
        for (const line of d.lines) expect(isOrthogonal(lineRoute(d, line))).toBe(true);
        expectClean(d);
        // every user route is still a user route, unless it became straight
        for (const line of d.lines) expect(line.bends.length > 0 || lineRoute(d, line).length === 2).toBe(true);
      }
    }
  });

  it("slides the corner next to the moved end and keeps the other corners", () => {
    const d = moveItems(user, { ...none, parts: ["pump"] }, [0, 30]);
    expect(route(d, "l1")).toEqual([[20, 30], [60, 30], [60, 100], [180, 100]]);
    expect(findLine(d, "l1")!.bends).toEqual([[60, 30], [60, 100]]);
    expect(findLine(d, "l2")).toBe(findLine(user, "l2"));     // untouched lines are the same objects
  });

  it("moves the bends with the line when both ends move", () => {
    const d = moveItems(user, { ...none, parts: ["pump", "valve"] }, [10, -20]);
    expect(findLine(d, "l1")!.bends).toEqual([[70, -20], [70, 80]]);
  });

  it("keeps user routes orthogonal when a junction moves or a part turns", () => {
    for (const delta of [[15, 0], [0, -35], [-120, 60], [300, -300]] as Vec[]) {
      const d = moveItems(user, { ...none, junctions: ["j"] }, delta);
      for (const line of d.lines) expect(isOrthogonal(lineRoute(d, line))).toBe(true);
      expectClean(d);
    }
    let d: Document = user;
    for (let i = 0; i < 4; i++) {
      d = turnParts(d, ["valve", "pump"], 90);
      for (const line of d.lines) expect(isOrthogonal(lineRoute(d, line))).toBe(true);
      expectClean(d);
    }
    expect(d.parts).toEqual(user.parts);
  });

  it("keeps user routes orthogonal when a free end moves or connects", () => {
    const moved = setEnd(user, "l3", "to", { point: [35, 245] });
    if (!moved.ok) throw new Error(moved.reason);
    expect(route(moved.doc, "l3")).toEqual([[60, 200], [60, 245], [35, 245]]);
    const joined = setEnd(user, "l3", "to", { part: "pump", port: "in" });
    if (!joined.ok) throw new Error(joined.reason);
    expectClean(joined.doc);
    expect(looseEnds(joined.doc)).toEqual([]);
  });

  it("refuses to put both ends of a line on one port or junction", () => {
    expect(setEnd(user, "l3", "to", { junction: "j" })).toEqual({ ok: false, reason: "same-end" });
    expect(setEnd(user, "l3", "to", { part: "valve", port: "b" })).toEqual({ ok: false, reason: "duplicate" });
  });

  it("lets automatic lines follow a part that moves or turns", () => {
    const d = placePart(straight, "valve", [200, 100], 90);
    expect(route(d, "l1")[0]).toEqual([20, 0]);
    expect(route(d, "l1").at(-1)).toEqual(partPorts(findPart(d, "valve")!)[0]!.at);
    expectClean(d);
  });
});

describe("moving a segment", () => {
  it("moves a middle segment across itself", () => {
    const d = moveSegment(stepped, "l1", 1, 30);
    expect(route(d, "l1")).toEqual([[20, 0], [130, 0], [130, 100], [180, 100]]);
    expect(findLine(d, "l1")!.bends).toEqual([[130, 0], [130, 100]]);
  });

  it("adds corners and keeps stubs where the segment touches a port", () => {
    const d = moveSegment(straight, "l1", 0, -40);
    expect(route(d, "l1")).toEqual([[20, 0], [40, 0], [40, -40], [160, -40], [160, 0], [180, 0]]);
    const first = moveSegment(stepped, "l1", 0, 20);
    expect(route(first, "l1")).toEqual([[20, 0], [40, 0], [40, 20], [100, 20], [100, 100], [180, 100]]);
  });

  it("moves a free end with its segment and adds a corner at a junction", () => {
    const d0 = doc({
      junctions: [{ id: "j", at: [0, 0] }],
      lines: [{ id: "l", from: { junction: "j" }, to: { point: [100, 0] }, bends: [] }],
    });
    const d = moveSegment(d0, "l", 0, 50);
    expect(findLine(d, "l")).toEqual({ id: "l", from: { junction: "j" }, to: { point: [100, 50] }, bends: [[0, 50]] });
  });

  it("returns to the automatic route on reset", () => {
    const d = resetRoute(moveSegment(stepped, "l1", 1, 30), "l1");
    expect(d.lines).toEqual(stepped.lines);
    expect(resetRoute(stepped, "l1")).toBe(stepped);
  });
});

describe("edits do not change their input", () => {
  // Every document made by `doc()` is deeply frozen, so a write would throw in
  // the tests above. This test also compares a copy taken before the edits.
  it("leaves the input document as it was", () => {
    const start = doc({
      parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [200, 100]), part("g", "pressure-gauge", [100, 40]), part("v2", "ball-valve", [300, 300])],
      junctions: [{ id: "j", at: [100, 200] }],
      lines: [
        { id: "l1", from: { part: "pump", port: "out" }, to: { part: "valve", port: "a" }, bends: [[60, 0], [60, 100]] },
        { id: "l2", from: { part: "valve", port: "b" }, to: { junction: "j" }, bends: [] },
        { id: "l3", from: { junction: "j" }, to: { point: [0, 300] }, bends: [] },
        { id: "l4", from: { junction: "j" }, to: { point: [100, 400] }, bends: [] },
      ] satisfies Line[],
    });
    const copy = JSON.parse(JSON.stringify(start)) as Document;
    const next = idSource();
    expect([next("part"), next("line"), next("line"), next("junction")]).toEqual(["p1", "l1", "l2", "j1"]);
    const sel = { parts: ["pump"], junctions: ["j"], lines: ["l3"] };
    addPart(start, part("n", "pump", [5, 5]));
    placePart(start, "valve", [10, 10], 180);
    turnParts(start, ["pump", "valve"], -90);
    moveItems(start, sel, [15, -25]);
    addLine(start, "n", { part: "pump", port: "in" }, { point: [-90, 40] });
    setEnd(start, "l3", "to", { part: "pump", port: "in" });
    moveSegment(start, "l1", 1, 20);
    moveSegment(start, "l3", 0, 20);
    resetRoute(start, "l1");
    splitLine(start, "l1", [60, 50], next);
    insertPart(start, "v2", "l1", [120, 100], next);
    teePart(start, "g", "l1", [100, 100], next);
    dockPorts(start, "v2", "a", "pump", "in", next);
    joinLooseEnds(start, "l3", "to", "l4", "to");
    deleteItems(start, sel);
    deleteItems(start, { parts: [], junctions: [], lines: ["l2"] });
    expect(start).toEqual(copy);
  });
});
