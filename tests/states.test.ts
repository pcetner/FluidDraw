// Step 3: named states. The rules of the positions, of the list of states,
// and of the comparison of two states. Every input is frozen, so a function
// that changes its input throws.

import { describe, expect, it } from "vitest";
import type { Part } from "../src/core/model";
import { idSource, setNormal } from "../src/core/edit";
import { findPosition, normalPositionsOf, partLabel, positionsOf } from "../src/core/parts";
import type { State } from "../src/core/states";
import {
  addState, canMoveState, compareStates, copyName, defaultState, deleteState, duplicateState, findState, followDefault,
  followParts, isDefaultState, moveState, nameProblem, newState, nextStateName, positionOf, renameState, restoreState,
  setPosition, statesProblem, statesThatFollow, withNewParts, withoutParts,
} from "../src/core/states";
import { deepFreeze, doc, part } from "./helpers";

const pump = part("p1", "pump", [0, 0]);
const valve = part("p2", "ball-valve", [200, 0]);
const gauge = part("p3", "pressure-gauge", [100, -60]);
const valve2 = part("p4", "ball-valve", [400, 0]);
const parts: readonly Part[] = deepFreeze([pump, valve, gauge, valve2]);

/** Default State with the pump and one valve set, "Drain mode" that stops the pump, and an empty "Fill". */
const states = (): readonly State[] => deepFreeze<State[]>([
  { id: "s1", name: "Default State", set: { p1: "running", p2: "open" } },
  { id: "s2", name: "Drain mode", set: { p1: "stopped" } },
  { id: "s3", name: "Fill", set: {} },
]);

describe("step 3: part types have positions as data", () => {
  it("gives a valve and a pump two positions each, and a gauge none", () => {
    expect(positionsOf("ball-valve").map((p) => [p.id, p.name, p.role])).toEqual([["open", "Open", "go"], ["closed", "Closed", "stop"]]);
    expect(positionsOf("pump").map((p) => [p.id, p.name, p.role])).toEqual([["running", "Running", "go"], ["stopped", "Stopped", "stop"]]);
    expect(positionsOf("pressure-gauge")).toEqual([]);
    expect(findPosition("pump", "open")).toBeUndefined();
    expect(findPosition("ball-valve", "closed")?.name).toBe("Closed");
  });

  it("gives only a valve a normal position", () => {
    expect(normalPositionsOf("ball-valve").map((p) => [p.id, p.normal])).toEqual([["open", "NO"], ["closed", "NC"]]);
    expect(normalPositionsOf("pump")).toEqual([]);
    expect(normalPositionsOf("pressure-gauge")).toEqual([]);
  });

  it("names a part by its type and the number of its ID", () => {
    expect(partLabel(valve)).toBe("Ball valve 2");
    expect(partLabel(part("p12", "pump", [0, 0]))).toBe("Pump 12");
    expect(partLabel(part("inlet", "ball-valve", [0, 0]))).toBe('Ball valve "inlet"');
  });
});

describe("step 3: the position of a part in a state", () => {
  it("reads the entry of the state, and says that the state sets it", () => {
    expect(positionOf(states(), "s1", pump)).toEqual({ position: "running", set: true });
    expect(positionOf(states(), "s2", pump)).toEqual({ position: "stopped", set: true });
  });

  it("follows the Default State where the state has no entry", () => {
    expect(positionOf(states(), "s2", valve)).toEqual({ position: "open", set: false });
    expect(positionOf(states(), "s3", pump)).toEqual({ position: "running", set: false });
  });

  it("uses the first position of the type where the Default State has no entry", () => {
    expect(positionOf(states(), "s1", valve2)).toEqual({ position: "open", set: false });
    expect(positionOf(states(), "s3", valve2)).toEqual({ position: "open", set: false });
    expect(positionOf([newState("s1", "Default State")], "s1", pump)).toEqual({ position: "running", set: false });
  });

  it("gives nothing for a part with no positions, and the Default State for an unknown state", () => {
    expect(positionOf(states(), "s1", gauge)).toBeUndefined();
    expect(positionOf(states(), "s9", pump)).toEqual({ position: "running", set: true });
  });

  it("does not read a field of every object as an entry", () => {
    expect(positionOf(states(), "s1", part("constructor", "pump", [0, 0]))).toEqual({ position: "running", set: false });
    expect(positionOf(states(), "s1", part("toString", "ball-valve", [0, 0]))).toEqual({ position: "open", set: false });
  });
});

