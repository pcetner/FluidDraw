import { newNote } from "../src/core/notes";
// Step 2: saving in the browser. These tests use the memory store. Two
// `Drawings` objects on one store stand for two tabs.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Schematic } from "../src/core/file";
import { newSchematic, read, write } from "../src/core/file";
import type { Host } from "../src/editor/drawings";
import { Drawings, ago, cleanTitle, downloadState, fileName } from "../src/editor/drawings";
import type { Entry, MemoryStore } from "../src/editor/store";
import { memoryStore } from "../src/editor/store";
import { part } from "./helpers";
import { saveRevision } from "../src/core/revision";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-13T10:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });

/** One tab: what the page shows, and what it was told. */
interface Tab {
  readonly drawings: Drawings;
  /** The drawing on the page. */
  file: Schematic;
  /** How many times another drawing was put on the page. */
  shown: number;
  readonly said: string[];
  /** Draw `count` more pumps, as one change. */
  draw(count?: number): void;
  rename(title: string): void;
}

let nextId = 0;

function tab(store: MemoryStore): Tab {
  const host: Host = {
    show(file) { self.file = file; self.shown++; },
    retitle(title) { self.file = { ...self.file, title }; },
    say(text) { self.said.push(text); },
    update() {},
  };
  const self: Tab = {
    drawings: new Drawings(store, host, { newId: () => `d${++nextId}` }),
    file: newSchematic("nothing is open"),
    shown: 0,
    said: [],
    draw(count = 1) {
      let { doc, lastId } = self.file;
      for (let i = 0; i < count; i++) {
        lastId = { ...lastId, part: lastId.part + 1 };
        // The pump has its number, as a part that the page made has it.
        doc = { ...doc, parts: [...doc.parts, { ...part(`p${lastId.part}`, "pump", [lastId.part * 100, 0]), number: lastId.part }] };
      }
      self.file = { ...self.file, doc, lastId };
      self.drawings.changed(self.file);
    },
    rename(title) {
      self.file = { ...self.file, title };
      self.drawings.changed(self.file);
    },
  };
  return self;
}

/** Let the waiting saves run. */
const settle = async (ms = 400): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); };
const stored = (store: MemoryStore, id: string): Entry => store.records.get(id) as Entry;
const partsIn = (text: string): number => {
  const result = read(text);
  if (!result.ok) throw new Error(result.problems.join("\n"));
  return result.file.doc.parts.length;
};
const titles = (t: Tab): string[] => t.drawings.rows().map((row) => `${row.title}${row.open ? " *" : ""}`);

beforeEach(() => { nextId = 0; });

it("keeps the last readable autosave and reports the rejected change", async () => {
  const store = memoryStore(), page = tab(store);
  await page.drawings.start();
  page.draw();
  await settle();
  const id = page.drawings.openId!, before = stored(store,id);
  const bad = {...page.file.doc.parts[0]!,at:[10000001,0] as const};
  page.drawings.changed({...page.file,doc:{...page.file.doc,parts:[bad]}});
  await page.drawings.flush();
  expect(stored(store,id)).toBe(before);
  expect(page.drawings.status).toBe("unsaved");
  expect(page.said.at(-1)).toContain("The last saved copy");
  expect(page.drawings.note()).toBeNull();
  page.rename("Repaired");
  await settle();
  expect(stored(store,id).title).toBe("Repaired");
});

it("keeps an unsaved drawing that contains only a note", async () => {
  const store = memoryStore(), page = tab(store);
  await page.drawings.start();
  store.fail = true;
  page.drawings.changed({...page.file,doc:{...page.file.doc,notes:[newNote("text",[0,0],"n1")]}});
  await settle();
  expect(page.drawings.status).toBe("unsaved");
  expect(page.drawings.canLeave()).toBe(false);
});

it("keeps an empty drawing with an unsaved revision when browser storage is full", async () => {
  const store = memoryStore(), page = tab(store);
  await page.drawings.start();
  store.fail = true;
  page.drawings.changed(saveRevision(page.file));
  await settle();
  expect(page.drawings.status).toBe("unsaved");
  expect(page.drawings.canLeave()).toBe(false);
  await page.drawings.add();
  expect(page.said.at(-1)).toMatch(/not saved in the browser.*Download/);
});

