// Step 2: the file format. `write` gives stable, readable text. `read` gives
// the schematic or the problems, never throws, and drops nothing.

import { describe, expect, it } from "vitest";
import type { Document, End, Line, Part, Vec } from "../src/core/model";
import { deleteItems, idSource, insertPart, moveItems, splitLine, teePart, turnParts } from "../src/core/edit";
import type { Schematic } from "../src/core/file";
import { MAX_SIZE, newSchematic, read, write } from "../src/core/file";
import { parseJson } from "../src/core/json";
import { BUILT_IN_FLUIDS, DEFAULT_NAMING, settle } from "../src/core/names";
import { deepFreeze, part } from "./helpers";
import { randomDocuments } from "./random-ops";

const example: Schematic = deepFreeze({
  ...newSchematic("Cooling water loop"),
  fluids: BUILT_IN_FLUIDS, naming: DEFAULT_NAMING, library: { types: [], symbols: [], naming: {} },
  lastId: { part: 5, junction: 1, line: 4, state: 1 },
  doc: {
    parts: [
      { ...part("p1", "pump", [200, 200]), number: 1 },
      { ...part("p2", "ball-valve", [400, 200]), number: 1 },
      { ...part("p3", "pressure-gauge", [300, 140]), number: 1 },
      { ...part("p5", "pump", [600, 320.25], 180), number: 2 },
    ],
    junctions: [{ id: "j1", at: [300, 200] }],
    lines: [
      { id: "l1", from: { part: "p1", port: "out" }, to: { junction: "j1" }, bends: [] },
      { id: "l2", from: { junction: "j1" }, to: { part: "p2", port: "a" }, bends: [] },
      { id: "l3", from: { part: "p3", port: "process" }, to: { junction: "j1" }, bends: [] },
      { id: "l4", from: { part: "p2", port: "b" }, to: { point: [520.5, 260] }, bends: [[460, 200], [460, 260]] },
    ],
  },
});

const GOLDEN = `{
  "format": "fluiddraw",
  "version": 1,
  "title": "Cooling water loop",
  "style": "custom",
  "lastId": {"part": 5, "junction": 1, "line": 4, "state": 1},
  "fluids": [
    {"id": "water", "name": "Water", "letter": "W"},
    {"id": "air", "name": "Compressed air", "letter": "A"}
  ],
  "parts": [
    {"id": "p1", "type": "pump", "number": 1, "at": [200, 200]},
    {"id": "p2", "type": "ball-valve", "number": 1, "at": [400, 200]},
    {"id": "p3", "type": "pressure-gauge", "number": 1, "at": [300, 140]},
    {"id": "p5", "type": "pump", "number": 2, "at": [600, 320.25], "angle": 180}
  ],
  "junctions": [
    {"id": "j1", "at": [300, 200]}
  ],
  "lines": [
    {"id": "l1", "from": {"part": "p1", "port": "out"}, "to": {"junction": "j1"}, "bends": []},
    {"id": "l2", "from": {"junction": "j1"}, "to": {"part": "p2", "port": "a"}, "bends": []},
    {"id": "l3", "from": {"part": "p3", "port": "process"}, "to": {"junction": "j1"}, "bends": []},
    {"id": "l4", "from": {"part": "p2", "port": "b"}, "to": {"point": [520.5, 260]}, "bends": [[460, 200], [460, 260]]}
  ],
  "states": [
    {"id": "s1", "name": "Default State", "set": {}}
  ],
  "revisions": [],
  "children": [],
  "library": {"types": [], "symbols": [], "naming": {}}
}
`;

/** The schematic of a text that must open. */
function opened(text: string): Schematic {
  const result = read(text);
  if (!result.ok) throw new Error(`The text did not open:\n${result.problems.join("\n")}`);
  return result.file;
}

/** The problems of a text that must not open. */
function problemsOf(text: string): readonly string[] {
  const result = read(text);
  if (result.ok) throw new Error("The text opened, and it must not.");
  expect(result.problems.length).toBeGreaterThan(0);
  return result.problems;
}

/** The example as data, changed by `edit`, as file text. */
function changed(edit: (data: any) => void): string {
  const data = JSON.parse(GOLDEN);
  edit(data);
  return JSON.stringify(data);
}