describe("step 3: set a position and follow the Default State again", () => {
  it("sets a position in one state only", () => {
    const next = setPosition(states(), "s2", valve, "closed");
    expect(next.map((s) => s.set)).toEqual([{ p1: "running", p2: "open" }, { p1: "stopped", p2: "closed" }, {}]);
    expect(positionOf(next, "s2", valve)).toEqual({ position: "closed", set: true });
    expect(positionOf(next, "s3", valve)).toEqual({ position: "open", set: false });
  });

  it("keeps an entry that has the same value as the Default State: the position is locked in that state", () => {
    const locked = setPosition(states(), "s3", valve, "open");
    expect(findState(locked, "s3")!.set).toEqual({ p2: "open" });
    expect(positionOf(locked, "s3", valve)).toEqual({ position: "open", set: true });
    // The Default State changes. The locked state does not.
    const changed = setPosition(locked, "s1", valve, "closed");
    expect(positionOf(changed, "s2", valve)?.position).toBe("closed");
    expect(positionOf(changed, "s3", valve)?.position).toBe("open");
  });

  it("returns its input when nothing changes", () => {
    const before = states();
    expect(setPosition(before, "s1", pump, "running")).toBe(before);
    expect(setPosition(before, "s9", pump, "stopped")).toBe(before);
    expect(setPosition(before, "s1", pump, "open")).toBe(before);      // a pump has no such position
    expect(setPosition(before, "s1", gauge, "open")).toBe(before);     // a gauge has no positions
    expect(followDefault(before, "s3", "p1")).toBe(before);            // it follows already
    expect(followDefault(before, "s9", "p1")).toBe(before);
  });

  it("writes an entry in the Default State for a part that had none", () => {
    const next = setPosition(states(), "s1", valve2, "open");
    expect(defaultState(next).set).toEqual({ p1: "running", p2: "open", p4: "open" });
  });

  it("removes the entry so that the part follows the Default State again", () => {
    const next = followDefault(states(), "s2", "p1");
    expect(findState(next, "s2")!.set).toEqual({});
    expect(positionOf(next, "s2", pump)).toEqual({ position: "running", set: false });
  });

  it("never removes an entry of the Default State", () => {
    const before = states();
    expect(followDefault(before, "s1", "p1")).toBe(before);
  });

  it("lists the states that a change of the Default State also changes", () => {
    expect(statesThatFollow(states(), "p1").map((s) => s.name)).toEqual(["Fill"]);
    expect(statesThatFollow(states(), "p2").map((s) => s.name)).toEqual(["Drain mode", "Fill"]);
    expect(statesThatFollow([newState("s1", "Default State")], "p1")).toEqual([]);
  });
});

