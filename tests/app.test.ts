// Step 2: the page state and the file. IDs go on after a reload and after an
// undo, and data that this version does not know stays through edits, undo and redo.

import { beforeAll, describe, expect, it } from "vitest";
import type { Document } from "../src/core/model";
import { deleteItems, moveItems } from "../src/core/edit";
import type { Schematic } from "../src/core/file";
import { read, write } from "../src/core/file";
import { App } from "../src/editor/app";
import { newPart } from "../src/editor/drag-parts";
import type { PartTypeId } from "../src/core/model";

beforeAll(() => {
  // The page draws on animation frames. A test has none.
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 1;
});

/** Put a part on the page as the parts panel does. Gives its ID. */
function place(app: App, type: PartTypeId, x: number): string {
  const fresh = newPart(app, type);
  app.commit(fresh.plan([x, 0], false).commit(), [fresh.id]);
  return fresh.id;
}

/** Save the drawing and open it in a new page, as a reload does. */
function reload(app: App): App {
  const result = read(write(app.file()));
  if (!result.ok) throw new Error(result.problems.join("\n"));
  const next = new App();
  next.load(result.file);
  return next;
}

const idsOf = (doc: Document): string[] => [...doc.parts, ...doc.junctions, ...doc.lines].map((item) => item.id);

describe("step 2: IDs after a reload and an undo", () => {
  it("never gives the ID of a deleted part to a new part, also after a reload", () => {
    const app = new App();
    expect([place(app, "pump", 0), place(app, "ball-valve", 200), place(app, "pump", 400)]).toEqual(["p1", "p2", "p3"]);
    app.commit(deleteItems(app.doc, { parts: ["p3"], junctions: [], lines: [] }), []);
    expect(app.file().lastId).toEqual({ part: 3, junction: 0, line: 0, state: 1 });

    const again = reload(app);
    expect(idsOf(again.doc)).toEqual(["p1", "p2"]);
    expect(place(again, "pump", 400)).toBe("p4");
    expect(reload(again).file().lastId.part).toBe(4);
  });

  it("does not lower the last ID on undo, so a saved revision never sees an ID twice", () => {
    const app = new App();
    place(app, "pump", 0);
    place(app, "pump", 200);
    app.undo();
    expect(idsOf(app.doc)).toEqual(["p1"]);
    expect(app.file().lastId.part).toBe(2);
    // The drawing is saved in this state and opened again.
    const again = reload(app);
    expect(again.canUndo).toBe(false);
    expect(place(again, "ball-valve", 200)).toBe("p3");
    // Undo and redo in the first page still give the old part its old ID.
    app.redo();
    expect(idsOf(app.doc)).toEqual(["p1", "p2"]);
    expect(place(app, "pump", 400)).toBe("p3");
  });

  it("counts a part that was dragged and not placed, so the number only goes up", () => {
    const app = new App();
    newPart(app, "pump");               // the drag ended outside the page
    expect(place(app, "pump", 0)).toBe("p2");
    expect(app.file().lastId.part).toBe(2);
    expect(place(reload(app), "pump", 200)).toBe("p3");
  });

  it("goes on after the IDs of a file that a person wrote", () => {
    const result = read(`{"format": "fluiddraw", "version": 1, "lastId": {"part": 1, "junction": 0, "line": 0},
      "parts": [{"id": "p7", "type": "pump", "at": [0, 0]}, {"id": "valve", "type": "ball-valve", "at": [200, 0]}],
      "lines": [{"id": "l3", "from": {"part": "p7", "port": "out"}, "to": {"part": "valve", "port": "a"}}]}`);
    if (!result.ok) throw new Error(result.problems.join("\n"));
    const app = new App();
    app.load(result.file);
    expect(place(app, "pump", 400)).toBe("p8");
    expect(app.file().lastId).toEqual({ part: 8, junction: 0, line: 3, state: 1 });
  });
});

