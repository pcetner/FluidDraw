import { expect, it } from "vitest";
import { add, edited, port } from "./access-fixtures";
import { lineRoute } from "../src/core/route";
import { operations } from "../src/core/operations";
import { STUB } from "../src/core/geometry";

const tank = {...add("tank", 0), name: "Tank"};
const pump = {op: "add_part", type: "pump", from: port("Tank", "right"), gap: 80};
const values = {fluid: "water", size: "1 in", material: "Stainless steel", pressureRating: "200 psig",
  length: "8 ft", pressure: {value: "150 psig", marks: ["design"]}};

it("aligns the pump inlet to the offset tank port and sets every property on the new straight pipe", () => {
  const {doc} = edited([tank, {...pump, line: values}]);
  const line = doc.lines[0]!;
  expect(doc.parts[1]).toMatchObject({angle: 0, at: [130,20]});
  expect(line).toMatchObject({from: port("p1", "right"), to: port("p2", "in"), fluid: "water",
    length: [{value:"8 ft"}], pressure: [values.pressure], pressureRating: [{value:"200 psig"}],
    material: [{value:"Stainless steel"}], size: [{value:"1 in"}]});
  expect(lineRoute(doc, line)).toEqual([[30,20],[110,20]]);
});

it.each([
  ["top", 0, 90, [0,-100]], ["bottom", 11, 270, [0,100]],
  ["left", 41, 0, [-100,20]], ["right", 81, 180, [140,20]],
])("aligns an explicit outlet at the %s, rounding the gap out to the grid", (source, gap, angle, at) => {
  const {doc} = edited([tank, {...pump, from: port("Tank", String(source)), port: "out", gap, angle}]);
  expect(doc.parts[1]).toMatchObject({at, angle});
  expect(lineRoute(doc, doc.lines[0]!)).toHaveLength(2);
});

it("gives a usable alternative gap and keeps the old file on a refusal", () => {
  const file = edited([tank, {...add("pump", 170, 20), name:"Obstacle"}]);
  const bad = operations(file, [{...pump, gap:120}]);
  expect(bad.ok).toBe(false);
  if (bad.ok) throw new Error("Expected a placement refusal");
  expect(bad.message).toMatch(/overlaps Obstacle \(p2\).*Use gap (\d+)/);
  const gap = Number(/Use gap (\d+)/.exec(bad.message)![1]);
  const {doc} = edited([{...pump, gap}], file);
  expect(lineRoute(doc, doc.lines[0]!)).toHaveLength(2);
  expect(file.doc.lines).toHaveLength(0);
});

it("explains an incompatible turn, occupied port, missing port and off-grid alignment", () => {
  expect(() => edited([tank, {...pump, angle:90}])).toThrow(/angle 90.*in.*face.*angle 0/i);
  expect(() => edited([tank, pump, pump])).toThrow(/Tank.*occupied/);
  expect(() => edited([tank, {...pump, port:"bad"}])).toThrow(/port.*in, out/);
  expect(() => edited([{...tank, at:[0,1]}, pump])).toThrow(/align.*grid/);
  const {doc} = edited([{...tank, at:[3,0]}, pump]);
  expect(doc.parts[1]?.at).toEqual([140,20]);
});

it("suggests a larger gap when the minimum gap overlaps an offset body", () => {
  const file = edited([tank, {...add("pump", 90, 50), name:"Spare"}]);
  expect(() => edited([{...pump, gap:40}], file)).toThrow(/overlaps Spare \(p2\).*Use gap 90/);
  const {doc} = edited([{...pump, gap:90}], file);
  expect(lineRoute(doc, doc.lines[0]!)).toEqual([[30,20],[120,20]]);
});

it.each([
  ["above", [0,0], [160,0], [80,0], [80,-70], 0],
  ["below", [0,0], [160,0], [80,0], [80,70], 180],
  ["left", [0,0], [0,160], [0,80], [-70,80], 270],
  ["right", [0,0], [0,160], [0,80], [70,80], 90],
])("tees a gauge %s and applies branch values only to its pipe", (side, a, b, at, center, angle) => {
  const {doc} = edited([{op:"connect", from:{point:a}, to:{point:b}, size:"2 in", length:"8 ft"},
    {op:"add_part", type:"pressure-gauge", from:{line:"l1", at}, side, gap:45, line:{size:"1 in"}}]);
  expect(doc.parts[0]).toMatchObject({at:center, angle});
  expect(doc.junctions).toEqual([{id:"j1", at}]);
  expect(doc.lines.map((l) => l.size?.[0]?.value)).toEqual(["2 in","2 in","1 in"]);
  expect(doc.lines.every((l) => !l.length && lineRoute(doc, l).length === 2)).toBe(true);
});

it("rejects a gauge on the wrong side, off a segment or inside a port's clearance", () => {
  const file = edited([tank, pump]);
  for (const [side, at] of [["left",[80,20]], ["above",[80,30]], ["below",[40,20]], ["above",[85,20]]]) {
    expect(() => edited([{op:"add_part", type:"pressure-gauge", from:{line:"l1", at}, side}], file)).toThrow(/grid point inside/);
  }
});

it("chooses a grid tee outside the port stub from either endpoint of connect", () => {
  for (const reverse of [false, true]) {
    const a = {point:[31,-80]}, b = {line:"l1"};
    const {doc} = edited([tank, pump, {op:"connect", from:reverse ? b : a, to:reverse ? a : b}]);
    expect(doc.junctions[0]?.at).toEqual([30+STUB,20]);
  }
});

it("compares two automatic tee locations on different lines together", () => {
  const {doc} = edited([{op:"connect",from:{point:[0,0]},to:{point:[600,0]}},
    {op:"connect",from:{point:[50,100]},to:{point:[120,100]}}, {op:"connect",from:{line:"l1"},to:{line:"l2"}}]);
  const [a,b] = doc.junctions.map((j) => j.at);
  expect(a![0]).toBe(b![0]);
  expect(a![0]).toBeGreaterThan(50);
  expect(a![0]).toBeLessThan(120);
  expect(lineRoute(doc, doc.lines.at(-1)!)).toEqual([a,b]);
});

it("sets connect values, selects several lines or all, and rolls back bad batch values", () => {
  const file = edited([0,100,200].map((y) => ({op:"connect", from:{point:[0,y]}, to:{point:[200,y]}, ...values})));
  const initial = file.doc.lines[0]!;
  expect(initial).toMatchObject({fluid: "water", pressure: [values.pressure], size: [{value:"1 in"}],
    material: [{value:values.material}], length:[{value:values.length}], pressureRating:[{value:values.pressureRating}]});
  const batch = edited([{op:"set_line", line:["l1","l3"], size:"2 in", fluid:"air"}], file);
  expect(batch.doc.lines.map((l) => [l.fluid,l.size![0]!.value])).toEqual([["air","2 in"],["water","1 in"],["air","2 in"]]);
  const all = edited([{op:"set_line", line:"all", fluid:null, size:null}], batch);
  expect(all.doc.lines.every((l) => !l.fluid && !l.size)).toBe(true);
  for (const bad of [{line:["l1","missing"], size:"2 in"}, {line:[], size:"1 in"}, {line:"all", pressure:"bad"}]) {
    expect(operations(file, [{op:"set_line", ...bad}]).ok).toBe(false);
  }
  expect(() => edited([tank, {...pump, line:{size:"bad"}}])).toThrow(/size field is invalid/);
  expect(() => edited([{op:"connect", from:{point:[0,0]}, to:{point:[100,0]}, length:"bad"}])).toThrow(/length field is invalid/);
});
