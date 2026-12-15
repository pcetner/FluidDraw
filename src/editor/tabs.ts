// A tab owns a view. All tabs of the open drawing use the document in App.
import type { Schematic } from "../core/file";
import { disarm, fit, showItem } from "./actions";
import type { Page } from "./actions";
import type { App } from "./app";
import { leaveChild } from "./child-actions";
import type { Drawings, Opening } from "./drawings";
import { restingView } from "./glide";
import { finishComparison } from "./revision-actions";
import { endCompare } from "./state-actions";
import type { View } from "./view";

const TABS_KEY = "fluiddraw-tabs";

export interface Tab {
  key: string;
  drawingId: string;
  readonly sectionId: string | null;
  view: View | null;
}

function tab(drawingId: string, sectionId: string | null, view: View | null = null): Tab {
  return { key: JSON.stringify([drawingId, sectionId]), drawingId, sectionId, view };
}

function readTabs(): { list: Tab[]; preferred?: Tab } {
  const list: Tab[] = [];
  try {
    const saved = JSON.parse(sessionStorage.getItem(TABS_KEY) ?? "null");
    if (!Array.isArray(saved?.list)) return { list };
    const seen = new Set<string>();
    for (const item of saved.list) {
      if (typeof item?.drawingId !== "string" || item.sectionId !== null && typeof item.sectionId !== "string") continue;
      const v = item.view;
      const valid = v && [v.x, v.y, v.scale].every(Number.isFinite) && v.scale > 0;
      const next = tab(item.drawingId, item.sectionId, valid ? v : null);
      if (!seen.has(next.key)) list.push(next);
      seen.add(next.key);
    }
    return { list, preferred: list.find(t => t.key === saved.active) };
  } catch { return { list: [] }; }
}

export class Tabs {
  private readonly saved = readTabs();
  private readonly histories = new Map<string, { text: string; undo: ReturnType<App["undoState"]> }>();
  private readonly labels = new Map<string, { name: string; title: string }>();
  list = this.saved.list;
  active?: Tab;
  changed: () => void = () => {};

  constructor(private readonly app: App, readonly drawings: Drawings, private readonly page: Page,
    private readonly cancelGesture: () => void) {
    app.editSection = id => { if (this.active) void this.open(this.active.drawingId, id); };
    app.goToExit = id => {
      const from = this.active, part = app.exitAt(id);
      return drawings.inOrder(async () => {
        if (!from?.sectionId || !this.list.includes(from)) return;
        await this.go(from.drawingId,null);
        if (this.active?.drawingId !== from.drawingId || app.focus) return;
        if (part) showItem(app,page,part);
        else fit(app,page,false);
        this.save();
      });
    };
    app.focusLost = () => this.lost();
  }

  /** If the last drawing is gone, try the other saved tabs before the browser's last drawing. */
  start(previous: string | null = null): Promise<void> {
    return this.drawings.start(this.saved.preferred?.drawingId ?? previous, this.list.map(t => t.drawingId));
  }

  label(t: Tab) { return this.labels.get(t.key)!; }

  save(): void {
    if (!this.active) return;
    this.active.view = this.app.childPath[0]?.view ?? this.app.revisionCompare?.originalView ?? restingView(this.app);
    try { sessionStorage.setItem(TABS_KEY, JSON.stringify({ list: this.list, active: this.active.key })); }
    catch { /* Views last until a reload when storage is off. */ }
  }

  private leave(): void {
    const app = this.app;
    this.cancelGesture();
    app.cancelPending();
    disarm(app);
    app.cancelChildPlacement?.();
    endCompare(app);
    finishComparison(app);
    app.revisionPanel = false;
    if (app.childPath.length) leaveChild(app, this.page, 0);
    app.hover = app.hoverSection = null;
    app.copy = null;
    if (this.active) this.active.view = restingView(app);
  }

  /** Drawings calls this only after the switch succeeds, including new files and deletion. */
  show(file: Schematic, opening: Opening): void {
    const id = this.drawings.openId!;
    let target = opening.sectionId;
    if (this.active) {
      this.leave();
      if (opening.previousText !== null)
        this.histories.set(this.active.drawingId, { text: opening.previousText, undo: this.app.undoState() });
    } else {
      const preferred = this.saved.preferred;
      const restored = preferred?.drawingId === id ? preferred : this.list.find(t => t.drawingId === id);
      target = restored?.sectionId ?? null;
    }
    const back = this.histories.get(id);
    this.histories.delete(id);
    this.app.load(file, back?.text === opening.text ? back.undo : undefined);
    this.activate(id, target);
  }

