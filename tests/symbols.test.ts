// Step 4: the data of the part types and of their symbols in the three
// styles. Every rule here holds for every type and every style, so a new
// part type is checked as soon as it is in the list.

import { describe, expect, it } from "vitest";
import type { Angle, Fill, PartType, Shape, StyleId, Vec } from "../src/core/model";
import { ANGLES, GRID, rotate } from "../src/core/geometry";
import { DEFAULT_STYLE, findStyle, groups, partType, partTypes, positionsOf, styles, symbolOf, typesIn } from "../src/core/parts";
import { arc, fillOf, isDrawn, look, onCircle, outline } from "../src/core/shapes";

const STYLE_IDS: readonly StyleId[] = ["custom", "iso1219", "isa"];
const FILLS: readonly Fill[] = ["panel", "ink", "none", "body", "go", "stop"];
const cases = partTypes.flatMap((type) => STYLE_IDS.map((style) => [type.type, style, type] as const));
const every = partTypes.map((type) => [type.type, type] as const);
const positionIds = (type: PartType): string[] => positionsOf(type.type).map((position) => position.id);
/** The outline of a shape is inside the body, with room for float noise. */
const inside = (type: PartType, p: Vec): boolean => {
  const b = type.bounds, e = 0.011;
  return p[0] >= b.x0 - e && p[0] <= b.x1 + e && p[1] >= b.y0 - e && p[1] <= b.y1 + e;
};

describe("step 4: the list of part types, styles and groups", () => {
  it("has the built-in part types, each once", () => {
    expect(partTypes.map((type) => type.type)).toEqual([
      "pump", "aodd-pump", "tank", "filter", "last-chance-filter", "water-softener", "reverse-osmosis-unit",
      "ball-valve", "automated-ball-valve", "three-way-ball-valve", "solenoid-valve", "check-valve", "relief-valve", "pressure-reducing-valve",
      "pressure-gauge", "temperature-gauge", "flow-meter", "flow-sensor", "conductivity-sensor", "level-transmitter", "pressure-transducer", "differential-pressure-sensor",
      "flexible-hose", "hose-reel", "pipe-cap", "reducer", "off-page-connector", "qd-coupling", "orifice", "muffler",
    ]);
    for (const type of partTypes) expect(partType(type.type)).toBe(type);
    expect(new Set(partTypes.map((type) => type.name)).size).toBe(partTypes.length);
  });

  it("has the three styles, and the FluidDraw style is the default", () => {
    expect(styles.map((style) => style.id)).toEqual(STYLE_IDS);
    expect(DEFAULT_STYLE).toBe("custom");
    expect(findStyle("isa")?.name).toBe("ISA-5.1");
    expect(findStyle("din")).toBeUndefined();
    expect(findStyle(7)).toBeUndefined();
    for (const style of styles) expect(style.name.trim() && style.about.trim()).not.toBe("");
  });

  it("puts every part type in one group, and the list has the order of the groups", () => {
    expect(groups.map((group) => group.name)).toEqual(["Pumps and tanks", "Treatment", "Valves", "Instruments", "Pipe fittings and hoses"]);
    expect(groups.flatMap((group) => typesIn(group.id))).toEqual(partTypes);
    for (const group of groups) expect(typesIn(group.id).length).toBeGreaterThan(0);
  });

  it("keeps the IDs, the ports, the positions and the body of the three part types of step 1", () => {
    const facts = (id: "pump" | "ball-valve" | "pressure-gauge") => {
      const { ports, positions, bounds } = partType(id);
      return { ports: ports.map((port) => [port.name, port.at, port.direction]), positions: positions?.map((p) => [p.id, p.role, p.normal]), bounds };
    };
    expect(facts("pump")).toEqual({
      ports: [["in", [-20, 0], [-1, 0]], ["out", [20, 0], [1, 0]]],
      positions: [["running", "go", undefined], ["stopped", "stop", undefined]],
      bounds: { x0: -20, y0: -20, x1: 20, y1: 20 },
    });
    expect(facts("ball-valve")).toEqual({
      ports: [["a", [-20, 0], [-1, 0]], ["b", [20, 0], [1, 0]]],
      positions: [["open", "go", "NO"], ["closed", "stop", "NC"]],
      bounds: { x0: -20, y0: -10, x1: 20, y1: 10 },
    });
    expect(facts("pressure-gauge")).toEqual({
      ports: [["process", [0, 20], [0, 1]]],
      positions: undefined,
      bounds: { x0: -14, y0: -14, x1: 14, y1: 20 },
    });
  });

  it("keeps the FluidDraw symbols of the three part types of step 1", () => {
    const H = Math.sqrt(3) * 10;
    expect(symbolOf(partType("pump"), "custom").shapes).toEqual([
      { kind: "circle", centre: [0, 0], radius: 20, fill: "body" },
      { kind: "polygon", points: [[-10, -H], [20, 0], [-10, H]], fill: "none", fillIn: { running: "ink" } },
    ]);
    expect(symbolOf(partType("ball-valve"), "custom").shapes).toEqual([
      { kind: "polygon", points: [[-20, -10], [0, 0], [-20, 10]], fill: "body" },
      { kind: "polygon", points: [[20, -10], [0, 0], [20, 10]], fill: "body" },
      { kind: "circle", centre: [0, 0], radius: 5, fill: "panel", fillIn: { closed: "ink" } },
    ]);
    expect(symbolOf(partType("pressure-gauge"), "custom").shapes).toEqual([
      { kind: "polyline", points: [[0, 14], [0, 20]] },
      { kind: "circle", centre: [0, 0], radius: 14, fill: "panel" },
      { kind: "polyline", points: [[0, 0], [7, -8]] },
      { kind: "circle", centre: [0, 0], radius: 1.6, fill: "ink" },
    ]);
  });
});

