// Commands that the keyboard, the menus and the panels share. A command that
// acts on the selection stops a pending connection first.

import { deleteItems, turnParts } from "../core/edit";
import { rectOf } from "../core/geometry";
import type { LineJoin } from "../core/edit";
import { documentBounds } from "../core/route";
import type { App } from "./app";
import type { Room, Size } from "./layout";
import { centreView, fitView, SIDE_WIDTH, zoomStep } from "./layout";
import { middleOf } from "./selection-actions";

/** The window as the commands see it: its size, and the room that the bars and panels take. */
export interface Page {
  size(): Size;
  room(properties?: boolean): Room;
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
  const messages: string[] = [];
  const doc = deleteItems(app.doc, app.selected(), (join) => joins.push(join), text => messages.push(text));
  app.commit(doc, [], joins, messages);
}

export function selectAll(app: App): void {
  app.cancelPending();
  app.select([...app.doc.parts, ...app.doc.junctions, ...app.doc.lines, ...app.doc.notes ?? []].map((item) => item.id));
}

/** Show the whole drawing in the part of the window that the bars and panels leave free. */
export function fit(app: App, page: Page): void {
  const review = app.revisionCompare;
  const newer = documentBounds(review?.after.doc ?? app.doc), older = review && documentBounds(review.before.doc);
  const bounds = older && newer ? rectOf([[older.x0, older.y0], [older.x1, older.y1], [newer.x0, newer.y0], [newer.x1, newer.y1]]) : newer ?? older ?? undefined;
  const room = page.room(!!app.childPath.length);
  app.view = fitView(bounds, page.size(), review ? {...room, right:Math.max(room.right, SIDE_WIDTH + 20)} : room);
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
  app.view = centreView(app.view, at, page.size(), page.room(true));
  app.select([id]);
}

export function disarm(app: App): void {
  app.armed = null;
  app.show(null);
}
