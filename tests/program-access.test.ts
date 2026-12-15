import { expect, it } from "vitest";
import Ajv2020 from "ajv/dist/2020";
import format from "../docs/format.md?raw";
import { fileFields, newSchematic } from "../src/core/file";
import { partTypes } from "../src/core/parts";
import { problems } from "../src/core/problems";
import { diff, diffText } from "../src/core/diff";
import operationSource from "../src/core/operations.ts?raw";
import { editDefinitions, operationsInput, operationSchema } from "../src/core/operation-schema";
import { operations } from "../src/core/operations";
import { describe } from "../src/core/describe";
import { renderSvg } from "../src/core/svg";
import { drainMode, edited, load, loop } from "./access-fixtures";
import tokens from "../src/shared/tokens.css?raw";
import symbolCss from "../src/editor/symbol.css?raw";

it("describes port endpoints, marked values, geometry, inherited positions and state differences", () => {
  expect(describe(loop)).toContain("out -> WBV-001 port a (l1)");
  const text = describe(drainMode);
  for (const value of [drainMode.title, "Water (water)", "pump (p1) at (-140, 0)", "junction j1 (l1)", "142 psig (measured)",
    "WPU-001 changes from running to stopped", "Open valves: WBV-001, WBV-002", "Closed valves: WBV-002"]) expect(text).toContain(value);
});

it("publishes every implemented operation in the tool schema", () => {
  const implemented = new Set([...operationSource.matchAll(/case\s+"(\w+)"\s*:/g)].map(m => m[1]));
  const published = new Set<string>();
  type Alternative = {properties?: {op?: {const: string}}; oneOf?: Alternative[]};
  function visit(schema: Alternative) {
    if (schema.properties?.op) published.add(schema.properties.op.const);
    schema.oneOf?.forEach(visit);
  }
  visit(operationSchema.json);
  expect(implemented.size).toBeGreaterThan(0);
  expect(published).toEqual(implemented);
});

it("reads each documented drawing and operation example and verifies the reference tables", () => {
  const examples = [...format.matchAll(/```json\r?\n([\s\S]*?)```/g)];
  const validate = new Ajv2020({strict:false}).compile({...operationsInput, $defs:editDefinitions});
  let drawings = 0, batches = 0;
  for (const [, example] of examples) {
    const raw = JSON.parse(example!);
    if (Array.isArray(raw)) {
      expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
      expect(operations(newSchematic(),raw)).toMatchObject({ok:true});
      batches++;
    } else {
      expect(problems(load(example!))).toEqual([]);
      drawings++;
    }
  }
  expect(drawings).toBeGreaterThanOrEqual(2);
  expect(batches).toBeGreaterThan(0);
  const rows = format.split(/\r?\n/).filter((l) => l.startsWith("|")).map((l) => l.split("|").slice(1,-1).map((s) => s.trim()));
  const expected = Object.entries(fileFields).map(([name, fields]) => [name, fields.join(", ")]);
  expect(rows.filter((r) => r.length === 2 && !["Object", "---"].includes(r[0]!))).toEqual(expected);
  expect(rows.filter((r) => r.length === 3 && !["Part type", "---"].includes(r[0]!))).toEqual(partTypes.map((t) =>
    [t.type, t.ports.map((p) => p.name).join(", "), t.positions?.map((p) => p.id).join(", ") ?? "none"]));
});

it("renders every style and uses the effective state, theme and escaped user text", () => {
  const hostile = edited([{op: "rename_part", part: "p1", name: "<script>&\"'"},
    {op: "set_title", title: "<script>test</script>"}], drainMode);
  for (const style of ["custom", "iso1219", "isa"] as const) {
    const svg = renderSvg({...hostile, style}, "Drain mode", "dark");
    for (const value of ["&lt;script&gt;&amp;&quot;&apos;", "#131312", "#84a9c4", "#c23737", "#2f7d52", "rotate(90)", "font-family="]) expect(svg).toContain(value);
    expect(svg).not.toMatch(/<script|undefined|NaN|Infinity|url\(/);
  }
  expect(renderSvg(newSchematic())).toContain("#ffffff");
  expect(() => renderSvg(hostile, "missing")).toThrow(/Choose one/);
});

it("matches by identifier and distinguishes property, position and layout changes", () => {
  const next = edited([{op: "set_title", title: "Changed"}, {op: "rename_part", part: "p1", name: "Supply"},
    {op: "move_part", part: "p1", at: [20, 40]}, {op: "set_line", line: "l1", pressure: "1 bar g"},
    {op: "add_state", name: "Off"}, {op: "set_position", part: "p1", state: "s1", position: "stopped"},
    {op: "delete", id: "l2"}, {op: "delete", id: "p2"}], loop);
  const changes = diff(loop, next);
  expect(changes).toEqual(expect.arrayContaining([
    expect.objectContaining({kind: "moved", entity: "part", id: "p1", after: [20, 40]}),
    expect.objectContaining({kind: "changed", entity: "line", id: "l1", field: "pressure"}),
    expect.objectContaining({kind: "changed", entity: "state", field: "position of p1", before: "running", after: "stopped"}),
    expect.objectContaining({kind: "added", entity: "state", id: "s2"}),
    expect.objectContaining({kind: "removed", entity: "line", id: "l2"}),
    expect.objectContaining({kind: "removed", entity: "part", id: "p2"}),
  ]));
  expect(diffText(changes)).toContain("Supply (p1) moved from [0,0] to [20,40].");
  expect(diff(loop, structuredClone(loop))).toEqual([]);
  expect(diffText([])).toBe("No changes.");
});

it("reports a new visible part name when only its fluid changed", () => {
  const after = edited([{op: "set_line", line: "l1", fluid: "air"}], loop);
  expect(diff(loop, after)).toContainEqual({entity: "part", kind: "changed", id: "p1", name: "APU-001",
    field: "name", before: "WPU-001", after: "APU-001"});
});

it("uses the shared page colors in both themes and keeps core imports independent of the editor", () => {
  expect(symbolCss).toContain('@import "../shared/tokens.css"');
  const themes = tokens.split(':root[data-theme="light"]');
  for (const [index, theme] of (["dark", "light"] as const).entries()) {
    const svg = renderSvg(drainMode, "Drain mode", theme);
    for (const key of ["paper", "ink", "water", "go-fill", "stop-fill"]) {
      const color = new RegExp("--" + key + ":\\s*(#[a-f0-9]+)").exec(themes[index]!)?.[1];
      expect(color).toBeDefined();
      expect(svg).toContain(theme === "light" && key === "paper" ? "#ffffff" : color);
    }
  }
  const core = import.meta.glob<string>("../src/core/**/*.ts", {eager:true, query:"?raw", import:"default"});
  expect(Object.keys(core).length).toBeGreaterThan(0);
  for (const source of Object.values(core)) expect(source).not.toMatch(/(?:from\s*|import\s*\()["'][^"']*\/editor\//);
});