describe("step 4: the ports and the positions of each part type", () => {
  it.each(every)("%s: every port is on the grid at every turn, on the edge of the body, and points away from it", (_id, type) => {
    expect(type.ports.length).toBeGreaterThan(0);
    expect(new Set(type.ports.map((port) => port.name)).size).toBe(type.ports.length);
    const b = type.bounds;
    expect(b.x0).toBeLessThan(b.x1);
    expect(b.y0).toBeLessThan(b.y1);
    for (const port of type.ports) {
      for (const angle of ANGLES as readonly Angle[]) {
        const at = rotate(port.at, angle);
        expect([at[0] % GRID, at[1] % GRID].map((v) => v + 0)).toEqual([0, 0]);
      }
      const [x, y] = port.at, [dx, dy] = port.direction;
      expect(Math.abs(dx) + Math.abs(dy)).toBe(1);
      // The port is on the edge that its direction leaves, and between the ends of that edge.
      if (type.type === "hose-reel" && port.name === "in") {
        expect([x,y,dx,dy]).toEqual([0,0,-1,0]);
      } else if (dx !== 0) { expect(x).toBe(dx > 0 ? b.x1 : b.x0); expect(y).toBeGreaterThanOrEqual(b.y0); expect(y).toBeLessThanOrEqual(b.y1); }
      else { expect(y).toBe(dy > 0 ? b.y1 : b.y0); expect(x).toBeGreaterThanOrEqual(b.x0); expect(x).toBeLessThanOrEqual(b.x1); }
    }
    // No two ports are at one place.
    expect(new Set(type.ports.map((port) => port.at.join())).size).toBe(type.ports.length);
  });

  it.each(every)("%s: every position has an ID, a name and a legal colour role", (_id, type) => {
    const positions = positionsOf(type.type);
    expect(new Set(positions.map((position) => position.id)).size).toBe(positions.length);
    expect(positions.length).not.toBe(1);
    for (const position of positions) {
      expect(position.id).toMatch(/^[a-z][a-z-]*$/);
      expect(position.name.trim()).not.toBe("");
      expect(position.paths ? ["none"] : ["go", "stop"]).toContain(position.role);
    }
    // The colour is no use if every position has the same one.
    if (positions.some(p => !p.paths)) expect(new Set(positions.map((position) => position.role)).size).toBe(2);
  });

  it("gives each part the positions of what it does", () => {
    const of = (id: Parameters<typeof positionsOf>[0]) => positionsOf(id).map((p) => [p.id, p.role, p.normal]);
    // A relief valve is closed in normal use, and it has no normal position to choose.
    expect(of("relief-valve")).toEqual([["closed", "stop", undefined], ["open", "go", undefined]]);
    // A solenoid valve has a normal position.
    expect(of("solenoid-valve")).toEqual([["closed", "stop", "NC"], ["open", "go", "NO"]]);
    for (const id of ["check-valve", "pressure-reducing-valve", "filter", "flow-meter", "temperature-gauge", "tank"] as const) expect(of(id)).toEqual([]);
  });

  it("gives the parts that go into a line two ports in one line, and the gauges one port", () => {
    for (const id of ["ball-valve", "automated-ball-valve", "solenoid-valve", "check-valve", "relief-valve", "pressure-reducing-valve", "flow-meter", "pump"] as const) {
      const ports = partType(id).ports;
      expect(ports.map((port) => port.at)).toEqual([[-20, 0], [20, 0]]);
      expect(ports.map((port) => port.direction)).toEqual([[-1, 0], [1, 0]]);
    }
    expect(partType("filter").ports.map((port) => [port.name, port.at])).toEqual([["in", [-20, 0]], ["out", [20, 0]], ["top", [0, -20]]]);
    const gauge = partType("pressure-gauge"), thermometer = partType("temperature-gauge");
    expect(thermometer.ports).toEqual(gauge.ports);
    expect(thermometer.bounds).toEqual(gauge.bounds);
    expect(partType("tank").ports.map((port) => port.name)).toEqual(["top", "bottom", "left", "right"]);
  });
});

