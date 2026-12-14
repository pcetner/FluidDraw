// Step 3: states and the normal position in the file. The file version is
// still 1. Every file of step 2 opens, and all its data stays.

import { describe, expect, it } from "vitest";
import example from "../examples/cooling-loop.fluid.json?raw";
import twoStates from "../examples/drain-mode.fluid.json?raw";
import { deleteItems, idSource, setNormal } from "../src/core/edit";
import type { Schematic } from "../src/core/file";
import { newSchematic, read, write } from "../src/core/file";
import { addState, followParts, positionOf, setPosition } from "../src/core/states";

const TWO_STATES = twoStates.replace(/\r\n/g, "\n");

function opened(text: string): Schematic {
  const result = read(text);
  if (!result.ok) throw new Error(`The text did not open:\n${result.problems.join("\n")}`);
  return result.file;
}

function problemsOf(text: string): readonly string[] {
  const result = read(text);
  if (result.ok) throw new Error("The text opened, and it must not.");
  return result.problems;
}

/** The two-state example as data, changed by `edit`, as file text. */
function changed(edit: (data: any) => void): string {
  const data = JSON.parse(TWO_STATES);
  edit(data);
  return JSON.stringify(data);
}

describe("step 3: states in the file", () => {
  it("reads and writes a file with two states and normal positions, byte for byte", () => {
    const file = opened(TWO_STATES);
    expect(write(file)).toBe(TWO_STATES);
    expect(file.states).toEqual([
      { id: "s1", name: "Default State", set: { p1: "running", p2: "open", p4: "closed" } },
      { id: "s2", name: "Drain mode", set: { p1: "stopped", p4: "open" } },
    ]);
    expect(file.doc.parts.map((p) => p.normal)).toEqual([undefined, "open", undefined, "closed"]);
    expect(file.lastId.state).toBe(2);
  });

  it("writes one state on each text line, with the fields in a fixed order and unknown fields after them", () => {
    const text = write(opened(changed((d) => {
      d.states[1] = { steps: ["Close WBV-03"], set: { p4: "open", p1: "stopped" }, name: "Drain mode", id: "s2" };
    })));
    expect(text).toContain('    {"id": "s2", "name": "Drain mode", "set": {"p4": "open", "p1": "stopped"}, "steps": ["Close WBV-03"]}\n');
    expect(write(opened(text))).toBe(text);
  });

  it("keeps the ID of a deleted state out of use: lastId has a number for states", () => {
    // State s3 was deleted before the file was saved.
    const file = opened(changed((d) => { d.lastId.state = 3; }));
    expect(file.lastId.state).toBe(3);
    expect(idSource(file.lastId)("state")).toBe("s4");
    expect(write(file)).toContain('"lastId": {"part": 4, "junction": 1, "line": 4, "state": 3}');
  });

  it("takes the number for states from the IDs in use when lastId does not have it or has less", () => {
    expect(opened(changed((d) => { delete d.lastId.state; })).lastId.state).toBe(2);
    expect(opened(changed((d) => { delete d.lastId; })).lastId).toEqual({ part: 4, junction: 1, line: 4, state: 2 });
    expect(opened(changed((d) => { d.lastId.state = 0; d.states[1].id = "s12"; })).lastId.state).toBe(12);
    // An ID that a person chose does not count, and does not break anything.
    const named = opened(changed((d) => { delete d.lastId.state; d.states[1].id = "drain"; }));
    expect(named.lastId.state).toBe(1);
    expect(named.states[1]).toMatchObject({ id: "drain", name: "Drain mode" });
  });

  it("says what is wrong with the number for states in lastId", () => {
    expect(problemsOf(changed((d) => { d.lastId.state = -1; }))).toEqual(['"lastId": "state" must be a whole number that is 0 or more, but it is -1.']);
    expect(problemsOf(changed((d) => { d.lastId = 7; }))).toEqual(['"lastId" must be an object such as {"part": 0, "junction": 0, "line": 0, "state": 1}, but it is 7.']);
  });
});