describe("step 2: the first visit and the next visit", () => {
  it('makes "Untitled" on the first visit and opens the last open drawing after that', async () => {
    const store = memoryStore();
    const first = tab(store);
    await first.drawings.start();
    expect(titles(first)).toEqual(["Untitled *"]);
    expect(first.file.title).toBe("Untitled");
    expect(stored(store, "d1")).toMatchObject({ id: "d1", title: "Untitled", count: 1, downloaded: null, modified: Date.now() });
    expect(stored(store, "d1").text).toBe(write(newSchematic("Untitled")));

    first.draw(2);
    await settle();
    await first.drawings.add();
    first.draw(1);
    await settle();
    expect(titles(first)).toEqual(["Untitled (2) *", "Untitled"]);

    // The next visit, in a new tab.
    const second = tab(store);
    await second.drawings.start();
    expect(second.drawings.openId).toBe("d2");
    expect(second.file.doc.parts).toHaveLength(1);
    // A tab that had a drawing open gets that drawing after a reload.
    const third = tab(store);
    await third.drawings.start("d1");
    expect(third.file.doc.parts).toHaveLength(2);
    expect(store.records.size).toBe(2);
  });

  it("opens the newest drawing if the last open one is gone", async () => {
    const store = memoryStore();
    const first = tab(store);
    await first.drawings.start();
    await first.drawings.add();
    await store.remove("d2");
    const second = tab(store);
    await second.drawings.start("d2");
    expect(second.drawings.openId).toBe("d1");
    expect(store.records.size).toBe(1);
  });
});

describe("step 2: saving after each change", () => {
  it("saves once after the wait, with the newest drawing, and counts each save", async () => {
    const store = memoryStore();
    const t = tab(store);
    await t.drawings.start();
    const before = store.writes;
    t.draw();
    expect(t.drawings.status).toBe("saving");
    await settle(200);
    t.draw();
    await settle(200);
    t.draw();
    expect(store.writes).toBe(before);           // each change starts the wait again
    await settle(299);
    expect(store.writes).toBe(before);
    await settle(1);
    expect(store.writes).toBe(before + 1);
    expect(t.drawings.status).toBe("saved");
    expect(stored(store, "d1")).toMatchObject({ count: 2, title: "Untitled", downloaded: null });
    expect(partsIn(stored(store, "d1").text)).toBe(3);
    expect(stored(store, "d1").text).toBe(write(t.file));

    t.draw();
    await settle();
    expect(stored(store, "d1").count).toBe(3);
    expect(stored(store, "d1").modified).toBe(Date.now() - 100);
  });

  it("keeps the order: an older drawing is never written after a newer one", async () => {
    const store = memoryStore();
    const t = tab(store);
    await t.drawings.start();
    const texts: string[] = [];
    const put = store.put.bind(store);
    store.put = async (record, expected) => {
      // A slow store: the answer comes 50 ms later.
      await new Promise((resolve) => setTimeout(resolve, 50));
      texts.push(String(record["text"]));
      return put(record, expected);
    };
    t.draw();
    const one = t.drawings.flush();
    await settle(10);
    t.draw();                                    // a change while the first save is on its way
    const two = t.drawings.flush();
    await settle(10);
    t.draw();                                    // and one more, which waits for its turn
    expect(texts).toEqual([]);
    await settle(1000);
    await Promise.all([one, two]);
    // One save at a time. The save that waited takes the newest drawing, so the middle one is skipped.
    expect(texts.map(partsIn)).toEqual([1, 3]);
    expect(stored(store, "d1").count).toBe(3);
    expect(partsIn(stored(store, "d1").text)).toBe(3);
    expect(t.drawings.status).toBe("saved");
  });

  it("saves at once when the page asks, for example when the tab is hidden", async () => {
    const store = memoryStore();
    const t = tab(store);
    await t.drawings.start();
    t.draw();
    await t.drawings.flush();
    expect(partsIn(stored(store, "d1").text)).toBe(1);
    expect(t.drawings.status).toBe("saved");
    // Nothing more is written when the wait is over.
    const writes = store.writes;
    await settle(1000);
    expect(store.writes).toBe(writes);
  });

  it("writes nothing when the drawing is the same as the stored one", async () => {
    const store = memoryStore();
    const t = tab(store);
    await t.drawings.start();
    t.draw();
    await settle();
    const before = stored(store, "d1");
    t.drawings.changed(t.file);                  // an undo and a redo give the same drawing
    await settle();
    expect(stored(store, "d1")).toBe(before);
    expect(t.drawings.status).toBe("saved");
  });

  it("saves a new title with the file, and shows it in the list at once", async () => {
    const store = memoryStore();
    const t = tab(store);
    await t.drawings.start();
    t.rename("Cooling loop");
    expect(titles(t)).toEqual(["Cooling loop *"]);
    await settle();
    expect(stored(store, "d1").title).toBe("Cooling loop");
    expect(stored(store, "d1").text).toContain('"title": "Cooling loop"');
  });
});

