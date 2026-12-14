import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sample from "../examples/drain-mode.fluid.json?raw";
import { deleteItems, idSource, insertPart, joinLooseEnds, moveItems, splitLine } from "../src/core/edit";
import { newSchematic, read, write } from "../src/core/file";
import type { Document, Line } from "../src/core/model";
import { BUILT_IN_FLUIDS, FLUID_PALETTE } from "../src/core/names";
import { splitMessage } from "../src/core/value-notes";
import * as library from "../src/core/parts";
import { readValue } from "../src/core/units";
import { atmospherePsia, markInUse, marksOf, removeMark, setEntries } from "../src/core/values";
import { App } from "../src/editor/app";
import { deleteSelection } from "../src/editor/actions";
import { looseEndGesture } from "../src/editor/drag-lines";
import { chooseFluidColor, createFluid, deleteFluid } from "../src/editor/name-actions";
import { card, setPositions } from "../src/editor/state-actions";
import {
  changeAtmosphere, chooseDisplay, copyTo, createMark, deleteMark, draftFor, endCopy, pickDraftUnit, saveDrafts,
  startCopy, typeDraft, valueRows,
} from "../src/editor/value-actions";
import { deepFreeze, part } from "./helpers";

function opened(text: string) {
  const result = read(text);
  if (!result.ok) throw new Error(result.problems.join("\n"));
  return result.file;
}
const entry = (value: string, ...marks: string[]) => ({ value, marks });
const lines = (...ids: string[]) => ({ parts: [], junctions: [], lines: ids });
const pipe: Line = {
  id: "l1", from: { point: [0, 0] }, to: { point: [400, 0] }, bends: [], fluid: "water",
  size: [entry("01.00 IN", "design")], material: [entry("316 steel")],
  pressure: [entry("150 psig", "design"), entry("142 psig", "tested", "measured")],
  pressureRating: [entry("16 bar (g)", "measured")], length: [entry("3.40 m", "approximate")],
};
const drawing: Document = deepFreeze({ parts: [], junctions: [], lines: [pipe], extraMarks: ["tested"], atmosphericPressure: "12 psia" });
const freshIds = () => idSource({ line: 1 });

beforeEach(() => vi.stubGlobal("requestAnimationFrame", () => 1));
afterEach(() => vi.unstubAllGlobals());

describe("typed values in files", () => {
  it("writes a pipe on one line and keeps its exact spelling, marks and unknown fields", () => {
    const saved = JSON.parse(write({ ...newSchematic(), doc: drawing }));
    saved.lastId.line = 1;
    saved.lines[0].pressure[0].instrument = { serial: "001" };
    saved.lines[0].future = [2, 3];
    saved.lines[0].pressureRating.value = "00016.0 BAR (g)";
    const file = opened(JSON.stringify(saved));
    const text = write(file);
    expect(text.split("\n").filter((l) => l.includes('"id": "l1"'))).toHaveLength(1);
    expect(JSON.parse(text)).toEqual(saved);
    expect(write(opened(text))).toBe(text);
    expect(file.doc.lines[0]!.pressure![0]!.instrument).toEqual({ serial: "001" });
  });
  it("reads the sample with the same bytes and reads old files without adding value fields", () => {
    expect(write(opened(sample))).toBe(sample.replace(/\r\n/g, "\n"));
    const raw = { format: "fluiddraw", version: 1, fluids: [], parts: [], lines: [{ id: "a", from: pipe.from, to: pipe.to, data: { pressure: "legacy" } }] };
    const saved = JSON.parse(write(opened(JSON.stringify(raw))));
    expect(saved.lines).toEqual([{ ...raw.lines[0], bends: [] }]);
    expect(saved.fluids).toEqual(BUILT_IN_FLUIDS);
    expect(saved).not.toHaveProperty("atmosphericPressure");
    expect(saved).not.toHaveProperty("extraMarks");
  });
  it("reads inline unit marks and writes them as an object without changing the typed pressure", () => {
    const raw = JSON.parse(sample);
    raw.lines[0].pressure = ['001.5 BAR (g) ["design"]'];
    const file = opened(JSON.stringify(raw));
    expect(file.doc.lines[0]!.pressure).toEqual([entry("001.5 BAR (g)", "design")]);
    expect(JSON.parse(write(file)).lines[0].pressure).toEqual(entry("001.5 BAR (g)", "design"));
  });
  it.each([
    ["lines", "size", 0, "double quotes", "1 in"],
    ["lines", "pressure", "40 m", "Choose a unit", "150 psig"],
    ["lines", "length", [], "Enter a value", "3 ft"],
    ["lines", "material", " ", "Enter some text", "Stainless steel"],
    ["lines", "pressure", { value: "12 psig", marks: "design" }, "list of names", "150 psig"],
    ["lines", "length", { value: "9 ft", marks: ["unknown"] }, "marks of this drawing", "3 ft"],
    ["lines", "pressureRating", { value: "-1 psia" }, "zero or more", "16 bar g"],
    ["parts", "makerModel", false, "double quotes", "Acme 42"],
    ["parts", "size", "1/0 in", "nonzero denominator", "1 in"],
    ["parts", "pressureRating", [null], "double quotes", "16 bar g"],
  ] as const)("refuses %s.%s = %j with the owner, reason and example", (group, key, value, why, example) => {
    const raw = JSON.parse(sample);
    raw[group][0][key] = value;
    const result = read(JSON.stringify(raw));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems[0]).toEqual(expect.stringContaining(`${group === "lines" ? 'line "l1"' : 'part "p1"'}: "${key}"`));
    if (!result.ok) for (const word of [why, example]) expect(result.problems[0]).toContain(word);
  });
  it.each([{ atmosphericPressure: "1 bar g" }, { atmosphericPressure: null }, { extraMarks: ["design"] }, { extraMarks: ["tested", "Tested"] }, { extraMarks: [null] }])("refuses invalid settings %j", (fields) => {
    const result = read(JSON.stringify({ ...JSON.parse(sample), ...fields }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems.join(" ")).toContain(Object.keys(fields)[0]);
  });
});

