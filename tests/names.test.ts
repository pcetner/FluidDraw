// Step 5: the names and numbers of parts, and the fluid of a line.

import { beforeAll, describe, expect, it } from "vitest";
import type { Document, End, Line, PartTypeId } from "../src/core/model";
import { addLine, deleteItems, idSource, insertPart, joinLooseEnds, moveItems } from "../src/core/edit";
import { newSchematic, read, write } from "../src/core/file";
import { operations } from "../src/core/operations";
import type { Names, Naming } from "../src/core/names";
import {
  BUILT_IN_FLUIDS, DEFAULT_NAMING, NEW_DRAWING_NAMING, NEW_DRAWING_FLUIDS, connectedLines, exampleName, lettersOf, lettersProblem, nameStyles, namesProblem, numberAgain,
  partFluid, partLabel, partNameProblem, partNames, prefixOf, resetLetters, setArea, setFluid, setLetters, setNameStyle, setPartName,
  settle, suggestedName,
} from "../src/core/names";
import { partTypes } from "../src/core/parts";
import { App } from "../src/editor/app";
import { newPart } from "../src/editor/drag-parts";
import {
  chooseArea, chooseFluid, chooseNameStyle, fluidChoices, fluidRows, labelOf, lineTitle, nameInfo, nameSettings, numberPartsAgain,
  numberSettings, renamePart, setFluidLetter, setFluidName, setTypeLetters, useDefaultLetters, useSuggestedName,
} from "../src/editor/name-actions";
import { connectedParts, panel } from "../src/editor/selection-actions";
import { comparison, endCompare, startCompare, addNewState, setPositions, switchPositionIn } from "../src/editor/state-actions";
import { deepFreeze, doc, part } from "./helpers";

beforeAll(() => {
  // The page draws on animation frames. A test has none.
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 1;
});

const NAMES: Names = { fluids: BUILT_IN_FLUIDS, naming: NEW_DRAWING_NAMING };
const naming = (change: Partial<Naming>): Names => ({ fluids: BUILT_IN_FLUIDS, naming: { ...NEW_DRAWING_NAMING, ...change } });
const line = (id: string, from: End, to: End, fluid?: string): Line => ({ id, from, to, bends: [], ...(fluid ? { fluid } : {}) });
const port = (part: string, name: string): End => ({ part, port: name });
/** The names of the parts, in the order of the document. */
const names = (d: Document, n: Names = NAMES): string[] => d.parts.map((p) => partNames(d, n).get(p.id)!);
const numbers = (d: Document): (number | undefined)[] => d.parts.map((p) => p.number);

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
const appNames = (app: App): string[] => app.doc.parts.map((p) => labelOf(app, p));

/** A pump p1 that feeds a valve p2 through l1, a second valve p3 and a gauge p4. Nothing is selected. */
function plant(): App {
  const app = new App();
  place(app, "pump", 0);
  place(app, "ball-valve", 200);
  place(app, "ball-valve", 400);
  place(app, "pressure-gauge", 600);
  join(app, port("p1", "out"), port("p2", "a"));
  app.select([]);
  return app;
}

function opened(text: string) {
  const result = read(text);
  if (!result.ok) throw new Error(`The text did not open:\n${result.problems.join("\n")}`);
  return result.file;
}
function problemsOf(text: string): readonly string[] {
  const result = read(text);
  if (result.ok) throw new Error("The text opened, and it must not.");
  return result.problems;
}

// ------------------------------------------------------------ the name rule

describe("step 5: the suggested name", () => {
  it("has the letter of the fluid, the letters of the type, the digit of the range and a number of two digits", () => {
    expect(suggestedName("WV", DEFAULT_NAMING, 1)).toBe("WV-001");
    expect(suggestedName("APG", { ...DEFAULT_NAMING, area: 1 }, 2)).toBe("APG-102");
    expect(suggestedName("V", DEFAULT_NAMING, 1)).toBe("V-001");
  });

  it("stays unique and readable above 99", () => {
    expect(suggestedName("WV", DEFAULT_NAMING, 99)).toBe("WV-099");
    expect(suggestedName("WV", DEFAULT_NAMING, 100)).toBe("WV-0100");
    // Range 1 with number 100 is not the name of range 0, and not the name of number 1 in range 11.
    const all = new Set<string>();
    for (let area = 0; area <= 9; area++) for (let n = 1; n <= 1200; n++) all.add(suggestedName("WV", { ...DEFAULT_NAMING, area }, n));
    expect(all.size).toBe(12000);
  });

  it("has the default letters of the FluidDraw style for every part type", () => {
    expect(Object.fromEntries(partTypes.map((type) => [type.type, lettersOf(DEFAULT_NAMING, type.type)]))).toEqual({
      "pump": "PU", "tank": "TK", "ball-valve": "BV", "solenoid-valve": "SV", "check-valve": "CK", "relief-valve": "RV", "pressure-reducing-valve": "PRV", "last-chance-filter": "LCF", "automated-ball-valve": "ABV",
      "aodd-pump": "DP", "water-softener": "SF", "three-way-ball-valve": "TV", orifice: "OR", muffler: "MUF",
      "pressure-gauge": "PG", "temperature-gauge": "TG", "flow-meter": "FM", "filter": "FL", "reverse-osmosis-unit": "RO",
      "conductivity-sensor": "CE", "flow-sensor": "FE", "level-transmitter": "LT", "pressure-transducer": "PT", "differential-pressure-sensor": "PDT", "flexible-hose": "FH", "pipe-cap": "PC", "reducer": "RD", "off-page-connector": "OP", "hose-reel": "HR", "qd-coupling": "QD",
    });
  });

  it("gives every style letters for every part type, and an example", () => {
    for (const style of nameStyles) {
      for (const type of partTypes) {
        expect(style.letters[type.type], `${style.id} ${type.type}`).toMatch(/^[A-Z]{1,3}$/);
      }
    }
    for (const [type,isa,iso] of [["aodd-pump","P","P"],["three-way-ball-valve","XV","V"],["orifice","OR","Z"],["muffler","MUF","MUF"]] as const) {
      expect(exampleName(naming({style:"isa"}),type)).toBe(isa+"-001");
      expect(exampleName(naming({style:"iso"}),type)).toBe("0"+iso+"1");
    }
    expect(exampleName(NAMES, "flow-meter")).toBe("WFM-001");
    expect(exampleName(naming({ style: "isa" }), "pressure-gauge")).toBe("PI-001");
    expect(exampleName(naming({ style: "isa", area: 2 }), "relief-valve")).toBe("PSV-201");
    expect(exampleName(naming({ style: "isa", area: 2 }), "pressure-reducing-valve")).toBe("PCV-201");
    expect(exampleName(naming({ style: "isa" }), "automated-ball-valve")).toBe("XV-001");
    expect(exampleName(naming({ style: "isa" }), "last-chance-filter")).toBe("LCF-001");
    expect(exampleName(naming({ style: "iso" }), "automated-ball-valve")).toBe("0V1");
    expect(exampleName(naming({ style: "iso" }), "last-chance-filter")).toBe("0Z1");
    expect(exampleName(naming({ style: "iso", area: 1 }), "ball-valve")).toBe("1V1");
    expect(suggestedName("V", naming({ style: "iso" }).naming, 12)).toBe("0V12");
  });

  it("takes the letter of the fluid from the line at the first connected port, in the order of the part type", () => {
    const d = doc({
      parts: [part("v", "ball-valve", [0, 0]), part("g", "pressure-gauge", [200, 0]), part("t", "tank", [400, 0])],
      lines: [
        line("l1", { point: [-100, 0] }, port("v", "b"), "air"),      // the second port of the valve
        line("l2", { point: [-100, 50] }, port("v", "a"), "water"),   // the first port of the valve
        line("l3", { point: [300, 100] }, port("t", "right"), "air"),
      ],
    });
    expect(partFluid(d, d.parts[0]!)).toBe("water");
    expect(prefixOf(d, d.parts[0]!, NAMES)).toBe("WV");
    expect(partFluid(d, d.parts[1]!)).toBeUndefined();
    expect(prefixOf(d, d.parts[1]!, NAMES)).toBe("PG");
    expect(prefixOf(d, d.parts[2]!, NAMES)).toBe("ATK");
    // A style with no letter for the fluid.
    expect(prefixOf(d, d.parts[0]!, naming({ style: "isa" }))).toBe("HV");
    // The first port has a line with no fluid: the next port counts.
    const next = { ...d, lines: [d.lines[0]!, { ...d.lines[1]!, fluid: undefined } as unknown as Line, d.lines[2]!] };
    expect(partFluid(next, d.parts[0]!)).toBe("air");
  });
});