describe("step 3: the list of states", () => {
  it("adds an empty state at the end", () => {
    const next = addState(states(), "s4", "Flush");
    expect(next.map((s) => s.id)).toEqual(["s1", "s2", "s3", "s4"]);
    expect(next[3]).toEqual({ id: "s4", name: "Flush", set: {} });
  });

  it("does not add a state with an ID or a name in use, or with an empty name", () => {
    const before = states();
    expect(addState(before, "s2", "Flush")).toBe(before);
    expect(addState(before, "s4", "Fill")).toBe(before);
    expect(addState(before, "s4", "  ")).toBe(before);
  });

  it("names a new state after its place, with a number that is free", () => {
    expect(nextStateName([newState("s1", "Default State")])).toBe("State 2");
    expect(nextStateName(states())).toBe("State 4");
    expect(nextStateName([newState("s1", "Default State"), newState("s5", "State 2")])).toBe("State 3");
    expect(nextStateName([newState("s1", "Default State"), newState("s5", "State 3")])).toBe("State 4");
  });

  it("duplicates a state directly after it, with the same entries", () => {
    const next = duplicateState(states(), "s2", "s4", copyName(states(), "Drain mode"));
    expect(next.map((s) => s.name)).toEqual(["Default State", "Drain mode", "Drain mode (2)", "Fill"]);
    expect(next[2]).toEqual({ id: "s4", name: "Drain mode (2)", set: { p1: "stopped" } });
    expect(copyName(next, "Drain mode (2)")).toBe("Drain mode (3)");
    const fromDefault = duplicateState(states(), "s1", "s4", "Start");
    expect(fromDefault[1]).toEqual({ id: "s4", name: "Start", set: { p1: "running", p2: "open" } });
    expect(isDefaultState(fromDefault, "s1")).toBe(true);
  });

  it("renames a state, also the Default State, and keeps its ID", () => {
    const next = renameState(renameState(states(), "s2", "Drain"), "s1", "Normal operation");
    expect(next.map((s) => [s.id, s.name])).toEqual([["s1", "Normal operation"], ["s2", "Drain"], ["s3", "Fill"]]);
  });

  it("refuses an empty name, a name in use and a name that is too long", () => {
    const before = states();
    expect(renameState(before, "s2", "")).toBe(before);
    expect(renameState(before, "s2", "Fill")).toBe(before);
    expect(renameState(before, "s2", "Drain mode")).toBe(before);
    expect(renameState(before, "s9", "New")).toBe(before);
    expect(nameProblem(before, " ")).toBe("empty");
    expect(nameProblem(before, "Fill")).toBe("taken");
    expect(nameProblem(before, "Fill", "s3")).toBeUndefined();
    expect(nameProblem(before, "x".repeat(201))).toBe("long");
    expect(nameProblem(before, "Flush")).toBeUndefined();
  });

  it("deletes a state, and never the Default State", () => {
    const before = states();
    expect(deleteState(before, "s2").map((s) => s.id)).toEqual(["s1", "s3"]);
    expect(deleteState(before, "s1")).toBe(before);
    expect(deleteState(before, "s9")).toBe(before);
  });

  it("moves a state one place, and keeps the Default State first", () => {
    const before = states();
    expect(moveState(before, "s2", 1).map((s) => s.id)).toEqual(["s1", "s3", "s2"]);
    expect(moveState(before, "s3", -1).map((s) => s.id)).toEqual(["s1", "s3", "s2"]);
    expect(moveState(before, "s2", -1)).toBe(before);   // the place of the Default State
    expect(moveState(before, "s3", 1)).toBe(before);    // the end
    expect(moveState(before, "s1", 1)).toBe(before);
    expect([canMoveState(before, "s2", -1), canMoveState(before, "s2", 1), canMoveState(before, "s1", 1), canMoveState(before, "s9", 1)]).toEqual([false, true, false, false]);
  });

  it("puts a deleted state back at its place, without the entries of parts that are gone", () => {
    const before = states();
    const drain = findState(before, "s2")!;
    const after = deleteState(before, "s2");
    expect(restoreState(after, drain, 1, parts)).toEqual(before);
    expect(restoreState(after, drain, 1, [valve]).map((s) => s.set)).toEqual([{ p1: "running", p2: "open" }, {}, {}]);
    expect(restoreState(after, drain, 99, parts).map((s) => s.id)).toEqual(["s1", "s3", "s2"]);
    expect(restoreState(after, drain, 0, parts).map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
    expect(restoreState(before, drain, 1, parts)).toBe(before);
    // Its name went to another state in the meantime.
    expect(restoreState(renameState(after, "s3", "Drain mode"), drain, 1, parts)[1]!.name).toBe("Drain mode (2)");
  });
});

describe("step 3: compare two states", () => {
  it("lists each part that differs, with both positions, in the order of the parts", () => {
    const all = setPosition(states(), "s2", valve2, "closed");
    expect(compareStates(all, "s1", "s2", parts)).toEqual([
      { part: "p1", from: "running", to: "stopped" },
      { part: "p4", from: "open", to: "closed" },
    ]);
    expect(compareStates(all, "s2", "s1", parts)).toEqual([
      { part: "p1", from: "stopped", to: "running" },
      { part: "p4", from: "closed", to: "open" },
    ]);
  });

  it("finds no change between a state and itself, or a state that only follows", () => {
    expect(compareStates(states(), "s1", "s1", parts)).toEqual([]);
    expect(compareStates(states(), "s1", "s3", parts)).toEqual([]);
    // An entry with the same value as the Default State is no change.
    expect(compareStates(setPosition(states(), "s3", valve, "open"), "s1", "s3", parts)).toEqual([]);
  });

  it("compares two states that are not the Default State", () => {
    const all = setPosition(states(), "s3", valve, "closed");
    expect(compareStates(all, "s2", "s3", parts)).toEqual([
      { part: "p1", from: "stopped", to: "running" },
      { part: "p2", from: "open", to: "closed" },
    ]);
  });
});

describe("step 3: the states follow the parts", () => {
  it("removes the entries of a deleted part from every state", () => {
    const before = states();
    const next = withoutParts(before, ["p1"]);
    expect(next.map((s) => s.set)).toEqual([{ p2: "open" }, {}, {}]);
    expect(withoutParts(before, ["p3", "p9"])).toBe(before);
    expect(withoutParts(before, [])).toBe(before);
    // A state that had no entry for the part is the same object.
    expect(next[2]).toBe(before[2]);
  });

  it("gives a new part with positions an entry in the Default State only", () => {
    const next = withNewParts(states(), [valve2, gauge]);
    expect(next.map((s) => s.set)).toEqual([{ p1: "running", p2: "open", p4: "open" }, { p1: "stopped" }, {}]);
    const before = states();
    expect(withNewParts(before, [gauge])).toBe(before);
    expect(withNewParts(before, [pump])).toBe(before);   // it has its entry
  });

  it("follows a change of the parts: new parts get an entry, deleted parts lose theirs", () => {
    const before = states();
    const next = followParts(before, [pump, valve, gauge], [valve, gauge, valve2]);
    expect(next.map((s) => s.set)).toEqual([{ p2: "open", p4: "open" }, {}, {}]);
    expect(followParts(before, parts, parts)).toBe(before);
    // A part that moved is the same part.
    expect(followParts(before, [pump, valve], [{ ...pump, at: [40, 40] }, valve])).toBe(before);
    // A part of an older file with no entry does not get one when another part changes.
    expect(followParts(before, parts, [...parts, part("p5", "pump", [0, 200])])[0]!.set).toEqual({ p1: "running", p2: "open", p5: "running" });
  });

  it("checks the rules of the states", () => {
    expect(statesProblem(states(), parts)).toBeUndefined();
    expect(statesProblem([], parts)).toMatch(/no Default State/);
    expect(statesProblem(states(), [valve])).toMatch(/part "p1", which is not in the drawing/);
    expect(statesProblem([{ id: "s1", name: "Default State", set: { p2: "running" } }], parts)).toMatch(/position "running"/);
    expect(statesProblem([{ id: "s1", name: "Default State", set: { p3: "open" } }], parts)).toMatch(/position "open"/);
    expect(statesProblem([newState("s1", "A"), newState("s1", "B")], parts)).toMatch(/ID "s1" is used twice/);
    expect(statesProblem([newState("s1", "A"), newState("s2", "A")], parts)).toMatch(/name "A" is used twice/);
  });
});

describe("step 3: edits keep what this version does not know", () => {
  const rich = (): readonly State[] => deepFreeze<(State & Record<string, unknown>)[]>([
    { id: "s1", name: "Default State", set: { p1: "running", p2: "open" }, note: "as built" },
    { id: "s2", name: "Drain mode", set: { p1: "stopped" }, colour: "#888", steps: [1, 2] },
  ]);

  it("keeps the unknown fields of a state through every edit of the states", () => {
    let next = setPosition(rich(), "s2", valve, "closed");
    next = followDefault(next, "s2", "p1");
    next = renameState(next, "s2", "Drain");
    next = addState(next, "s3", "Fill");
    next = moveState(next, "s2", 1);
    next = withoutParts(next, ["p1"]);
    next = withNewParts(next, [valve2]);
    expect(next).toEqual([
      { id: "s1", name: "Default State", set: { p2: "open", p4: "open" }, note: "as built" },
      { id: "s3", name: "Fill", set: {} },
      { id: "s2", name: "Drain", set: { p2: "closed" }, colour: "#888", steps: [1, 2] },
    ]);
    expect(duplicateState(rich(), "s2", "s3", "Copy")[2]).toEqual({ id: "s3", name: "Copy", set: { p1: "stopped" }, colour: "#888", steps: [1, 2] });
    const drain = rich()[1]!;
    expect(restoreState(deleteState(rich(), "s2"), drain, 1, parts)[1]).toEqual(drain);
  });

  it("sets and clears the normal position of a valve, and keeps the other fields of the part", () => {
    const start = doc({ parts: [{ ...valve, number: 3 } as Part, pump, gauge] });
    const open = setNormal(start, ["p2", "p1", "p3"], "open");
    expect(open.parts).toEqual([{ ...valve, number: 3, normal: "open" }, pump, gauge]);   // only the valve has one
    expect(open.parts[1]).toBe(start.parts[1]);
    const closed = setNormal(deepFreeze(open), ["p2"], "closed");
    expect(closed.parts[0]).toEqual({ ...valve, number: 3, normal: "closed" });
    const cleared = setNormal(deepFreeze(closed), ["p2"], undefined);
    expect(cleared.parts[0]).toEqual({ ...valve, number: 3 });
    expect("normal" in cleared.parts[0]!).toBe(false);
    // Nothing to change: the same document.
    expect(setNormal(start, ["p2"], undefined)).toBe(start);
    expect(setNormal(open, ["p2"], "open")).toBe(open);
    expect(setNormal(start, ["p2"], "running")).toBe(start);
    expect(setNormal(start, ["p9"], "open")).toBe(start);
  });

  it("gives state IDs that go on after the last one", () => {
    const ids = idSource({ state: 4 });
    expect([ids("state"), ids("state"), ids("part")]).toEqual(["s5", "s6", "p1"]);
    expect(ids.last()).toEqual({ part: 1, junction: 0, line: 0, state: 6 });
  });
});