describe("pipe edits", () => {
  it.each(["delete branch", "join loose ends"])("reports only values lost on %s", (operation) => {
    const app = new App();
    const junction = { junction: "j" };
    const a: Line = { ...pipe, to: operation === "delete branch" ? junction : pipe.to };
    const b: Line = { ...pipe, id: "b", from: operation === "delete branch" ? junction : { point: [410, 0] },
      to: { point: [600, 0] }, length: [entry("8 ft")], pressure: [pipe.pressure![0]!, entry("120 psig", "measured")] };
    const branch: Line = { id: "branch", from: junction, to: { point: [400, 100] }, bends: [], material: [entry("PVC")] };
    app.load({ ...newSchematic(), doc: { ...drawing, lines: operation === "delete branch" ? [a, b, branch] : [a, b],
      junctions: operation === "delete branch" ? [{ id: "j", at: [400, 0] }] : [] } });
    const message = vi.fn();
    app.message = message;
    if (operation === "delete branch") {
      app.select(["branch"]);
      deleteSelection(app);
    } else {
      const p = { page: [410, 0], client: [410, 0], alt: false, shift: false, inside: true } as const;
      const gesture = looseEndGesture(app, "l1", "to");
      gesture.update(p);
      expect(message).not.toHaveBeenCalled();
      gesture.finish(p);
    }
    expect(app.doc.lines).toHaveLength(1);
    expect(message).toHaveBeenCalledTimes(1);
    const text = message.mock.calls[0]![0];
    for (const lost of ["length", "3.40 m", "8 ft", "pressure", "120 psig"]) expect(text.toLowerCase()).toContain(lost);
    for (const kept of ["150 psig", "316 steel", "PVC"]) expect(text).not.toContain(kept);
  });
  it.each(["junction", "part"])("splits at a %s, keeps typed values and reports exactly what was removed", (kind) => {
    const before = { ...drawing, parts: [part("v", "ball-valve", [150, 100])] };
    const app = new App();
    app.load({ ...newSchematic(), doc: before });
    const split = kind === "junction" ? splitLine(app.doc, "l1", [200, 0], freshIds())!.doc
      : insertPart(app.doc, "v", "l1", [200, 0], freshIds())!;
    const message = vi.fn();
    app.message = message;
    app.commit(split);
    const [a, b] = app.doc.lines;
    for (const half of [a!, b!]) {
      expect(half.length).toBeUndefined();
      expect([half.fluid, half.material, half.size]).toEqual([pipe.fluid, pipe.material, pipe.size]);
    }
    expect(a!.pressure).toEqual(pipe.pressure);
    expect(a!.pressureRating).toEqual(pipe.pressureRating);
    expect(b!.pressure).toEqual(pipe.pressure!.slice(0, 1));
    expect(b!.pressureRating).toBeUndefined();
    for (const removed of ["3.40 m", "142 psig", "16 bar (g)"]) expect(message.mock.calls[0]![0]).toContain(removed);
    expect(message.mock.calls[0]![0]).not.toContain("150 psig");
    app.undo();
    expect(app.doc.lines).toEqual([pipe]);
  });
  it("retains length and measured values when a loose end becomes a junction without splitting", () => {
    const after = splitLine(drawing, "l1", [0, 0], freshIds())!.doc;
    expect(after.lines[0]).toMatchObject({ length: pipe.length, pressure: pipe.pressure });
    expect(splitMessage(drawing, after)).toBe("");
  });
  it("joins with first-line precedence for every field and drops length for either order", () => {
    const a = { ...pipe, pressure: undefined, fluid: undefined };
    const b = { ...pipe, id: "b", size: [entry("2 in")], material: [entry("Copper")] };
    const doc = deepFreeze({ ...drawing, lines: [a, b] });
    for (const [first, second] of [[a, b], [b, a]] as const) {
      const joined = joinLooseEnds(doc, first.id, "to", second.id, "from");
      expect(joined.ok).toBe(true);
      if (!joined.ok) continue;
      const result = joined.doc.lines[0]!;
      expect([result.id, result.size, result.material, result.pressure, result.fluid, result.length])
        .toEqual([first.id, first.size, first.material, b.pressure, "water", undefined]);
    }
  });
  it("keeps drawing settings when moving and deleting items", () => {
    const moved = moveItems(drawing, lines("l1"), [50, 30]);
    const deleted = deleteItems(moved, lines("l1"));
    for (const doc of [moved, deleted]) expect(doc).toMatchObject({ extraMarks: ["tested"], atmosphericPressure: "12 psia" });
  });
  it("joins silently when both lines' typed values and marks survive", () => {
    const app = new App();
    const a: Line = { ...pipe, length: undefined, material: undefined };
    const b: Line = { ...a, id: "b", from: { point: [420, 0] }, to: { point: [620, 0] }, material: pipe.material,
      pressure: [pipe.pressure![0]!, entry("142 psig", "measured", "tested")] };
    app.load({ ...newSchematic(), doc: { ...drawing, lines: [a, b] } });
    app.message = vi.fn();
    const p = { client: [420, 0], page: [420, 0], alt: false, shift: false, inside: true } as const;
    const gesture = looseEndGesture(app, a.id, "to");
    gesture.update(p);
    gesture.finish(p);
    expect(app.doc.lines).toHaveLength(1);
    expect(app.doc.lines[0]!.material).toEqual(b.material);
    expect(app.message).not.toHaveBeenCalled();
  });
  it("joins a bare pipe to a populated pipe and discards even a length supplied by only one pipe", () => {
    const bare: Line = { id: "bare", from: { point: [400, 0] }, to: { point: [500, 0] }, bends: [] };
    for (const [a, b] of [[bare, pipe], [pipe, bare]] as const) {
      const result = joinLooseEnds({ ...drawing, lines: [a, b] }, a.id, "to", b.id, "from");
      if (!result.ok) throw new Error(result.reason);
      const joined = result.doc.lines[0]!;
      for (const key of ["size", "pressureRating", "pressure", "material", "fluid"] as const) expect(joined[key]).toEqual(pipe[key]);
      expect(joined).not.toHaveProperty("length");
    }
  });
});