// --------------------------------------------------------------- numbers

describe("step 5: the numbers", () => {
  it("count within one prefix, and a new part takes the lowest free number", () => {
    let d = settle(doc({ parts: [part("a", "ball-valve", [0, 0]), part("b", "pump", [100, 0]), part("c", "ball-valve", [200, 0])] }), NAMES);
    expect(names(d)).toEqual(["V-001", "P-001", "V-002"]);
    // The first valve goes away. The second keeps its number, and a new valve takes the free number 1.
    const before = d;
    d = deleteItems(d, { parts: ["a"], junctions: [], lines: [] });
    d = settle({ ...d, parts: [...d.parts, part("e", "ball-valve", [300, 0])] }, NAMES, { doc: before, names: NAMES });
    expect(names(d)).toEqual(["P-001", "V-002", "V-001"]);
  });

  it("does nothing to a document whose parts all have names of their own", () => {
    const d = settle(doc({ parts: [part("a", "ball-valve", [0, 0]), part("b", "ball-valve", [100, 0])] }), NAMES);
    expect(settle(d, NAMES)).toBe(d);
    expect(settle(d, NAMES, { doc: d, names: NAMES })).toBe(d);
    const moved = moveItems(d, { parts: ["a"], junctions: [], lines: [] }, [0, 40]);
    expect(settle(moved, NAMES, { doc: d, names: NAMES })).toBe(moved);
    expect(namesProblem(d, NAMES)).toBeUndefined();
  });

  it("gives the part that changed the next free number when a fluid makes two names the same", () => {
    // Two valves on water, with the numbers 1 and 2, and one valve on no line with the number 1.
    const start = settle(doc({
      parts: [part("a", "ball-valve", [0, 0]), part("b", "ball-valve", [200, 0]), part("c", "ball-valve", [400, 0])],
      lines: [line("l1", port("a", "b"), port("b", "a"), "water"), line("l2", port("c", "a"), { point: [340, 0] })],
    }), NAMES);
    expect(names(start)).toEqual(["WV-001", "WV-002", "V-001"]);
    // The line of the third valve gets water. Its name would be WV-001, which the first valve has.
    const changed = setFluid(start, "l2", "water");
    expect(changed.changed).toBe(1);
    const after = settle(changed.doc, NAMES, { doc: start, names: NAMES });
    expect(names(after)).toEqual(["WV-001", "WV-002", "WV-003"]);
    expect(namesProblem(after, NAMES)).toBeUndefined();
    // Back to no fluid: V-001 is free again, and the part keeps the number that it has.
    const back = settle(setFluid(after, "l2", undefined).doc, NAMES, { doc: after, names: NAMES });
    expect(names(back)).toEqual(["WV-001", "WV-002", "V-003"]);
  });

  it("gives the parts that changed new numbers when a change of letters makes two names the same", () => {
    const start = settle(doc({ parts: [part("a", "ball-valve", [0, 0]), part("b", "solenoid-valve", [200, 0]), part("c", "solenoid-valve", [400, 0])] }), NAMES);
    expect(names(start)).toEqual(["V-001", "SV-001", "SV-002"]);
    // The solenoid valves get the letters of the ball valve.
    const next: Names = { ...NAMES, naming: setLetters(NEW_DRAWING_NAMING, "solenoid-valve", "V") };
    const after = settle(start, next, { doc: start, names: NAMES });
    expect(names(after, next)).toEqual(["V-001", "V-003", "V-002"]);
    expect(numbers(after)).toEqual([1, 3, 2]);
    expect(namesProblem(after, next)).toBeUndefined();
  });

  it("keeps the numbers when the style or the range changes and no two names are the same", () => {
    const start = settle(doc({
      parts: [part("a", "ball-valve", [0, 0]), part("b", "ball-valve", [200, 0]), part("c", "pump", [400, 0])],
      lines: [line("l1", port("a", "b"), port("b", "a"), "water")],
    }), NAMES);
    expect(names(start)).toEqual(["WV-001", "WV-002", "P-001"]);
    const isa = naming({ style: "isa" });
    expect(names(settle(start, isa, { doc: start, names: NAMES }), isa)).toEqual(["HV-001", "HV-002", "P-001"]);
    const range = naming({ area: 3 });
    const moved = settle(start, range, { doc: start, names: NAMES });
    expect(moved).toBe(start);
    expect(names(moved, range)).toEqual(["WV-301", "WV-302", "P-301"]);
  });

  it("numbers again from 1, from left to right and then from top to bottom, and keeps a typed name", () => {
    let d: Document = doc({
      parts: [
        { ...part("a", "ball-valve", [300, 0]), number: 7 },
        { ...part("b", "ball-valve", [0, 100]), number: 4 },
        { ...part("c", "ball-valve", [0, -100]), number: 9 },
        { ...part("d", "ball-valve", [150, 0]), number: 2, name: "V-002" },
        { ...part("e", "pump", [500, 0]), number: 5 },
      ],
    });
    d = numberAgain(d, NAMES);
    // c is above b at the same place from left to right. The typed name V-002 stays, and no other part takes it.
    expect(Object.fromEntries(d.parts.map((p) => [p.id, partNames(d, NAMES).get(p.id)]))).toEqual({
      c: "V-001", b: "V-003", d: "V-002", a: "V-004", e: "P-001",
    });
    expect(d.parts.find((p) => p.id === "d")).toMatchObject({ name: "V-002", number: 2 });
    expect(numberAgain(d, NAMES)).toBe(d);
    expect(namesProblem(d, NAMES)).toBeUndefined();
  });

  it("changes the letters, the style and the range of a naming, and goes back to the defaults", () => {
    let n = setLetters(DEFAULT_NAMING, "ball-valve", "HV");
    expect(n.letters).toEqual({ "ball-valve": "HV" });
    expect(setLetters(n, "ball-valve", "BV")).toEqual(DEFAULT_NAMING);        // the default letters remove the entry
    expect(setLetters(n, "ball-valve", "")).toBe(n);
    expect(setLetters(n, "ball-valve", "H V")).toBe(n);
    expect(resetLetters(n)).toEqual(DEFAULT_NAMING);
    expect(resetLetters(DEFAULT_NAMING)).toBe(DEFAULT_NAMING);
    n = setNameStyle(n, "isa");
    expect(n).toEqual({ style: "isa", letters: {}, area: 0 });
    expect(setArea(n, 4).area).toBe(4);
    expect(setArea(n, 10)).toBe(n);
    expect(setArea(n, 1.5)).toBe(n);
    expect([lettersProblem(""), lettersProblem("A B"), lettersProblem("ABCDEFG"), lettersProblem("ABCDEF"), lettersProblem("WW", 1)])
      .toEqual(["empty", "space", "long", undefined, "long"]);
  });
});