describe("step 2: the same drawing in two tabs", () => {
  it("saves the version of the second tab as a copy and never writes over the first", async () => {
    const store = memoryStore();
    const a = tab(store), b = tab(store);
    await a.drawings.start();
    a.rename("Loop");
    await settle();
    await b.drawings.start();
    expect(b.drawings.openId).toBe("d1");

    a.draw(3);
    await settle();
    const fromA = stored(store, "d1");
    b.draw(1);
    await settle();

    expect(stored(store, "d1")).toBe(fromA);     // untouched
    expect(partsIn(fromA.text)).toBe(3);
    expect(b.drawings.openId).toBe("d2");
    expect(stored(store, "d2")).toMatchObject({ title: "Loop (copy)", count: 1, downloaded: null });
    expect(partsIn(stored(store, "d2").text)).toBe(1);
    expect(b.file.title).toBe("Loop (copy)");
    expect(b.shown).toBe(1);                     // the page of the second tab was not loaded again
    expect(b.said).toEqual(['Another tab changed "Loop". Your version is saved as a new drawing, "Loop (copy)", and this tab now works in it.']);
    expect(b.drawings.status).toBe("saved");
    expect(titles(b)).toEqual(["Loop (copy) *", "Loop"]);

    // Both tabs go on, each in its own drawing.
    b.draw(1);
    a.draw(1);
    await settle();
    expect(partsIn(stored(store, "d1").text)).toBe(4);
    expect(partsIn(stored(store, "d2").text)).toBe(2);
    expect(stored(store, "d2").text).toContain('"title": "Loop (copy)"');
    expect(a.said).toEqual([]);
    expect(store.records.size).toBe(2);
  });

  it("keeps the work of a tab whose drawing another tab deleted", async () => {
    const store = memoryStore();
    const a = tab(store), b = tab(store);
    await a.drawings.start();
    await b.drawings.start();
    await a.drawings.remove("d1");
    b.draw(2);
    await settle();
    expect(b.drawings.openId).not.toBe("d1");
    expect(store.records.has("d1")).toBe(false);
    expect(partsIn(stored(store, b.drawings.openId!).text)).toBe(2);
    expect(b.file.title).toBe("Untitled (copy)");
    expect(b.said).toEqual(['Another tab deleted "Untitled". Your version is saved as a new drawing, "Untitled (copy)", and this tab now works in it.']);
  });

  it("gives a second copy another title", async () => {
    const store = memoryStore();
    const a = tab(store), b = tab(store), c = tab(store);
    await a.drawings.start();
    await b.drawings.start();
    await c.drawings.start();
    a.draw();
    await settle();
    b.draw(2);
    await settle();
    c.draw(3);
    await settle();
    expect([b.file.title, c.file.title]).toEqual(["Untitled (copy)", "Untitled (copy) (2)"]);
    expect([...store.records.values()].map((r) => partsIn(String(r["text"])))).toEqual([1, 2, 3]);
  });
});

describe("step 2: a store that fails", () => {
  it("says that the drawing is not saved, keeps it, and saves it when the store works again", async () => {
    const store = memoryStore();
    const t = tab(store);
    await t.drawings.start();
    t.draw();
    await settle();
    store.fail = true;
    t.draw();
    await settle();
    expect(t.drawings.status).toBe("unsaved");
    expect(partsIn(stored(store, "d1").text)).toBe(1);
    // The user cannot switch away and lose the change.
    expect(t.drawings.canLeave()).toBe(false);
    await t.drawings.add();
    await t.drawings.addFile(write(newSchematic("Other")));
    expect(t.drawings.openId).toBe("d1");
    expect(t.said).toEqual([
      "This drawing is not saved in the browser. Download it first, so that its changes are not lost.",
      "This drawing is not saved in the browser. Download it first, so that its changes are not lost.",
    ]);
    // A download makes the change safe.
    const file = await t.drawings.file();
    expect(partsIn(file!.text)).toBe(2);
    await t.drawings.downloaded(file!.id, file!.text);
    expect(t.drawings.canLeave()).toBe(true);
    t.draw();
    expect(t.drawings.canLeave()).toBe(false);
    await settle();
    expect(t.drawings.status).toBe("unsaved");

    store.fail = false;
    await settle(5000);                          // the save runs again without a new change
    expect(t.drawings.status).toBe("saved");
    expect(partsIn(stored(store, "d1").text)).toBe(3);
    expect(stored(store, "d1").count).toBe(3);
    expect(t.drawings.canLeave()).toBe(true);
  });

  it("works without a store, and says that nothing is saved", async () => {
    const store = memoryStore();
    store.fail = true;
    const t = tab(store);
    await t.drawings.start();
    expect(t.drawings.status).toBe("unsaved");
    expect(t.file.title).toBe("Untitled");
    expect(titles(t)).toEqual(["Untitled *"]);
    expect(t.drawings.canLeave()).toBe(true);    // the drawing is empty
    t.draw();
    await settle();
    expect(t.drawings.status).toBe("unsaved");
    expect(t.drawings.canLeave()).toBe(false);
    const file = await t.drawings.file();
    expect(file).toMatchObject({ name: "Untitled.fluid.json" });
    expect(partsIn(file!.text)).toBe(1);
    // The store comes back, for example after the user made room.
    store.fail = false;
    await settle(5000);
    expect(t.drawings.status).toBe("saved");
    expect(partsIn(stored(store, "d1").text)).toBe(1);
  });
});