describe("step 2: the page keeps what it does not know", () => {
  const text = `{
  "format": "fluiddraw",
  "version": 1,
  "title": "Loop",
  "style": "custom",
  "lastId": {"part": 2, "junction": 0, "line": 1, "state": 2},
  "fluids": [
    {"id": "water", "name": "Water", "letter": "W", "color": "#2b6cb0"},
    {"id": "air", "name": "Compressed air", "letter": "A"}
  ],
  "parts": [
    {"id": "p1", "type": "pump", "number": 1, "at": [200, 200]},
    {"id": "p2", "type": "ball-valve", "number": 4, "at": [400, 200], "normal": "open"}
  ],
  "junctions": [],
  "lines": [
    {"id": "l1", "from": {"part": "p1", "port": "out"}, "to": {"part": "p2", "port": "a"}, "bends": [], "fluid": "water"}
  ],
  "states": [
    {"id": "s1", "name": "Default State", "set": {"p1": "running", "p2": "open"}},
    {"id": "s2", "name": "Drain mode", "set": {"p2": "closed"}}
  ],
  "revisions": [
    {"number": 1, "date": "2026-12-13"}
  ],
  "children": [],
  "library": {"types": [], "symbols": [], "naming": {"rule": "{fluid}{type}-{number}"}},
  "atmosphere": {"value": "14.696", "unit": "psia"}
}
`;
  const open = (): App => {
    const result = read(text);
    if (!result.ok) throw new Error(result.problems.join("\n"));
    const app = new App();
    app.load(result.file);
    return app;
  };

  it("writes an opened file back without a change", () => {
    expect(write(open().file())).toBe(text);
  });

  it("keeps reserved and unknown data across edits, undo and redo", () => {
    const app = open();
    app.commit(moveItems(app.doc, { parts: ["p1"], junctions: [], lines: [] }, [0, 40]));
    place(app, "pump", 600);
    const edited = write(app.file());
    expect(edited).toContain('{"id": "p1", "type": "pump", "number": 1, "name": "WPU-001", "at": [200, 240]}');
    // The new pump is on no line, so its name has no letter of a fluid: it gets the first number of those letters.
    expect(edited).toContain('{"id": "p3", "type": "pump", "number": 1, "at": [600, 0]}');
    expect(edited).toContain('{"id": "p2", "type": "ball-valve", "number": 4, "name": "WBV-004", "at": [400, 200], "normal": "open"}');
    expect(edited).toContain('"fluid": "water"}');
    expect(edited).toContain('"lastId": {"part": 3, "junction": 0, "line": 1, "state": 2}');
    for (const kept of ['"Drain mode", "set": {"p2": "closed"}', '"atmosphere": {"value": "14.696", "unit": "psia"}', '"naming": {"style": "fluiddraw-2", "rule": "{fluid}{type}-{number}"}', '{"number": 1, "date": "2026-12-13"}', '"letter": "W"']) {
      expect(edited).toContain(kept);
    }
    app.undo();
    app.undo();
    // Only the last ID differs from the file: it never goes down.
    expect(write(app.file())).toBe(text.replace('"part": 2,', '"part": 3,'));
    app.redo();
    app.redo();
    expect(write(app.file())).toBe(edited);
    // Deleting and bringing back a part brings its data back.
    app.commit(deleteItems(app.doc, { parts: ["p2"], junctions: [], lines: [] }), []);
    expect(write(app.file())).not.toContain('"normal": "open"');
    app.undo();
    expect(write(app.file())).toBe(edited);
  });
});

describe("step 2: the page tells when the drawing changed", () => {
  it("calls `changed` once for each commit, undo and redo, and not when nothing changed", () => {
    const app = new App();
    const saved: Schematic[] = [];
    app.changed = () => saved.push(app.file());
    place(app, "pump", 0);
    app.commit(app.doc);            // the same document: no step
    app.undo();
    app.undo();                     // nothing to undo
    app.redo();
    app.redo();                     // nothing to redo
    expect(saved.map((file) => file.doc.parts.length)).toEqual([1, 0, 1]);
  });

  it("starts a drawing with no selection, no undo steps, no armed part and no pending connection", () => {
    const app = new App();
    const id = place(app, "pump", 0);
    place(app, "ball-valve", 200);
    app.select([id]);
    app.armed = "pump";
    const file = app.file();
    app.title = "Another";
    app.load({ ...file, title: "Loaded" });
    expect([app.selection.size, app.canUndo, app.canRedo, app.armed, app.pending, app.preview, app.title]).toEqual([0, false, false, null, null, null, "Loaded"]);
    app.undo();
    expect(app.doc).toBe(file.doc);
  });
});