// ------------------------------------------------------------ typed names

describe("step 5: a name that the user typed", () => {
  it("is stored apart from the number, never changes by itself, and goes away with the suggested name", () => {
    const app = plant();
    expect(appNames(app)).toEqual(["P-001", "V-001", "V-002", "PG-001"]);
    expect(renamePart(app, "p2", "  Main   valve ")).toBeUndefined();
    expect(app.doc.parts[1]).toMatchObject({ name: "Main valve", number: 1 });
    expect(appNames(app)).toEqual(["P-001", "Main valve", "V-002", "PG-001"]);
    // The fluid, the letters, the range and a new numbering do not change it.
    chooseFluid(app, "l1", "water");
    setTypeLetters(app, "ball-valve", "HV");
    chooseArea(app, 2);
    numberPartsAgain(app);
    expect(appNames(app)).toEqual(["WP-201", "Main valve", "HV-201", "PG-201"]);
    expect(nameInfo(app, app.doc.parts[1]!)).toEqual({ name: "Main valve", typed: true, suggestion: "WHV-201" });
    useSuggestedName(app, "p2");
    expect(app.doc.parts[1]!.name).toBeUndefined();
    expect(appNames(app)).toEqual(["WP-201", "WHV-201", "HV-201", "PG-201"]);
    expect(nameInfo(app, app.doc.parts[1]!)).toEqual({ name: "WHV-201", typed: false, suggestion: "WHV-201" });
  });

  it("refuses an empty name, a long name and the name of another part", () => {
    const app = plant();
    expect(renamePart(app, "p2", "   ")).toBe("empty");
    expect(renamePart(app, "p2", "x".repeat(41))).toBe("long");
    expect(renamePart(app, "p2", "V-002")).toBe("taken");
    expect(renamePart(app, "p2", "v-002")).toBe("taken");                    // capital letters do not make another name
    renamePart(app, "p3", "Drain");
    expect(renamePart(app, "p2", "DRAIN")).toBe("taken");
    expect(app.doc.parts[1]!.name).toBeUndefined();
    expect(partNameProblem(app.doc, app.names, "p3", "Drain")).toBeUndefined();   // its own name
    // The name that the part has changes nothing, and is no undo step.
    const drawing = app.drawing;
    expect(renamePart(app, "p2", "V-001")).toBeUndefined();
    expect(app.drawing).toBe(drawing);
  });

  it("keeps a typed name when another part would get the same suggested name", () => {
    const app = plant();
    // V-002 is free after the second valve gets a typed name. The name V-003 is typed for the pump.
    expect(renamePart(app, "p1", "V-003")).toBeUndefined();
    place(app, "ball-valve", 800);
    place(app, "ball-valve", 1000);
    // The new valves skip the typed name.
    expect(appNames(app)).toEqual(["V-003", "V-001", "V-002", "PG-001", "V-004", "V-005"]);
    expect(namesProblem(app.doc, app.names)).toBeUndefined();
    // A typed name that is the suggested name of another part after a change: the other part gives way.
    renamePart(app, "p4", "WV-001");
    chooseFluid(app, "l1", "water");
    expect(appNames(app)).toEqual(["V-003", "WV-002", "V-002", "WV-001", "V-004", "V-005"]);
    expect(namesProblem(app.doc, app.names)).toBeUndefined();
  });

  it("is one undo step, and undo brings the suggested name back", () => {
    const app = plant();
    renamePart(app, "p1", "Feed pump");
    expect(labelOf(app, app.doc.parts[0]!)).toBe("Feed pump");
    app.undo();
    expect(labelOf(app, app.doc.parts[0]!)).toBe("P-001");
    app.redo();
    expect(labelOf(app, app.doc.parts[0]!)).toBe("Feed pump");
  });

  it("is the name in the panel, in Connected to, in messages and in the comparison", () => {
    const app = plant();
    chooseFluid(app, "l1", "water");
    renamePart(app, "p2", "Isolation valve");
    app.select(["p1"]);
    const model = panel(app)!;
    if (model.kind !== "part") throw new Error(model.kind);
    expect([model.title, model.sub]).toEqual(["WP-001", "Pump"]);
    expect(model.links.map((link) => [link.label, link.type, link.fluid?.name, link.port])).toEqual([["Isolation valve", "Ball valve", "Water", "out"]]);
    expect(connectedParts(app.doc, app.names, "p2").map((link) => link.label)).toEqual(["WP-001"]);
    app.select(["l1"]);
    expect(panel(app)).toMatchObject({ kind: "line", title: "Water line", sub: "WP-001 to Isolation valve" });
    const drain = addNewState(app);
    app.showState(app.states[0]!.id);
    expect(switchPositionIn(app, drain.id, app.doc.parts[1]!)!.text).toBe("Isolation valve is now closed in State 2.");
    startCompare(app);
    expect(comparison(app)!.differences.map((d) => d.text)).toEqual(["Isolation valve: open → closed"]);
  });
});