describe("step 2: a stored drawing that cannot be read", () => {
  const good = (id: string, title: string, modified: number): Entry =>
    ({ id, title, text: write(newSchematic(title)), modified, downloaded: null, count: 1 });

  it("lists it, does not open it, lets the user download its text, and never changes it", async () => {
    const store = memoryStore();
    const broken = { id: "old", title: "Plant", text: '{"format": "fluiddraw", "version": 1, "parts": [{"id": "p1"', modified: 5000, downloaded: null, count: 7 };
    const newer = { id: "new", title: "From later", text: '{"format": "fluiddraw", "version": 9}', modified: 4000, downloaded: null, count: 2 };
    const damaged = { id: "odd", title: 17, text: null };
    for (const record of [broken, newer, damaged, good("ok", "Fine", 1000)]) store.records.set(record.id, record);
    await store.setLastOpen("old");

    const t = tab(store);
    await t.drawings.start("old");
    expect(t.drawings.openId).toBe("ok");        // the newest drawing that opens
    expect(t.drawings.rows().map((row) => [row.id, row.title, row.readable, row.open])).toEqual([
      ["old", "Plant", false, false],
      ["new", "From later", false, false],
      ["ok", "Fine", true, true],
      ["odd", "Untitled", false, false],
    ]);

    await t.drawings.open("old");
    expect(t.drawings.openId).toBe("ok");
    expect(t.said).toEqual(["This drawing cannot be opened: its stored text has problems. You can download the text."]);
    await t.drawings.duplicate("old");
    await t.drawings.rename("old", "Renamed");
    expect(t.said.slice(1)).toEqual([
      "This drawing cannot be copied: its stored text has problems.",
      "This drawing cannot be renamed: its stored text has problems.",
    ]);

    expect(await t.drawings.raw("old")).toEqual({ name: "Plant (stored text).txt", text: broken.text });
    expect(await t.drawings.raw("odd")).toEqual({ name: "Untitled (stored text).txt", text: JSON.stringify(damaged, null, 2) });

    t.draw();
    await settle();
    // The three records are exactly as they were.
    expect(store.records.get("old")).toBe(broken);
    expect(store.records.get("new")).toBe(newer);
    expect(store.records.get("odd")).toBe(damaged);
    expect(store.records.size).toBe(4);
  });

  it("makes a new drawing if no stored drawing opens, and lets the user delete and bring back the bad one", async () => {
    const store = memoryStore();
    const broken = { id: "old", title: "Plant", text: "not a file", modified: 5000, downloaded: null, count: 7 };
    store.records.set("old", broken);
    const t = tab(store);
    await t.drawings.start();
    expect(titles(t)).toEqual(["Untitled *", "Plant"]);
    const removed = await t.drawings.remove("old");
    expect(removed?.title).toBe("Plant");
    expect(store.records.has("old")).toBe(false);
    await removed!.undo();
    expect(store.records.get("old")).toBe(broken);
    expect(titles(t)).toEqual(["Untitled *", "Plant"]);
  });
});