describe("step 4: the symbol of each part type in each style", () => {
  it.each(STYLE_IDS)("connects the regulator sensing line to the outlet stub in %s, including after a mirror", style => {
    for (const mirrored of [false, true]) {
      const type = partType({type: "pressure-reducing-valve", mirrored});
      const outlet = type.ports.find(port => port.name === "out")!;
      // The sensing line leaves the actuator and meets the horizontal pipe outside the valve body.
      const taps = type.symbols[style].shapes.flatMap(shape =>
        shape.kind === "polyline" && shape.points.some(([, y]) => y !== 0)
          ? shape.points.filter(([x, y]) => y === 0 && Math.abs(x) > 10) : []);
      expect(taps).toHaveLength(1);
      expect(Math.sign(taps[0]![0])).toBe(outlet.direction[0]);
      expect(Math.abs(taps[0]![0])).toBeLessThan(Math.abs(outlet.at[0]));
    }
  });

  it.each(cases)("%s in %s: every shape is inside the body", (_id, style, type) => {
    const { shapes } = symbolOf(type, style);
    expect(shapes.length).toBeGreaterThan(0);
    for (const shape of shapes) {
      const out = outline(shape).filter((p) => !inside(type, p));
      expect(out, `${JSON.stringify(shape)} leaves the body ${JSON.stringify(type.bounds)}`).toEqual([]);
    }
  });

  it.each(cases)("%s in %s: every number is finite, and every fill and position is one that exists", (_id, style, type) => {
    const known = positionIds(type);
    for (const shape of symbolOf(type, style).shapes) {
      for (const p of outline(shape)) expect(Number.isFinite(p[0]) && Number.isFinite(p[1])).toBe(true);
      for (const id of shape.in ?? []) expect(known).toContain(id);
      if (shape.in) expect(shape.in.length).toBeGreaterThan(0);
      if (shape.kind === "polyline") { expect(shape.points.length).toBeGreaterThanOrEqual(2); continue; }
      if (shape.kind === "text") { expect(shape.text.trim()).not.toBe(""); expect(shape.size).toBeGreaterThanOrEqual(9); continue; }
      expect(FILLS).toContain(shape.fill);
      for (const [id, fill] of Object.entries(shape.fillIn ?? {})) { expect(known).toContain(id); expect(FILLS).toContain(fill); }
      if (shape.kind === "polygon") expect(shape.points.length).toBeGreaterThanOrEqual(3);
      if (shape.kind === "circle") expect(shape.radius).toBeGreaterThan(0);
      if (shape.kind === "path") expect(shape.steps.length).toBeGreaterThan(0);
    }
  });

  it.each(cases)("%s in %s: each position differs from the others in shape, and the body shows its colour", (_id, style, type) => {
    const { shapes } = symbolOf(type, style);
    const positions = positionIds(type);
    const looks = positions.map((id) => look(shapes, type, id));
    expect(new Set(looks).size).toBe(positions.length);
    // A hose is a line without a body. A dashed line shows that it is not connected.
    for (const id of type.type === "flexible-hose" ? [] : positions) {
      // A shape with the colour of the position is drawn, and it is large enough to see: 200 square units or more.
      const bodies = shapes.filter((shape) => isDrawn(shape, type, id) && ["body","go","stop"].includes(fillOf(shape, id)));
      const area = bodies.reduce((sum, shape) => {
        const xs = outline(shape).map((p) => p[0]), ys = outline(shape).map((p) => p[1]);
        return sum + (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)) * (shape.kind === "polygon" && shape.points.length === 3 ? 0.5 : shape.kind === "circle" ? Math.PI / 4 : 1);
      }, 0);
      expect(area).toBeGreaterThanOrEqual(200);
    }
    // A part with no positions has no shape that depends on one.
    if (positions.length === 0) {
      for (const shape of shapes) { expect(shape.in).toBeUndefined(); expect("fillIn" in shape ? shape.fillIn : undefined).toBeUndefined(); }
    }
  });

  it.each(cases)("%s in %s: the symbol says how far it is checked, and where it was compared", (_id, style, type) => {
    const drawn = symbolOf(type, style);
    if (style === "custom") {
      expect(drawn.status).toBe("own design");
      expect(drawn.sources).toEqual([]);
      expect(drawn.uses).toBeUndefined();
      return;
    }
    expect(drawn.status).toBe(["pressure-reducing-valve", "automated-ball-valve"].includes(type.type) && style === "isa"
      ? "compared with ISA-5.1-2009" : "not checked against the standard");
    if (type.type === "reverse-osmosis-unit") {
      expect(drawn.sources).toEqual([]);
      expect(drawn.note).toContain("general rectangle");
      expect(drawn.uses).toBe("custom");
    } else if (["aodd-pump","three-way-ball-valve","orifice","muffler","water-softener"].includes(type.type)) {
      expect(drawn.sources).toEqual([]);
      expect(drawn.uses).toBe("custom");
    } else {
      expect(drawn.sources.length).toBeGreaterThanOrEqual(2);
      if (type.letters && drawn.uses !== "custom") expect(drawn.shapes).not.toEqual(type.symbols.custom.shapes);
    }
    expect(new Set(drawn.sources.map((source) => source.title)).size).toBe(drawn.sources.length);
    for (const source of drawn.sources) {
      expect(source.title.trim()).not.toBe("");
      if (source.url !== undefined) expect(source.url).toMatch(/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\/\S+$/);
    }
    expect((drawn.note ?? "").trim()).not.toBe("");
    // Where the style uses the drawing of another style, the data says so, and the drawing is that one.
    if (drawn.uses) {
      expect(drawn.uses).not.toBe(style);
      expect(drawn.shapes).toEqual(symbolOf(type, drawn.uses).shapes);
    }
  });

  it("says where the two standard styles share a drawing", () => {
    const used = cases.filter(([, style, type]) => symbolOf(type, style).uses === "isa").map(([id, style]) => `${id} ${style}`);
    const waterParts = ["flow-sensor", "conductivity-sensor", "level-transmitter", "pressure-transducer", "differential-pressure-sensor", "flexible-hose", "pipe-cap", "reducer", "off-page-connector", "qd-coupling"];
    expect(used).toEqual(waterParts.map(id => id+" iso1219"));
  });
});

