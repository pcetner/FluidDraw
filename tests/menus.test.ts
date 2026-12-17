// The menus as data: the right-click menu, the menu of a state and the main
// menu, and the properties panel of the selection. No markup.

import { beforeAll, describe, expect, it } from "vitest";
import type { Document, End, PartTypeId } from "../src/core/model";
import { addLine, moveSegment } from "../src/core/edit";
import { newNote } from "../src/core/notes";
import type { Problem } from "../src/core/problems";
import { partTypes } from "../src/core/parts";
import { App } from "../src/editor/app";
import { errorsFirst } from "../src/editor/check-ui";
import { newPart } from "../src/editor/drag-parts";
import { rowHistory, rowNote } from "../src/editor/drawings";
import { findTypes } from "../src/editor/library";
import type { Entry, Item } from "../src/editor/menu-model";
import { contextMenu, items, mainMenu, selectFor, stateMenu, targetOf } from "../src/editor/menu-model";
import { addPartAt, autoRoute, connectedParts, lineEnds, middleOf, panel } from "../src/editor/selection-actions";
import type { AlsoChanged, Removed } from "../src/editor/state-actions";
import { addNewState, positionsInStates, rename, setPositions, switchPositionIn } from "../src/editor/state-actions";

beforeAll(() => {
  // The page draws on animation frames. A test has none.
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 1;
});

function place(app: App, type: PartTypeId, x: number, y = 0): string {
  const fresh = newPart(app, type);
  app.commit(fresh.plan([x, y], false).commit(), [fresh.id]);
  return fresh.id;
}

function join(app: App, from: End, to: End): string {
  const id = app.ids("line");
  const result = addLine(app.doc, id, from, to);
  if (!result.ok) throw new Error(result.reason);
  app.commit(result.doc);
  return id;
}

/** A pump p1, two valves p2 and p3 and a gauge p4. The pump feeds valve p2. Nothing is selected. */
function plant(): App {
  const app = new App();
  place(app, "pump", 0);
  place(app, "ball-valve", 200);
  place(app, "ball-valve", 400);
  place(app, "pressure-gauge", 600, -100);
  join(app, { part: "p1", port: "out" }, { part: "p2", port: "a" });
  app.select([]);
  return app;
}

const noHost = { fit() {}, tell() {} };
const labels = (entries: readonly Entry[]): string[] => entries.map((entry) =>
  entry.kind === "item" ? entry.label : entry.kind === "choices" ? `[${entry.choices.map((c) => c.label).join("|")}]` : entry.kind === "separator" ? "-" : entry.kind);
const find = (entries: readonly Entry[], id: string): Item => {
  const item = items(entries).find((entry) => entry.id === id);
  if (!item) throw new Error(`The menu has no line "${id}".`);
  return item;
};

