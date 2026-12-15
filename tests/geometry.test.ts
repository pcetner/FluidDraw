import { describe, expect, it } from "vitest";
import type { Angle, Line, PartTypeId, Vec } from "../src/core/model";
import { ANGLES, STUB, autoRoute, dot, fixedRoute, nearestOnRoute, partBounds, partPorts, resolveEnd, rotate, segmentInRect, grow, simplify, sub } from "../src/core/geometry";
import { lineRoute } from "../src/core/route";
import { partTypes } from "../src/core/parts";
import { doc, part, routeProblem } from "./helpers";

describe("port positions", () => {
  it("puts the pump ports left and right at angle 0", () => {
    const ports = partPorts(part("p", "pump", [100, 50]));
    expect(ports).toEqual([
      { name: "in", at: [80, 50], direction: [-1, 0] },
      { name: "out", at: [120, 50], direction: [1, 0] },
    ]);
  });

  it("turns the pump ports clockwise with the part", () => {
    const at = (angle: Angle) => partPorts(part("p", "pump", [100, 50], angle)).map((p) => [p.name, p.at, p.direction]);
    expect(at(90)).toEqual([["in", [100, 30], [0, -1]], ["out", [100, 70], [0, 1]]]);
    expect(at(180)).toEqual([["in", [120, 50], [1, 0]], ["out", [80, 50], [-1, 0]]]);
    expect(at(270)).toEqual([["in", [100, 70], [0, 1]], ["out", [100, 30], [0, -1]]]);
  });

  it("puts the gauge port below the dial at angle 0 and turns it with the part", () => {
    const at = (angle: Angle) => partPorts(part("g", "pressure-gauge", [0, 0], angle))[0];
    expect(at(0)).toEqual({ name: "process", at: [0, 20], direction: [0, 1] });
    expect(at(90)).toEqual({ name: "process", at: [-20, 0], direction: [-1, 0] });
    expect(at(180)).toEqual({ name: "process", at: [0, -20], direction: [0, -1] });
    expect(at(270)).toEqual({ name: "process", at: [20, 0], direction: [1, 0] });
  });

  it("keeps every port of every part type on the grid, on the body edge, pointing out", () => {
    for (const type of partTypes) {
      for (const angle of ANGLES) {
        const p = part("x", type.type, [30, -70], angle);
        const body = partBounds(p);
        for (const port of partPorts(p)) {
          expect(Math.abs(port.at[0] % 10)).toBe(0);
          expect(Math.abs(port.at[1] % 10)).toBe(0);
          expect(Math.hypot(port.direction[0], port.direction[1])).toBe(1);
          if (type.type === "hose-reel" && port.name === "in") {
            expect(port.at).toEqual(p.at);
            continue;
          }
          // one step outward leaves the body; the port is not inside the body
          const out: Vec = [port.at[0] + port.direction[0], port.at[1] + port.direction[1]];
          expect(out[0] < body.x0 || out[0] > body.x1 || out[1] < body.y0 || out[1] > body.y1).toBe(true);
          expect(segmentInRect(port.at, port.at, grow(body, -1))).toBe(false);
        }
      }
    }
  });

  it("rotates without making negative zero", () => {
    expect(Object.is(rotate([0, 0], 90)[0], 0)).toBe(true);
    expect(Object.is(rotate([20, 0], 180)[1], 0)).toBe(true);
  });
});

