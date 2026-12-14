// Commands that the keyboard, the menus and the panels share. A command that
// acts on the selection stops a pending connection first.

import { deleteItems, turnParts } from "../core/edit";
import type { LineJoin } from "../core/edit";
import { documentBounds } from "../core/route";
import type { App } from "./app";
import type { Room, Size } from "./layout";
import { centreView, fitView, zoomStep } from "./layout";
import { middleOf } from "./selection-actions";

/** The window as the commands see it: its size, and the room that the bars and panels take. */
export interface Page {
  size(): Size;
  room(): Room;
}

export function turnSelection(app: App, by: 90 | -90): void {
  app.cancelPending();
  const parts = app.selected().parts;
  if (parts.length > 0) app.commit(turnParts(app.doc, parts, by));
}

export function deleteSelection(app: App): void {
  app.cancelPending();
  if (!app.selection.size) return;
  const joins: LineJoin[] = [];
  const doc = deleteItems(app.doc, app.selected(), (join) => joins.push(join));
  app.commit(doc, [], joins);
}

export function selectAll(app: App): void {
  app.cancelPending();
  app.select([...app.doc.parts, ...app.doc.junctions, ...app.doc.lines].map((item) => item.id));
}

/** Show the whole drawing in the part of the window that the bars and panels leave free. */
export function fit(app: App, page: Page): void {
  app.view = fitView(documentBounds(app.doc), page.size(), page.room());
  app.invalidate();
}

/** Zoom in (1) or out (-1) by one step. */
export function zoom(app: App, page: Page, direction: 1 | -1): void {
  app.view = zoomStep(app.view, direction, page.size(), page.room());
  app.invalidate();
}

/** Move the drawing so that an item is in the middle of the free part of the window, and select the item. */
export function showItem(app: App, page: Page, id: string): void {
  const at = middleOf(app.doc, id);
  if (!at) return;
  app.cancelPending();
  app.view = centreView(app.view, at, page.size(), page.room());
  app.select([id]);
}

export function disarm(app: App): void {
  app.armed = null;
  app.show(null);
}