describe("the right-click menu", () => {
  it("opens the same tab from a sub-schematic, a member or its outline", () => {
    const app = plant();
    app.commit({ ...app.doc, notes: [{...newNote("rectangle",[120,-60],"frame"),width:360,height:120,text:"Valves"}],
      sections: [{id:"valves",name:"Valves",members:["p2","p3"],outline:"frame",collapsed:false}] });
    const opened: string[] = [];
    app.editSection = id => opened.push(id);
    function menu(id: string) {
      app.select([id]);
      return contextMenu(app, {kind:id === "frame" ? "note" : "part", id}, [0,0], noHost);
    }
    for (const id of ["p2","frame","valves"]) {
      const actions = menu(id), names = labels(actions);
      const at = names.indexOf("Edit in new tab");
      expect(at).toBeGreaterThanOrEqual(0);
      if (id === "valves") expect(at).toBe(0);
      expect(names[at+1]).toBe("Collapse sub-schematic");
      find(actions,"edit-section").run!();
    }
    expect(opened).toEqual(["valves","valves","valves"]);
    find(menu("valves"),"toggle-section").run!();
    expect(labels(menu("valves")).slice(0,2)).toEqual(["Edit in new tab","Open sub-schematic"]);
    app.setFocus("valves");
    expect(labels(menu("p2"))).not.toContain("Edit in new tab");
  });

  it("has the position first for a part with positions", () => {
    const app = plant();
    const target = targetOf({ kind: "part", id: "p2" });
    selectFor(app, target);
    expect([...app.selection]).toEqual(["p2"]);
    expect(labels(contextMenu(app, target, [0, 0], noHost))).toEqual(["[Open|Closed]", "-", "Turn right", "Turn left", "Flip left to right", "Flip top to bottom", "Name position", "Make sub-schematic", "-", "Delete"]);
  });

  it("has no position for a part without positions", () => {
    const app = plant();
    const target = targetOf({ kind: "part", id: "p4" });
    selectFor(app, target);
    expect(labels(contextMenu(app, target, [0, 0], noHost))).toEqual(["Turn right", "Turn left", "Flip left to right", "Flip top to bottom", "Name position", "Make sub-schematic", "-", "Delete"]);
  });

  it("sets the position of the part in the state on the screen, and tells about the states that follow", () => {
    const app = plant();
    const second = addNewState(app);
    app.showState(app.states[0]!.id);
    const told: (AlsoChanged | null)[] = [];
    const target = targetOf({ kind: "part", id: "p2" });
    selectFor(app, target);
    const menu = contextMenu(app, target, [0, 0], { fit() {}, tell: (change) => told.push(change) });
    const choices = menu[0]!;
    if (choices.kind !== "choices") throw new Error("The position is not first.");
    expect(choices.label).toBe("Position in Default State");
    expect(choices.choices.map((c) => c.current)).toEqual([true, false]);
    choices.choices[1]!.run();
    expect(positionsInStates(app, app.doc.parts[1]!).map((row) => row.position.id)).toEqual(["closed", "closed"]);
    expect(told[0]?.names).toEqual([second.name]);
  });

  it("turns and deletes the selection", () => {
    const app = plant();
    const target = targetOf({ kind: "part", id: "p3" });
    selectFor(app, target);
    find(contextMenu(app, target, [0, 0], noHost), "turn-right").run!();
    expect(app.doc.parts[2]!.angle).toBe(90);
    find(contextMenu(app, target, [0, 0], noHost), "turn-left").run!();
    expect(app.doc.parts[2]!.angle).toBe(0);
    find(contextMenu(app, target, [0, 0], noHost), "delete").run!();
    expect(app.doc.parts.map((part) => part.id)).toEqual(["p1", "p2", "p4"]);
  });

  it("keeps a selection of several items when the click is on one of them, and selects only the item if not", () => {
    const app = plant();
    app.select(["p2", "p3"]);
    selectFor(app, { kind: "part", id: "p3" });
    expect([...app.selection]).toEqual(["p2", "p3"]);
    expect(labels(contextMenu(app, { kind: "part", id: "p3" }, [0, 0], noHost))[0]).toBe("[Open|Closed]");
    selectFor(app, { kind: "part", id: "p1" });
    expect([...app.selection]).toEqual(["p1"]);
    selectFor(app, { kind: "empty" });
    expect(app.selection.size).toBe(0);
  });

  it("treats a port as its part and a loose end as its line", () => {
    expect(targetOf({ kind: "port", part: "p1", port: "out", at: [0, 0] })).toEqual({ kind: "part", id: "p1" });
    expect(targetOf({ kind: "loose", line: "l1", which: "to", at: [0, 0] })).toEqual({ kind: "line", id: "l1" });
    expect(targetOf({ kind: "empty" })).toEqual({ kind: "empty" });
  });

  it("offers the automatic route for a line only if the line has corners of the user", () => {
    const app = plant();
    const target = { kind: "line", id: "l1" } as const;
    selectFor(app, target);
    expect(labels(contextMenu(app, target, [100, 0], noHost))).toEqual(["Copy line data", "Automatic route", "Merge with the pipe beside it", "Add a part here", "-", "Delete"]);
    expect(find(contextMenu(app, target, [100, 0], noHost), "auto-route").disabled).toBe(true);
    const own = join(app, { part: "p2", port: "b" }, { part: "p3", port: "a" });
    // The user drags the middle of the line down.
    app.commit(moveSegment(app.doc, own, 0, 40));
    expect(app.doc.lines.find((line) => line.id === own)!.bends.length).toBeGreaterThan(0);
    app.select([own]);
    const route = find(contextMenu(app, { kind: "line", id: own }, [300, 60], noHost), "auto-route");
    expect(route.disabled).toBe(false);
    route.run!();
    expect(app.doc.lines.find((line) => line.id === own)!.bends).toEqual([]);
    app.undo();
    expect(app.doc.lines.find((line) => line.id === own)!.bends.length).toBeGreaterThan(0);
  });

  it("puts a new part into the line at the place of the click", () => {
    const app = plant();
    const target = { kind: "line", id: "l1" } as const;
    selectFor(app, target);
    const add = find(contextMenu(app, target, [100, 0], noHost), "add-part");
    expect(add.items!.filter((entry) => entry.kind === "heading").map((entry) => (entry.kind === "heading" ? entry.text : ""))).toEqual(findTypes("").map((g) => g.group.name));
    find([add], "add-filter").run!();
    const filter = app.doc.parts.find((part) => part.type === "filter")!;
    expect(filter.at).toEqual([100, 0]);
    expect([...app.selection]).toEqual([filter.id]);
    // The pump now reaches the valve through the filter.
    expect(connectedParts(app.doc, app.names, "p1").map((link) => link.part.id)).toEqual([filter.id]);
    expect(connectedParts(app.doc, app.names, filter.id).map((link) => link.part.id).sort()).toEqual(["p1", "p2"]);
    app.undo();
    expect(app.doc.parts.length).toBe(4);
  });

  it("adds a part, selects all and fits from the empty drawing", () => {
    const app = plant();
    let fits = 0;
    const menu = contextMenu(app, { kind: "empty" }, [800, 300], { fit: () => { fits++; }, tell() {} });
    expect(labels(menu)).toEqual(["Add a part here", "-", "Select all", "Fit the drawing"]);
    find(menu, "fit").run!();
    expect(fits).toBe(1);
    find(menu, "select-all").run!();
    expect(app.selection.size).toBe(5);
    find(menu, "add-tank").run!();
    expect(app.doc.parts.at(-1)).toMatchObject({ type: "tank", at: [800, 300] });
    const blank = new App();
    expect(find(contextMenu(blank, { kind: "empty" }, [0, 0], noHost), "select-all").disabled).toBe(true);
  });

  it("only deletes a junction", () => {
    const app = plant();
    expect(labels(contextMenu(app, { kind: "junction", id: "j1" }, [0, 0], noHost))).toEqual(["Delete"]);
  });
});

