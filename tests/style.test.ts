// Step 4: the symbol style of a drawing. The style is one field of the
// drawing. A change of the style changes no part, no line and no state.

import { beforeAll, describe, expect, it } from "vitest";
import type { Document, PartTypeId, StyleId } from "../src/core/model";
import { findLine, findPart } from "../src/core/model";
import { linesAt } from "../src/core/connect";
import { addLine, insertPart, teePart } from "../src/core/edit";
import type { IdSource } from "../src/core/edit";
import { newSchematic, read, write } from "../src/core/file";
import { partPorts } from "../src/core/geometry";
import { partType, partTypes } from "../src/core/parts";
import { lineRoute } from "../src/core/route";
import { App } from "../src/editor/app";
import { newPart } from "../src/editor/drag-parts";
import { addNewState, setPositions } from "../src/editor/state-actions";
import { chooseStyle, styleChoices } from "../src/editor/style-actions";
import { doc, part, routeProblem } from "./helpers";

beforeAll(() => {
  // The page draws on animation frames. A test has none.
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 1;
});

const fresh = (): IdSource => { let n = 0; return () => `n${++n}`; };
const opened = (text: string) => {
  const result = read(text);
  if (!result.ok) throw new Error(result.problems.join("\n"));
  return result.file;
};
const problems = (text: string): readonly string[] => {
  const result = read(text);
  return result.ok ? [] : result.problems;
};
const withStyle = (style: string): string => `{"format": "fluiddraw", "version": 1, "style": ${style}}`;

function place(app: App, type: PartTypeId, x: number, y = 0): string {
  const made = newPart(app, type);
  app.commit(made.plan([x, y], false).commit(), [made.id]);
  return made.id;
}

/** Give a pump or a valve its second position in the state that the page shows. */
const stop = (app: App, id: string): void => {
  const found = findPart(app.doc, id)!;
  setPositions(app, [found], () => partType(found.type).positions![1]!.id);
};

/** One part of each type, 100 apart. */
function plant(): App {
  const app = new App();
  partTypes.forEach((type, i) => place(app, type.type, i * 100));
  app.select([]);
  return app;
}

describe("step 4: the style in the file", () => {
  it("writes the style of a new drawing as \"custom\", after the title", () => {
    const lines = write(newSchematic()).split("\n");
    expect(lines.slice(0, 5)).toEqual(["{", '  "format": "fluiddraw",', '  "version": 1,', '  "title": "Untitled",', '  "style": "custom",']);
  });

  it.each(["custom", "iso1219", "isa"] as const)("keeps the style \"%s\" through write and read", (style) => {
    const text = write({ ...newSchematic(), style });
    expect(text).toContain(`\n  "style": "${style}",\n`);
    expect(opened(text).style).toBe(style);
    expect(write(opened(text))).toBe(text);
  });

  it("opens a file with no style as \"custom\"", () => {
    expect(opened('{"format": "fluiddraw", "version": 1}').style).toBe("custom");
  });

  it("gives a clear problem for a style that it does not have, and does not open the file", () => {
    expect(problems(withStyle('"din"'))).toEqual([
      '"style" is "din", but this FluidDraw has no such symbol style. The symbol styles are "custom", "iso1219" and "isa". Remove "style" to use "custom".',
    ]);
    // The ID is exact. A name of a style, or other letter case, is not an ID.
    for (const wrong of ['"ISO 1219"', '"ISA"', '"Custom"', '""']) expect(problems(withStyle(wrong))).toHaveLength(1);
  });

  it("gives a problem for a style that is not text", () => {
    for (const wrong of ["7", "null", "true", '["isa"]', '{"id": "isa"}']) {
      const found = problems(withStyle(wrong));
      expect(found, wrong).toHaveLength(1);
      expect(found[0]).toContain('"style"');
    }
  });

  it("puts no symbol into the file", () => {
    const app = plant();
    chooseStyle(app, "iso1219");
    const text = write(app.file());
    expect(text).not.toMatch(/shapes|polygon|polyline|radius|sources|not checked/);
    expect(opened(text).library).toEqual(newSchematic().library);
  });
});

