import { glide, restingView } from "./glide";
// Commands that the keyboard, the menus and the panels share. A command that
// acts on the selection stops a pending connection first.

import { revealItem } from "./section-actions";
import { sectionLayout } from "../core/section";
import { focusSource } from "../core/section-focus";
import { deleteItems, flipParts, turnParts } from "../core/edit";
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
  if (parts.length > 0) app.commit(turnParts(app.editDoc, parts, by));
}

export function flipSelection(app: App, axis: "horizontal" | "vertical"): void {
  app.cancelPending();
  const parts = app.selected().parts;
  if (!parts.length) return;
  const base = app.editDoc;
  const next = flipParts(base, parts, axis);
  if (next === base) app.message("You cannot flip a child schematic or a sub-schematic. Flip the parts in it.");
  else app.commit(next);
}

export function deleteSelection(app: App): void {
  app.cancelPending();
  if (!app.selection.size) return;
  const joins: LineJoin[] = [];
  const messages: string[] = [];
  const ids = new Set(app.selection);
  if (app.doc.sections?.length) for (const [id,owner] of sectionLayout(app.doc).owner) if (app.selection.has(owner)) ids.add(id);
  const doc = deleteItems(app.editDoc, app.selected(ids), (join) => joins.push(join), text => messages.push(text));
  app.commit(doc, [], joins, messages);
}

export function selectAll(app: App): void {
  app.cancelPending();
  const doc = app.canvasDoc;
  app.select([...doc.parts, ...doc.junctions, ...doc.lines, ...doc.notes ?? []].map((item) => item.id));
}

/** Show the whole drawing in the part of the window that the bars and panels leave free. */
export function fit(app: App, page: Page, animate = true): void {
  const review = app.canvasReview;
  const doc = review?.after.doc ?? app.canvasDoc;
  let newer = documentBounds(doc);
  const older = review && documentBounds(review.before.doc);
  for (const {box} of focusSource(doc)?.exits.values() ?? []) {
    newer = newer ? rectOf([[newer.x0,newer.y0],[newer.x1,newer.y1],[box.x0,box.y0],[box.x1,box.y1]]) : box;
  }
  const bounds = older && newer ? rectOf([[older.x0, older.y0], [older.x1, older.y1], [newer.x0, newer.y0], [newer.x1, newer.y1]]) : newer ?? older ?? undefined;
  const room = page.room(!!app.childPath.length);
  const to = fitView(bounds,page.size(),review ? {...room,right:Math.max(room.right,SIDE_WIDTH+20)} : room);
  if (animate) glide(app,to,page.size());
  else { app.view = to; app.invalidate(); }
}

/** Zoom in (1) or out (-1) by one step. */
export function zoom(app: App, page: Page, direction: 1 | -1): void {
  glide(app,zoomStep(restingView(app),direction,page.size(),page.room()),page.size());
}

/** Move the drawing so that an item is in the middle of the free part of the window, and select the item. */
export function showItem(app: App, page: Page, id: string): void {
  revealItem(app,id);
  const at = middleOf(app.canvasDoc, id);
  if (!at) return;
  app.cancelPending();
  app.view = centreView(app.view, at, page.size(), page.room(true));
  app.select([id]);
}

export function disarm(app: App): void {
  app.armed = null;
  app.show(null);
}
