// Step 3: the page state with states. The commands of the state bar, the
// position card and the comparison, without the markup of the page.

import { beforeAll, describe, expect, it } from "vitest";
import type { PartTypeId } from "../src/core/model";
import { deleteItems, moveItems } from "../src/core/edit";
import { read, write } from "../src/core/file";
import { App } from "../src/editor/app";
import { newPart } from "../src/editor/drag-parts";
import {
  addNewState, card, cleanName, compareFrom, comparison, duplicate, endCompare, followAgain, move, nextPosition, placeCard,
  remove, rename, selectedParts, setNormalPosition, setPositions, showNumber, shownPosition, startCompare, swapCompare,
  switchPositions, tabCommands, tabs,
} from "../src/editor/state-actions";

beforeAll(() => {
  // The page draws on animation frames. A test has none.
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 1;
});

function place(app: App, type: PartTypeId, x: number): string {
  const fresh = newPart(app, type);
  app.commit(fresh.plan([x, 0], false).commit(), [fresh.id]);
  return fresh.id;
}

/** A pump p1, two valves p2 and p3, and a gauge p4. */
function plant(): App {
  const app = new App();
  place(app, "pump", 0);
  place(app, "ball-valve", 200);
  place(app, "ball-valve", 400);
  place(app, "pressure-gauge", 600);
  app.select([]);
  return app;
}

function load(text: string): App {
  const result = read(text);
  if (!result.ok) throw new Error(result.problems.join("\n"));
  const app = new App();
  app.load(result.file);
  return app;
}

/** Save the drawing and open it in a new page, as a reload does. */
const reload = (app: App): App => load(write(app.file()));
const sets = (app: App): Readonly<Record<string, string>>[] => app.states.map((state) => state.set);
const names = (app: App): string[] => app.states.map((state) => state.name);
const part = (app: App, id: string) => app.doc.parts.find((p) => p.id === id)!;
const only = (ids: string[]) => ({ parts: ids, junctions: [], lines: [] });

describe("step 3: a new part and a deleted part", () => {
  it("gives a new part its first position in the Default State, as one undo step with the part", () => {
    const app = plant();
    expect(sets(app)).toEqual([{ p1: "running", p2: "open", p3: "open" }]);
    app.undo();   // the gauge
    app.undo();   // valve p3
    expect(sets(app)).toEqual([{ p1: "running", p2: "open" }]);
    app.redo();
    expect(sets(app)).toEqual([{ p1: "running", p2: "open", p3: "open" }]);
  });

  it("removes the entries of a deleted part, so the saved drawing opens again", () => {
    const app = load(`{"format": "fluiddraw", "version": 1,
      "parts": [{"id": "p1", "type": "pump", "at": [0, 0]}, {"id": "p2", "type": "ball-valve", "at": [200, 0]}],
      "states": [{"id": "s1", "name": "Default State", "set": {"p1": "running"}}, {"id": "s2", "name": "Drain mode", "set": {"p1": "stopped", "p2": "closed"}}]}`);
    app.commit(deleteItems(app.doc, only(["p1"])), []);
    expect(sets(app)).toEqual([{}, { p2: "closed" }]);
    expect(sets(reload(app))).toEqual([{}, { p2: "closed" }]);
    // Undo brings the part and its entries back, and redo removes them again. Each drawing opens.
    app.undo();
    expect(sets(app)).toEqual([{ p1: "running" }, { p1: "stopped", p2: "closed" }]);
    expect(reload(app).doc.parts.map((p) => p.id)).toEqual(["p1", "p2"]);
    app.redo();
    expect(sets(app)).toEqual([{}, { p2: "closed" }]);
    expect(reload(app).doc.parts.map((p) => p.id)).toEqual(["p2"]);
  });

  it("removes the entries of several deleted parts at once", () => {
    const app = plant();
    addNewState(app);
    setPositions(app, [part(app, "p1"), part(app, "p2"), part(app, "p3")], (p) => (p.type === "pump" ? "stopped" : "closed"));
    expect(sets(app)).toEqual([{ p1: "running", p2: "open", p3: "open" }, { p1: "stopped", p2: "closed", p3: "closed" }]);
    app.commit(deleteItems(app.doc, only(["p1", "p3", "p4"])), []);
    expect(sets(app)).toEqual([{ p2: "open" }, { p2: "closed" }]);
    expect(sets(reload(app))).toEqual([{ p2: "open" }, { p2: "closed" }]);
    app.undo();
    expect(sets(app)).toEqual([{ p1: "running", p2: "open", p3: "open" }, { p1: "stopped", p2: "closed", p3: "closed" }]);
    expect(sets(reload(app))).toEqual(sets(app));
  });

  it("does not write a position for a part of an older file until the user changes it", () => {
    const app = load(`{"format": "fluiddraw", "version": 1, "parts": [{"id": "p1", "type": "pump", "at": [0, 0]}, {"id": "p2", "type": "ball-valve", "at": [200, 0]}]}`);
    app.commit(moveItems(app.doc, only(["p1"]), [0, 40]));
    place(app, "pump", 400);
    expect(sets(app)).toEqual([{ p3: "running" }]);
    app.select(["p2"]);
    // The valve is open already: no change, and no undo step.
    const steps = app.drawing;
    expect(setPositions(app, selectedParts(app), () => "open")).toBeNull();
    expect(app.drawing).toBe(steps);
    switchPositions(app);
    expect(sets(app)).toEqual([{ p3: "running", p2: "closed" }]);
  });
});