describe("step 2: the list of drawings", () => {
  /** Three drawings: "A" with 1 part, "B" with 2, "C" with 3. "C" is open. */
  async function three(store: MemoryStore): Promise<Tab> {
    const t = tab(store);
    await t.drawings.start();
    for (const [index, title] of ["A", "B", "C"].entries()) {
      if (index > 0) await t.drawings.add();
      t.rename(title);
      t.draw(index + 1);
      await settle(60_000);
    }
    return t;
  }

  it("lists the newest change first and marks the open drawing", async () => {
    const t = await three(memoryStore());
    expect(titles(t)).toEqual(["C *", "B", "A"]);
    await t.drawings.open("d1");
    expect(t.file.title).toBe("A");
    expect(t.file.doc.parts).toHaveLength(1);
    expect(titles(t)).toEqual(["C", "B", "A *"]);
    t.draw();
    await settle();
    expect(titles(t)).toEqual(["A *", "C", "B"]);
  });

  it("deletes a drawing that is not open, and puts it back on undo", async () => {
    const store = memoryStore();
    const t = await three(store);
    const before = stored(store, "d2");
    const removed = await t.drawings.remove("d2");
    expect(removed?.title).toBe("B");
    expect(titles(t)).toEqual(["C *", "A"]);
    expect(store.records.has("d2")).toBe(false);
    expect(t.shown).toBe(3);                     // the page did not change
    await settle(11_000);                        // the undo still works after 10 seconds
    await removed!.undo();
    expect(stored(store, "d2")).toEqual(before);
    expect(titles(t)).toEqual(["C *", "B", "A"]);
    expect(t.drawings.openId).toBe("d3");
  });

  it("opens the next drawing when the open one is deleted, and opens it again on undo", async () => {
    const store = memoryStore();
    const t = await three(store);
    t.draw();                                    // a change that is not saved yet
    const removed = await t.drawings.remove("d3");
    expect(titles(t)).toEqual(["B *", "A"]);
    expect(t.file.title).toBe("B");
    expect(t.file.doc.parts).toHaveLength(2);
    t.draw();                                    // work in "B" in the meantime
    await removed!.undo();
    expect(titles(t)).toEqual(["B", "C *", "A"]);   // "B" has the newest change
    expect(t.file.title).toBe("C");
    expect(t.file.doc.parts).toHaveLength(4);    // with the last change
    expect(partsIn(stored(store, "d2").text)).toBe(3);
    expect(store.records.size).toBe(3);
  });

  it('makes a new "Untitled" when the only drawing is deleted, and takes it away again on undo', async () => {
    const store = memoryStore();
    const t = tab(store);
    await t.drawings.start();
    t.rename("Only");
    t.draw(2);
    await settle();
    const removed = await t.drawings.remove("d1");
    expect(titles(t)).toEqual(["Untitled *"]);
    expect(t.file.doc.parts).toHaveLength(0);
    await removed!.undo();
    expect(titles(t)).toEqual(["Only *"]);
    expect(t.file.doc.parts).toHaveLength(2);
    expect([...store.records.keys()]).toEqual(["d1"]);

    // If the user drew in the new drawing, it stays.
    const again = await t.drawings.remove("d1");
    t.draw();
    await again!.undo();
    expect(titles(t)).toEqual(["Untitled", "Only *"]);
    expect(store.records.size).toBe(2);
  });

  it("makes a copy that does not change the open drawing", async () => {
    const store = memoryStore();
    const t = await three(store);
    t.draw();                                    // not saved yet: the copy has it too
    await t.drawings.duplicate("d3");
    await t.drawings.duplicate("d1");
    await t.drawings.duplicate("d1");
    expect(titles(t).sort()).toEqual(["A", "A (copy)", "A (copy) (2)", "B", "C (copy)", "C *"]);
    expect(t.said).toEqual(['Made the copy "C (copy)".', 'Made the copy "A (copy)".', 'Made the copy "A (copy) (2)".']);
    const copy = [...store.records.values()].find((r) => r["title"] === "C (copy)") as Entry;
    expect(copy).toMatchObject({ count: 1, downloaded: null });
    expect(copy.text).toBe(stored(store, "d3").text.replace('"title": "C"', '"title": "C (copy)"'));
    expect(partsIn(copy.text)).toBe(4);
    expect(t.drawings.openId).toBe("d3");
  });

  it("renames a drawing that is not open, in the list and in its file", async () => {
    const store = memoryStore();
    const t = await three(store);
    await t.drawings.rename("d1", "  Alpha\n loop  ");
    expect(titles(t)).toEqual(["Alpha loop", "C *", "B"]);
    expect(stored(store, "d1")).toMatchObject({ title: "Alpha loop", count: 3 });
    expect(stored(store, "d1").text).toContain('"title": "Alpha loop"');
    expect(partsIn(stored(store, "d1").text)).toBe(1);
    await t.drawings.rename("d1", "   ");        // an empty title changes nothing
    expect(stored(store, "d1").title).toBe("Alpha loop");
  });

  it("shows when a drawing was downloaded, and when it changed after that", async () => {
    const store = memoryStore();
    const t = tab(store);
    await t.drawings.start();
    t.draw();
    await settle();
    expect(downloadState(t.drawings.rows()[0]!)).toEqual({ text: "not downloaded yet", warn: true });
    const file = await t.drawings.file();
    expect(file).toEqual({ id: "d1", name: "Untitled.fluid.json", text: stored(store, "d1").text });
    await t.drawings.downloaded(file!.id, file!.text);
    expect(stored(store, "d1")).toMatchObject({ downloaded: Date.now(), count: 3 });
    expect(stored(store, "d1").text).toBe(file!.text);
    expect(downloadState(t.drawings.rows()[0]!)).toEqual({ text: "downloaded", warn: false });
    await settle(60_000);
    t.draw();
    await settle();
    expect(downloadState(t.drawings.rows()[0]!)).toEqual({ text: "changed after the last download", warn: true });
    expect(stored(store, "d1").downloaded).toBeLessThan(stored(store, "d1").modified);
  });

  it("downloads the newest drawing, also when the last change still waits", async () => {
    const store = memoryStore();
    const t = tab(store);
    await t.drawings.start();
    t.draw(2);
    const file = await t.drawings.file();
    expect(partsIn(file!.text)).toBe(2);
    expect(file!.text).toBe(stored(store, "d1").text);
  });
});