describe("the menu of a state", () => {
  const host = (log: string[], removed: Removed[] = []) => ({
    rename: (id: string) => log.push(`rename ${id}`), deleted: (r: Removed) => { removed.push(r); }, say: (text: string) => log.push(text),
  });

  it("cannot move or delete the Default State, and says why", () => {
    const app = plant();
    const menu = stateMenu(app, app.states[0]!.id, host([]));
    expect(labels(menu)).toEqual(["Rename", "Duplicate", "-", "note"]);
    const note = menu[3]!;
    expect(note.kind === "note" && note.text).toContain("Default State");
  });

  it("renames, duplicates, moves and deletes another state", () => {
    const app = plant();
    const a = addNewState(app), b = addNewState(app);
    const log: string[] = [], removed: Removed[] = [];
    const menu = stateMenu(app, a.id, host(log, removed));
    expect(labels(menu)).toEqual(["Rename", "Duplicate", "Move left", "Move right", "-", "Delete"]);
    // The second state cannot go in front of the Default State.
    expect(find(menu, "move-left").disabled).toBe(true);
    expect(find(menu, "move-right").disabled).toBe(false);
    expect(find(stateMenu(app, b.id, host([])), "move-right").disabled).toBe(true);
    find(menu, "rename").run!();
    expect(log).toEqual([`rename ${a.id}`]);
    find(menu, "move-right").run!();
    expect(app.states.map((state) => state.id)).toEqual([app.states[0]!.id, b.id, a.id]);
    find(menu, "duplicate").run!();
    expect(app.states.length).toBe(4);
    expect(log[1]).toContain("a copy of the state");
    find(stateMenu(app, a.id, host(log, removed)), "delete").run!();
    expect(app.states.some((state) => state.id === a.id)).toBe(false);
    removed[0]!.undo();
    expect(app.states.some((state) => state.id === a.id)).toBe(true);
  });
});