function sampleApp(): App {
  const app = new App();
  app.load(opened(sample));
  return app;
}
describe("value panels and display units", () => {
  it("ignores a blank new draft on mixed or shared values", () => {
    const app = sampleApp();
    app.select(["l1", "l2"]);
    const blank = draftFor(app.doc, "size"), before = app.drawing;
    blank.text = "  ";
    blank.unit = "mm";
    expect(saveDrafts(app, app.selected(), "size", [blank])).toBeUndefined();
    expect(app.drawing).toBe(before);
    app.select(["l1"]);
    const first = draftFor(app.doc, "size", app.doc.lines[0]!.size![0]);
    expect(saveDrafts(app, app.selected(), "size", [first, blank])).toBeUndefined();
    expect(app.drawing).toBe(before);
  });
  it("keeps feet and inches together when another unit is requested", () => {
    const app = sampleApp();
    app.select(["l1"]);
    const length = draftFor(app.doc, "length");
    typeDraft(app.doc, "length", length, `3'4"`);
    pickDraftUnit(app.doc, "length", length, "m");
    expect(length).toMatchObject({ text: `3'4"`, unit: "ft" });
    expect(saveDrafts(app, app.selected(), "length", [length])).toBeUndefined();
    expect(app.doc.lines[0]!.length).toEqual([entry(`3'4"`)]);
  });
  it("requires the same label for each shared position ID", () => {
    const app = new App();
    const parts = [part("a", "ball-valve", [0, 0]), part("b", "relief-valve", [100, 0])];
    app.commit({ ...app.doc, parts }, ["a", "b"]);
    expect(card(app)).not.toBeNull();
    const positions = library.positionsOf;
    const mock = vi.spyOn(library, "positionsOf").mockImplementation((type) => positions(type).map((p) =>
      type === "relief-valve" && p.id === "open" ? { ...p, name: "Venting" } : p));
    try { expect(card(app)).toBeNull(); } finally { mock.mockRestore(); }
  });
  it("shows the proper fields for parts, lines and mixed selections", () => {
    const app = sampleApp();
    const keys = (...ids: string[]) => { app.select(ids); return valueRows(app).map((r) => r.key); };
    expect(keys("p2")).toEqual(["size", "pressureRating", "makerModel"]);
    expect(keys("l1")).toEqual(["size", "material", "pressure", "pressureRating", "length"]);
    expect(keys("p2", "l1")).toEqual(["size", "pressureRating"]);
    expect(keys("p2", "j1")).toEqual([]);
  });
  it("validates the whole draft before one undo step, retaining typed aliases on marks-only edits", () => {
    const app = sampleApp();
    app.select(["l1", "l2"]);
    expect(valueRows(app).find((r) => r.key === "pressure")!.entries).toBeNull();
    const a = draftFor(app.doc, "pressure"), b = draftFor(app.doc, "pressure");
    typeDraft(app.doc, "pressure", a, "001.20  BAR (g)");
    typeDraft(app.doc, "pressure", b, "bad");
    expect(saveDrafts(app, app.selected(), "pressure", [a, b])).toMatchObject({ index: 1, reason: "Enter a finite number or a fraction." });
    expect(app.canUndo).toBe(false);
    typeDraft(app.doc, "pressure", b, "09.00");
    b.marks = ["measured"];
    expect(saveDrafts(app, app.selected(), "pressure", [a, b])).toBeUndefined();
    const row = valueRows(app).find((r) => r.key === "pressure")!;
    expect(row.entries).toEqual([entry("001.20  BAR (g)"), entry("09.00 psig", "measured")]);
    const existing = draftFor(app.doc, "pressure", row.entries![0]);
    existing.marks = ["approximate"];
    saveDrafts(app, app.selected(), "pressure", [existing]);
    expect(app.doc.lines[1]!.pressure).toEqual([entry("001.20  BAR (g)", "approximate")]);
    pickDraftUnit(app.doc, "pressure", existing, "psia");
    saveDrafts(app, app.selected(), "pressure", [existing]);
    expect(app.doc.lines[0]!.pressure![0]!.value).toBe("001.20 psia");
    saveDrafts(app, app.selected(), "pressure", []);
    expect(app.doc.lines[0]).not.toHaveProperty("pressure");
    for (let i = 0; i < 4; i++) app.undo();
    expect(app.canUndo).toBe(false);
    expect(app.doc).toEqual(opened(sample).doc);
  });
  it("applies text values to several parts and a shared size to mixed items", () => {
    const app = sampleApp();
    app.select(["p1", "p2"]);
    const draft = draftFor(app.doc, "makerModel");
    draft.text = '<model "42">';
    saveDrafts(app, app.selected(), "makerModel", [draft]);
    expect(valueRows(app)[2]!.shown[0]!.text).toBe(draft.text);
    app.select(["p1", "l1"]);
    const size = draftFor(app.doc, "size");
    size.text = "3/4";
    saveDrafts(app, app.selected(), "size", [size]);
    expect(app.doc.parts[0]!.size).toEqual(app.doc.lines[0]!.size);
    app.undo();
    expect(app.doc.parts[0]!.size).toBeUndefined();
  });
  it("treats marks as checkboxes and keeps each line's unknown entry fields on a group edit", () => {
    const raw = JSON.parse(sample);
    for (const [i, line] of raw.lines.entries()) line.size = ["1 in", {
      value: "25 mm", serial: i, marks: i ? ["approximate", "design"] : ["design", "approximate"],
    }];
    const app = new App();
    app.load(opened(JSON.stringify(raw)));
    app.select(["l1", "l2"]);
    const row = valueRows(app)[0]!;
    expect(row.entries).toHaveLength(2);
    const before = app.drawing;
    const drafts = row.entries!.map((e, i) => draftFor(app.doc, "size", e, i));
    saveDrafts(app, app.selected(), "size", [...drafts, draftFor(app.doc, "size")]);
    expect(app.drawing).toBe(before);
    const second = draftFor(app.doc, "size", row.entries![1], 1);
    second.text = "26";
    saveDrafts(app, app.selected(), "size", [second]);
    for (const [i, line] of app.doc.lines.slice(0, 2).entries()) expect(line.size).toEqual([{ ...entry("26 mm", "design", "approximate"), serial: i }]);
  });
  it("keeps a browser preference across drawings and exposes the original and the pressure reference", () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) });
    const app = sampleApp();
    app.select(["l1"]);
    app.commit(setEntries(app.doc, app.selected(), "pressure", [entry("150.0 PSI")]));
    const file = write(app.file()), before = app.drawing;
    chooseDisplay(app, "metric");
    const row = valueRows(app).find((r) => r.key === "pressure")!;
    expect(row.shown[0]).toMatchObject({ typed: "150.0 PSI", note: "reference not stated" });
    expect(row.shown[0]!.text).toContain("bar");
    expect(write(app.file())).toBe(file);
    expect(app.drawing).toBe(before);
    expect(sampleApp().displayUnits).toBe("metric");
    chooseDisplay(app, "US");
    expect(valueRows(app).find((r) => r.key === "pressure")!.shown[0]!.text).toBe("150.0 PSI");
  });
  it("sets open or closed on three different valve types at once", () => {
    const app = new App();
    const parts = [part("v1", "ball-valve", [0, 0]), part("v2", "solenoid-valve", [100, 0]), part("v3", "relief-valve", [200, 0])];
    app.commit({ ...app.doc, parts }, parts.map((p) => p.id));
    const group = card(app)!;
    expect(group.parts).toHaveLength(3);
    expect(group.positions.map((p) => p.id)).toEqual(["open", "closed"]);
    setPositions(app, group.parts, () => "closed");
    expect(card(app)!.positions.find((p) => p.id === "closed")!.current).toBe(true);
    app.undo();
    expect(card(app)!.positions.every((p) => !p.current)).toBe(true);
  });
});