describe("step 2: opening a file", () => {
  it("always makes a new drawing, and a second one with the same title gets a number", async () => {
    const store = memoryStore();
    const t = tab(store);
    await t.drawings.start();
    t.draw();
    const text = write({ ...newSchematic("Loop"), doc: { parts: [{ ...part("a", "pump", [0, 0]), number: 1 }, { ...part("b", "pump", [90, 0]), number: 2 }], junctions: [], lines: [] } });
    expect(await t.drawings.addFile(text)).toEqual({ opened: true, problems: [] });
    expect(await t.drawings.addFile(text)).toEqual({ opened: true, problems: [] });
    expect(await t.drawings.addFile(text)).toEqual({ opened: true, problems: [] });
    expect(titles(t).sort()).toEqual(["Loop", "Loop (2)", "Loop (3) *", "Untitled"]);
    expect(t.file.title).toBe("Loop (3)");
    expect(t.file.doc.parts).toHaveLength(2);
    expect(partsIn(stored(store, "d1").text)).toBe(1);      // the drawing that was open was saved first
    expect(stored(store, "d4").text).toBe(text.replace('"title": "Loop"', '"title": "Loop (3)"'));
    expect(store.records.size).toBe(4);
    // A file with no title.
    await t.drawings.addFile('{"format": "fluiddraw", "version": 1, "title": ""}');
    expect(t.file.title).toBe("Untitled (2)");
  });

  it("changes nothing for a file with problems", async () => {
    const store = memoryStore();
    const t = tab(store);
    await t.drawings.start();
    t.draw();
    await settle();
    const writes = store.writes, shown = t.shown;
    const result = await t.drawings.addFile('{"format": "fluiddraw", "version": 1, "parts": [{"id": "p1", "type": "pmp", "at": [0]}]}');
    expect(result.opened).toBe(false);
    expect(result.problems).toHaveLength(2);
    expect((await t.drawings.addFile("hello")).problems).toHaveLength(1);
    expect([store.writes, t.shown, store.records.size, t.drawings.openId]).toEqual([writes, shown, 1, "d1"]);
  });
});

describe("step 2: names and times", () => {
  it("makes a file name from the title", () => {
    expect(fileName("Cooling water loop")).toBe("Cooling water loop.fluid.json");
    expect(fileName('Skid 7: "A/B" <draft>?')).toBe("Skid 7- -A-B- -draft--.fluid.json");
    expect(fileName("  ..\\..\\secret  ")).toBe("-..-secret.fluid.json");
    expect(fileName("...")).toBe("Untitled.fluid.json");
    expect(fileName("")).toBe("Untitled.fluid.json");
    expect(fileName("CON")).toBe("CON-drawing.fluid.json");
    expect(fileName("a\u0000b\nc‮")).toBe("a b c.fluid.json");
    expect(fileName("x".repeat(300))).toBe(`${"x".repeat(80)}.fluid.json`);
    expect(fileName("Água é vida 水")).toBe("Água é vida 水.fluid.json");
  });

  it("cleans a title that the user typed", () => {
    expect(cleanTitle("  Loop \t 7\n")).toBe("Loop 7");
    expect(cleanTitle("\u0000\u0007")).toBe("");
    expect(cleanTitle("y".repeat(500))).toHaveLength(200);
    expect(cleanTitle("<b>bold</b>")).toBe("<b>bold</b>");   // shown as text, so it stays
  });

  it("says how long ago a drawing changed", () => {
    const now = Date.parse("2026-12-13T10:00:00Z");
    const minutes = (m: number): number => now - m * 60_000;
    expect([0, 0.9, 1, 5, 59, 60, 119, 23 * 60 + 59, 24 * 60, 47 * 60, 48 * 60, 29 * 24 * 60].map((m) => ago(now, minutes(m)))).toEqual([
      "just now", "just now", "1 min ago", "5 min ago", "59 min ago", "1 h ago", "1 h ago", "23 h ago", "yesterday", "yesterday", "2 days ago", "29 days ago",
    ]);
    expect(ago(now, minutes(40 * 24 * 60))).toBe("on 2026-11-03");
    expect(ago(now, now + 5000)).toBe("just now");   // a clock that went back
  });
});