describe("step 3: the state bar", () => {
  it("adds a state with the next name, shows it, and gives it an ID that goes on", () => {
    const app = plant();
    const added = addNewState(app);
    expect([added.id, added.name, app.stateId]).toEqual(["s2", "State 2", "s2"]);
    expect(addNewState(app).name).toBe("State 3");
    expect(tabs(app).map((t) => [t.number, t.name, t.shown, t.isDefault])).toEqual([
      [1, "Default State", false, true], [2, "State 2", false, false], [3, "State 3", true, false]]);
    expect(app.file().lastId.state).toBe(3);
  });

  it("makes the first name that the user types one undo step with the new state", () => {
    const app = plant();
    const before = app.drawing;
    const added = addNewState(app);
    expect(rename(app, added.id, "  Drain   mode ", added.drawing)).toBeUndefined();
    expect(names(app)).toEqual(["Default State", "Drain mode"]);
    app.undo();
    expect(app.drawing).toBe(before);
    app.redo();
    expect(names(app)).toEqual(["Default State", "Drain mode"]);
    // A later new name is a step of its own.
    rename(app, added.id, "Drain", added.drawing);
    app.undo();
    expect(names(app)).toEqual(["Default State", "Drain mode"]);
  });

  it("refuses a name that is empty or in use, and changes nothing", () => {
    const app = plant();
    const added = addNewState(app);
    const before = app.drawing;
    expect(rename(app, added.id, "   ")).toBe("empty");
    expect(rename(app, added.id, "Default State")).toBe("taken");
    expect(rename(app, added.id, "State 2")).toBeUndefined();   // its own name
    expect(app.drawing).toBe(before);
    expect(rename(app, "s1", "Normal operation")).toBeUndefined();
    expect(names(app)).toEqual(["Normal operation", "State 2"]);
    expect(cleanName(" a\tb\n c ")).toBe("a b c");
  });

  it("never gives the ID of a deleted state to a new state, also after undo and a reload", () => {
    const app = plant();
    addNewState(app);
    const third = addNewState(app);
    remove(app, third.id);
    expect(addNewState(app).id).toBe("s4");
    app.undo();
    app.undo();
    app.undo();
    expect(app.states.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(app.file().lastId.state).toBe(4);
    expect(addNewState(reload(app)).id).toBe("s5");
  });

  it("does not put a deleted state into another drawing that opened after the deletion", () => {
    const app = plant();
    addNewState(app);
    const removed = remove(app)!;
    const other = plant();
    app.load(other.file());
    const before = app.drawing;
    removed.undo();
    expect(app.drawing).toBe(before);
    expect(addNewState(app).id).toBe("s2");
    expect(names(app)).toEqual(["Default State", "State 2"]);
  });

  it("duplicates a state after it with its entries, and shows the copy", () => {
    const app = plant();
    const drain = addNewState(app);
    rename(app, drain.id, "Drain mode", drain.drawing);
    addNewState(app);
    switchPositions(app, [part(app, "p2")]);
    app.showState(drain.id);
    switchPositions(app, [part(app, "p1")]);
    const copy = duplicate(app, drain.id)!;
    expect(names(app)).toEqual(["Default State", "Drain mode", "Drain mode (2)", "State 3"]);
    expect(sets(app)).toEqual([{ p1: "running", p2: "open", p3: "open" }, { p1: "stopped" }, { p1: "stopped" }, { p2: "closed" }]);
    expect(app.stateId).toBe(copy.id);
  });

  it("moves a state, and keeps the Default State first", () => {
    const app = plant();
    const a = addNewState(app), b = addNewState(app);
    expect(tabCommands(app, "s1")).toEqual({ remove: false, left: false, right: false });
    expect(tabCommands(app, a.id)).toEqual({ remove: true, left: false, right: true });
    expect(tabCommands(app, b.id)).toEqual({ remove: true, left: true, right: false });
    move(app, b.id, -1);
    expect(app.states.map((s) => s.id)).toEqual(["s1", b.id, a.id]);
    const before = app.drawing;
    move(app, b.id, -1);
    move(app, "s1", 1);
    expect(app.drawing).toBe(before);
    expect(app.stateId).toBe(b.id);   // the state on the screen stays
  });

  it("deletes a state, shows the Default State, and puts the state back with undo", () => {
    const app = plant();
    const drain = addNewState(app);
    switchPositions(app, [part(app, "p1")]);
    const removed = remove(app, drain.id)!;
    expect([removed.name, app.stateId, names(app)]).toEqual(["State 2", "s1", ["Default State"]]);
    removed.undo();
    expect([app.stateId, sets(app)]).toEqual([drain.id, [{ p1: "running", p2: "open", p3: "open" }, { p1: "stopped" }]]);
    expect(remove(app, "s1")).toBeUndefined();
  });

  it("puts a deleted state back after other changes, without the parts that are gone", () => {
    const app = plant();
    const drain = addNewState(app);
    setPositions(app, [part(app, "p1"), part(app, "p2")], (p, now) => nextPosition(p.type, now));
    const later = addNewState(app);
    const removed = remove(app, drain.id)!;
    app.commit(deleteItems(app.doc, only(["p1"])), []);
    removed.undo();
    expect(app.states.map((s) => s.id)).toEqual(["s1", drain.id, later.id]);
    expect(sets(app)).toEqual([{ p2: "open", p3: "open" }, { p2: "closed" }, {}]);
    expect(app.stateId).toBe(drain.id);
    removed.undo();   // twice does nothing more
    expect(app.states).toHaveLength(3);
  });

  it("shows the Default State when undo removes the state on the screen", () => {
    const app = plant();
    const added = addNewState(app);
    expect(app.stateId).toBe(added.id);
    app.undo();
    expect(app.stateId).toBe("s1");
    app.redo();
    expect(app.stateId).toBe("s1");   // the state on the screen is not an undo step
  });

  it("does not count the state on the screen as a change of the drawing", () => {
    const app = plant();
    addNewState(app);
    let changes = 0, shown = 0;
    app.changed = () => changes++;
    app.stateShown = () => shown++;
    const before = app.drawing;
    expect(showNumber(app, 1)).toBe(true);
    expect(showNumber(app, 2)).toBe(true);
    expect(showNumber(app, 2)).toBe(true);
    expect(showNumber(app, 3)).toBe(false);
    expect([changes, shown, app.drawing === before, app.stateId]).toEqual([0, 2, true, "s2"]);
    expect(write(app.file())).not.toContain("stateId");
    // A choice that the page restores is not a new choice.
    app.showState("s1", false);
    expect(shown).toBe(2);
    // A drawing that opens shows its Default State.
    app.showState("s2");
    app.load(app.file());
    expect(app.stateId).toBe("s1");
  });
});

describe("step 3: positions on the page", () => {
  it("changes a position in the state on the screen only, as one undo step", () => {
    const app = plant();
    addNewState(app);
    const before = app.drawing;
    expect(switchPositions(app, [part(app, "p1"), part(app, "p2")])).toBeNull();
    expect(sets(app)).toEqual([{ p1: "running", p2: "open", p3: "open" }, { p1: "stopped", p2: "closed" }]);
    expect(shownPosition(app.states, "s2", part(app, "p1"))).toEqual({ position: "stopped", role: "stop", set: true });
    expect(shownPosition(app.states, "s2", part(app, "p3"))).toEqual({ position: "open", role: "go", set: false });
    expect(shownPosition(app.states, "s1", part(app, "p1"))).toEqual({ position: "running", role: "go", set: false });
    expect(shownPosition(app.states, "s1", part(app, "p4"))).toBeUndefined();
    app.undo();
    expect(app.drawing).toBe(before);
  });

  it("locks a position in a state when the user sets the value that it has already", () => {
    const app = plant();
    addNewState(app);
    setPositions(app, [part(app, "p2")], () => "open");
    expect(sets(app)).toEqual([{ p1: "running", p2: "open", p3: "open" }, { p2: "open" }]);
    app.showState("s1");
    expect(switchPositions(app, [part(app, "p2")])).toBeNull();   // no state follows the valve
    expect(shownPosition(app.states, "s2", part(app, "p2"))?.position).toBe("open");
    app.showState("s2");
    followAgain(app, [part(app, "p2")]);
    expect(shownPosition(app.states, "s2", part(app, "p2"))).toEqual({ position: "closed", role: "stop", set: false });
  });

  it("tells which states a change of the Default State also changes, and undoes it", () => {
    const app = plant();
    const drain = addNewState(app);
    rename(app, drain.id, "Drain mode", drain.drawing);
    const fill = addNewState(app);
    rename(app, fill.id, "Fill", fill.drawing);
    setPositions(app, [part(app, "p2")], () => "open");   // Fill keeps valve p2 open
    app.showState("s1");
    const before = app.drawing;
    const also = switchPositions(app, [part(app, "p2")])!;
    expect(also.names).toEqual(["Drain mode"]);
    expect(shownPosition(app.states, drain.id, part(app, "p2"))?.position).toBe("closed");
    also.undo();
    expect(app.drawing).toBe(before);
  });

  it("keeps the old position in the states that followed, as one undo step with the change", () => {
    const app = plant();
    const drain = addNewState(app), fill = addNewState(app);
    app.showState("s1");
    const before = app.drawing;
    const also = setPositions(app, [part(app, "p1"), part(app, "p2")], (p, now) => nextPosition(p.type, now))!;
    expect(also.names).toEqual(["State 2", "State 3"]);
    also.keepOld();
    expect(sets(app)).toEqual([
      { p1: "stopped", p2: "closed", p3: "open" },
      { p1: "running", p2: "open" },
      { p1: "running", p2: "open" },
    ]);
    expect([drain.id, fill.id].map((id) => shownPosition(app.states, id, part(app, "p1")))).toEqual([
      { position: "running", role: "go", set: true }, { position: "running", role: "go", set: true }]);
    app.undo();
    expect(app.drawing).toBe(before);
    app.redo();
    expect(sets(app)[1]).toEqual({ p1: "running", p2: "open" });
  });

  it("does nothing with an old message after another change", () => {
    const app = plant();
    addNewState(app);
    app.showState("s1");
    const also = switchPositions(app, [part(app, "p1")])!;
    expect(also.current()).toBe(true);
    switchPositions(app, [part(app, "p2")]);
    expect(also.current()).toBe(false);
    const before = app.drawing;
    also.keepOld();
    also.undo();
    expect(app.drawing).toBe(before);
  });

  it("sets and clears the normal position, which does not depend on the state", () => {
    const app = plant();
    addNewState(app);
    setNormalPosition(app, [part(app, "p2"), part(app, "p1")], "closed");
    expect(app.doc.parts.map((p) => p.normal)).toEqual([undefined, "closed", undefined, undefined]);
    expect(sets(app)).toEqual([{ p1: "running", p2: "open", p3: "open" }, {}]);   // an NC valve can be open
    expect(reload(app).doc.parts[1]!.normal).toBe("closed");
    app.undo();
    expect(app.doc.parts[1]!.normal).toBeUndefined();
    app.redo();
    setNormalPosition(app, [part(app, "p2")], null);
    expect("normal" in app.doc.parts[1]!).toBe(false);
  });
});

describe("step 3: the position card", () => {
  it("shows nothing without a selected part that has positions", () => {
    const app = plant();
    expect(card(app)).toBeNull();
    app.select(["p4"]);
    expect(card(app)).toBeNull();
  });

  it("shows one valve in the Default State: its name, its position and its normal position", () => {
    const app = plant();
    app.select(["p2"]);
    expect(card(app)).toMatchObject({
      title: "Ball valve 2",
      stateName: "Default State",
      positions: [{ id: "open", label: "Open", role: "go", current: true }, { id: "closed", label: "Closed", role: "stop", current: false }],
      follow: "default",
      followText: "",
      normal: [{ id: null, label: "Not set", current: true }, { id: "open", label: "Open (NO)", current: false }, { id: "closed", label: "Closed (NC)", current: false }],
    });
    setNormalPosition(app, selectedParts(app), "open");
    expect(card(app)!.normal!.map((c) => c.current)).toEqual([false, true, false]);
  });

  it("says whether the state on the screen sets the position or follows the Default State", () => {
    const app = plant();
    addNewState(app);
    app.select(["p1"]);
    expect(card(app)).toMatchObject({ title: "Pump 1", follow: "follows", followText: "Follows Default State", normal: null });
    switchPositions(app);
    expect(card(app)).toMatchObject({ follow: "set", followText: "Set in this state" });
    expect(card(app)!.positions.map((c) => c.current)).toEqual([false, true]);
    followAgain(app);
    expect(card(app)!.follow).toBe("follows");
    rename(app, "s1", "Normal operation");
    expect(card(app)!.followText).toBe("Follows Normal operation");
  });

  it("works for several parts of one type, and marks no button for mixed values", () => {
    const app = plant();
    addNewState(app);
    app.select(["p2", "p3", "p4"]);   // the gauge has no position and does not count
    expect(card(app)).toMatchObject({ title: "2 ball valves", follow: "follows" });
    switchPositions(app, [part(app, "p2")]);
    const mixed = card(app)!;
    expect(mixed.positions.map((c) => c.current)).toEqual([false, false]);
    expect([mixed.follow, mixed.followText]).toEqual(["mixed", "Some are set in this state"]);
    setPositions(app, mixed.parts, () => "closed");
    expect(card(app)!.positions.map((c) => c.current)).toEqual([false, true]);
    expect(card(app)!.follow).toBe("set");
    setNormalPosition(app, [part(app, "p3")], "closed");
    expect(card(app)!.normal!.map((c) => c.current)).toEqual([false, false, false]);
  });

  it("shows nothing for parts of several types, and the key still switches each part", () => {
    const app = plant();
    app.select(["p1", "p2"]);
    expect(card(app)).toBeNull();
    switchPositions(app);
    expect(sets(app)).toEqual([{ p1: "stopped", p2: "closed", p3: "open" }]);
  });

  it("goes next to the part: never on it, and inside the drawing area", () => {
    const size = { w: 200, h: 120 }, stage = { w: 640, h: 480 };
    // Room on the right.
    expect(placeCard(size, stage, [{ x: 300, y: 200, w: 40, h: 20 }])).toEqual([352, 150]);
    // At the right edge it goes to the left.
    expect(placeCard(size, stage, [{ x: 560, y: 200, w: 40, h: 20 }])).toEqual([348, 150]);
    // In the top right corner it stays inside the stage.
    expect(placeCard(size, stage, [{ x: 590, y: 4, w: 40, h: 20 }])).toEqual([378, 8]);
    // A panel on the right: the card goes to the next free side.
    expect(placeCard(size, stage, [{ x: 300, y: 200, w: 40, h: 20 }], [{ x: 340, y: 0, w: 300, h: 480 }])).toEqual([88, 150]);
    // It never covers another part that it is about.
    const two = [{ x: 100, y: 200, w: 40, h: 20 }, { x: 160, y: 200, w: 40, h: 20 }];
    const at = placeCard(size, stage, two)!;
    for (const p of two) expect(at[0] >= p.x + p.w || at[0] + size.w <= p.x || at[1] >= p.y + p.h || at[1] + size.h <= p.y).toBe(true);
    // A part that fills the stage leaves no place.
    expect(placeCard(size, stage, [{ x: 0, y: 0, w: 640, h: 480 }])).toBeNull();
    // A part outside the stage: the card does not show far from it.
    expect(placeCard(size, stage, [{ x: 2000, y: 200, w: 40, h: 20 }])).toBeNull();
  });
});

describe("step 3: compare two states on the page", () => {
  function twoStates(): App {
    const app = plant();
    const drain = addNewState(app);
    rename(app, drain.id, "Drain mode", drain.drawing);
    setPositions(app, [part(app, "p1"), part(app, "p3")], (p, now) => nextPosition(p.type, now));
    return app;
  }

  it("does not start with one state", () => {
    const app = plant();
    expect(startCompare(app)).toBe(false);
    expect(comparison(app)).toBeNull();
  });

  it("compares the Default State with the state on the screen, and lists each change", () => {
    const app = twoStates();
    expect(startCompare(app)).toBe(true);
    const c = comparison(app)!;
    expect([c.from.name, c.to.name]).toEqual(["Default State", "Drain mode"]);
    expect(c.differences.map((d) => d.text)).toEqual(["Pump 1: running → stopped", "Ball valve 3: open → closed"]);
    expect(c.differences.map((d) => d.label)).toEqual(["running → stopped", "open → closed"]);
    expect(tabs(app).map((t) => t.compared)).toEqual(["from", "to"]);
  });

  it("takes the first other state when the Default State is on the screen", () => {
    const app = twoStates();
    app.showState("s1");
    startCompare(app);
    expect([app.compare?.from, app.stateId]).toEqual(["s1", "s2"]);
  });

  it("swaps the two states, and the page shows the second one", () => {
    const app = twoStates();
    startCompare(app);
    swapCompare(app);
    expect([app.compare?.from, app.stateId]).toEqual(["s2", "s1"]);
    expect(comparison(app)!.differences.map((d) => d.text)).toEqual(["Pump 1: stopped → running", "Ball valve 3: closed → open"]);
  });

  it("says nothing differs for two states that are the same", () => {
    const app = twoStates();
    addNewState(app);
    startCompare(app);
    expect(comparison(app)!.differences).toEqual([]);
    compareFrom(app, app.stateId);
    expect(comparison(app)!.differences).toEqual([]);
    compareFrom(app, "s2");
    expect(comparison(app)!.differences).toHaveLength(2);
    compareFrom(app, "s9");   // no such state: no change
    expect(app.compare?.from).toBe("s2");
  });

  it("follows edits, undo, and a state that goes away", () => {
    const app = twoStates();
    startCompare(app);
    switchPositions(app, [part(app, "p2")]);
    expect(comparison(app)!.differences.map((d) => d.part.id)).toEqual(["p1", "p2", "p3"]);
    app.undo();
    expect(comparison(app)!.differences.map((d) => d.part.id)).toEqual(["p1", "p3"]);
    app.commit(deleteItems(app.doc, only(["p3"])), []);
    expect(comparison(app)!.differences.map((d) => d.part.id)).toEqual(["p1"]);
    // The first state of the comparison is deleted: the Default State takes its place.
    const fill = addNewState(app);
    compareFrom(app, "s2");
    app.showState(fill.id);
    remove(app, "s2");
    expect([app.compare?.from, app.stateId]).toEqual(["s1", fill.id]);
    expect(endCompare(app)).toBe(true);
    expect(endCompare(app)).toBe(false);
    expect(tabs(app).every((t) => t.compared === null)).toBe(true);
  });
});
