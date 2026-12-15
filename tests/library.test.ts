import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { OwnType, Shape } from "../src/core/model";
import { checkedWrite, newSchematic, write } from "../src/core/file";
import { addType, changeType, deleteType, duplicateType, restoreSymbol, setSymbol, TypeInUse } from "../src/core/library";
import { allTypes, partType, styles } from "../src/core/parts";
import { lettersFree, lettersOf, partLabel } from "../src/core/names";
import { endPosition, partBounds, partPorts } from "../src/core/geometry";
import { lineRoute } from "../src/core/route";
import { compareStates, positionOf, statesProblem } from "../src/core/states";
import { closedBoundary } from "../src/core/outlet";
import { describe, listPartTypes } from "../src/core/describe";
import { diff } from "../src/core/diff";
import { operations } from "../src/core/operations";
import { renderSvg } from "../src/core/svg";
import { App } from "../src/editor/app";
import { nameSettings, setTypeLetters } from "../src/editor/name-actions";
import { card, duplicate, switchPositionIn } from "../src/editor/state-actions";
import { findTypes } from "../src/editor/library";
import { add, edited, load } from "./access-fixtures";
import { deepFreeze } from "./helpers";
import { applyToApp, randomOpsWithStates } from "./random-ops";

beforeAll(() => vi.stubGlobal("requestAnimationFrame", () => 1));
afterAll(() => vi.unstubAllGlobals());

const base = newSchematic();
const data = duplicateType(base, "ball-valve", "test-valve", "Test valve", "TSV").drawing.doc.library!.types[0]!;
const valve: OwnType = { ...data, group: "own", shapes: [{kind: "circle", centre: [0, 0], radius: 8, fill: "body"}] };
const first = addType(base, valve).drawing;
const valvePart = add(valve.id, 0);

it("restricts library edits to the drawing and keeps independent catalog and geometry caches", () => {
  const a = edited([valvePart], first), p = a.doc.parts[0]!;
  const b = changeType(a, valve.id, {...valve, bounds: {...valve.bounds, x0: -30},
    ports: valve.ports.map((v, i) => i ? v : {...v, at: [-30, 0]})}).drawing;
  for (const file of [a, b, a]) {
    const x = file === b ? -30 : -20;
    expect(partBounds(p, file.doc).x0).toBe(x);
    expect(partPorts(p, file.doc)[0]?.at[0]).toBe(x);
    expect(allTypes({...file.doc})).toBe(allTypes(file.doc));
  }
  expect(listPartTypes(a.doc)).toContain("test-valve has ports a, b");
  expect(listPartTypes(base.doc)).not.toContain(valve.id);
  expect(findTypes(" TEST ", a.doc)).toEqual([{group: {id: "own", name: "Own symbols"}, types: [partType(valve.id, a.doc)]}]);
  expect(findTypes("test", base.doc)).toEqual([]);
  expect(styles.map(({id}) => partType(valve.id, a.doc).symbols[id].shapes)).toEqual([valve.shapes, valve.shapes, valve.shapes]);
});

it("moves attached lines, loosens removed ends at their turned locations and repairs every state in one undo", () => {
  const file = edited([{...valvePart, angle: 90}, add(valve.id, 120), {op: "add_state", name: "Local"},
    {op: "add_state", name: "Inherited"}, {op: "set_position", part: "p2", state: "s1", position: "closed"},
    {op: "set_position", part: "p1", state: "Local", position: "closed"},
    {op: "connect", from: {part: "p1", port: "a"}, to: {part: "p2", port: "b"}},
    {op: "connect", from: {point: [0, 90]}, to: {part: "p1", port: "b"}}], first);
  const app = new App();
  app.load({...file, doc: {...file.doc, parts: file.doc.parts.map((p) => ({...p, normal: "closed"}))}});
  const before = app.file(), old = write(before);
  const changed = changeType(deepFreeze(app.drawing), valve.id, {...valve,
    ports: [{name: "a", at: [-20, -10], direction: [-1, 0]}], positions: [valve.positions![0]!]});
  expect(changed.changes.join(" ")).toMatch(/Moved the from end of l1/);
  expect(changed.changes.join(" ")).toMatch(/loose at \(0, 20\)/);
  expect(changed.changes.join(" ")).toContain("Inherited");
  app.commitDrawing(changed.drawing);
  const after = app.file();
  expect(after.doc.lines[0]?.to).toEqual({point: [140, 0]});
  expect(after.doc.lines[1]?.to).toEqual({point: [0, 20]});
  const ln = after.doc.lines[0]!;
  expect(endPosition(after.doc, ln.from)).toEqual([10, -20]);
  expect(lineRoute(after.doc, ln)[0]).toEqual([10, -20]);
  for (const p of after.doc.parts) {
    expect(p.normal).toBeUndefined();
    for (const s of after.states) expect(positionOf(after.states, s.id, p, after.doc)?.position).toBe("open");
  }
  expect(after.states[2]!.set).toEqual({});
  expect(checkedWrite(after).ok).toBe(true);
  app.undo();
  expect(write(app.file())).toBe(old);
  app.redo();
  expect(write(app.file())).toBe(write(after));
  const noPositions = changeType(after, valve.id, {...valve, positions: []}).drawing;
  expect(noPositions.states.map((s) => s.set)).toEqual([{}, {}, {}]);
  const again = changeType(noPositions, valve.id, valve).drawing;
  expect(again.states[0]!.set).toEqual({p1: "open", p2: "open"});
});

