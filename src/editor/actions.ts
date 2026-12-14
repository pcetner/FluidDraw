// Commands that the keyboard and the top bar share. A command that acts on
// the selection stops a pending connection first.

import { deleteItems, turnParts } from "../core/edit";
import { documentBounds } from "../core/route";
import type { App } from "./app";
import { fitView } from "./view";

export function turnSelection(app: App, by: 90 | -90): void {
  app.cancelPending();
  const parts = app.selected().parts;
  if (parts.length > 0) app.commit(turnParts(app.doc, parts, by));
}

export function deleteSelection(app: App): void {
  app.cancelPending();
  if (app.selection.size > 0) app.commit(deleteItems(app.doc, app.selected()), []);
}

export function selectAll(app: App): void {
  app.cancelPending();
  app.select([...app.doc.parts, ...app.doc.junctions, ...app.doc.lines].map((item) => item.id));
}

/** Show the whole drawing. */
export function fit(app: App, stage: HTMLElement): void {
  const r = stage.getBoundingClientRect();
  app.view = fitView(documentBounds(app.doc), r.width, r.height);
  app.invalidate();
}

export function disarm(app: App): void {
  app.armed = null;
  app.show(null);
}