// ----------------------------------------------------------------- fluids

describe("step 5: the fluid of a line", () => {
  /**
   * A pump feeds a junction. One branch goes through a valve to the top of a
   * tank, and the other to a gauge. A second pump takes from the bottom of the tank.
   */
  const loop = (): Document => doc({
    parts: [
      part("pump", "pump", [0, 0]), part("valve", "ball-valve", [300, 0]), part("gauge", "pressure-gauge", [150, -100]),
      part("tank", "tank", [500, 100]), part("out", "pump", [700, 300]),
    ],
    junctions: [{ id: "j", at: [150, 0] }],
    lines: [
      line("l1", port("pump", "out"), { junction: "j" }),
      line("l2", { junction: "j" }, port("valve", "a")),
      line("l3", { junction: "j" }, port("gauge", "process")),
      line("l4", port("valve", "b"), port("tank", "top")),
      line("l5", port("tank", "bottom"), port("out", "in")),
      line("l6", port("out", "out"), { point: [900, 300] }),
      line("l7", port("pump", "in"), { point: [-100, 0] }),
    ],
  });
  const fluids = (d: Document): (string | undefined)[] => d.lines.map((l) => l.fluid);

  it("spreads through junctions and through parts, and a tank stops it", () => {
    const d = loop();
    expect(connectedLines(d, "l3").map((l) => l.id).sort()).toEqual(["l1", "l2", "l3", "l4", "l7"]);
    expect(connectedLines(d, "l5").map((l) => l.id).sort()).toEqual(["l5", "l6"]);
    expect(connectedLines(d, "nothing")).toEqual([]);
    const water = setFluid(d, "l2", "water");
    expect(water.changed).toBe(5);
    expect(fluids(water.doc)).toEqual(["water", "water", "water", "water", undefined, undefined, "water"]);
    const air = setFluid(water.doc, "l6", "air");
    expect(air.changed).toBe(2);
    expect(fluids(air.doc)).toEqual(["water", "water", "water", "water", "air", "air", "water"]);
    // The same fluid again changes nothing, and no fluid takes it away from the same lines.
    expect(setFluid(air.doc, "l1", "water")).toEqual({ doc: air.doc, changed: 0 });
    expect(fluids(setFluid(air.doc, "l1", undefined).doc)).toEqual([undefined, undefined, undefined, undefined, "air", "air", undefined]);
    // The input is not changed.
    expect(fluids(d)).toEqual(Array(7).fill(undefined));
  });

  it("gives the parts on the lines the letter of the fluid, and the tank the fluid of its first connected port", () => {
    const start = settle(loop(), NAMES);
    expect(names(start)).toEqual(["P-001", "V-001", "PG-001", "TK-001", "P-002"]);
    const water = settle(setFluid(start, "l1", "water").doc, NAMES, { doc: start, names: NAMES });
    expect(names(water)).toEqual(["WP-001", "WV-001", "WPG-001", "WTK-001", "P-002"]);
    const air = settle(setFluid(water, "l5", "air").doc, NAMES, { doc: water, names: NAMES });
    // The top port of the tank comes before its bottom port, so the tank keeps W.
    expect(names(air)).toEqual(["WP-001", "WV-001", "WPG-001", "WTK-001", "AP-002"]);
  });

  it("keeps the fluid when two loose lines become one line, whichever of them has it", () => {
    const loose = (one?: string, two?: string): Document => doc({
      parts: [part("p1", "pump", [0, 0]), part("p2", "pump", [600, 0])],
      lines: [line("l1", port("p1", "out"), { point: [200, 0] }, one), line("l2", { point: [300, 0] }, port("p2", "in"), two)],
    });
    const joined = (d: Document): (string | undefined)[] => {
      const result = joinLooseEnds(d, "l1", "to", "l2", "from");
      if (!result.ok) throw new Error(result.reason);
      return result.doc.lines.map((l) => l.fluid);
    };
    expect(joined(loose(undefined, "water"))).toEqual(["water"]);
    expect(joined(loose("water"))).toEqual(["water"]);
    expect(joined(loose("air", "water"))).toEqual(["air"]);
    expect(joined(loose())).toEqual([undefined]);
  });

  it("gives a new line the fluid of what it connects to", () => {
    const app = new App();
    place(app, "pump", 0);
    place(app, "ball-valve", 200);
    place(app, "filter", 400);
    const first = join(app, port("p1", "out"), port("p2", "a"));
    expect(chooseFluid(app, first, "air")?.text).toBe("Compressed air is now the fluid of 1 line. 2 names on the drawing changed.");
    // A line from the valve, which is on an air line.
    const second = join(app, port("p2", "b"), port("p3", "in"));
    expect(app.doc.lines.find((l) => l.id === second)!.fluid).toBe("air");
    expect(appNames(app)).toEqual(["AP-001", "AV-001", "AFL-001"]);
    // A line that connects to nothing with a fluid has no fluid.
    place(app, "pump", 0, 300);
    place(app, "pump", 200, 300);
    const third = join(app, port("p4", "out"), port("p5", "in"));
    expect(app.doc.lines.find((l) => l.id === third)!.fluid).toBeUndefined();
    expect(lineTitle(app, app.doc.lines.find((l) => l.id === third)!)).toBe("Line");
    expect(lineTitle(app, app.doc.lines.find((l) => l.id === second)!)).toBe("Compressed air line");
  });

  it("gives a part that goes into a line the letter of that line", () => {
    const app = plant();
    chooseFluid(app, "l1", "water");
    const ids = idSource(app.file().lastId);
    const id = ids("part");
    const next = insertPart({ ...app.doc, parts: [...app.doc.parts, part(id, "filter", [0, 0])] }, id, "l1", [100, 0], ids)!;
    const settled = settle(next, app.names, { doc: app.doc, names: app.names });
    expect(settled.lines.map((l) => l.fluid)).toEqual(["water", "water"]);
    expect(partLabel(settled, app.names, settled.parts.find((p) => p.id === id)!)).toBe("WFL-001");
  });

  it("does not give a line with no fluid a fluid again, until its ends change", () => {
    const app = plant();
    const second = join(app, port("p2", "b"), port("p3", "a"));
    chooseFluid(app, "l1", "water");
    expect(app.doc.lines.map((l) => l.fluid)).toEqual(["water", "water"]);
    // The user takes the fluid away. A move of a part does not bring it back.
    expect(chooseFluid(app, second, "")?.text).toBe("2 lines have no fluid now. 3 names on the drawing changed.");
    app.commit(moveItems(app.doc, { parts: ["p3"], junctions: [], lines: [] }, [0, 40]));
    expect(app.doc.lines.map((l) => l.fluid)).toEqual([undefined, undefined]);
  });

  it("says how many lines changed, is one undo step, and goes back with Undo", () => {
    const app = plant();
    join(app, port("p2", "b"), port("p3", "a"));
    const before = app.drawing;
    const change = chooseFluid(app, "l1", "water")!;
    expect(change.text).toBe("Water is now the fluid of 2 lines. 3 names on the drawing changed.");
    expect(appNames(app)).toEqual(["WP-001", "WV-001", "WV-002", "PG-001"]);
    expect(change.current()).toBe(true);
    change.undo();
    expect(app.drawing).toBe(before);
    expect(appNames(app)).toEqual(["P-001", "V-001", "V-002", "PG-001"]);
    app.redo();
    expect(appNames(app)).toEqual(["WP-001", "WV-001", "WV-002", "PG-001"]);
    // The same fluid again, and a fluid that the drawing does not have: nothing happens.
    expect(chooseFluid(app, "l1", "water")).toBeNull();
    expect(chooseFluid(app, "l1", "missing")).toBeNull();
    expect(chooseFluid(app, "l9", "water")).toBeNull();
    // After another change, the Undo of the message does nothing.
    place(app, "pump", 900);
    expect(change.current()).toBe(false);
    change.undo();
    expect(app.doc.parts).toHaveLength(5);
  });

  it("lists the fluids for a line, with the fluid that the line has", () => {
    const app = plant();
    expect(fluidChoices(app, app.doc.lines[0]!)).toEqual([
      { id: "", label: "Not set", current: true }, ...NEW_DRAWING_FLUIDS.map((f) => ({ id: f.id, label: f.name, current: false })),
    ]);
    chooseFluid(app, "l1", "air");
    expect(fluidChoices(app, app.doc.lines[0]!).filter((c) => c.current).map((c) => c.id)).toEqual(["air"]);
    expect(fluidRows(app).map((row) => [row.fluid.name, row.fluid.letter, row.lines])).toEqual(NEW_DRAWING_FLUIDS.map((f) => [f.name, f.letter, f.id === "air" ? 1 : 0]));
  });
});