it("uses own letters in settings, overrides, free-letter checks, state cards and copies", () => {
  const app = new App();
  app.load(edited([valvePart, {op: "connect", from: {part: "p1", port: "a"}, to: {point: [-120, 0]}, fluid: "water"}], first));
  const p = app.doc.parts[0]!;
  expect(partLabel(app.doc, app, p)).toBe("WTSV-001");
  expect(lettersFree(app.doc, app.naming, "tsv")).toBe(false);
  expect(lettersFree(app.doc, app.naming, "tsv", valve.id)).toBe(true);
  expect(nameSettings(app).rows.at(-1)).toMatchObject({letters: "TSV", example: "WTSV-001"});
  setTypeLetters(app, valve.id, "XV");
  expect(partLabel(app.doc, app, p)).toBe("WXV-001");
  expect(load(write(app.file())).naming.letters).toEqual({[valve.id]: "XV"});
  setTypeLetters(app, valve.id, "TSV");
  expect(app.naming.letters).toEqual({});
  expect(lettersOf({...app.naming, style: "iso"}, valve.id, app.doc)).toBe("TSV");
  app.select([p.id]);
  expect(card(app)?.normal?.map((n) => n.id)).toEqual([null, "open", "closed"]);
  const second = duplicate(app)!;
  switchPositionIn(app, second.id, p);
  expect(compareStates(app.states, "s1", second.id, app.doc.parts, app.doc)).toEqual([{part: "p1", from: "open", to: "closed"}]);
  const copy = duplicate(app)!;
  expect(compareStates(app.states, second.id, copy.id, app.doc.parts, app.doc)).toEqual([]);
});

it("refuses used types with the part list and removes name overrides when deleting an unused type", () => {
  const file = edited([valvePart, add(valve.id, 140)], first);
  try { deleteType(file, valve.id); throw Error("Expected a refusal."); } catch (error) {
    expect(error).toBeInstanceOf(TypeInUse);
    expect((error as TypeInUse).parts).toEqual(["p1", "p2"]);
    expect((error as Error).message).toContain("TSV-002 (p2)");
  }
  for (const action of [
    () => addType(first, valve), () => addType(first, {...valve, id: "other", name: "TEST VALVE"}),
    () => addType(first, {...valve, id: "other", name: "Other", letters: "tk"}),
    () => changeType(first, valve.id, {...valve, id: "renamed"}), () => changeType(first, "pump", valve),
    () => deleteType(first, "tank"), () => duplicateType(first, valve.id, "v", "V", "VV"),
    () => restoreSymbol(first, "pump", "isa"), () => setSymbol(first, valve.id, "isa", valve.shapes),
  ]) expect(action).toThrow();
  const withNames = {...first, naming: {...first.naming, letters: {[valve.id]: "VT"}}};
  const deleted = deleteType(withNames, valve.id).drawing;
  expect(deleted.naming.letters).toEqual({});
  expect(write(deleted)).toBe(write(base));
});

it("changes just the selected built-in style, reports the diff, and restores identical file bytes", () => {
  const file = edited([add("pump", 0)]);
  const shapes: Shape[] = [{kind: "text", at: [0, 0], size: 3, text: '<script>&"'}];
  const changed = edited([{op: "set_symbol", type: "pump", style: "custom", shapes}], file);
  const type = partType("pump", changed.doc);
  expect(type.ports).toBe(partType("pump").ports);
  expect(type.positions).toBe(partType("pump").positions);
  expect(type.bounds).toBe(partType("pump").bounds);
  expect(type.symbols.isa).toBe(partType("pump").symbols.isa);
  expect(renderSvg(changed)).toContain("&lt;script&gt;&amp;&quot;");
  expect(renderSvg(changed)).not.toContain("<script>");
  expect(renderSvg({...changed, style: "isa"})).not.toContain("&lt;script");
  expect(describe(changed)).toContain('replaces the custom symbol for "pump"');
  expect(diff(file, changed)).toMatchObject([{entity: "symbol", kind: "added", id: "pump/custom"}]);
  expect(diff(base, first)).toMatchObject([{entity: "type", kind: "added", id: valve.id}]);
  const restored = edited([{op: "restore_symbol", type: "pump", style: "custom"}], load(write(changed)));
  expect(write(restored)).toBe(write(file));
});