describe("step 2: writing a file", () => {
  it("writes the example exactly, with one item on each text line", () => {
    expect(write(example)).toBe(GOLDEN);
  });

  it("writes the same bytes every time, and reading and writing again changes nothing", () => {
    expect(write(example)).toBe(write(example));
    const again = opened(GOLDEN);
    expect(again).toEqual(example);
    expect(write(again)).toBe(GOLDEN);
    expect(write(opened(write(again)))).toBe(GOLDEN);
  });

  it("writes a new drawing with the default state, the built-in fluids and the empty reserved fields", () => {
    expect(write(newSchematic())).toBe(`{
  "format": "fluiddraw",
  "version": 1,
  "title": "Untitled",
  "style": "custom",
  "lastId": {"part": 0, "junction": 0, "line": 0, "state": 1},
  "fluids": [
    {"id": "water", "name": "Water", "letter": "W"},
    {"id": "air", "name": "Compressed air", "letter": "A"},
    {"id": "nitrogen", "name": "Nitrogen", "letter": "N", "color": "#298d9d"},
    {"id": "oil", "name": "Hydraulic oil", "letter": "H", "color": "#b57142"},
    {"id": "glycol", "name": "Glycol mix", "letter": "G", "color": "#707ac4"}
  ],
  "parts": [],
  "junctions": [],
  "lines": [],
  "states": [
    {"id": "s1", "name": "Default State", "set": {}}
  ],
  "revisions": [],
  "children": [],
  "library": {"types": [], "symbols": [], "naming": {"style": "fluiddraw-3"}}
}
`);
  });

  it("writes numbers without float noise and never writes -0", () => {
    const file: Schematic = {
      ...newSchematic(),
      lastId: { part: 3, junction: 0, line: 1, state: 1 },
      doc: {
        parts: [part("p1", "pump", [0.1 + 0.2, -0]), part("p2", "pump", [-1e-9, 1 / 3]), part("p3", "pump", [1234567.125, -2.5])].map((p, i) => ({ ...p, number: i + 1 })),
        junctions: [],
        lines: [{ id: "l1", from: { point: [-0, 100.00000049] }, to: { point: [9.9999996, 1e-7] }, bends: [[-0.0000004, 7]] }],
      },
    };
    const text = write(file);
    expect(text).toContain('{"id": "p1", "type": "pump", "number": 1, "at": [0.3, 0]}');
    expect(text).toContain('{"id": "p2", "type": "pump", "number": 2, "at": [0, 0.333333]}');
    expect(text).toContain('{"id": "p3", "type": "pump", "number": 3, "at": [1234567.125, -2.5]}');
    expect(text).toContain('"from": {"point": [0, 100]}, "to": {"point": [10, 0]}, "bends": [[0, 7]]');
    expect(text).not.toMatch(/-0[,\]]/);
    expect(text).not.toMatch(/\de[-+]?\d/);
    // Positions off the grid are legal, and the rounded text is stable.
    expect(write(opened(text))).toBe(text);
  });

  it("leaves the angle out only when it is 0", () => {
    const text = write({ ...newSchematic(), doc: { parts: [part("a", "pump", [0, 0], 0), part("b", "pump", [90, 0], 270)], junctions: [], lines: [] } });
    expect(text).toContain('{"id": "a", "type": "pump", "at": [0, 0]}');
    expect(text).toContain('{"id": "b", "type": "pump", "at": [90, 0], "angle": 270}');
    expect(opened(text).doc.parts.map((p) => p.angle)).toEqual([0, 270]);
  });
});