describe("the main menu", () => {
  it("lists the commands that work, and names the other theme", () => {
    const calls: string[] = [];
    const host = (dark: boolean) => ({
      newDrawing: () => calls.push("new"), openFile: () => calls.push("open"), checkDrawing: () => calls.push("check"),
      settings: () => calls.push("settings"),
      shortcuts: () => calls.push("shortcuts"), theme: () => calls.push("theme"), dark,
      names: () => calls.push("names"), namesShown: dark, about: () => calls.push("about"),
    });
    const menu = mainMenu(host(true));
    expect(labels(menu)).toEqual(["New drawing", "Open file", "Check drawing", "-", "Drawing settings", "Shortcuts", "Hide the part names", "Light theme", "-", "About and license"]);
    expect(labels(mainMenu(host(false))).at(-4)).toBe("Show the part names");
    expect(labels(mainMenu(host(false))).at(-3)).toBe("Dark theme");
    for (const item of items(menu)) item.run!();
    expect(calls).toEqual(["new", "open", "check", "settings", "shortcuts", "names", "theme", "about"]);
    expect(find(menu, "shortcuts").keys).toBe("?");
  });

  it("lists errors before warnings and keeps the drawing order within each group", () => {
    const warning: Problem = { kind: "loose-end", severity: "warning", items: [], message: "Loose end" };
    const error: Problem = { kind: "duplicate-name", severity: "error", items: [], message: "Duplicate name" };
    const issues = [warning, error, {...warning, message: "Another loose end"}, {...error, message: "Another duplicate"}];
    expect(errorsFirst(issues).map(p => p.message)).toEqual(["Duplicate name", "Another duplicate", "Loose end", "Another loose end"]);
  });
});

describe("the position of a part in every state", () => {
  it("lists every state, and says which state sets the position", () => {
    const app = plant();
    const drain = addNewState(app);
    rename(app, drain.id, "Drain mode");
    const valve = app.doc.parts[1]!;
    expect(positionsInStates(app, valve)).toMatchObject([
      { name: "Default State", shown: false, position: { id: "open", label: "Open", role: "go" }, set: true, next: { id: "closed" } },
      { name: "Drain mode", shown: true, position: { id: "open" }, set: false },
    ]);
    setPositions(app, [valve], () => "closed");
    expect(positionsInStates(app, valve)[1]).toMatchObject({ position: { id: "closed", role: "stop" }, set: true, next: { id: "open", label: "Open" } });
    // A gauge has no positions.
    expect(positionsInStates(app, app.doc.parts[3]!)).toEqual([]);
  });

  it("changes the position in another state, keeps the state on the screen, and says which state changed", () => {
    const app = plant();
    const drain = addNewState(app);
    rename(app, drain.id, "Drain mode");
    app.showState(app.states[0]!.id);
    const valve = app.doc.parts[1]!;
    const changed = switchPositionIn(app, drain.id, valve)!;
    expect(changed.text).toBe("V-001 is now closed in Drain mode.");
    expect(changed.also).toBeNull();
    expect(app.stateId).toBe(app.states[0]!.id);
    expect(positionsInStates(app, valve).map((row) => [row.position.id, row.set])).toEqual([["open", true], ["closed", true]]);
    app.undo();
    expect(positionsInStates(app, valve).map((row) => row.position.id)).toEqual(["open", "open"]);
  });

  it("tells about the states that follow when the other state is the Default State", () => {
    const app = plant();
    const drain = addNewState(app);
    const valve = app.doc.parts[1]!;
    expect(app.stateId).toBe(drain.id);
    const changed = switchPositionIn(app, app.states[0]!.id, valve)!;
    expect(changed.text).toBe("V-001 is now closed in Default State.");
    expect(changed.also?.names).toEqual([drain.name]);
    changed.also!.keepOld();
    expect(positionsInStates(app, valve).map((row) => row.position.id)).toEqual(["closed", "open"]);
  });

  it("does nothing for a part without positions or a state that is gone", () => {
    const app = plant();
    expect(switchPositionIn(app, app.states[0]!.id, app.doc.parts[3]!)).toBeNull();
    expect(switchPositionIn(app, "s99", app.doc.parts[1]!)).toBeNull();
    expect(app.canUndo && app.doc.parts.length === 4).toBe(true);
  });
});

