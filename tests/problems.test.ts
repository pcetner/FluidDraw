import { expect, it } from "vitest";
import { problems } from "../src/core/problems";
import type { Problem } from "../src/core/problems";
import type { Schematic } from "../src/core/file";
import { add, connect, drainMode, edited, loop, port } from "./access-fixtures";

const findings = (file: Schematic, kind: Problem["kind"]) => problems(file).filter((p) => p.kind === kind);

it("reports just the three real open ports on the drain drawing", () => {
  expect(problems(drainMode).map((p) => [p.kind, p.items[0]?.id, p.severity])).toEqual([
    ["open-port", "p1", "warning"], ["open-port", "p2", "warning"], ["open-port", "p4", "warning"]]);
  expect(problems(loop)).toEqual([]);
});

it("distinguishes a loose line end, an isolated part, and one open port", () => {
  const single = edited([add("pump", 0)]);
  expect(problems(single).map((p) => p.kind)).toEqual(["isolated-part"]);
  const loose = edited([{op: "connect", from: port("p1", "out"), to: {point: [200, 0]}}], single);
  expect(problems(loose).map((p) => p.kind)).toEqual(["loose-end", "open-port"]);
  expect(findings(loop, "loose-end")).toHaveLength(0);
  expect(problems(edited([add("tank", 0), add("pressure-gauge", 120), connect("p1", "top", "p2", "process")]))).toEqual([]);
});

it("reports same names without regard to case and includes both identifiers", () => {
  function renamed(name: string) {
    return {...loop, doc: {...loop.doc, parts: loop.doc.parts.map((p, i) => ({...p, name: [name, "Feed", "Return"][i]!}))}};
  }
  expect(findings(renamed("FEED"), "duplicate-name")[0]?.items.map((i) => i.id)).toEqual(["p1", "p2"]);
  expect(findings(renamed("Feed pump"), "duplicate-name")).toEqual([]);
});

it("reports a junction with only one line and accepts a two-line junction", () => {
  const file = {...drainMode, doc: {...drainMode.doc, lines: drainMode.doc.lines.slice(0, 1)}};
  expect(findings(file, "loose-end")[0]?.message).toContain("ends alone at junction j1");
  expect(findings({...file, doc: {...file.doc, lines: drainMode.doc.lines.slice(0, 2)}}, "loose-end")).toEqual([]);
});

it("traces mixed fluids through a valve and junction but stops at separate tank ports", () => {
  const file = edited([add("filter", 0), add("tank", 160), add("pressure-gauge", 280),
    connect("p1", "out", "p2", "left"), connect("p2", "top", "p3", "process"),
    {op: "connect", from: port("p1", "in"), to: {point: [-120, 0]}},
    {op: "connect", from: {line: "l3"}, to: {point: [-60, 80]}},
    {op: "set_line", line: "l1", fluid: "water"}, {op: "set_line", line: "l2", fluid: "air"}]);
  expect(findings(file, "mixed-fluids")).toEqual([]);
  const mixed = {...file, doc: {...file.doc, lines: file.doc.lines.map((l) => l.id === "l5" ? {...l, fluid: "air"} : l)}};
  expect(findings(mixed, "mixed-fluids")[0]?.items.map((i) => i.id).sort()).toEqual(["l1", "l3", "l4", "l5"]);
});

it("checks rotated body interiors and permits bodies that only touch", () => {
  const file = edited([add("solenoid-valve", 0), {op: "turn_part", part: "p1", by: 90}, add("pump", 57)]);
  expect(findings(file, "overlap")).toHaveLength(1);
  expect(findings(edited([{op: "move_part", part: "p2", at: [58, 0]}], file), "overlap")).toEqual([]);
});

it("names the closed valves in the state where every running pump outlet is blocked", () => {
  const file = edited([{op: "set_position", state: "s1", part: "p2", position: "closed"},
    {op: "set_position", state: "Drain mode", part: "p2", position: "open"}], drainMode);
  const blocked = findings(file, "blocked-outlet");
  expect(blocked).toHaveLength(1);
  expect(blocked[0]).toMatchObject({severity: "warning", state: "s1"});
  for (const name of ["Default State", "WPU-001", "WBV-001", "WBV-002", "closed"]) expect(blocked[0]!.message).toContain(name);
  expect(findings(edited([{op: "set_position", state: "s1", part: "p4", position: "open"}], file), "blocked-outlet")).toEqual([]);
  expect(findings(edited([{op: "set_position", state: "s1", part: "p1", position: "stopped"}], file), "blocked-outlet")).toEqual([]);
  expect(findings(edited([{op: "connect", from: {junction: "j1"}, to: {point: [120, 40]}}], file), "blocked-outlet")).toEqual([]);
});

it("uses check valve ports along an unbranched path even when a symbol is turned", () => {
  const base = [add("pump", 0), add("filter", 140), add("check-valve", 280), connect("p2", "in", "p1", "out")];
  const reverse = edited([...base, connect("p3", "out", "p2", "out"), {op: "turn_part", part: "p3", by: 90}]);
  expect(findings(reverse, "reversed-check")).toHaveLength(1);
  expect(findings(edited([...base, connect("p3", "in", "p2", "out")]), "reversed-check")).toEqual([]);
  expect(findings(edited([{op: "connect", from: {line: "l1"}, to: {point: [80, -40]}}], reverse), "reversed-check")).toEqual([]);
});

it.each([
  ["20 psig", "19 psig", true], ["20 psig", "20 psig", false],
  ["2 bar g", "150 kPa g", true], ["30 psia", "15 psig", true], ["29.696 psia", "15 psig", false],
  ["18 psid", "15 psid", true], ["30 psid", "15 psig", false],
  ["80 psi", "15 psi", false], ["80 psi", "15 psig", false], ["80 psig", "15 psi", false],
] as const)("compares %s with %s for the line and its connected part", (pressure, rating, over) => {
  const file = edited([{op: "set_line", line: "l1", pressure, pressureRating: rating},
    {op: "set_part", part: "p2", pressureRating: rating}, {op: "set_part", part: "p3", pressureRating: "0 psig"}], loop);
  expect(findings(file, "overpressure").map((p) => p.items.map((i) => i.id))).toEqual(over ? [["l1"], ["l1", "p2"]] : []);
});
it("uses the drawing atmosphere", () => {
  const file = edited([{op: "set_line", line: "l1", pressure: "25 psia", pressureRating: "12 psig"}], loop);
  expect(findings(file, "overpressure")).toEqual([]);
  expect(findings({...file, doc: {...file.doc, atmosphericPressure: "10 psia"}}, "overpressure")).toHaveLength(1);
});

it("reports ports that touch with no connection, and a port on a line that does not end there", () => {
  const twins = edited([add("tank", 0), add("tank", 60), connect("p1", "top", "p2", "top")]);
  expect(findings(twins, "false-connection")).toHaveLength(1);
  expect(findings(twins, "false-connection")[0]!.message).toContain("(30, 20)");
  const apart = edited([add("tank", 0), add("tank", 200), connect("p1", "top", "p2", "top")]);
  expect(findings(apart, "false-connection")).toEqual([]);
});