// --------------------------------------------------------------- settings

describe("step 5: the settings of the names", () => {
  it("shows the letters of each part type with an example, and applies an edit to the drawing", () => {
    const app = plant();
    chooseFluid(app, "l1", "water");
    const first = nameSettings(app);
    expect(first.styles.map((s) => [s.name, s.current])).toEqual([["FluidDraw", true], ["ISA", false], ["ISO", false]]);
    expect(first.edited).toBe(false);
    expect(first.rows.find((r) => r.type.type === "ball-valve")).toMatchObject({ letters: "V", example: "WV-001", edited: false, note: "" });
    const outcome = setTypeLetters(app, "ball-valve", " XV ");
    expect(outcome).toMatchObject({ names: 2 });
    expect(appNames(app)).toEqual(["WP-001", "WXV-001", "XV-002", "PG-001"]);
    expect(nameSettings(app).rows.find((r) => r.type.type === "ball-valve")).toMatchObject({ letters: "XV", example: "WXV-001", edited: true });
    expect(nameSettings(app).edited).toBe(true);
    expect(app.naming.letters).toEqual({ "ball-valve": "XV" });
    // Letters that are not allowed change nothing.
    expect(setTypeLetters(app, "ball-valve", "")).toBe("empty");
    expect(setTypeLetters(app, "ball-valve", "X V")).toBe("space");
    expect(setTypeLetters(app, "ball-valve", "ABCDEFG")).toBe("long");
    expect(setTypeLetters(app, "ball-valve", "XV")).toBeNull();
    // One undo step, and the default letters come back with one command.
    app.undo();
    expect(appNames(app)).toEqual(["WP-001", "WV-001", "V-002", "PG-001"]);
    app.redo();
    expect(useDefaultLetters(app)).toMatchObject({ names: 2 });
    expect(app.naming).toEqual(NEW_DRAWING_NAMING);
    expect(useDefaultLetters(app)).toBeNull();
  });

  it("changes the style: ISA and ISO names have no letter of the fluid", () => {
    const app = plant();
    chooseFluid(app, "l1", "water");
    setTypeLetters(app, "pump", "PP");
    expect(chooseNameStyle(app, "isa")).toMatchObject({ names: 4 });
    expect(appNames(app)).toEqual(["P-001", "HV-001", "HV-002", "PI-001"]);
    expect(nameSettings(app).rows.filter((r) => r.note !== "").map((r) => [r.type.type, r.note])).toEqual([
      ["pump", "Not from ISA-5.1"], ["aodd-pump", "Not from ISA-5.1"], ["tank", "Not from ISA-5.1"],
      ...["filter","last-chance-filter","water-softener","reverse-osmosis-unit","check-valve","conductivity-sensor","flexible-hose","hose-reel","pipe-cap","reducer","off-page-connector","qd-coupling","orifice","muffler"]
        .map(type => [type,"Not from ISA-5.1"]),
    ]);
    expect(chooseNameStyle(app, "iso")).toMatchObject({ names: 4 });
    // In ISO, every valve has the letter V. The valve whose name would repeat gets the next number.
    expect(appNames(app)).toEqual(["0P1", "0V1", "0V2", "0Z1"]);
    expect(nameSettings(app).about).toContain("Not checked against the standard");
    expect(chooseNameStyle(app, "isa")).not.toBeNull();
    expect(chooseNameStyle(app, "isa")).toBeNull();
    expect(chooseNameStyle(app, "din")).toBeNull();
    app.undo(); app.undo(); app.undo();
    expect(appNames(app)).toEqual(["WPP-001", "WV-001", "V-002", "PG-001"]);
  });

  it("shows what a new number range does before it applies, and applies it as one undo step", () => {
    const app = plant();
    expect(numberSettings(app)).toMatchObject({ area: 0, preview: null, example: "WV-001" });
    expect(numberSettings(app).ranges.map((r) => r.label).slice(0, 3)).toEqual(["0XX", "1XX", "2XX"]);
    renamePart(app, "p4", "Gauge");
    expect(numberSettings(app, 1)).toMatchObject({ area: 0, example: "WV-101", preview: { count: 3, first: { from: "P-001", to: "P-101" } } });
    expect(appNames(app)).toEqual(["P-001", "V-001", "V-002", "Gauge"]);
    expect(chooseArea(app, 1)).toMatchObject({ names: 3 });
    expect(appNames(app)).toEqual(["P-101", "V-101", "V-102", "Gauge"]);
    expect(chooseArea(app, 1)).toBeNull();
    app.undo();
    expect(appNames(app)).toEqual(["P-001", "V-001", "V-002", "Gauge"]);
  });

  it("numbers all parts again as one undo step", () => {
    const app = new App();
    place(app, "ball-valve", 600);
    place(app, "ball-valve", 300);
    place(app, "ball-valve", 0);
    expect(appNames(app)).toEqual(["V-001", "V-002", "V-003"]);
    expect(numberPartsAgain(app)).toMatchObject({ names: 2 });
    expect(appNames(app)).toEqual(["V-003", "V-002", "V-001"]);
    expect(numberPartsAgain(app)).toBeNull();
    app.undo();
    expect(appNames(app)).toEqual(["V-001", "V-002", "V-003"]);
    expect(app.canUndo).toBe(true);
  });

  it("changes the letter and the name of a fluid", () => {
    const app = plant();
    chooseFluid(app, "l1", "water");
    expect(setFluidLetter(app, "water", "H")).toMatchObject({ names: 2 });
    expect(appNames(app)).toEqual(["HP-001", "HV-001", "V-002", "PG-001"]);
    expect(setFluidLetter(app, "water", "")).toBe("empty");
    expect(setFluidLetter(app, "water", "WXYZ")).toBe("long");
    expect(setFluidLetter(app, "water", "H")).toBeNull();
    expect(setFluidName(app, "water", "Hot water")).toMatchObject({ names: 0 });
    expect(lineTitle(app, app.doc.lines[0]!)).toBe("Hot water line");
    expect(setFluidName(app, "water", " ")).toBe("empty");
    expect(setFluidName(app, "water", "compressed AIR")).toBe("taken");
    // A fluid with no letter of its own: two prefixes become one, and the names stay different.
    place(app, "pump", 900);
    expect(appNames(app)).toEqual(["HP-001", "HV-001", "V-002", "PG-001", "P-001"]);
    expect(setFluidLetter(app, "water", "P")).not.toBeNull();
    expect(namesProblem(app.doc, app.names)).toBeUndefined();
    for (let i = 0; i < 4; i++) app.undo();
    expect(appNames(app)).toEqual(["WP-001", "WV-001", "V-002", "PG-001"]);
    expect(app.fluids).toEqual(NEW_DRAWING_FLUIDS);
  });
});