describe("step 2: a page that stops before its save ends", () => {
  /** A first visit with one pump saved, and one more pump that only the note has. */
  async function stopped(): Promise<{ store: MemoryStore; id: string; note: string; text: string }> {
    const store = memoryStore();
    const a = tab(store);
    await a.drawings.start();
    a.draw();
    await a.drawings.flush();
    a.draw();
    const note = a.drawings.note();
    if (note === null) throw new Error("there is no note");
    return { store, id: a.drawings.openId!, note, text: write(a.file) };
  }

  it("has a note only while a change waits", async () => {
    const a = tab(memoryStore());
    await a.drawings.start();
    expect(a.drawings.note()).toBeNull();
    a.draw();
    expect(a.drawings.note()).not.toBeNull();
    await a.drawings.flush();
    expect(a.drawings.note()).toBeNull();
  });

  it("saves the last change at the next visit, in the same drawing", async () => {
    const { store, id, note, text } = await stopped();
    const b = tab(store);
    expect(await b.drawings.recover(note)).toBe(true);
    await b.drawings.start(id);
    expect(write(b.file)).toBe(text);
    expect(b.drawings.rows()).toHaveLength(1);
    expect(b.said).toEqual([]);
  });

  it("does nothing when the save did end", async () => {
    const { store, id, note, text } = await stopped();
    const b = tab(store);
    await b.drawings.recover(note);
    const writes = store.writes;
    expect(await b.drawings.recover(note)).toBe(true);
    expect(store.writes).toBe(writes);
    expect((store.records.get(id) as Entry).text).toBe(text);
  });

  it("adds the change when an older save was on its way and did end", async () => {
    const store = memoryStore();
    const a = tab(store);
    await a.drawings.start();
    a.draw();
    const running = a.drawings.flush();
    for (let i = 0; i < 20 && !JSON.parse(a.drawings.note() ?? "{}").sending; i++) await Promise.resolve();
    a.draw();
    const note = a.drawings.note()!;
    expect(JSON.parse(note).sending).toEqual(expect.any(String));
    const text = write(a.file), id = a.drawings.openId!;
    await running;
    // The page stopped here: only the older save is in the store.
    const b = tab(store);
    expect(await b.drawings.recover(note)).toBe(true);
    await b.drawings.start(id);
    expect(write(b.file)).toBe(text);
    expect(b.drawings.rows()).toHaveLength(1);
  });

  it("keeps both versions when another tab changed the drawing", async () => {
    const { store, id, note, text } = await stopped();
    const other = tab(store);
    await other.drawings.start(id);
    other.draw(3);
    await other.drawings.flush();
    const b = tab(store);
    expect(await b.drawings.recover(note)).toBe(true);
    expect((store.records.get(id) as Entry).text).toBe(write(other.file));
    const copy = [...store.records.values()].find((r) => r.id !== id) as Entry;
    const kept = read(copy.text), wanted = read(text);
    if (!kept.ok || !wanted.ok) throw new Error("a text does not open");
    expect(kept.file.doc).toEqual(wanted.file.doc);
    expect(b.said).toHaveLength(1);
  });

  it("saves the change once when two tabs start with the same note", async () => {
    const { store, id, note, text } = await stopped();
    const b = tab(store), c = tab(store);
    expect(await Promise.all([b.drawings.recover(note), c.drawings.recover(note)])).toEqual([true, true]);
    expect([...store.records.keys()]).toEqual([id]);
    expect((store.records.get(id) as Entry).text).toBe(text);
    expect([...b.said, ...c.said]).toEqual([]);
  });

  it("keeps one copy when two tabs start with the same note about a drawing that changed", async () => {
    const { store, id, note } = await stopped();
    const other = tab(store);
    await other.drawings.start(id);
    other.draw(3);
    await other.drawings.flush();
    const b = tab(store), c = tab(store);
    expect(await Promise.all([b.drawings.recover(note), c.drawings.recover(note)])).toEqual([true, true]);
    expect(store.records.size).toBe(2);
    expect([...b.said, ...c.said]).toHaveLength(1);
  });

  it.each([false, true])("has a note while a new drawing goes to the store for the first time (store ends: %s)", async (ends) => {
    const store = memoryStore();
    const a = tab(store);
    await a.drawings.start();
    const before = a.drawings.openId;
    const put = store.put.bind(store);
    store.put = async (record, count) => { if (ends) await put(record, count); return new Promise<boolean>(() => {}); };
    const file = newSchematic("From a file");
    void a.drawings.addFile(write({ ...file, lastId: { ...file.lastId, part: 1 }, doc: { ...file.doc, parts: [part("p1", "pump", [0, 0])] } }));
    for (let i = 0; i < 50 && a.drawings.openId === before; i++) await Promise.resolve();
    const id = a.drawings.openId!;
    expect(id).not.toBe(before);
    expect(a.drawings.status).toBe("saving");
    const first = a.drawings.note();
    expect(first).not.toBeNull();
    a.draw();
    const second = a.drawings.note()!;
    store.put = put;
    for (const [note, parts] of [[first!, 1], [second, 2]] as const) {
      const b = tab(store);
      expect(await b.drawings.recover(note)).toBe(true);
      expect(partsIn(stored(store, id).text)).toBe(parts);
      expect(b.said).toEqual([]);
      if (parts === 1 && !ends) store.records.delete(id);
    }
    expect(store.records.size).toBe(2);
  });

  it("keeps the note when the store does not work, and drops a damaged note", async () => {
    const { store, note } = await stopped();
    const b = tab(store);
    store.fail = true;
    expect(await b.drawings.recover(note)).toBe(false);
    store.fail = false;
    expect(await b.drawings.recover("{ not a note")).toBe(true);
    expect(await b.drawings.recover('{"id":"x","count":1,"text":"no"}')).toBe(true);
  });
});

