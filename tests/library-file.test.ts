import cooling from "../examples/cooling-loop.fluid.json?raw";
import drain from "../examples/drain-mode.fluid.json?raw";
import skid from "../examples/filter-skid.fluid.json?raw";
import { expect, it } from "vitest";
import { checkedWrite, newSchematic, read, write } from "../src/core/file";
import { changeType, duplicateType } from "../src/core/library";
import { partTypes, styles } from "../src/core/parts";
import { operations } from "../src/core/operations";
import { load } from "./access-fixtures";

const port = { name: "in", at: [-20, 0], direction: [-1, 0] };
const position = { id: "run", name: "Running", role: "go" };
const circle = { kind: "circle", centre: [0, 0], radius: 5, fill: "body" };
const type = { id: "unit", name: "Test unit", letters: "UT", group: "own", ports: [port],
  bounds: {x0: -20, x1: 20, y0: -20, y1: 20}, positions: [position], shapes: [circle] };
const fileText = (library: object, extra = {}) => JSON.stringify({ format: "fluiddraw", version: 1, library, ...extra });
const why = (text: string) => {
  const result = read(text);
  expect(result.ok).toBe(false);
  return result.ok ? "" : result.problems.join(" ");
};

it.each([
  [{id: "constructor"}, "identifier"], [{id: "two words"}, "identifier"],
  [{name: " test"}, "visible text"], [{group: "unknown"}, ".group"],
  [{letters: "A B"}, ".letters"], [{letters: "TOOLONG"}, ".letters"], [{letters: 3}, ".letters"],
  [{basedOn: []}, "identifier"], [{endsPath: "true"}, "true or false"],
  [{bounds: []}, "x0"], [{bounds: {...type.bounds, x0: 20}}, "positive width"],
  [{bounds: {...type.bounds, y1: 10001}}, "finite number"],
  [{ports: {}}, "list"], [{ports: Array(65).fill(port)}, "64"], [{ports: [false]}, "named port"],
  [{ports: [port, port]}, "occurs twice"], [{ports: [port, {...port, name: "second"}]}, "occurs twice"],
  [{ports: [{...port, at: [-10, 0]}]}, "border"], [{ports: [{...port, at: [-20, 1]}]}, "grid"],
  [{ports: [{...port, at: [-20, 30]}]}, "border"], [{ports: [{...port, direction: [1, 0]}]}, "straight out"],
  [{ports: [{...port, direction: [-1, 1]}]}, "straight out"], [{ports: [{...port, at: [1, 2, 3]}]}, "2 entries"],
  [{paths: [["absent"]]}, "port"], [{paths: [[]]}, "list"], [{paths: "in"}, "list"],
  [{ports: [port, {...port, name: "out", at: [20, 0], direction: [1, 0]}], paths: [["in"], ["in"]]}, "occurs twice"],
  [{positions: null}, "list"], [{positions: Array(65).fill(position)}, "64"],
  [{positions: [1]}, "object"], [{positions: [position, position]}, "occurs twice"],
  [{positions: [position, {...position, id: "other"}]}, "occurs twice"],
  [{positions: [{...position, normal: "N"}, {id: "off", name: "Off", role: "stop", normal: "N"}]}, "occurs twice"],
  [{positions: [{...position, role: "red"}]}, "role"], [{positions: [{...position, normal: true}]}, "visible text"],
] as const)("refuses an invalid type field %#", (patch, message) => {
  const definition = {...type, ...patch};
  expect(why(fileText({types: [definition]}))).toContain(message);
  expect(operations(newSchematic(), [{op: "add_type", type: definition}]).ok).toBe(false);
});