describe("step 3: files of step 2 still open", () => {
  it("opens the example file, and its text is the same again", () => {
    const text = example.replace(/\r\n/g, "\n");
    const file = opened(text);
    expect(write(file)).toBe(text);
    expect(file.states).toEqual([{ id: "s1", name: "Default State", set: {} }]);
  });

  it("makes the Default State for a file with no states", () => {
    for (const edit of [(d: any) => { delete d.states; }, (d: any) => { d.states = []; }]) {
      const file = opened(changed((d) => { edit(d); delete d.lastId.state; }));
      expect(file.states).toEqual([{ id: "s1", name: "Default State", set: {} }]);
      expect(file.lastId.state).toBe(1);
    }
    // States were there before, and their IDs do not come back.
    const later = opened(changed((d) => { d.states = []; d.lastId.state = 3; }));
    expect(later.states).toEqual([{ id: "s4", name: "Default State", set: {} }]);
    expect(later.lastId.state).toBe(4);
    expect(opened('{"format": "fluiddraw", "version": 1}').states).toEqual([{ id: "s1", name: "Default State", set: {} }]);
  });

  it("treats a position that the Default State does not have as the first position, and does not write it", () => {
    const file = opened(changed((d) => { d.states[0].set = {}; d.states[1].set = { p4: "closed" }; }));
    const [pump, valve, , drain] = file.doc.parts;
    expect(positionOf(file.states, "s1", pump!)).toEqual({ position: "running", set: false });
    expect(positionOf(file.states, "s1", valve!)).toEqual({ position: "open", set: false });
    expect(positionOf(file.states, "s2", valve!)).toEqual({ position: "open", set: false });
    expect(positionOf(file.states, "s2", drain!)).toEqual({ position: "closed", set: true });
    expect(write(file)).toContain('{"id": "s1", "name": "Default State", "set": {}}');
    // The user changes one position. Only that one is written.
    const next = write({ ...file, states: setPosition(file.states, "s1", valve!, "closed") });
    expect(next).toContain('{"id": "s1", "name": "Default State", "set": {"p2": "closed"}}');
    expect(write(opened(next))).toBe(next);
  });

  it(`reads a state with no "set" as a state that sets nothing`, () => {
    const file = opened(changed((d) => { delete d.states[1].set; }));
    expect(file.states[1]).toEqual({ id: "s2", name: "Drain mode", set: {} });
    expect(write(file)).toContain('{"id": "s2", "name": "Drain mode", "set": {}}');
  });

  it("keeps all the data of a step 2 file that has states and a normal position", () => {
    const text = `{
  "format": "fluiddraw",
  "version": 1,
  "title": "Loop",
  "lastId": {"part": 2, "junction": 0, "line": 1},
  "fluids": [],
  "parts": [
    {"id": "p1", "type": "pump", "at": [200, 200], "number": 1},
    {"id": "p2", "type": "ball-valve", "at": [400, 200], "normal": "open", "number": 3}
  ],
  "junctions": [],
  "lines": [
    {"id": "l1", "from": {"part": "p1", "port": "out"}, "to": {"part": "p2", "port": "a"}, "bends": [], "fluid": "water"}
  ],
  "states": [
    {"id": "s1", "name": "Default State", "set": {"p1": "running", "p2": "open"}},
    {"id": "s2", "name": "Drain mode", "set": {"p1": "stopped", "p2": "closed"}, "note": "by hand"}
  ],
  "revisions": [],
  "children": [],
  "library": {"types": [], "symbols": [], "naming": {}}
}
`;
    // The only changes: lastId gets the number for states, the file names its symbol style and its fluids,
    // and the number of a part comes before its place.
    expect(write(opened(text))).toBe(text.replace('"line": 1}', '"line": 1, "state": 2}').replace('"title": "Loop",', '"title": "Loop",\n  "style": "custom",')
      .replace('"fluids": [],', '"fluids": [\n    {"id": "water", "name": "Water", "letter": "W"},\n    {"id": "air", "name": "Compressed air", "letter": "A"}\n  ],')
      .replace('"at": [200, 200], "number": 1}', '"number": 1, "at": [200, 200]}')
      .replace('"at": [400, 200], "normal": "open", "number": 3}', '"number": 3, "at": [400, 200], "normal": "open"}'));
  });
});