describe("automatic routes", () => {
  it("draws one straight segment for two ports that face each other on one line", () => {
    const d = doc({
      parts: [part("a", "pump", [0, 0]), part("b", "ball-valve", [200, 0])],
      lines: [{ id: "l", from: { part: "a", port: "out" }, to: { part: "b", port: "a" }, bends: [] }],
    });
    expect(lineRoute(d, d.lines[0]!)).toEqual([[20, 0], [180, 0]]);
  });

  it("draws one straight segment for a close aligned pair with no room for stubs", () => {
    const d = doc({
      parts: [part("a", "pump", [0, 0]), part("b", "ball-valve", [50, 0])],
      lines: [{ id: "l", from: { part: "a", port: "out" }, to: { part: "b", port: "a" }, bends: [] }],
    });
    expect(lineRoute(d, d.lines[0]!)).toEqual([[20, 0], [30, 0]]);
  });

  it("leaves each port along its direction with a 20-unit stub where there is space", () => {
    const d = doc({
      parts: [part("a", "pump", [0, 0]), part("b", "ball-valve", [200, 100])],
      lines: [{ id: "l", from: { part: "a", port: "out" }, to: { part: "b", port: "a" }, bends: [] }],
    });
    const route = lineRoute(d, d.lines[0]!);
    expect(route).toEqual([[20, 0], [100, 0], [100, 100], [180, 100]]);
  });

  it("goes around its own part when the target is behind the port", () => {
    const d = doc({
      parts: [part("a", "pump", [0, 0])],
      lines: [{ id: "l", from: { part: "a", port: "out" }, to: { point: [-100, 0] }, bends: [] }],
    });
    const route = lineRoute(d, d.lines[0]!);
    expect(routeProblem(route)).toBeUndefined();
    expect(route[1]).toEqual([40, 0]);
    const inner = grow(partBounds(d.parts[0]!), -1);
    for (let i = 0; i + 1 < route.length; i++) expect(segmentInRect(route[i]!, route[i + 1]!, inner)).toBe(false);
  });

  it("is orthogonal with no repeated or collinear points for many placements and angles", () => {
    const types: PartTypeId[] = ["pump", "ball-valve", "pressure-gauge"];
    const offsets = [-200, -60, -30, 0, 10, 40, 130];
    let checked = 0, withStub = 0;
    for (const ta of types) for (const tb of types) for (const aa of ANGLES) for (const ab of ANGLES) {
      for (const dx of offsets) for (const dy of offsets) {
        const a = part("a", ta, [0, 0], aa), b = part("b", tb, [dx, dy], ab);
        for (const pa of partPorts(a)) for (const pb of partPorts(b)) {
          if (pa.at[0] === pb.at[0] && pa.at[1] === pb.at[1]) continue;
          const line: Line = { id: "l", from: { part: "a", port: pa.name }, to: { part: "b", port: pb.name }, bends: [] };
          const d = doc({ parts: [a, b], lines: [line] });
          const route = lineRoute(d, line);
          const problem = routeProblem(route);
          if (problem) throw new Error(`${ta}@${aa}.${pa.name} -> ${tb}@${ab}.${pb.name} at ${dx},${dy}: ${problem}: ${JSON.stringify(route)}`);
          expect(route[0]).toEqual(pa.at);
          expect(route[route.length - 1]).toEqual(pb.at);
          checked++;
          // Parts well apart: both ends leave along the port direction, with a full stub unless the route is straight.
          const bodiesApart = Math.abs(dx) >= 130 || Math.abs(dy) >= 130;
          if (bodiesApart) {
            const outA = dot(sub(route[1]!, route[0]!), pa.direction);
            const outB = dot(sub(route[route.length - 2]!, route[route.length - 1]!), pb.direction);
            // Two ports that face each other share the space between them.
            const gap = dot(sub(pb.at, pa.at), pa.direction), facing = dot(pa.direction, pb.direction) === -1;
            const stub = facing && gap > 0 ? Math.min(STUB, gap / 2) : STUB;
            if (!(outA > 0 && outB > 0) || (route.length > 2 && (outA < stub || outB < stub))) {
              throw new Error(`${ta}@${aa}.${pa.name} -> ${tb}@${ab}.${pb.name} at ${dx},${dy}: bad stub: ${JSON.stringify(route)}`);
            }
            withStub++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(15000);
    expect(withStub).toBeGreaterThan(5000);
  }, 30000);

  it("is clean between ports, junctions and free points", () => {
    const a = resolveEnd(doc({ parts: [part("a", "pressure-gauge", [0, 0], 90)] }), { part: "a", port: "process" })!;
    for (const x of [-90, -20, 0, 15, 60]) for (const y of [-90, -20, 0, 15, 60]) {
      if (x === a.at[0] && y === a.at[1]) continue;
      const free = { at: [x, y] as Vec, dir: null, body: null };
      expect(routeProblem(autoRoute(a, free))).toBeUndefined();
      expect(routeProblem(autoRoute(free, a))).toBeUndefined();
      expect(routeProblem(autoRoute(free, { at: [7, 7], dir: null, body: null }))).toBeUndefined();
    }
  });
});

describe("user routes", () => {
  const free = (at: Vec) => ({ at, dir: null, body: null });

  it("keeps the fixed points when both ends line up", () => {
    expect(fixedRoute(free([0, 0]), [[50, 0], [50, 80]], free([120, 80]))).toEqual([[0, 0], [50, 0], [50, 80], [120, 80]]);
  });

  it("slides the first corner when the first end moves", () => {
    // the start moved from y=0 to y=30: the corner at x=50 moves with it
    expect(fixedRoute(free([0, 30]), [[50, 0], [50, 80]], free([120, 80]))).toEqual([[0, 30], [50, 30], [50, 80], [120, 80]]);
  });

  it("slides the last corner when the last end moves", () => {
    expect(fixedRoute(free([0, 0]), [[50, 0], [50, 80]], free([120, 60]))).toEqual([[0, 0], [50, 0], [50, 60], [120, 60]]);
  });

  it("removes repeated and collinear points", () => {
    expect(simplify([[0, 0], [0, 0], [10, 0], [20, 0], [20, 0], [20, 30], [20, 10]])).toEqual([[0, 0], [20, 0], [20, 10]]);
  });
});

describe("hit distance", () => {
  it("gives the distance, the segment and the nearest point", () => {
    const route: Vec[] = [[0, 0], [100, 0], [100, 80]];
    expect(nearestOnRoute(route, [40, 7])).toEqual({ distance: 7, segment: 0, point: [40, 0] });
    expect(nearestOnRoute(route, [104, 50])).toEqual({ distance: 4, segment: 1, point: [100, 50] });
    expect(nearestOnRoute(route, [-3, -4])).toEqual({ distance: 5, segment: 0, point: [0, 0] });
  });
});