describe("step 4: the choice of the style on the page", () => {
  it("lists the three styles and marks the style of the drawing", () => {
    const app = new App();
    expect(styleChoices(app).map((choice) => [choice.id, choice.name, choice.current])).toEqual([
      ["custom", "FluidDraw", true], ["iso1219", "ISO 1219", false], ["isa", "ISA-5.1", false],
    ]);
    chooseStyle(app, "isa");
    expect(styleChoices(app).filter((choice) => choice.current).map((choice) => choice.id)).toEqual(["isa"]);
  });

  it("changes the style as one undo step, and changes nothing else", () => {
    const app = plant();
    addNewState(app);
    stop(app, "p1");
    const before = { doc: app.doc, states: app.states, shown: app.stateId, file: write(app.file()) };

    expect(chooseStyle(app, "iso1219")).toBe(true);
    expect(app.style).toBe("iso1219");
    // The same objects: no part, line or state was made again.
    expect(app.doc).toBe(before.doc);
    expect(app.states).toBe(before.states);
    expect(app.stateId).toBe(before.shown);
    expect(write(app.file())).toBe(before.file.replace('"style": "custom"', '"style": "iso1219"'));

    app.undo();
    expect(app.style).toBe("custom");
    expect(write(app.file())).toBe(before.file);
    app.redo();
    expect(app.style).toBe("iso1219");
    // One step back is the style, the next step back is the position of the pump.
    app.undo();
    app.undo();
    expect(app.style).toBe("custom");
    expect(app.states.map((s) => s.set["p1"])).toEqual(["running", undefined]);
  });

  it("does nothing for the style that the drawing has, and for a style that does not exist", () => {
    const app = plant();
    const steps = (): number => { let n = 0; while (app.canUndo) { app.undo(); n++; } for (let i = 0; i < n; i++) app.redo(); return n; };
    const count = steps();
    expect(chooseStyle(app, "custom")).toBe(false);
    expect(chooseStyle(app, "din")).toBe(false);
    expect(chooseStyle(app, "")).toBe(false);
    expect(app.style).toBe("custom");
    expect(steps()).toBe(count);
  });

  it("keeps the style through the edits that follow, and through save and open", () => {
    const app = plant();
    chooseStyle(app, "isa");
    place(app, "filter", 0, 200);
    stop(app, "p3");
    addNewState(app);
    expect(app.style).toBe("isa");
    const again = new App();
    again.load(opened(write(app.file())));
    expect(again.style).toBe("isa");
    expect(again.canUndo).toBe(false);
    // A new drawing starts in the FluidDraw style again.
    again.load(newSchematic());
    expect(again.style).toBe("custom");
  });

  it("keeps every connection and every route when the style changes", () => {
    const app = new App();
    const pump = place(app, "pump", 0), meter = place(app, "flow-meter", 200), tank = place(app, "tank", 400, 100);
    let next = addLine(app.doc, "l1", { part: pump, port: "out" }, { part: meter, port: "in" });
    if (!next.ok) throw new Error(next.reason);
    next = addLine(next.doc, "l2", { part: meter, port: "out" }, { part: tank, port: "top" });
    if (!next.ok) throw new Error(next.reason);
    app.commit(next.doc, []);
    const routes = (): string => JSON.stringify(app.doc.lines.map((line) => lineRoute(app.doc, line)));
    const ports = (): string => JSON.stringify(app.doc.parts.map((p) => partPorts(p)));
    const was = { routes: routes(), ports: ports() };
    for (const style of ["iso1219", "isa", "custom"] as StyleId[]) {
      chooseStyle(app, style);
      expect(routes()).toBe(was.routes);
      expect(ports()).toBe(was.ports);
    }
  });
});

describe("step 4: the new part types in the edits of step 1", () => {
  // pump -> valve on one line, 400 apart
  const straight = doc({
    parts: [part("pump", "pump", [0, 0]), part("valve", "ball-valve", [400, 0])],
    lines: [{ id: "l1", from: { part: "pump", port: "out" }, to: { part: "valve", port: "a" }, bends: [] }],
  });
  const withPart = (type: PartTypeId): Document => doc({ ...straight, parts: [...straight.parts, part("new", type, [200, 60])] });
  const clean = (d: Document): void => {
    for (const line of d.lines) expect(routeProblem(lineRoute(d, line)), line.id).toBeUndefined();
  };

  it.each(["solenoid-valve", "check-valve", "relief-valve", "pressure-reducing-valve", "flow-meter", "filter"] as const)("puts a %s into a line", (type) => {
    const next = insertPart(withPart(type), "new", "l1", [200, 0], fresh());
    expect(next).toBeDefined();
    const placed = findPart(next!, "new")!;
    expect(placed.at).toEqual([200, 0]);
    expect(placed.angle).toBe(0);
    const [first, second] = partType(type).ports.map((port) => port.name) as [string, string];
    // The first port faces the start of the line, so the flow goes in at the inlet.
    expect(findLine(next!, "l1")!.to).toEqual({ part: "new", port: first });
    expect(linesAt(next!, { part: "new", port: second })).toHaveLength(1);
    expect(lineRoute(next!, findLine(next!, "l1")!)).toEqual([[20, 0], [180, 0]]);
    clean(next!);
  });

  it.each(["temperature-gauge", "pressure-gauge"] as const)("connects a %s to a line with a tee", (type) => {
    const next = teePart(withPart(type), "new", "l1", [200, 0], fresh());
    expect(next).toBeDefined();
    const placed = findPart(next!, "new")!;
    // The gauge is below the line, so it turns to put its port at the top.
    expect(placed.angle).toBe(180);
    expect(next!.junctions.map((j) => j.at)).toEqual([[200, 0]]);
    expect(partPorts(placed)[0]!.at).toEqual([200, 40]);
    clean(next!);
  });

  it("does not put a tank or a gauge into a line as a two-port part", () => {
    for (const type of ["tank", "temperature-gauge"] as const) {
      expect(insertPart(withPart(type), "new", "l1", [200, 0], fresh())).toBeUndefined();
    }
    expect(teePart(withPart("tank"), "new", "l1", [200, 0], fresh())).toBeUndefined();
  });

  it("connects a line to each of the four ports of a tank with a clean route", () => {
    for (const port of partType("tank").ports) {
      const d = doc({ parts: [part("tank", "tank", [0, 0]), part("pump", "pump", [200, 200])] });
      const next = addLine(d, "l1", { part: "tank", port: port.name }, { part: "pump", port: "in" });
      if (!next.ok) throw new Error(next.reason);
      const route = lineRoute(next.doc, findLine(next.doc, "l1")!);
      expect(route[0]).toEqual(port.at);
      expect(routeProblem(route), port.name).toBeUndefined();
    }
  });

  it("gives a new part with positions its first position in the Default State, and no entry to a part without", () => {
    const app = plant();
    const set = app.states[0]!.set;
    const types = Object.fromEntries(app.doc.parts.map((p) => [p.id, p.type]));
    expect(Object.fromEntries(Object.entries(set).map(([id, position]) => [types[id], position]))).toEqual({
      "pump": "running", "aodd-pump": "running", "three-way-ball-valve": "a", "ball-valve": "open", "automated-ball-valve": "open", "solenoid-valve": "closed", "relief-valve": "closed", "qd-coupling": "connected", "flexible-hose": "connected",
    });
  });
});
