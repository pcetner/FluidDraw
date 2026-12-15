import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newSchematic, write } from "../src/core/file";
import { App } from "../src/editor/app";
import { Drawings } from "../src/editor/drawings";
import { startPending } from "../src/editor/pending";
import { updateSection } from "../src/editor/section-actions";
import { memoryStore } from "../src/editor/store";
import { Tabs } from "../src/editor/tabs";
import { add, edited } from "./access-fixtures";

const page = { size: () => ({ w: 1200, h: 800 }), room: () => ({ top: 44, left: 0, right: 0, bottom: 0 }) };
const bank = edited([add("pump", 0), add("ball-valve", 220),
  { op: "make_section", id: "bank", name: "Bank", members: ["p1"] }], newSchematic("Plant"));
const mainView = { x: 34, y: -82, scale: 1.5 };
const bankView = { x: -40, y: 60, scale: 0.9 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", () => 1);
  const data = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => data.get(key), setItem: (key: string, value: string) => data.set(key, value) });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function start(store = memoryStore()) {
  const app = new App(), cancel = vi.fn(), said: string[] = [];
  const drawings = new Drawings(store, {
    show(file, opening) { tabs.show(file, opening); },
    update() { tabs.refresh(); },
    retitle(title) { app.title = title; },
    say(text) { said.push(text); },
  });
  const tabs = new Tabs(app, drawings, page, cancel);
  app.changed = () => drawings.changed(app.file());
  app.message = text => said.push(text);
  await tabs.start();
  return { app, drawings, store, tabs, cancel, said };
}

async function plant() {
  const editor = await start();
  const blank = editor.tabs.active!;
  const result = await editor.drawings.addFile(write(bank));
  expect(result.opened).toBe(true);
  return { ...editor, blank, main: editor.tabs.active!, id: editor.drawings.openId! };
}

it("switches focus and view without a load, a new document or an undo step", async () => {
  const { app, tabs, cancel, id } = await plant();
  const { doc, loads } = app;
  app.view = mainView;
  app.pending = startPending(doc, {kind:"port",part:"p1",port:"out",at:[0,0]});
  app.armed = "pump";
  app.compare = { from: app.stateId };
  app.revisionPanel = true;
  cancel.mockClear();
  app.editSection!("bank");
  expect(cancel).toHaveBeenCalledOnce();
  expect(app).toMatchObject({ focus: "bank", pending: null, armed: null, compare: null, revisionPanel: false });
  expect(app.doc).toBe(doc);
  expect(app.view).not.toEqual(mainView);
  expect(app.canUndo).toBe(false);
  app.view = bankView;
  app.commit(updateSection(app.doc, "bank", { name: "Feed" }));
  const section = tabs.active!;
  expect(tabs.label(section)).toEqual({ name: "Feed", title: "Feed, in Plant" });
  await tabs.open(id);
  expect(app.focus).toBeNull();
  expect(app.view).toEqual(mainView);
  app.undo();
  expect(tabs.label(section).name).toBe("Bank");
  app.editSection!("bank");
  expect(app.view).toEqual(bankView);
  expect(app.loads).toBe(loads);
  expect(tabs.active).toBe(section);
  expect(tabs.list).toHaveLength(3);
});

it("closes to the right, then to the left, and never closes the last tab or deletes a drawing", async () => {
  const { app, tabs, main, blank, drawings, store, id } = await plant();
  app.editSection!("bank");
  const section = tabs.active!;
  await tabs.open(id);
  const writes = store.writes;
  await tabs.close(main);
  expect(tabs.active).toBe(section);
  await tabs.close(section);
  expect(tabs.active).toBe(blank);
  await tabs.close(blank);
  expect(tabs.list).toEqual([blank]);
  expect(store.writes).toBe(writes);
  expect(drawings.rows()).toHaveLength(2);
});

it("keeps the current tab and view on a refused switch or close", async () => {
  const { app, tabs, main, blank, store, said } = await plant();
  app.view = mainView;
  store.fail = true;
  app.commit(updateSection(app.doc, "bank", { name: "Feed" }));
  await tabs.open(blank.drawingId);
  await tabs.close(main);
  expect(tabs.active).toBe(main);
  expect(tabs.list).toEqual([blank, main]);
  expect(app.view).toEqual(mainView);
  expect(said.at(-1)).toContain("not saved");
});

it("restores both stacks and the ID counter only for the exact stored text", async () => {
  const { app, tabs, id, blank, store } = await plant();
  app.commit(updateSection(app.doc, "bank", { name: "Feed" }));
  app.commit(updateSection(app.doc, "bank", { name: "Return" }));
  app.undo();
  const { ids } = app;
  await tabs.open(blank.drawingId);
  expect(app.canUndo).toBe(false);
  await tabs.open(id, "bank");
  expect(app.focus).toBe("bank");
  expect(app.ids).toBe(ids);
  expect(app.canUndo && app.canRedo).toBe(true);
  app.redo();
  expect(app.doc.sections![0]!.name).toBe("Return");
  await tabs.open(blank.drawingId);
  const stored = store.records.get(id)!;
  // Same parsed file, different stored bytes.
  store.records.set(id, { ...stored, text: stored.text + " " });
  await tabs.open(id);
  expect(app.ids).not.toBe(ids);
  expect(app.canUndo || app.canRedo).toBe(false);
});