  private activate(drawingId: string, sectionId: string | null): void {
    if (sectionId !== null && !this.app.doc.sections?.some(s => s.id === sectionId)) sectionId = null;
    let next = this.list.find(t => t.drawingId === drawingId && t.sectionId === sectionId);
    if (!next) {
      next = tab(drawingId, sectionId);
      this.list.push(next);
    }
    this.active = next;
    this.app.setFocus(sectionId);
    if (next.view) this.app.view = next.view;
    else fit(this.app, this.page, false);
    this.app.invalidate();
    this.refresh();
  }

  open(drawingId: string, sectionId: string | null = null): Promise<void> {
    return this.drawings.inOrder(() => this.go(drawingId, sectionId));
  }

  close(t: Tab): Promise<void> {
    return this.drawings.inOrder(() => {
      const at = this.list.indexOf(t);
      if (at < 0 || this.list.length === 1) return;
      const next = this.list[at + 1] ?? this.list[at - 1]!;
      const moved = t === this.active ? this.go(next.drawingId, next.sectionId) : undefined;
      if (moved) return moved.then(() => this.forget(t));
      this.forget(t);
    });
  }

  /** Nothing to wait for when the drawing is open already. */
  private go(drawingId: string, sectionId: string | null): void | Promise<void> {
    if (drawingId !== this.drawings.openId) return this.drawings.openNow(drawingId, sectionId);
    if (this.active?.sectionId === sectionId && !this.app.childPath.length) return;
    this.leave();
    this.activate(drawingId, sectionId);
  }

  private forget(t: Tab): void {
    if (t === this.active) return; // The save failed.
    this.list = this.list.filter(other => other !== t);
    this.refresh();
  }

  /** All views of the deleted drawing close together. Prefer the nearest surviving tab. */
  remove(drawingId: string) {
    const index = this.active ? this.list.indexOf(this.active) : -1;
    const other = (t: Tab) => t.drawingId !== drawingId;
    const next = this.list.slice(index + 1).find(other) ?? this.list.slice(0, index).reverse().find(other);
    return this.drawings.remove(drawingId, next);
  }

  private lost(): void {
    const old = this.active;
    if (!old?.sectionId) return;
    const name = this.label(old).name;
    this.leave();
    this.list = this.list.filter(t => t !== old);
    this.activate(old.drawingId, null);
    this.app.message(`The sub-schematic "${name}" is gone, so its tab closed.`);
  }

  /** Check saved tabs against the catalog, and open sections against the live document. */
  refresh(): void {
    const id = this.drawings.openId;
    if (!id || !this.active) return;
    // If another browser tab wrote first, Drawings saved our work under a new ID.
    if (this.active.drawingId !== id) {
      // The tabs stay the same objects, so a close that waits for this save still finds its tab.
      const previous = this.active.drawingId;
      for (const t of this.list) if (t.drawingId === previous) Object.assign(t, tab(id, t.sectionId, t.view));
    }
    const doc = this.app.childPath[0]?.file.doc ?? this.app.doc;
    const sectionId = this.active.sectionId;
    if (sectionId !== null && !doc.sections?.some(s => s.id === sectionId)) {
      this.lost();
      return;
    }
    const titles = new Map(this.drawings.rows().filter(row => row.readable).map(row => [row.id, row.title]));
    for (const key of this.histories.keys()) if (!titles.has(key)) this.histories.delete(key);
    const docs = new Map([[id, doc]]);
    if (this.list.some(t => t.drawingId !== id && t.sectionId !== null))
      for (const other of this.drawings.available()) docs.set(other.id, other.file.doc);
    this.labels.clear();
    this.list = this.list.filter(t => {
      const title = titles.get(t.drawingId);
      if (!title) return false;
      const name = t.sectionId === null ? title : docs.get(t.drawingId)?.sections?.find(s => s.id === t.sectionId)?.name;
      if (!name) return false;
      this.labels.set(t.key, { name, title: t.sectionId === null ? title : `${name}, in ${title}` });
      return true;
    });
    this.save();
    this.changed();
  }
}