describe("step 3: problems with states in a file", () => {
  const cases: [string, string, string[]][] = [
    ["a part that is not there", changed((d) => { d.states[1].set.p9 = "open"; }), [
      'state "s2": "set" names part "p9", but there is no part "p9". Use the ID of a part in "parts", or remove the entry.']],
    ["a position that the type does not have", changed((d) => { d.states[1].set.p1 = "closed"; d.states[0].set.p2 = "half"; }), [
      'state "s1": "set" gives part "p2" the position "half", but a part of the type "ball-valve" has the positions "open" and "closed".',
      'state "s2": "set" gives part "p1" the position "closed", but a part of the type "pump" has the positions "running" and "stopped".']],
    ["a position that is not text", changed((d) => { d.states[1].set.p1 = true; }), [
      'state "s2": "set" gives part "p1" the position true, but a part of the type "pump" has the positions "running" and "stopped".']],
    ["a position for a part with no positions", changed((d) => { d.states[1].set.p3 = "open"; }), [
      'state "s2": "set" gives part "p3" a position, but a part of the type "pressure-gauge" has no positions. Remove the entry.']],
    ["a state ID that is used twice", changed((d) => { d.states.push({ id: "s2", name: "Fill", set: {} }); }), [
      'The state ID "s2" is used twice: by the states "Drain mode" and "Fill". Every state needs its own ID. Change all but one.']],
    ["a name that is used twice", changed((d) => { d.states.push({ id: "s3", name: "Drain mode", set: {} }, { id: "s4", name: "Drain mode", set: {} }); }), [
      'The state name "Drain mode" is used 3 times: by the states "s2", "s3" and "s4". Every state needs its own name. Change all but one.']],
    ["an empty name", changed((d) => { d.states[1].name = "  "; }), [
      'state "s2": the name is empty. Give the state a name, for example "Drain mode".']],
    ["no name, and a name that is not text", changed((d) => { delete d.states[0].name; d.states[1].name = 2; }), [
      'state "s1": has no "name". Add a name, for example "name": "Drain mode".',
      'state "s2": "name" must be text in double quotes, for example "Drain mode", but it is 2.']],
    ["a name that is too long", changed((d) => { d.states[1].name = "x".repeat(201); }), [
      'state "s2": the name has 201 characters. Use 200 characters or fewer.']],
    ["no ID, and an ID that is not allowed", changed((d) => { delete d.states[0].id; d.states[1].id = "drain mode"; }), [
      '"states", entry 1: the state has no "id". Give it an ID that no other state has, for example "s7".',
      '"states", entry 2: the ID "drain mode" is not allowed. An ID is text of 1 to 64 letters, digits, "-" or "_", for example "s7".']],
    ["a set that is not an object", changed((d) => { d.states[1].set = ["p1"]; }), [
      'state "s2": "set" must be an object of part IDs and positions such as {"p1": "stopped"}, or {} if the state sets nothing, but it is ["p1"].']],
    ["a state that is not an object", changed((d) => { d.states[1] = "Drain mode"; }), [
      '"states", entry 2: must be an object in braces such as {"id": "s2", "name": "Drain mode", "set": {"p1": "stopped"}}, but it is "Drain mode".']],
    ["states that are not a list", changed((d) => { d.states = { s1: {} }; }), [
      '"states" must be a list in square brackets, for example "states": [], but it is {"s1": {}}.']],
    ["a normal position that the valve does not have", changed((d) => { d.parts[1].normal = "shut"; d.parts[3].normal = 1; }), [
      'part "p2": "normal" is "shut", but it must be "open" or "closed". Remove "normal" if the normal position is not known.',
      'part "p4": "normal" is 1, but it must be "open" or "closed". Remove "normal" if the normal position is not known.']],
    ["a normal position on a part that has none", changed((d) => { d.parts[0].normal = "running"; d.parts[2].normal = "open"; }), [
      'part "p1": has "normal", but a part of the type "pump" has no normal position. Remove "normal".',
      'part "p3": has "normal", but a part of the type "pressure-gauge" has no normal position. Remove "normal".']],
  ];

  for (const [name, text, expected] of cases) {
    it(`reports ${name}`, () => { expect(problemsOf(text)).toEqual(expected); });
  }

  it("reports a state entry for a part with a wrong type once, at the part", () => {
    const problems = problemsOf(changed((d) => { d.parts[0].type = "pmp"; }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^part "p1": "type" is "pmp"/);
  });

  it("lets a state and a part have the same ID: states have their own IDs", () => {
    const file = opened(changed((d) => { d.states[1].id = "p1"; }));
    expect(file.states[1]!.id).toBe("p1");
  });
});

describe("step 3: a file after edits", () => {
  it("opens again after a part with entries is deleted", () => {
    const file = opened(TWO_STATES);
    const doc = deleteItems(file.doc, { parts: ["p1", "p4"], junctions: [], lines: [] });
    // Without the states that follow the parts, the file names parts that are gone.
    expect(problemsOf(write({ ...file, doc })).length).toBeGreaterThan(0);
    const states = followParts(file.states, file.doc.parts, doc.parts);
    expect(states.map((s) => s.set)).toEqual([{ p2: "open" }, {}]);
    const text = write({ ...file, doc, states });
    expect(write(opened(text))).toBe(text);
  });

  it("writes a new state and a new normal position, and reads them back", () => {
    const file = opened(TWO_STATES);
    const ids = idSource(file.lastId);
    const states = setPosition(addState(file.states, ids("state"), "Fill"), "s3", file.doc.parts[1]!, "closed");
    const doc = setNormal(setNormal(file.doc, ["p2"], undefined), ["p4"], "open");
    const text = write({ ...file, doc, states, lastId: { ...file.lastId, ...ids.last() } });
    expect(text).toContain('"lastId": {"part": 4, "junction": 1, "line": 4, "state": 3}');
    expect(text).toContain('    {"id": "p2", "type": "ball-valve", "number": 1, "at": [100, 0]},\n');
    expect(text).toContain('    {"id": "p4", "type": "ball-valve", "number": 2, "at": [-20, 100], "angle": 90, "normal": "open"}\n');
    expect(text).toContain('    {"id": "s3", "name": "Fill", "set": {"p2": "closed"}}\n');
    expect(opened(text)).toEqual({ ...file, doc, states, lastId: { ...file.lastId, state: 3 } });
  });

  it("writes a new drawing with the Default State and the number 1 for states", () => {
    const text = write(newSchematic());
    expect(text).toContain('"lastId": {"part": 0, "junction": 0, "line": 0, "state": 1}');
    expect(text).toContain('    {"id": "s1", "name": "Default State", "set": {}}\n');
  });
});