const line = {kind: "polyline", points: [[0, 0], [1, 0]]};
it.each([{id:"pump"}, {name:"PUMP"}])("reads legacy types but reserves built-in names and ids for new types", patch => {
  const definition = {...type,...patch};
  expect(read(fileText({types:[definition]})).ok).toBe(true);
  expect(operations(newSchematic(),[{op:"add_type",type:definition}])).toMatchObject({ok:false,message:expect.stringContaining("already in use")});
});
const path = {kind: "path", start: [0, 0], steps: [[1, 0]], fill: "none"};
it.each([
  [[], "1 to 256"], [Array(257).fill(circle), "256"], [[null], "braces"], [[{kind: "script"}], "Choose polyline"],
  [[{...circle, radius: 0}], "positive"], [[{...circle, radius: 21}], "inside"], [[{...circle, centre: [0, "0"]}], "finite"],
  [[{...circle, fill: "url(invalid)"}], ".fill"], [[{...circle, fillIn: []}], "object"],
  [[{...circle, fillIn: {missing: "ink"}}], "position"], [[{...circle, fillIn: {run: "red"}}], ".fillIn"],
  [[{...circle, in: ["no"]}], "distinct positions"], [[{...circle, in: ["run", "run"]}], "list"],
  [[{...line, points: [[0, 0]]}], "2 to 256"], [[{...line, dash: 1}], "true or false"],
  [[{...line, dash: [5]}], "2 entries"], [[{...line, dash: [5,0]}], "positive"],
  [[{...line, points: Array(257).fill([0, 0])}], "256"], [[{kind: "polygon", points: line.points, fill: "ink"}], "3 to 256"],
  [Array(17).fill({...line, points: Array(256).fill([0, 0])}), "4096"],
  [[{...path, steps: []}], "1 to 256"], [[{...path, closed: 1}], "true or false"],
  [[{...path, steps: [{to: [1, 0], clockwise: true, radius: 0}]}], "positive"],
  [[{...path, steps: [{to: [0, 0], clockwise: true, radius: 2}]}], "distinct ends"],
  [[{...path, steps: [{to: [10, 0], clockwise: true, radius: 2}]}], "two radii"],
  [[{...path, steps: [{to: [1, 0], clockwise: "yes", radius: 2}]}], "true or false"],
  [[{kind: "text", at: [0, 0], size: 1, text: "a".repeat(121)}], "120"],
  [[{kind: "text", at: [0, 0], size: -1, text: "X"}], "positive"],
] as const)("checks the shapes in both a type and a replacement symbol %#", (shapes, message) => {
  expect(why(fileText({types: [{...type, shapes}]}))).toContain(message);
  const symbol = {type: "pump", style: "custom", shapes};
  // Pump has different position identifiers from the type above.
  expect(read(fileText({symbols: [symbol]})).ok).toBe(false);
  expect(operations(newSchematic(), [{op: "set_symbol", ...symbol}]).ok).toBe(false);
});

it("checks library rows, symbol targets and all part references", () => {
  const symbol = {type: "pump", style: "custom", shapes: [circle]};
  for (const library of [{types: {}}, {symbols: null}, {types: [false]}, {types: Array(257).fill(type)},
    {types: [type, type]}, {symbols: [symbol, symbol]}, {symbols: Array(31).fill(symbol)}, {symbols: [42]},
    {symbols: [{...symbol, style: "future"}]}, {types: [type], symbols: [{...symbol, type: type.id}]}])
    expect(why(fileText(library))).toBeTruthy();
  const parts = [{id: "p1", at: [0, 0], type: type.id}];
  expect(why(fileText({}, {parts}))).toContain("no such part type");
  expect(why(fileText({types: [type]}, {parts, states: [{id: "s", name: "Test", set: {p1: "missing"}}]}))).toContain("positions");
  expect(why(fileText({types: [type]}, {parts: [{...parts[0], normal: "run"}]}))).toContain("normal");
  expect(why(fileText({types: [type]}, {parts, lines: [{id: "l", from: {part: "p1", port: "bad"}, to: {point: [100, 30]}}]}))).toContain("port");
});

it("round trips every shape and preserves unknown fields, including fields on an arc and a port", () => {
  const shapes = [{...circle, fillIn: {run: "panel"}}, {...line, dash: true}, {kind: "polygon", fill: "ink", points: [[1, 0], [0, 0], [0, 1]]},
    {...path, steps: [[1, 0], {to: [3, 0], radius: 1, clockwise: true, tolerance: 2}], closed: true},
    {kind: "text", at: [0, 0], size: 2, text: "<&>", in: ["run"]}];
  const own = {...type, ports: [{...port, fitting: "threaded"}], shapes, vendor: {code: 1}};
  const replacement = {type: "pump", style: "isa", shapes: [circle], edition: 3};
  const file = load(fileText({types: [own], symbols: [replacement], extra: 4}));
  expect(file.doc.library).toEqual({types: [own], symbols: [replacement]});
  const text = write(file);
  expect(checkedWrite(file)).toEqual({ok: true, text});
  expect(write(load(text))).toBe(text);
  expect(JSON.parse(text).library).toMatchObject({types: [own], symbols: [replacement], extra: 4});
  const known = load(fileText({types: [type]})).doc.library!.types[0]!;
  const edited = changeType(file, type.id, {...known, name: "Second edition"}).drawing;
  expect(JSON.parse(write(edited)).library.types[0]).toMatchObject({vendor: {code: 1}, ports: [{fitting: "threaded"}]});
  expect(text.split("\n").filter((row) => row.trimStart().startsWith('{"kind"'))).toHaveLength(6);
});

it("can duplicate every built-in symbol in every style and edit a file with omitted library fields", () => {
  const base = load(fileText({future: 7}));
  for (const type of partTypes) for (const {id: style} of styles) {
    const {drawing} = duplicateType(base, type.type, "copy", "My copy", "CP", style);
    expect(checkedWrite(drawing)).toMatchObject({ok: true});
    expect(drawing.doc.library?.types[0]).toMatchObject({basedOn: type.type, shapes: type.symbols[style].shapes});
  }
});

it.each([cooling, drain, skid])("keeps the bytes of existing example %#", (text) => {
  expect(write(load(text))).toBe(text.replaceAll("\r\n", "\n"));
});