// -------------------------------------------------------------- compare

describe("step 5: review of the interface", () => {
  it("returns to the state that was open before the comparison", () => {
    const app = plant();
    const drain = addNewState(app);
    setPositions(app, [app.doc.parts[1]!], () => "closed");
    const first = app.states[0]!.id;
    // From the Default State: the comparison shows the second state, and Done returns to the Default State.
    app.showState(first);
    expect(startCompare(app)).toBe(true);
    expect(app.stateId).toBe(drain.id);
    expect(endCompare(app)).toBe(true);
    expect(app.stateId).toBe(first);
    // From another state: that state stays.
    app.showState(drain.id);
    startCompare(app);
    endCompare(app);
    expect(app.stateId).toBe(drain.id);
    expect(endCompare(app)).toBe(false);
  });
});

// ------------------------------------------------------- earlier letters

describe("the letters of a new drawing and of an earlier one", () => {
  const water = (id: string, from: string, port: string, to: string, at: string) => ({ ...line(id, port_(from, port), port_(to, at)), fluid: "water" });
  const port_ = (part: string, port: string) => ({ part, port });
  const earlier = () => opened(JSON.stringify({ format: "fluiddraw", version: 1, title: "Earlier",
    parts: [{ id: "p1", type: "pump", at: [0, 0] }, { id: "p2", type: "ball-valve", at: [200, 0] }, { id: "p3", type: "pressure-gauge", at: [0, 200] }, { id: "p4", type: "ball-valve", name: "Drain", at: [400, 0] }],
    lines: [water("l1", "p1", "out", "p2", "a")] }));

  it("names water pumps WP, water valves WV, air valves AV and air solenoid valves ASV", () => {
    const example = (type: string, fluids = BUILT_IN_FLUIDS) => exampleName({ fluids, naming: NEW_DRAWING_NAMING }, type);
    const air = [BUILT_IN_FLUIDS[1]!];
    expect(["pump", "aodd-pump", "ball-valve", "automated-ball-valve", "three-way-ball-valve", "relief-valve"].map((t) => example(t))).toEqual(["WP-001", "WP-001", "WV-001", "WV-001", "WV-001", "WRV-001"]);
    expect(["ball-valve", "solenoid-valve", "relief-valve", "orifice", "muffler"].map((t) => example(t, air))).toEqual(["AV-001", "ASV-001", "ARV-001", "OR-001", "MUF-001"]);
  });

  it("keeps every name of an earlier drawing when a new part gets the present letters", () => {
    const app = new App(); app.load(earlier());
    const before = ["WPU-001", "WBV-001", "PG-001", "Drain"], text = write(app.file());
    expect(appNames(app)).toEqual(before);
    // A change that adds no part leaves the letters as they are.
    app.commit(setPartName(app.doc, "p4", "Drain 2")); app.undo();
    expect(app.naming.style).toBe("fluiddraw");
    place(app, "ball-valve", 900);
    expect(appNames(app)).toEqual([...before, "V-001"]);
    expect(app.doc.parts.map((p) => p.name)).toEqual(["WPU-001", "WBV-001", undefined, "Drain", undefined]);
    const again = new App(); again.load(opened(write(app.file())));
    expect(appNames(again)).toEqual(appNames(app));
    app.undo();
    expect(write(app.file()).replace(/"lastId".*/, "")).toBe(text.replace(/"lastId".*/, ""));
  });

  it("gives a new check valve CV, and keeps the name WCK-001 of one in an earlier drawing", () => {
    const app = new App();
    app.load(opened(JSON.stringify({ format: "fluiddraw", version: 1, title: "Second", library: { naming: { style: "fluiddraw-2" } },
      parts: [{ id: "p1", type: "pump", at: [0, 0] }, { id: "p2", type: "check-valve", at: [200, 0] }],
      lines: [water("l1", "p1", "out", "p2", "in")] })));
    expect(appNames(app)).toEqual(["WP-001", "WCK-001"]);
    place(app, "check-valve", 900);
    expect(appNames(app)).toEqual(["WP-001", "WCK-001", "CV-001"]);
    expect(app.naming.style).toBe("fluiddraw-3");
    const example = exampleName({ fluids: BUILT_IN_FLUIDS, naming: NEW_DRAWING_NAMING }, "check-valve");
    expect(example).toBe("CV-001");
  });

  it("does the same for a program that edits the file, and leaves ISA names alone", () => {
    const add = [{ op: "add_part", type: "pump", at: [0, 400] }], result = operations(earlier(), add);
    if (!result.ok) throw Error(result.message);
    expect(names(result.file.doc, result.file)).toEqual(["WPU-001", "WBV-001", "PG-001", "Drain", "P-001"]);
    const isa = operations({ ...earlier(), naming: { ...DEFAULT_NAMING, style: "isa" } }, add);
    if (!isa.ok) throw Error(isa.message);
    expect(isa.file.naming.style).toBe("isa");
    expect(isa.file.doc.parts[0]!.name).toBeUndefined();
  });

  it("lists the earlier letters in the settings only for a drawing that uses them", () => {
    const app = new App(); app.load(earlier());
    expect(nameSettings(app).styles.map((s) => s.id)).toEqual(["fluiddraw", "fluiddraw-3", "isa", "iso"]);
    chooseNameStyle(app, "fluiddraw-3");
    expect(appNames(app)).toEqual(["WP-001", "WV-001", "PG-001", "Drain"]);
    expect(nameSettings(app).styles.map((s) => s.id)).toEqual(["fluiddraw-3", "isa", "iso"]);
  });
});