it("runs every library operation in order and rolls back a failed transaction", () => {
  const added = edited([{op: "add_type", type: valve}, valvePart]);
  const changed = edited([{op: "change_type", type: {...valve, name: "Updated valve", letters: "UV"}}], added);
  expect(partLabel(changed.doc, changed, changed.doc.parts[0]!)).toBe("UV-001");
  const before = write(changed);
  const refused = operations(deepFreeze(changed), [{op: "set_symbol", type: "pump", style: "isa", shapes: valve.shapes},
    {op: "delete_type", type: valve.id}]);
  expect(refused).toMatchObject({ok: false, message: expect.stringContaining("UV-001 (p1)")});
  expect(write(changed)).toBe(before);
  const removed = edited([{op: "delete", id: "p1"}, {op: "delete_type", type: valve.id}], changed);
  expect(removed.doc.library).toBeUndefined();
  expect(operations(removed, [valvePart]).ok).toBe(false);
});

it("runs random placement, connection, turning, state and undo sequences with own types", () => {
  const types = [valve.id, "pump", valve.id, "pressure-gauge"];
  for (let seed = 1; seed <= 40; seed++) {
    const app = new App();
    app.load(first);
    for (const [step, op] of randomOpsWithStates(seed, types).entries()) {
      applyToApp(app, op);
      if (step % 7 === 4) {
        const ports = (seed + step) % 2 ? valve.ports : [{...valve.ports[0]!, at: [-20, 10] as const}];
        const positions = (seed + step) % 3 ? valve.positions : [];
        app.commitDrawing(changeType(app.drawing, valve.id, {...valve, ports, positions}).drawing);
      }
      expect(statesProblem(app.states, app.doc.parts, app.doc)).toBeUndefined();
      for (const line of app.doc.lines) {
        const route = lineRoute(app.doc, line);
        expect(route[0]).toEqual(endPosition(app.doc, line.from));
        expect(route.at(-1)).toEqual(endPosition(app.doc, line.to));
      }
    }
    expect(checkedWrite(app.file()).ok).toBe(true);
  }
});

it("uses an own discharge boundary and the stop role of a custom valve position", () => {
  const type: OwnType = {...valve, group: "valves",
    positions: [{id: "blocked", name: "Blocked", role: "stop"}, {id: "idle", name: "Idle", role: "none"}]};
  const file = edited([{op: "add_type", type}, add("pump", 0), add(type.id, 120),
    {op: "connect", from: {part: "p1", port: "out"}, to: {part: "p2", port: "a"}}]);
  expect(closedBoundary(file, file.doc.parts[0]!, "s1").map((p) => p.id)).toEqual(["p2"]);
  const discharge = changeType(file, type.id, {...type, endsPath: true}).drawing;
  expect(closedBoundary(discharge, discharge.doc.parts[0]!, "s1")).toEqual([]);
  const idle = edited([{op: "set_position", part: "p2", state: "s1", position: "idle"}], file);
  expect(renderSvg(idle)).not.toMatch(/undefined|none-fill/);
});

it("refuses to create a loose end that the file cannot represent", () => {
  const edge = edited([add(valve.id, 10000000), {op: "connect", from: {part: "p1", port: "b"}, to: {point: [9999900, 100]}}], first);
  expect(() => changeType(edge, valve.id, {...valve, ports: []})).toThrow(/loose end of l1.*outside/);
  expect(checkedWrite(edge).ok).toBe(true);
});

it("accepts an empty document library and enforces the type count on edits", () => {
  const full = {...base, doc: {...base.doc, library: {symbols: [], types: Array.from({length: 256}, (_, i) =>
    ({...valve, id: "v" + i, name: "Valve " + i, letters: "V" + i}))}}};
  expect(() => addType(full, valve)).toThrow(/256/);
  expect(checkedWrite({...base, doc: {...base.doc, library: {types: [], symbols: []}}})).toEqual({ok: true, text: write(base)});
});