describe("step 2: a store that fails in the middle of a command", () => {
  /** Two stored drawings. The second one is open and has a change that waits. */
  async function two(): Promise<{ store: MemoryStore; t: Tab; first: string; second: string }> {
    const store = memoryStore();
    const t = tab(store);
    await t.drawings.start();
    t.draw();
    await t.drawings.flush();
    const first = t.drawings.openId!;
    await t.drawings.add();
    const second = t.drawings.openId!;
    t.draw(2);
    return { store, t, first, second };
  }
  /** Every write fails, and every read works. */
  const refuseWrites = (store: MemoryStore): void => { store.put = async () => { throw new Error("full"); }; };

  it.each(["open", "add", "addFile"] as const)("keeps the open drawing when its save fails during %s", async (command) => {
    const { store, t, first, second } = await two();
    refuseWrites(store);
    const before = write(t.file);
    if (command === "open") await t.drawings.open(first);
    else if (command === "add") await t.drawings.add();
    else expect((await t.drawings.addFile(write(newSchematic("From a file")))).opened).toBe(false);
    expect(t.drawings.openId).toBe(second);
    expect(write(t.file)).toBe(before);
    expect(t.drawings.status).toBe("unsaved");
    expect(t.said.join()).toContain("Download it first");
  });

  it("keeps a change that comes while a new drawing is on its way", async () => {
    const { store, t, second } = await two();
    const reading = store.all.bind(store);
    store.all = async () => { store.all = reading; t.draw(); return reading(); };
    const wanted = 3;
    await t.drawings.add();
    const kept = read((store.records.get(second) as Entry).text);
    expect(kept.ok && kept.file.doc.parts).toHaveLength(wanted);
  });

  it("says that a drawing was not deleted when the store refuses", async () => {
    const { store, t, first, second } = await two();
    await t.drawings.flush();
    store.remove = async () => { throw new Error("no"); };
    for (const id of [first, second]) {
      expect(await t.drawings.remove(id)).toBeNull();
      expect(t.drawings.rows().map((row) => row.id)).toContain(id);
    }
    expect(t.drawings.openId).toBe(second);
    expect(t.said.every((text) => text.includes("was not deleted"))).toBe(true);
  });

  it("keeps a title with a number inside the limit of the file format", async () => {
    const t = tab(memoryStore());
    await t.drawings.start();
    const text = write(newSchematic("x".repeat(200)));
    for (let i = 0; i < 3; i++) expect((await t.drawings.addFile(text)).opened).toBe(true);
    for (const row of t.drawings.rows()) expect([row.title.length <= 200, row.readable]).toEqual([true, true]);
    expect(read(write(t.file)).ok).toBe(true);
    expect(new Set(t.drawings.rows().map((row) => row.title)).size).toBe(4);
  });
});