describe("step 4: shapes", () => {
  it("draws a shape with `in` only in those positions, and in the first position when no position is given", () => {
    const type = partType("solenoid-valve");
    const dot: Shape = { kind: "circle", centre: [0, 0], radius: 4, fill: "ink", in: ["closed"] };
    expect(isDrawn(dot, type, "closed")).toBe(true);
    expect(isDrawn(dot, type, "open")).toBe(false);
    expect(isDrawn(dot, type, undefined)).toBe(true);   // closed is the first position
    expect(isDrawn({ ...dot, in: ["open"] }, type, undefined)).toBe(false);
    expect(isDrawn({ kind: "circle", centre: [0, 0], radius: 4, fill: "ink" }, partType("filter"), undefined)).toBe(true);
  });

  it("gives the fill of a position, and the plain fill with no position", () => {
    const ball: Shape = { kind: "circle", centre: [0, 0], radius: 5, fill: "panel", fillIn: { closed: "ink" } };
    expect(fillOf(ball, "closed")).toBe("ink");
    expect(fillOf(ball, "open")).toBe("panel");
    expect(fillOf(ball, undefined)).toBe("panel");
    expect(fillOf({ kind: "polyline", points: [[0, 0], [1, 1]] }, "open")).toBe("none");
  });

  it("knows how far an arc reaches", () => {
    // A half circle over the top, clockwise on the page from the left to the right.
    const half = arc([0, 0], 10, 180, 360);
    const ys = outline(half).map((p) => p[1]), xs = outline(half).map((p) => p[0]);
    expect(Math.min(...ys)).toBeCloseTo(-10, 1);
    expect(Math.max(...ys)).toBeCloseTo(0, 5);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([-10, 10]);
    for (const p of outline(half)) expect(Math.hypot(p[0], p[1])).toBeCloseTo(10, 1);
    expect(onCircle([0, 0], 10, 90)).toEqual([0, 10]);
    // The roof of the tank reaches the top port, and no further.
    const roof = symbolOf(partType("tank"), "custom").shapes[0]!;
    expect(Math.min(...outline(roof).map((p) => p[1]))).toBeCloseTo(-40, 1);
    const vessel = symbolOf(partType("tank"), "isa").shapes[0]!;
    expect(Math.min(...outline(vessel).map((p) => p[1]))).toBeCloseTo(-40, 1);
    expect(Math.max(...outline(vessel).map((p) => p[1]))).toBeCloseTo(40, 1);
  });

  it("tells two positions apart by shape and not by the colour of the body", () => {
    const type = partType("ball-valve");
    const plain: Shape[] = [{ kind: "circle", centre: [0, 0], radius: 5, fill: "body" }];
    expect(look(plain, type, "open")).toBe(look(plain, type, "closed"));
    const ball: Shape[] = [{ kind: "circle", centre: [0, 0], radius: 5, fill: "panel", fillIn: { closed: "ink" } }];
    expect(look(ball, type, "open")).not.toBe(look(ball, type, "closed"));
    const bar: Shape[] = [{ kind: "polyline", points: [[0, -5], [0, 5]], in: ["closed"] }];
    expect(look(bar, type, "open")).not.toBe(look(bar, type, "closed"));
  });
});
