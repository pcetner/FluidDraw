import { expect, it } from "vitest";
import drawing from "../examples/heat-exchanger.fluid.json?raw";
import { checkedWrite, write } from "../src/core/file";
import { connectedLines, partLabel, setFluid } from "../src/core/names";
import { changeType } from "../src/core/library";
import { problems } from "../src/core/problems";
import { renderSvg } from "../src/core/svg";
import { crossings, overlaps, throughBodies } from "./clear";
import { load } from "./access-fixtures";

const file = load(drawing), {doc} = file;

it("opens the exchanger, traces its two circuits and draws both states without crossings", () => {
  expect(write(file)).toBe(drawing.replaceAll("\r\n", "\n"));
  expect(checkedWrite(file).ok).toBe(true);
  expect(doc.parts.map((p) => p.type)).toEqual(["heat-exchanger", "pump", "ball-valve", "ball-valve"]);
  expect(partLabel(doc, file, doc.parts[0]!)).toBe("WHX-001");
  expect(problems(file)).toEqual([]);
  expect(crossings(doc)).toEqual([]);
  expect(overlaps(doc)).toEqual([]);
  expect(throughBodies(doc)).toEqual([]);
  expect(connectedLines(doc, "l1").map((l) => l.id).sort()).toEqual(["l1", "l2", "l3"]);
  const next = setFluid(doc, ["l4"], "oil").doc;
  expect(next.lines.map((l) => l.fluid)).toEqual(["water", "water", "water", "oil", "oil"]);
  expect(file.states.map((s) => s.name)).toEqual(["Default State", "Isolated"]);
  for (const state of file.states) expect(renderSvg(file, state.id)).toContain("WHX-001");
});

it("uses the declared fluid paths for problem detection and defaults to one path", () => {
  const {paths: _paths, ...unpartitioned} = doc.library!.types[0]!;
  expect(() => changeType(file,unpartitioned.id,unpartitioned)).toThrow(/WHX-001 has Water and Glycol mix/);
  // Earlier files can already contain a mixed path. They still open and can be repaired.
  const raw = JSON.parse(drawing);
  delete raw.library.types[0].paths;
  const joined = load(JSON.stringify(raw));
  expect(connectedLines(joined.doc, "l1")).toHaveLength(5);
  expect(problems(joined).map((p) => p.kind)).toContain("mixed-fluids");
  const stopped = changeType(joined, unpartitioned.id, {...unpartitioned, paths: [], endsPath: true}).drawing;
  expect(problems(stopped)).toEqual([]);
});