// ------------------------------------------------------------------ files

describe("step 5: names and fluids in the file", () => {
  it("writes the number, the typed name, the fluid of a line, the fluids and the naming, and reads them back", () => {
    const app = plant();
    chooseFluid(app, "l1", "air");
    renamePart(app, "p3", 'Drain "A" <b>');
    setTypeLetters(app, "pressure-gauge", "PI");
    chooseArea(app, 1);
    setFluidLetter(app, "water", "H");
    const text = write(app.file());
    expect(text).toContain('    {"id": "water", "name": "Water", "letter": "H"},\n    {"id": "air", "name": "Compressed air", "letter": "A"},\n');
    expect(text).toContain('    {"id": "p1", "type": "pump", "number": 1, "at": [0, 0]},\n');
    expect(text).toContain('    {"id": "p3", "type": "ball-valve", "number": 2, "name": "Drain \\"A\\" <b>", "at": [400, 0]},\n');
    expect(text).toContain('"bends": [], "fluid": "air"}\n');
    expect(text).toContain('  "library": {"types": [], "symbols": [], "naming": {"style": "fluiddraw-3", "letters": {"pressure-gauge": "PI"}, "area": 1}}\n');
    const file = opened(text);
    expect(write(file)).toBe(text);
    expect(file.naming).toEqual({ style: "fluiddraw-3", letters: { "pressure-gauge": "PI" }, area: 1 });
    const again = new App();
    again.load(file);
    expect(appNames(again)).toEqual(["AP-101", "AV-101", 'Drain "A" <b>', "PI-101"]);
    expect(again.drawing.doc).toBe(file.doc);                   // a file that was read needs no new numbers
    // Undo of each change goes back to the plain drawing, and the file says so.
    for (let i = 0; i < 5; i++) app.undo();
    const plain = write(app.file());
    expect(plain).toContain('"naming": {"style": "fluiddraw-3"}}');
    expect(plain).not.toContain('"fluid"');
    expect(plain).not.toContain('"name": "Drain');
  });

  it("writes the style of the names only when it is not the FluidDraw style", () => {
    const app = plant();
    chooseNameStyle(app, "isa");
    const text = write(app.file());
    expect(text).toContain('"naming": {"style": "isa"}}');
    const again = new App();
    again.load(opened(text));
    expect(appNames(again)).toEqual(["P-001", "HV-001", "HV-002", "PI-001"]);
  });

  it("opens an old file: every part gets the lowest free number, and a number in the file stays", () => {
    const file = opened(`{"format": "fluiddraw", "version": 1,
      "parts": [
        {"id": "a", "type": "ball-valve", "at": [0, 0]},
        {"id": "b", "type": "ball-valve", "at": [100, 0], "number": 1},
        {"id": "c", "type": "ball-valve", "at": [200, 0]},
        {"id": "d", "type": "pump", "at": [300, 0], "number": 12}
      ]}`);
    expect(numbers(file.doc)).toEqual([2, 1, 3, 12]);
    expect(names(file.doc, file)).toEqual(["BV-002", "BV-001", "BV-003", "PU-012"]);
    expect(file.fluids).toEqual(BUILT_IN_FLUIDS);
    expect(file.naming).toEqual(DEFAULT_NAMING);
    const text = write(file);
    expect(write(opened(text))).toBe(text);
  });

  it("keeps the list of fluids that the file declares", () => {
    const file = opened(`{"format": "fluiddraw", "version": 1,
      "fluids": [{"id": "oil", "name": "Hydraulic oil", "letter": "H", "color": "#b7791f"}, {"id": "air", "name": "Shop air", "letter": "SA"}],
      "parts": [{"id": "p1", "type": "pump", "at": [0, 0]}],
      "lines": [{"id": "l1", "from": {"part": "p1", "port": "out"}, "to": {"point": [100, 0]}, "fluid": "oil"}]}`);
    expect(file.fluids.map((f) => [f.id, f.name, f.letter, f.color])).toEqual([
      ["oil", "Hydraulic oil", "H", "#b7791f"], ["air", "Shop air", "SA", undefined],
    ]);
    expect(names(file.doc, file)).toEqual(["HPU-001"]);
  });

  const base = (change: (d: any) => void): string => {
    const data = {
      format: "fluiddraw", version: 1,
      fluids: [{ id: "water", name: "Water", letter: "W" }],
      parts: [{ id: "p1", type: "pump", number: 1, at: [0, 0] }, { id: "p2", type: "ball-valve", number: 1, at: [200, 0] }],
      lines: [{ id: "l1", from: { part: "p1", port: "out" }, to: { part: "p2", port: "a" }, bends: [], fluid: "water" }],
      library: { types: [], symbols: [], naming: {} },
    };
    change(data);
    return JSON.stringify(data);
  };
  const refusals: [string, (d: any) => void, string[]][] = [
    ["a number that is not a whole number", (d) => { d.parts[0].number = 1.5; },
      ['part "p1": "number" is 1.5, but it must be a whole number from 1 to 99999. Remove "number", and the part gets the lowest free number.']],
    ["a number of 0", (d) => { d.parts[0].number = 0; },
      ['part "p1": "number" is 0, but it must be a whole number from 1 to 99999. Remove "number", and the part gets the lowest free number.']],
    ["a number as text", (d) => { d.parts[1].number = "1"; },
      ['part "p2": "number" is "1", but it must be a whole number from 1 to 99999. Remove "number", and the part gets the lowest free number.']],
    ["a name that is not text", (d) => { d.parts[0].name = 7; },
      ['part "p1": "name" is 7, but it must be text in double quotes, for example "MAIN-PUMP". Remove "name" to use the suggested name.']],
    ["an empty name", (d) => { d.parts[0].name = "  "; },
      ['part "p1": the name is empty. Give the part a name, or remove "name" to use the suggested name.']],
    ["a long name", (d) => { d.parts[0].name = "x".repeat(41); },
      ['part "p1": the name has 41 characters. Use 40 characters or fewer.']],
    ["a name with a space at its end", (d) => { d.parts[0].name = "Pump "; },
      ['part "p1": the name "Pump " has a space at an end, or a character that cannot be shown. Remove it.']],
    ["two parts with the same number and letters", (d) => { d.parts.push({ id: "p3", type: "ball-valve", number: 1, at: [400, 0] }); d.lines.push({ id: "l2", from: { part: "p2", port: "b" }, to: { part: "p3", port: "a" }, fluid: "water" }); },
      ['The name "WBV-001" is used twice: by the parts "p2" and "p3". Every part needs its own name. Change the "number" or the "name" of all but one, or remove "number" there.']],
    ["a typed name that is the name of another part", (d) => { d.parts[0].name = "wbv-001"; },
      ['The name "wbv-001" is used twice: by the parts "p1" and "p2". Every part needs its own name. Change the "number" or the "name" of all but one, or remove "number" there.']],
    ["a line with a fluid that the file does not have", (d) => { d.lines[0].fluid = "oil"; },
      ['line "l1": "fluid" is "oil", but the drawing has no such fluid. The fluids are "water". Add the fluid to "fluids", or remove "fluid" from the line.']],
    ["a fluid that is not text", (d) => { d.lines[0].fluid = 3; },
      ['line "l1": "fluid" is 3, but the drawing has no such fluid. The fluids are "water". Add the fluid to "fluids", or remove "fluid" from the line.']],
    ["a fluid with no letter", (d) => { delete d.fluids[0].letter; },
      ['fluid "water": has no "letter". Add the letter that starts the names of its parts, for example "letter": "W".']],
    ["a fluid with a long letter", (d) => { d.fluids[0].letter = "WATER"; },
      ['fluid "water": "letter" is "WATER", but it must be text of 1 to 3 characters with no spaces, for example "W".']],
    ["a fluid with no name", (d) => { d.fluids[0].name = ""; },
      ['fluid "water": "name" is "", but it must be text of 1 to 60 characters, for example "Water".']],
    ["a fluid with a colour that is no colour", (d) => { d.fluids[0].color = "url(x)"; },
      ['fluid "water": "color" is "url(x)", but it must be a color such as "#2b6cb0". Remove "color", and FluidDraw chooses the color.']],
    ["two fluids with one ID", (d) => { d.fluids.push({ id: "water", name: "More water", letter: "M" }); },
      ['The fluid ID "water" is used twice. Every fluid needs its own ID. Change all but one.']],
    ["a name style that FluidDraw does not have", (d) => { d.library.naming = { style: "din" }; },
      ['"library": "naming": "style" is "din", but this FluidDraw has no such name style. The name styles are "fluiddraw", "fluiddraw-2", "fluiddraw-3", "isa" and "iso". Remove "style" to use "fluiddraw".']],
    ["letters for a part type that FluidDraw does not have", (d) => { d.library.naming = { letters: { strainer: "ST" } }; },
      [expect.stringContaining('"library": "naming": "letters" names the part type "strainer", but this FluidDraw has no such part type.') as unknown as string]],
    ["letters with a space", (d) => { d.library.naming = { letters: { pump: "P U" } }; },
      ['"library": "naming": the letters for "pump" are "P U", but they must be text of 1 to 6 characters with no spaces, for example "BV".']],
    ["a number range that is not a digit", (d) => { d.library.naming = { area: 12 }; },
      ['"library": "naming": "area" is 12, but it must be a whole number from 0 to 9. It is the first digit of every number: 1 gives 101.']],
    ["a naming that is not an object", (d) => { d.library.naming = "isa"; },
      ['"library": "naming" must be an object such as {} or {"style": "isa"}, but it is "isa".']],
  ];
  it.each(refusals)("refuses %s, and says which part or line and what to do", (_name, change, problems) => {
    expect(problemsOf(base(change))).toEqual(problems);
  });

  it("opens the file that the refusals start from", () => {
    const file = opened(base(() => {}));
    expect(names(file.doc, file)).toEqual(["WPU-001", "WBV-001"]);
  });

  it("writes a new drawing with the built-in fluids and the default naming", () => {
    const file = newSchematic();
    expect([file.fluids, file.naming]).toEqual([NEW_DRAWING_FLUIDS, NEW_DRAWING_NAMING]);
    expect(opened(write(file))).toEqual(file);
  });

  it("never changes its input", () => {
    const d = deepFreeze(doc({
      parts: [part("a", "ball-valve", [0, 0]), part("b", "ball-valve", [200, 0])],
      lines: [line("l1", port("a", "b"), port("b", "a"))],
    }));
    const numbered = deepFreeze(settle(d, NAMES));
    const water = deepFreeze(setFluid(numbered, "l1", "water").doc);
    deepFreeze(settle(water, NAMES, { doc: numbered, names: NAMES }));
    deepFreeze(numberAgain(water, NAMES));
    deepFreeze(setPartName(water, "a", "X"));
    expect(numbers(d)).toEqual([undefined, undefined]);
  });
});