describe("the properties panel", () => {
  it("shows nothing when nothing is selected", () => {
    expect(panel(plant())).toBeNull();
  });

  it("shows one part: its name and its type, the position in the other states, and the connected parts", () => {
    const app = plant();
    addNewState(app);
    app.select(["p2"]);
    const model = panel(app)!;
    if (model.kind !== "part") throw new Error(model.kind);
    expect(model.title).toBe("V-001");
    expect(model.sub).toBe("Ball valve");
    expect(model.ports).toBe("1 of 2 ports connected");
    expect(model.name).toEqual({ name: "V-001", typed: false, suggestion: "V-001" });
    expect(model.card!.stateName).toBe("State 2");
    expect(model.others.map((row) => row.name)).toEqual(["Default State"]);
    expect(model.links.map((link) => [link.label, link.port])).toEqual([["P-001", "a"]]);
    app.select(["p4"]);
    const gauge = panel(app)!;
    expect(gauge.kind === "part" && gauge.card).toBeNull();
    expect(gauge.kind === "part" && gauge.others).toEqual([]);
    expect(gauge.kind === "part" && [gauge.title, gauge.sub, gauge.ports]).toEqual(["PG-001", "Pressure gauge", "Its port is not connected"]);
  });

  it("finds the parts on the other side of a junction, one time each", () => {
    const app = plant();
    const doc: Document = {
      ...app.doc,
      junctions: [{ id: "j1", at: [300, 0] }],
      lines: [
        ...app.doc.lines,
        { id: "l2", from: { part: "p2", port: "b" }, to: { junction: "j1" }, bends: [] },
        { id: "l3", from: { junction: "j1" }, to: { part: "p3", port: "a" }, bends: [] },
        { id: "l4", from: { junction: "j1" }, to: { part: "p4", port: "process" }, bends: [] },
        { id: "l5", from: { junction: "j1" }, to: { point: [300, 200] }, bends: [] },
      ],
    };
    app.commit(doc);
    expect(connectedParts(app.doc, app.names, "p2").map((link) => [link.part.id, link.port])).toEqual([["p1", "a"], ["p3", "b"], ["p4", "b"]]);
    expect(connectedParts(app.doc, app.names, "p4").map((link) => link.part.id).sort()).toEqual(["p2", "p3"]);
    expect(connectedParts(app.doc, app.names, "p9")).toEqual([]);
    expect(lineEnds(app.doc, app.names, app.doc.lines[4]!)).toMatchObject([
      { text: "Junction", detail: "4 lines meet", part: null, loose: false },
      { text: "Loose end", part: null, loose: true },
    ]);
    app.select(["j1"]);
    expect(panel(app)).toMatchObject({ kind: "junction", title: "Junction", sub: "4 lines meet here" });
    app.commit({ ...app.doc, lines: app.doc.lines.filter((l) => l.id === "l1" || l.id === "l2") });
    expect(lineEnds(app.doc, app.names, app.doc.lines[1]!)[1]).toMatchObject({ text: "Junction", detail: "1 line ends here" });
  });

  it("shows one line: its two ends, and whether the route is automatic", () => {
    const app = plant();
    app.select(["l1"]);
    expect(panel(app)).toMatchObject({
      kind: "line", title: "Line", sub: "P-001 to V-001", automatic: true,
      ends: [{ which: "from", text: "P-001", detail: "Port out", part: "p1" }, { which: "to", text: "V-001", detail: "Port a", part: "p2" }],
    });
    expect(autoRoute(app, ["l1"])).toBe(0);
  });

  it("shows what several selected items share", () => {
    const app = plant();
    app.select(["p2", "p3", "l1"]);
    const model = panel(app)!;
    if (model.kind !== "several") throw new Error(model.kind);
    expect(model.title).toBe("3 selected");
    expect(model.sub).toBe("2 parts, 1 line");
    expect(model.card!.title).toBe("2 ball valves");
    expect(model.turn).toBe(true);
    expect(model.ownRoute).toBe(false);
    // A pump and a valve share no position.
    app.select(["p1", "p2"]);
    expect(panel(app)).toMatchObject({ kind: "several", title: "2 selected", sub: "2 parts", card: null });
    app.select(["l1", "p4"]);
    expect(panel(app)).toMatchObject({ kind: "several", sub: "1 part, 1 line", card: null, turn: true });
  });

  it("knows the middle of a part, of a line and of nothing", () => {
    const app = plant();
    expect(middleOf(app.doc, "p3")).toEqual([400, 0]);
    const middle = middleOf(app.doc, "l1")!;
    expect(middle[1]).toBe(0);
    expect(middle[0]).toBeGreaterThan(0);
    expect(middle[0]).toBeLessThan(200);
    expect(middleOf(app.doc, "p99")).toBeNull();
  });

  it("puts a part into a line at the middle of the line, where the menu key opens the menu", () => {
    const app = plant();
    // A line with one bend, so that its middle point is a corner.
    join(app, { part: "p3", port: "b" }, { part: "p4", port: "process" });
    const before = app.doc.lines.length;
    const id = addPartAt(app, "filter", middleOf(app.doc, "l2")!);
    expect(app.doc.lines.length).toBe(before + 1);
    expect(connectedParts(app.doc, app.names, id).map((link) => link.part.id).sort()).toEqual(["p3", "p4"]);
  });

  it("adds a part at a point as one undo step", () => {
    const app = plant();
    const id = addPartAt(app, "tank", [800, 200]);
    expect(app.doc.parts.at(-1)).toMatchObject({ id, type: "tank", at: [800, 200] });
    expect([...app.selection]).toEqual([id]);
    app.undo();
    expect(app.doc.parts.length).toBe(4);
  });
});