describe("copying and drawing settings", () => {
  it("copies three fields to each destination, highlights repeat clicks once and undoes the whole run", () => {
    const app = sampleApp(), before = app.doc;
    app.select(["p1"]);
    expect(startCopy(app)).toBe(false);
    app.select(["l1"]);
    expect(startCopy(app)).toBe(true);
    for (const id of ["l1", "p2", "missing", "l2", "l2", "l4"]) copyTo(app, id);
    expect([...app.copy!.targets]).toEqual(["l2", "l4"]);
    for (const index of [1, 3]) {
      const dest = app.doc.lines[index]!, source = before.lines[0]!;
      expect([dest.size, dest.material, dest.pressureRating]).toEqual([source.size, source.material, source.pressureRating]);
      expect([dest.length, dest.pressure, dest.fluid]).toEqual([undefined, undefined, before.lines[index]!.fluid]);
    }
    endCopy(app);
    copyTo(app, "l3");
    expect(app.doc.lines[2]!.size).toBeUndefined();
    app.undo();
    expect(app.doc).toBe(before);
    expect(app.canUndo).toBe(false);
    app.redo();
    expect(app.doc.lines[1]!.size).toEqual(before.lines[0]!.size);
  });
  it("copies absent fields too and stops when a different drawing opens", () => {
    const app = sampleApp(), source = app.doc.lines[0]!;
    app.select(["l2"]); startCopy(app); copyTo(app, "l1");
    expect(app.doc.lines[0]!.size).toBeUndefined();
    expect(app.doc.lines[0]!.pressure).toBe(source.pressure);
    expect(app.doc.lines[0]!.length).toBe(source.length);
    app.load(opened(sample));
    expect(app.copy).toBeNull();
  });
  it("adds, colours and deletes fluids without restoring deleted defaults on reload", () => {
    const app = sampleApp();
    expect(deleteFluid(app, "water")).toBeNull();
    expect(deleteFluid(app, "air")).not.toBeNull();
    createFluid(app); createFluid(app);
    const fluid = app.fluids.at(-1)!;
    expect(new Set(app.fluids.map((f) => f.id)).size).toBe(3);
    expect(chooseFluidColor(app, fluid.id, "red")).toBeNull();
    chooseFluidColor(app, fluid.id, FLUID_PALETTE[4].color);
    expect(app.fluids.at(-1)!.color).toBe(FLUID_PALETTE[4].color);
    expect(opened(write(app.file())).fluids).toEqual(app.fluids);
    app.undo();
    expect(app.fluids.at(-1)).toBe(fluid);
  });
  it("keeps the last fluid, so that the list is the same after a reload", () => {
    const app = new App();
    while (app.fluids.length > 1) expect(deleteFluid(app, app.fluids[0]!.id)).not.toBeNull();
    const last = app.fluids;
    expect(deleteFluid(app, last[0]!.id)).toBeNull();
    expect(opened(write(app.file())).fluids).toEqual(last);
  });
  it("adds custom marks, refuses duplicates and keeps marks that a part or a pipe uses", () => {
    const app = sampleApp();
    expect(createMark(app, " Design ")).toContain("already");
    expect(createMark(app, "tested")).toBeNull();
    for (const id of ["p1", "l1"]) {
      app.select([id]);
      app.commit(setEntries(app.doc, app.selected(), "size", [entry("2 in", "tested")]));
      expect(markInUse(app.doc, "tested")).toBe(true);
      expect(removeMark(app.doc, "tested")).toBe(app.doc);
      app.undo();
    }
    deleteMark(app, "tested");
    expect(marksOf(app.doc)).toEqual(["design", "measured", "approximate"]);
    expect(JSON.parse(write(app.file()))).not.toHaveProperty("extraMarks");
    app.undo();
    expect(opened(write(app.file())).doc.extraMarks).toEqual(["tested"]);
  });
  it("validates gauge entries at the drawing atmosphere on change and on file import", () => {
    const app = sampleApp();
    expect(changeAtmosphere(app, "1 bar")).toContain("absolute");
    expect(changeAtmosphere(app, "2 bar a")).toBeNull();
    expect(atmospherePsia(app.doc.atmosphericPressure)).toMatchObject({ ok: true, value: expect.closeTo(29.0075, 3) });
    app.select(["l1"]);
    const p = draftFor(app.doc, "pressure");
    p.text = "-20 psig";
    expect(saveDrafts(app, app.selected(), "pressure", [p])).toBeUndefined();
    expect(changeAtmosphere(app, "14.696 psia")).toContain("below a perfect vacuum");
    expect(opened(write(app.file())).doc.atmosphericPressure).toBe("2 bar a");
    const invalid = JSON.parse(write(app.file()));
    delete invalid.atmosphericPressure;
    expect(read(JSON.stringify(invalid))).toMatchObject({ ok: false, problems: [expect.stringContaining('line "l1"')] });
    app.undo();
    changeAtmosphere(app, "14.696 psia");
    expect(JSON.parse(write(app.file()))).not.toHaveProperty("atmosphericPressure");
    expect(readValue("-20 psig", "pressure").ok).toBe(false);
  });
});