describe("step 2: reading a file", () => {
  it("opens a short file that a person wrote, and fills in what is missing", () => {
    const file = opened(`{"format": "fluiddraw", "version": 1,
      "parts": [{"id": "pump-a", "type": "pump", "at": [0, 0]}, {"type": "ball-valve", "id": "v", "angle": 90, "at": [100, 0]}],
      "lines": [{"id": "pipe", "from": {"part": "pump-a", "port": "out"}, "to": {"part": "v", "port": "a"}}]}`);
    expect(file.title).toBe("Untitled");
    expect(file.lastId).toEqual({ part: 0, junction: 0, line: 0, state: 1 });
    // Each part gets the lowest free number of its letters.
    expect(file.doc.parts).toEqual([{ ...part("pump-a", "pump", [0, 0]), number: 1 }, { type: "ball-valve", id: "v", angle: 90, at: [100, 0], number: 1 }]);
    expect(file.doc.lines[0]!.bends).toEqual([]);
    expect(file.states).toEqual([{ id: "s1", name: "Default State", set: {} }]);
    expect(file.library).toEqual({ types: [], symbols: [], naming: {} });
    expect([file.revisions, file.children, file.doc.junctions]).toEqual([[], [], []]);
    expect(file.fluids).toEqual(BUILT_IN_FLUIDS);
    expect(file.naming).toEqual(DEFAULT_NAMING);
    expect(opened('{"format": "fluiddraw", "version": 1}').doc).toEqual({ parts: [], junctions: [], lines: [] });
    // The text may start with the mark that some editors add.
    expect(opened(`﻿${GOLDEN}`)).toEqual(example);
  });

  it("raises lastId to the highest ID in use, whatever kind of item has the ID", () => {
    const file = opened(changed((d) => {
      d.lastId = { part: 2, junction: 0, line: 9 };
      d.parts.push({ id: "l12", type: "pump", at: [0, 0] }, { id: "p007", type: "pump", at: [0, 90] }, { id: "j99999999999999999999", type: "pump", at: [0, 180] });
    }));
    expect(file.lastId).toEqual({ part: 5, junction: 1, line: 12, state: 1 });
    expect(opened(changed((d) => { delete d.lastId; })).lastId).toEqual({ part: 5, junction: 1, line: 4, state: 1 });
    // A new ID never repeats an old one.
    const ids = idSource(file.lastId);
    expect([ids("part"), ids("junction"), ids("line")]).toEqual(["p6", "j2", "l13"]);
  });

  const cases: [name: string, text: string, problems: string[]][] = [
    ["text that is not JSON", "hello", [
      'The file is not valid JSON. Line 1, column 1: a value must be here (text in double quotes, a number, a list, an object, true, false or null), but there is "h".']],
    ["an empty file", "  \n", ["The file is empty."]],
    ["a comma too many", '{\n  "format": "fluiddraw",\n  "version": 1,\n}', [
      'The file is not valid JSON. Line 4, column 1: a field name in double quotes must be here, but there is "}". Remove the comma before it.']],
    ["a comma too few", '{\n  "format": "fluiddraw"\n  "version": 1\n}', [
      'The file is not valid JSON. Line 3, column 3: there must be a "," or a "}" here, but there is a double quote ("). A "," is missing between two fields.']],
    ["single quotes", "{'format': 'fluiddraw'}", [
      'The file is not valid JSON. Line 1, column 2: a field name in double quotes must be here, but there is "\'". Use double quotes (") around text.']],
    ["a comment", '{"format": "fluiddraw", // my file\n"version": 1}', [
      'The file is not valid JSON. Line 1, column 25: a field name in double quotes must be here, but there is "/". JSON has no comments. Remove the comment.']],
    ["a file that stops early", GOLDEN.slice(0, GOLDEN.indexOf('"pump"') + 3), [
      "The file is not valid JSON. Line 12, column 26: the text that starts here has no closing double quote."]],
    ["a file that stops after a comma", GOLDEN.slice(0, GOLDEN.indexOf('"pump"') + 7), [
      "The file is not valid JSON. Line 12, column 33: a field name in double quotes must be here, but the text ends."]],
    ["text after the end", '{"format": "fluiddraw", "version": 1} x', [
      "The file is not valid JSON. Line 1, column 39: the data ends before this place, but more text follows. Remove the rest."]],
    ["a list", "[1, 2]", ["A FluidDraw file is one object in braces: { ... }. This file is a list."]],
    ["another kind of JSON file", '{"name": "package", "version": "1.0.0"}', [
      'The file has no "format" field, so it is not a FluidDraw file. A FluidDraw file has "format": "fluiddraw".',
      '"version" must be a whole number such as 1, but it is "1.0.0".']],
    ["a wrong format", changed((d) => { d.format = "thermodraw"; }), [
      '"format" is "thermodraw", so this is not a FluidDraw file. A FluidDraw file has "format": "fluiddraw".']],
    ["no version", changed((d) => { delete d.version; }), ['The file has no "version" field. Add "version": 1.']],
    ["a newer version", changed((d) => { d.version = 3; d.parts = "the parts of version 3"; }), [
      "This file was made by a newer FluidDraw (file version 3). This FluidDraw opens file version 1 only. Get the newest FluidDraw, then open the file again."]],
    ["a title that is not text", changed((d) => { d.title = 7; }), ['"title" must be text in double quotes, but it is 7.']],
    ["a title that is too long", changed((d) => { d.title = "x".repeat(201); }), ['"title" has 201 characters. Use 200 characters or fewer.']],
    ["a wrong lastId", changed((d) => { d.lastId = { part: -1, junction: 1.5, line: "4" }; }), [
      '"lastId": "part" must be a whole number that is 0 or more, but it is -1.',
      '"lastId": "junction" must be a whole number that is 0 or more, but it is 1.5.',
      '"lastId": "line" must be a whole number that is 0 or more, but it is "4".']],
    ["parts that are not a list", changed((d) => { d.parts = {}; d.lines = []; d.junctions = []; }), [
      '"parts" must be a list in square brackets, for example "parts": [], but it is {}.']],
    ["a part that is not an object", changed((d) => { d.parts.push("p9"); }), [
      '"parts", entry 5: must be an object in braces such as {"id": "p1", "type": "pump", "at": [200, 100]}, but it is "p9".']],
    ["a part with no ID", changed((d) => { d.parts.push({ type: "pump", at: [0, 0] }); }), [
      '"parts", entry 5: the part has no "id". Give it an ID that no other part, junction or line has, for example "p7".']],
    ["an ID with a space", changed((d) => { d.parts.push({ id: "my pump", type: "pump", at: [0, 0] }); }), [
      '"parts", entry 5: the ID "my pump" is not allowed. An ID is text of 1 to 64 letters, digits, "-" or "_", for example "p7".']],
    ["an unknown part type", changed((d) => { d.parts[3].type = "turbine"; }), [
      'part "p5": "type" is "turbine", but this FluidDraw has no such part type. The part types are "pump", "aodd-pump", "tank", "filter", "last-chance-filter", "water-softener", "reverse-osmosis-unit", "ball-valve", "automated-ball-valve", "three-way-ball-valve", "solenoid-valve", "check-valve", "relief-valve", "pressure-reducing-valve", "pressure-gauge", "temperature-gauge", "flow-meter", "flow-sensor", "conductivity-sensor", "level-transmitter", "pressure-transducer", "differential-pressure-sensor", "flexible-hose", "hose-reel", "pipe-cap", "reducer", "off-page-connector", "qd-coupling", "orifice" and "muffler".']],
    ["a part with no type and no position", changed((d) => { delete d.parts[3].type; delete d.parts[3].at; }), [
      'part "p5": has no "type". Add one of the part types "pump", "aodd-pump", "tank", "filter", "last-chance-filter", "water-softener", "reverse-osmosis-unit", "ball-valve", "automated-ball-valve", "three-way-ball-valve", "solenoid-valve", "check-valve", "relief-valve", "pressure-reducing-valve", "pressure-gauge", "temperature-gauge", "flow-meter", "flow-sensor", "conductivity-sensor", "level-transmitter", "pressure-transducer", "differential-pressure-sensor", "flexible-hose", "hose-reel", "pipe-cap", "reducer", "off-page-connector", "qd-coupling", "orifice" and "muffler".',
      'part "p5": has no "at". Add a position, for example "at": [200, 100].']],
    ["a position with three numbers", changed((d) => { d.parts[3].at = [1, 2, 3]; }), [
      'part "p5": "at" must be a position of two numbers such as [200, 100], but it is [1, 2, 3].']],
    ["a position that is text", changed((d) => { d.junctions[0].at = ["300", 200]; }), [
      'junction "j1": "at" must be a position of two numbers such as [200, 100], but it is ["300", 200].']],
    ["a position that is too far away", changed((d) => { d.parts[3].at = [1e12, 0]; }), [
      'part "p5": "at" is [1000000000000, 0], which is too far away. A coordinate must be between -10000000 and 10000000.']],
    ["a wrong angle", changed((d) => { d.parts[3].angle = 45; }), ['part "p5": "angle" is 45, but it must be 0, 90, 180 or 270.']],
    ["the same ID twice", changed((d) => { d.parts[3].id = "p1"; }), [
      'The ID "p1" is used twice: by a part and a part. Every part, junction and line needs its own ID. Change all but one.']],
    ["the same ID for a part, a junction and a line", changed((d) => {
      d.junctions[0].id = "p5"; d.lines[3].id = "p5";
      for (const line of d.lines) for (const end of [line.from, line.to]) if (end.junction) end.junction = "p5";
    }), ['The ID "p5" is used 3 times: by a part, a junction and a line. Every part, junction and line needs its own ID. Change all but one.']],
    ["an end at a part that is not there", changed((d) => { d.lines[1].to.part = "p9"; }), [
      'line "l2": "to" names part "p9", but there is no part "p9". Use the ID of a part in "parts", or add the part.']],
    ["an end at a port that the part does not have", changed((d) => { d.lines[0].from.port = "outlet"; d.lines[2].from.port = "in"; }), [
      'line "l1": "from" names port "outlet" of part "p1", but a part of the type "pump" has the ports "in" and "out".',
      'line "l3": "from" names port "in" of part "p3", but a part of the type "pressure-gauge" has only the port "process".']],
    ["an end at a junction that is not there", changed((d) => { d.lines[0].to.junction = "j7"; }), [
      'line "l1": "to" names junction "j7", but there is no junction "j7". Use the ID of a junction in "junctions", or add the junction.']],
    ["a line with no end", changed((d) => { delete d.lines[3].to; }), [
      'line "l4": has no "to". Add the end of the line as one of {"part": "p1", "port": "out"}, {"junction": "j1"} and {"point": [200, 100]}.']],
    ["an end of two kinds", changed((d) => { d.lines[3].to = { point: [0, 0], junction: "j1" }; }), [
      'line "l4": "to" must be one of {"part": "p1", "port": "out"}, {"junction": "j1"} and {"point": [200, 100]}, but it is {"point": [0, 0], "junction": "j1"}.']],
    ["an end with a part and no port", changed((d) => { d.lines[3].from = { part: "p2" }; }), [
      'line "l4": "from" names a part, so it needs "part" and "port" as text, for example {"part": "p1", "port": "out"}. It is {"part": "p2"}.']],
    ["an end that is only an ID", changed((d) => { d.lines[3].from = "p2"; }), [
      'line "l4": "from" must be one of {"part": "p1", "port": "out"}, {"junction": "j1"} and {"point": [200, 100]}, but it is "p2".']],
    ["a free end that is no position", changed((d) => { d.lines[3].to.point = [520.5]; }), [
      'line "l4": "point" of "to" must be a position of two numbers such as [200, 100], but it is [520.5].']],
    ["bends that are no positions", changed((d) => { d.lines[3].bends = [[460, 200], "x"]; d.lines[0].bends = 5; }), [
      'line "l1": "bends" must be a list of positions such as [[200, 100], [200, 160]], or [] for the automatic route, but it is 5.',
      'line "l4": bend 2 in "bends" must be a position of two numbers such as [200, 100], but it is "x".']],
    ["a line from a port to the same port", changed((d) => { d.lines[3].to = { part: "p2", port: "b" }; }), [
      'line "l4": both ends are at port "b" of part "p2". Move one end to another port or junction, or remove the line.']],
    ["a line from a junction to the same junction", changed((d) => { d.lines.push({ id: "l5", from: { junction: "j1" }, to: { junction: "j1" } }); }), [
      'line "l5": both ends are at junction "j1". Move one end to another port or junction, or remove the line.']],
    ["a junction with no line", changed((d) => { d.junctions.push({ id: "j2", at: [0, 0] }); }), [
      'junction "j2": no line ends at this junction. End a line here with {"junction": "j2"}, or remove the junction.']],
    ["reserved fields of the wrong kind", changed((d) => { d.states = {}; d.fluids = "water"; d.library = []; d.revisions = 0; d.children = null; }), [
      '"fluids" must be a list in square brackets, for example "fluids": [], but it is "water".',
      '"states" must be a list in square brackets, for example "states": [], but it is {}.',
      '"revisions" must be a list in square brackets, for example "revisions": [], but it is 0.',
      '"children" must be a list in square brackets, for example "children": [], but it is null.',
      '"library" must be an object such as {"types": [], "symbols": [], "naming": {}}, but it is [].']],
    ["a number that is too large", '{"format": "fluiddraw", "version": 1,\n "parts": [{"id": "p1", "type": "pump", "at": [1e999, 0]}]}', [
      "Line 2, column 48: the number 1e999 is too large."]],
    ["a whole number that is too long to keep", '{"format": "fluiddraw", "version": 1, "serial": 12345678901234567890}', [
      "Line 1, column 49: the whole number 12345678901234567890 is too long to keep exactly. Use at most 15 digits, or write it as text in quotes."]],
    ["a field that is there twice", '{"format": "fluiddraw", "version": 1, "title": "A", "title": "B"}', [
      'Line 1, column 53: the field "title" is there twice in one object. Remove one of the two.']],
  ];

  it.each(cases)("names the place and the fix for %s", (_name, text, problems) => {
    expect(problemsOf(text)).toEqual(problems);
  });

  it("lists every problem of a file, in the order of the file", () => {
    const problems = problemsOf(changed((d) => {
      d.parts[0].angle = 30;
      d.lines[1].to.part = "p9";
      d.junctions.push({ id: "j2", at: [0, 0] });
    }));
    expect(problems).toEqual([
      'part "p1": "angle" is 30, but it must be 0, 90, 180 or 270.',
      'line "l2": "to" names part "p9", but there is no part "p9". Use the ID of a part in "parts", or add the part.',
      'junction "j2": no line ends at this junction. End a line here with {"junction": "j2"}, or remove the junction.',
    ]);
  });

  it("does not report a line twice for a part that has its own problem", () => {
    const problems = problemsOf(changed((d) => { d.parts[0].type = "pmp"; }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^part "p1": "type" is "pmp"/);
  });
});

describe("step 2: data that this version does not know", () => {
  const rich = `{
  "format": "fluiddraw",
  "version": 1,
  "title": "Skid <b>7</b>",
  "style": "custom",
  "lastId": {"part": 2, "junction": 0, "line": 1, "state": 2},
  "fluids": [
    {"id": "water", "name": "Water", "letter": "W", "color": "#2b6cb0", "density": {"value": "998", "unit": "kg/m3"}},
    {"id": "air", "name": "Compressed air", "letter": "A"}
  ],
  "parts": [
    {"id": "p1", "type": "pump", "number": 1, "name": "WP-01", "at": [200, 200], "maker": {"model": "CR 5-8"}},
    {"id": "p2", "type": "ball-valve", "number": 7, "at": [400, 200], "angle": 90, "normal": "open"}
  ],
  "junctions": [],
  "lines": [
    {"id": "l1", "from": {"part": "p1", "port": "out", "label": "discharge"}, "to": {"point": [300, 200], "connection": true}, "bends": [], "fluid": "water", "data": {"pressure": [{"value": "150", "unit": "psig", "marks": ["design"]}, {"value": "142", "unit": "psig", "marks": ["measured"]}]}}
  ],
  "states": [
    {"id": "s1", "name": "Default State", "set": {"p1": "running", "p2": "open"}},
    {"id": "s2", "name": "Drain mode", "set": {"p1": "stopped", "p2": "closed"}}
  ],
  "revisions": [
    {"number": 1, "date": "2026-12-13", "changes": ["First issue"], "copy": {"parts": [], "nested": [[1, [2, [3]]], null, true, -0.5, 1e-7]}}
  ],
  "children": [
    {"id": "c1", "child": "filter-skid", "revision": 2, "at": [0, 0], "area": 1}
  ],
  "library": {"types": [{"type": "strainer", "ports": ["in", "out"]}], "symbols": [], "naming": {"rule": "{fluid}{type}-{area}{number}"}},
  "atmosphere": {"value": "14.696", "unit": "psia"},
  "notes": ["Checked by P."]
}
`;

  it("keeps reserved and unknown data through read and write, byte for byte", () => {
    const file = opened(rich);
    expect(write(file)).toBe(rich);
    expect(file.more).toEqual({ atmosphere: { value: "14.696", unit: "psia" }, notes: ["Checked by P."] });
    expect(file.states).toHaveLength(2);
    expect(file.doc.parts[0]).toMatchObject({ id: "p1", number: 1, name: "WP-01", maker: { model: "CR 5-8" } });
    expect(file.fluids[0]).toMatchObject({ id: "water", color: "#2b6cb0", density: { value: "998" } });
    expect(file.naming).toMatchObject({ style: "fluiddraw", letters: {}, area: 0, rule: "{fluid}{type}-{area}{number}" });
  });

  it("writes known fields in the fixed order and unknown fields after them", () => {
    const shuffled = opened(`{"notes": ["n"], "lines": [], "parts": [{"normal": "open", "at": [1, 2], "angle": 90, "type": "ball-valve", "id": "v1"}],
      "version": 1, "title": "T", "format": "fluiddraw"}`);
    const text = write(shuffled);
    expect(text).toContain('    {"id": "v1", "type": "ball-valve", "number": 1, "at": [1, 2], "angle": 90, "normal": "open"}');
    expect(text.indexOf('"format"')).toBeLessThan(text.indexOf('"title"'));
    expect(text.trimEnd().endsWith('"notes": ["n"]\n}')).toBe(true);
    expect(write(opened(text))).toBe(text);
  });

  it("keeps the unknown data of each item through edits", () => {
    const file = opened(rich);
    const ids = idSource(file.lastId);
    const extras = (doc: Document): unknown => ({
      p1: doc.parts.find((p) => p.id === "p1"),
      p2: doc.parts.find((p) => p.id === "p2"),
      l1: doc.lines.find((l) => l.id === "l1"),
    });
    let doc = deepFreeze(file.doc);
    doc = deepFreeze(moveItems(doc, { parts: ["p1", "p2"], junctions: [], lines: [] }, [30, 40]));
    doc = deepFreeze(turnParts(doc, ["p2"], 90));
    expect(extras(doc)).toMatchObject({
      p1: { number: 1, name: "WP-01", maker: { model: "CR 5-8" } },
      p2: { normal: "open", angle: 180 },
      l1: { fluid: "water", data: { pressure: [{ value: "150" }, { value: "142" }] }, from: { part: "p1", port: "out", label: "discharge" } },
    });
    // A split gives both halves the data of the line.
    const split = deepFreeze(splitLine(doc, "l1", [280, 240], ids)!.doc);
    expect(split.lines.map((l) => (l as Line & { fluid?: string }).fluid)).toEqual(["water", "water"]);
    expect(split.lines.map((l) => l.id)).toEqual(["l1", "l2"]);
    const text = write({ ...file, doc: split, lastId: { ...file.lastId, ...ids.last() } });
    expect(write(opened(text))).toBe(text);
    expect(text).toContain('"lastId": {"part": 2, "junction": 1, "line": 2, "state": 2}');

    // A part that is put into the line, and a gauge that is teed into it.
    const start = deepFreeze(file.doc);
    const withValve = deepFreeze(insertPart({ ...start, parts: [...start.parts, part("p3", "ball-valve", [0, 0])] }, "p3", "l1", [260, 200], ids)!);
    expect(withValve.lines).toHaveLength(2);
    expect(withValve.lines.every((l) => (l as Line & { fluid?: string }).fluid === "water")).toBe(true);
    const withGauge = deepFreeze(teePart({ ...start, parts: [...start.parts, part("p4", "pressure-gauge", [0, 0])] }, "p4", "l1", [260, 200], ids)!);
    expect(withGauge.lines).toHaveLength(3);
    expect(withGauge.lines.filter((l) => (l as Line & { fluid?: string }).fluid === "water")).toHaveLength(2);
    // Deleting a part keeps the data of the line that stays.
    const loose = deepFreeze(deleteItems(doc, { parts: ["p1"], junctions: [], lines: [] }));
    expect(loose.lines[0]).toMatchObject({ id: "l1", fluid: "water" });
    expect((loose.parts[0] as Part & { normal?: string }).normal).toBe("open");
  });
});

describe("step 2: a file is not trusted", () => {
  it("refuses field names that can change how objects behave, and changes nothing", () => {
    for (const name of ["__proto__", "constructor", "prototype"]) {
      const text = `{"format": "fluiddraw", "version": 1, "parts": [{"id": "p1", "type": "pump", "at": [0, 0], "${name}": {"polluted": true}}]}`;
      expect(problemsOf(text)).toEqual([`Line 1, column 92: the field name "${name}" is not allowed. Give the field another name, or remove it.`]);
    }
    expect(problemsOf('{"__proto__": {"polluted": true}, "format": "fluiddraw", "version": 1}')[0]).toContain('"__proto__" is not allowed');
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty("polluted");
  });

  it("refuses IDs that are names of object parts", () => {
    for (const id of ["__proto__", "constructor", "prototype"]) {
      expect(problemsOf(changed((d) => { d.parts[0].id = id; }))[0]).toContain(`the ID "${id}" is not allowed`);
    }
    // Names that only look special are plain IDs.
    const file = opened(changed((d) => { d.parts[3].id = "toString"; d.parts[3].type = "pump"; }));
    expect(file.doc.parts[3]!.id).toBe("toString");
    // A port name such as "constructor" is not a port.
    expect(problemsOf(changed((d) => { d.lines[0].from.port = "constructor"; }))[0]).toContain('names port "constructor"');
    expect(problemsOf(changed((d) => { d.parts[0].type = "toString"; }))[0]).toContain("no such part type");
  });

  it("refuses a text over 20 MB without reading it", () => {
    const big = `{"format": "fluiddraw", "version": 1, "title": "${"x".repeat(MAX_SIZE)}"}`;
    const start = performance.now();
    expect(problemsOf(big)).toEqual(["The file is too large: 20.0 MB. FluidDraw opens files of up to 20 MB."]);
    expect(performance.now() - start).toBeLessThan(200);
  });

  it("refuses data that is nested too deep, and does not throw", () => {
    expect(problemsOf("[".repeat(200_000))[0]).toContain("nested more than 64 levels deep");
    expect(problemsOf(`{"format": "fluiddraw", "version": 1, "x": ${"[".repeat(70)}${"]".repeat(70)}}`)[0]).toContain("nested more than 64 levels deep");
    expect(problemsOf(`${'{"a":'.repeat(100_000)}1${"}".repeat(100_000)}`)[0]).toContain("nested more than 64 levels deep");
    expect(opened(`{"format": "fluiddraw", "version": 1, "x": ${"[".repeat(60)}${"]".repeat(60)}}`).more).toHaveProperty("x");
  });

  it("gives problems for every kind of wrong input, and never throws", () => {
    for (const input of [undefined, null, 5, {}, [], () => 1]) {
      expect(read(input as unknown as string)).toEqual({ ok: false, problems: ["The file has no text."] });
    }
    for (const text of ["", "null", "true", "7", '"text"', "{", "}", "[", "{]", '{"a"}', '{"a":}', "\u0000", "\ud800", "NaN", "-", "01", "1.", "+1", '"\\x"', '"a\nb"', "{\"a\":1,}", "nul", "truefalse"]) {
      expect(() => read(text)).not.toThrow();
      expect(read(text).ok).toBe(false);
    }
  });

  it("gives problems for every cut and for many random changes of a good file", () => {
    for (let cut = 0; cut < GOLDEN.length - 2; cut++) {
      const result = read(GOLDEN.slice(0, cut));
      expect(result.ok).toBe(false);
    }
    // Change one character at a time. The result opens or gives problems. It never throws,
    // and what opens can be written and read again.
    let seed = 12345;
    const next = (): number => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
    const pool = '{}[]",:0123456789.-eE \n\\pjltrue null_';
    for (let i = 0; i < 3000; i++) {
      const at = Math.floor(next() * GOLDEN.length);
      const text = GOLDEN.slice(0, at) + pool[Math.floor(next() * pool.length)]! + GOLDEN.slice(at + (next() < 0.5 ? 1 : 0));
      const result = read(text);
      if (result.ok) expect(write(opened(write(result.file)))).toBe(write(result.file));
      else expect(result.problems.every((problem) => typeof problem === "string" && problem.length > 10)).toBe(true);
    }
  });

  it("keeps a title with markup as plain text", () => {
    const title = '<img src=x onerror="alert(1)"> & "quotes" \\   😀';
    const text = write({ ...newSchematic(title) });
    expect(opened(text).title).toBe(title);
    expect(write(opened(text))).toBe(text);
  });
});

describe("step 2: the JSON reader", () => {
  it("reads what JSON.parse reads, with the same result", () => {
    const texts = [
      GOLDEN, "0", "-0", "1.5e3", "1E-2", "-12.25", '"a\\u00e9\\n\\t\\"\\\\\\/\\b\\f\\r"', '"😀"', "[]", "{}", '[1, [2, [3, {"a": null}]], true, false]',
      ' \t\r\n{"a" : [ ] , "b" : { } }\n', '{"": 1, "a b": 2, "1": 3, "0": 4}', '"\\ud83d\\ude00"', "123456789012345", "0.1", "1e21", '"\u007f"',
    ];
    for (const text of texts) {
      const result = parseJson(text);
      expect(result).toEqual({ ok: true, value: JSON.parse(text) });
    }
  });

  it("refuses what JSON.parse refuses", () => {
    const texts = [
      "", " ", "{", "[", "[1,]", "{,}", '{"a":1,}', "[1 2]", '{"a" 1}', '{a: 1}', "'a'", "01", "1.", ".5", "+1", "-", "1e", "1e+", "0x10", "tru", "nulll", "True",
      '"a', '"\\u12"', '"\\q"', '"a\tb"', '"a\nb"', "[1]]", "{}{}", "1 2", "NaN", "Infinity", "undefined", "/* c */ 1", "[1, // c\n2]", '{"a": 1 "b": 2}', " 1",
    ];
    for (const text of texts) {
      expect(() => JSON.parse(text)).toThrow();
      const result = parseJson(text);
      expect(result.ok).toBe(false);
    }
  });
});

/** The document with every coordinate as the file keeps it. */
function rounded(doc: Document): Document {
  const r = (p: Vec): Vec => [Math.round(p[0] * 1e6) / 1e6 + 0, Math.round(p[1] * 1e6) / 1e6 + 0];
  const end = (e: End): End => ("point" in e ? { point: r(e.point) } : e);
  return {
    parts: doc.parts.map((p) => ({ ...p, at: r(p.at) })),
    junctions: doc.junctions.map((j) => ({ ...j, at: r(j.at) })),
    lines: doc.lines.map((l) => ({ ...l, from: end(l.from), to: end(l.to), bends: l.bends.map(r) })),
  };
}

describe("step 2: documents that the editor makes", () => {
  it("opens a drawing with two parallel lines, which a deletion can leave", () => {
    // Two ways from j1 to p1. The way through j2 also has a branch, and the branch is deleted.
    const start = read(JSON.stringify({
      format: "fluiddraw", version: 1, title: "t",
      parts: [{ id: "p1", type: "pump", at: [200, 0] }],
      junctions: [{ id: "j1", at: [0, 0] }, { id: "j2", at: [100, 100] }],
      lines: [
        { id: "l1", from: { junction: "j1" }, to: { part: "p1", port: "in" } },
        { id: "l2", from: { junction: "j1" }, to: { junction: "j2" } },
        { id: "l3", from: { junction: "j2" }, to: { part: "p1", port: "in" } },
        { id: "l4", from: { junction: "j2" }, to: { point: [100, 200] } },
        { id: "l5", from: { junction: "j1" }, to: { point: [-100, 0] } },
      ],
    }));
    if (!start.ok) throw new Error(start.problems.join("\n"));
    const doc = deleteItems(start.file.doc, { parts: [], junctions: [], lines: ["l4"] });
    expect(doc.lines.map((line) => line.id)).toHaveLength(3);
    const again = read(write({ ...start.file, doc }));
    expect(again.ok && again.file.doc).toEqual(doc);
  });

  it("writes and reads a few hundred random documents without a change", () => {
    let documents = 0, items = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const steps = randomDocuments(seed);
      // The last document of each sequence, and one from the middle.
      for (const doc of [steps[Math.floor(steps.length / 2)]!, steps.at(-1)!]) {
        // Every part has its number before the editor writes a file.
        const start = newSchematic(`Seed ${seed}`);
        const file: Schematic = { ...start, doc: settle(doc, start), lastId: { part: 99, junction: 99, line: 99, state: 1 } };
        const text = write(file);
        const result = read(text);
        if (!result.ok) throw new Error(`seed ${seed}: the editor made a document that does not open:\n${result.problems.join("\n")}\n${text}`);
        // The file keeps 6 decimals, so a position such as 119.99999999999999 comes back as 120.
        expect(result.file).toEqual({ ...file, doc: rounded(file.doc) });
        expect(write(result.file)).toBe(text);
        expect(text.endsWith("}\n")).toBe(true);
        // One item on each text line.
        const count = doc.parts.length + doc.junctions.length + doc.lines.length;
        expect(text.split("\n").filter((line) => line.startsWith('    {"id": ')).length).toBe(count + file.fluids.length + file.states.length);
        documents++;
        items += count;
      }
    }
    expect(documents).toBe(600);
    expect(items).toBeGreaterThan(3000);
  }, 60_000);
});