describe("the parts library and the list of drawings", () => {
  it("finds part types by a part of the name, in their groups", () => {
    expect(findTypes("").flatMap((entry) => entry.types)).toEqual(partTypes);
    expect(findTypes("  VALVE ").map((entry) => [entry.group.name, entry.types.map((type) => type.name)])).toEqual([
      ["Valves", ["Ball valve", "Automated ball valve", "Automated three-way ball valve", "Solenoid valve", "Check valve", "Relief valve", "Pressure reducing valve"]],
    ]);
    expect(findTypes("gauge").flatMap((entry) => entry.types.map((type) => type.name))).toEqual(["Pressure gauge", "Temperature gauge", "Pressure transducer"]);
    expect(findTypes("zzz")).toEqual([]);
  });

  it("gives the last change and the last download in the help text, and a line only for a drawing that cannot be opened", () => {
    const now = 1_000_000_000_000, minute = 60_000;
    const row = { id: "a", title: "A", open: false, readable: true };
    expect(rowHistory({ ...row, modified: now - 2 * minute, downloaded: null }, now)).toBe("Changed 2 min ago. Not downloaded.");
    expect(rowNote({ ...row, modified: now, downloaded: null })).toBeNull();
    expect(rowHistory({ ...row, modified: now - 90 * minute, downloaded: now - 5 * minute }, now)).toBe("Changed 1 h ago. Downloaded 5 min ago.");
    expect(rowNote({ ...row, modified: null, downloaded: null, readable: false })).toMatchObject({ text: "Cannot be opened." });
  });
});
