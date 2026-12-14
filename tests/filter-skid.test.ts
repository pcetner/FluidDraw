import { expect, it } from "vitest";
import drawing from "../examples/filter-skid.fluid.json?raw";
import operations from "../examples/filter-skid.operations.json";
import { write } from "../src/core/file";
import { problems } from "../src/core/problems";
import { lineRoute } from "../src/core/route";
import { positionOf } from "../src/core/states";
import { renderSvg } from "../src/core/svg";
import { falseConnections } from "../src/core/check";
import { crossings, overlaps, throughBodies } from "./clear";
import { edited } from "./access-fixtures";

const file = edited(operations), {doc} = file;

it("rebuilds the filter skid exactly, including every line value and effective valve and pump position", () => {
  expect(write(file)).toBe(drawing.replaceAll("\r\n", "\n"));
  expect(problems(file)).toEqual([]);
  expect(doc.lines).toHaveLength(14);
  for (const line of doc.lines) expect(line).toMatchObject({fluid:"water", size:[{value:"1 in"}],
    material:[{value:"Stainless steel"}], pressure:[{value:"150 psig",marks:["design"]}]});
  const parts = ["Pump", "Filter inlet", "Filter outlet", "Bypass"].map((name) => doc.parts.find((p) => p.name === name)!);
  expect(file.states.map((s) => [s.name, ...parts.map((p) => positionOf(file.states, s.id, p)?.position)])).toEqual([
    ["Default State", "running", "open", "open", "closed"],
    ["Filter change", "running", "closed", "closed", "open"],
    ["Shutdown", "stopped", "closed", "closed", "closed"],
  ]);
});

it("draws a straight process row, two straight gauge taps, and four necessary pipe corners", () => {
  expect(crossings(doc)).toHaveLength(0);
  expect(overlaps(doc)).toHaveLength(0);
  expect(throughBodies(doc)).toHaveLength(0);
  expect(falseConnections(doc)).toHaveLength(0);
  const routes = doc.lines.map((l) => lineRoute(doc, l));
  expect(routes.reduce((sum, r) => sum + r.length - 2, 0)).toBe(4);
  // Inspect the actual top-level SVG pipe polylines, including the tee at
  // the turn on the return. Symbol strokes are nested inside groups.
  const expected = [
    "30,20 110,20", "150,20 230,20", "270,20 350,20", "350,20 370,20",
    "410,20 460,20", "460,20 510,20", "550,20 600,20", "600,20 650,20",
    "690,20 710,20", "710,20 710,60 0,60 0,40",
    "460,20 460,-20", "600,20 600,-20",
    "350,20 350,-120 510,-120", "550,-120 710,-120 710,20",
  ];
  for (const state of file.states) {
    const svg = renderSvg(file, state.id);
    expect([...svg.matchAll(/^<polyline points="([^"]+)"/gm)].map((m) => m[1])).toEqual(expected);
  }
});