it("restores views and the active section, omits deleted drawings and drops stale sections", async () => {
  const { app, tabs, drawings, store, id, blank } = await plant();
  app.view = mainView;
  app.editSection!("bank");
  app.view = bankView;
  tabs.save();
  await store.remove(blank.drawingId);
  const back = await start(store);
  expect(back.tabs.list).toHaveLength(2);
  expect(back.app.focus).toBe("bank");
  expect(back.app.view).toEqual(bankView);
  await back.tabs.open(id);
  expect(back.app.view).toEqual(mainView);
  await drawings.add();
  const stored = store.records.get(id)!;
  store.records.set(id, { ...stored, text: write(newSchematic("Plant")) });
  const fresh = await start(store);
  expect(fresh.tabs.list.map(t => t.sectionId)).toEqual([null, null]);
});

it("closes a lost section once and makes the missing main tab", async () => {
  const { app, tabs, main, said, id } = await plant();
  app.editSection!("bank");
  await tabs.close(main);
  app.focusLost!();
  expect(tabs.active).toMatchObject({ drawingId: id, sectionId: null });
  expect(app.focus).toBeNull();
  expect(said).toEqual(['The sub-schematic "Bank" is gone, so its tab closed.']);
  app.editSection!("bank");
  app.commit({ ...app.doc, sections: [] });
  expect(tabs.list).toHaveLength(2);
  expect(tabs.active?.sectionId).toBeNull();
  expect(said).toHaveLength(2);
});

it("removes all the tabs of a deleted drawing and follows a rename while it is inactive", async () => {
  const { app, tabs, drawings, blank, id } = await plant();
  app.editSection!("bank");
  const section = tabs.active!;
  await tabs.open(blank.drawingId);
  await drawings.rename(id, "Pump room");
  expect(tabs.label(section).title).toBe("Bank, in Pump room");
  await tabs.remove(id);
  expect(tabs.list).toEqual([blank]);
  expect(tabs.active).toBe(blank);
});

it("returns to the neighboring section when the active drawing is deleted", async () => {
  const { app, tabs, drawings, main, blank } = await plant();
  app.editSection!("bank");
  const section = tabs.active!;
  await tabs.close(main);
  await drawings.add();
  await tabs.open(blank.drawingId);
  await tabs.remove(blank.drawingId);
  expect(tabs.active).toBe(section);
  expect(app.focus).toBe("bank");
  expect(tabs.list).toHaveLength(2);
});

it("reloads the only surviving section instead of opening a different drawing", async () => {
  const { app, tabs, drawings, main, blank, store } = await plant();
  app.editSection!("bank");
  await tabs.close(main);
  await drawings.add();
  const extra = tabs.active!;
  await tabs.open(blank.drawingId);
  await tabs.close(extra);
  await store.remove(blank.drawingId);
  await store.setLastOpen(extra.drawingId);
  const back = await start(store);
  expect(back.tabs.list).toHaveLength(1);
  expect(back.app.focus).toBe("bank");
});

it("ends on the last of several fast clicks", async () => {
  const { app, tabs, blank, id } = await plant();
  await Promise.all([tabs.open(blank.drawingId), tabs.open(id)]);
  expect(tabs.active).toMatchObject({ drawingId: id, sectionId: null });
  await Promise.all([tabs.open(blank.drawingId), tabs.open(id, "bank")]);
  expect(tabs.active).toMatchObject({ drawingId: id, sectionId: "bank" });
  await tabs.open(blank.drawingId);
  await Promise.all([tabs.open(id), tabs.open(id, "bank")]);
  expect(tabs.active).toMatchObject({ drawingId: id, sectionId: "bank" });
  expect(app.focus).toBe("bank");
  const main = tabs.list.find(t => t.drawingId === id && !t.sectionId)!;
  await Promise.all([tabs.open(blank.drawingId), tabs.close(main)]);
  expect(tabs.active).toBe(tabs.list.find(t => t.drawingId === blank.drawingId));
  expect(tabs.list).toHaveLength(2);
});

it("goes back to the tab that was clicked while a new drawing was on its way", async () => {
  const { tabs, drawings, id } = await plant();
  const adding = drawings.add();
  await Promise.all([adding, tabs.open(id)]);
  expect(tabs.active).toMatchObject({ drawingId: id, sectionId: null });
  expect(tabs.list).toHaveLength(3);
});

it("closes the tab when its last save makes a copy, because another browser tab changed the drawing", async () => {
  const { app, tabs, store, id, main, blank, drawings } = await plant();
  const stored = (await store.get(id)) as unknown as { count: number };
  await store.put({ ...stored, count: stored.count + 1 } as never, stored.count);
  app.commit(updateSection(app.doc, "bank", { name: "Feed" }));
  await tabs.close(main);
  expect(tabs.list.map(t => t.drawingId)).toEqual([blank.drawingId]);
  expect(drawings.rows()).toHaveLength(3);
});

it("runs quick clicks and new drawings in the order in which the user made them", async () => {
  const { tabs, drawings, id } = await plant();
  const all = [drawings.add(), tabs.open(id), drawings.add()];
  await Promise.all(all);
  expect(tabs.list).toHaveLength(4);
  expect(tabs.active).toBe(tabs.list[3]);
});
