import { changeRows } from "../core/change-text";
import type { ChangeRow } from "../core/change-text";
import type { Schematic } from "../core/file";
import type { Document } from "../core/model";
import type { Names } from "../core/names";
import { duplicatePartNames, partNames, settle } from "../core/names";
import { lastReadable, nextLabel, revisionDraft, revisionCopy, saveRevision } from "../core/revision";
import type { App } from "./app";
import type { Page } from "./actions";
import { centreView } from "./layout";
import { middleOf } from "./selection-actions";
import { endCompare } from "./state-actions";

export interface RevisionDraft {
  loads: number;
  drawing: App["drawing"];
  title: string;
  last?: string;
  label: string;
  auto: string[];
  text: string;
}

/** Keep the user's edits when further drawing changes add or remove suggested lines. */
export function prepareDraft(app: App, previous?: RevisionDraft): RevisionDraft {
  if (previous?.drawing === app.drawing && previous.title === app.title) return previous;
  const file = app.file(), last = lastReadable(file)?.label, auto = revisionDraft(file);
  let text = auto.join("\n"), label = nextLabel(file);
  if (previous?.loads === app.loads && previous.last === last) {
    label = previous.label;
    if (previous.text !== previous.auto.join("\n")) {
      const edited = previous.text.split("\n").filter(s => !previous.auto.includes(s) || auto.includes(s));
      text = [...edited, ...auto.filter(s => !previous.auto.includes(s))].join("\n");
    }
  }
  return {loads:app.loads, drawing:app.drawing, title:app.title, last, label, auto, text};
}

export function saveDraftRevision(app: App, draft: RevisionDraft, author: string, overwrite=false): void {
  const next = saveRevision(app.file(), {label:draft.label, changes:overwrite && !draft.text.trim() ? undefined : draft.text.split("\n"), author, overwrite});
  app.commitRevision(next.revisions);
}

interface Rename { id: string; before: string; after: string }
export interface RenameQuestion { label: string; renames: Rename[] }
export type AskRename = (question: RenameQuestion, answer: (renameIds: readonly string[]) => void) => void;

/** Resolve automatic name changes before publishing the edit. Keeping a name reserves it during renumbering. */
export function confirmNames(file: Schematic, proposed: Document, names: Names, ask: AskRename, commit: (doc: Document) => void): void | Promise<void> {
  const last = lastReadable(file);
  if (!last) { commit(proposed); return; }
  const saved = revisionCopy(file, last.label), issued = partNames(saved.doc, saved);
  const current = partNames(file.doc, file), next = partNames(proposed, names);
  const automatic = new Set(file.doc.parts.filter(p => !p.name).map(p => p.id));
  const renames: Rename[] = [];
  for (const {id, name} of proposed.parts) {
    const before = issued.get(id), after = next.get(id)!;
    if (!name && automatic.has(id) && before && before !== after && current.get(id) !== after)
      renames.push({id, before, after});
  }
  if (!renames.length) { commit(proposed); return; }
  return new Promise<void>((resolve, reject) => ask({label:last.label, renames}, ids => {
    const selected = new Set(ids);
    const keep = new Map(renames.filter(r => !selected.has(r.id)).map(r => [r.id, r.before]));
    const doc = keep.size ? settle({...proposed, parts:proposed.parts.map(p =>
      keep.has(p.id) ? {...p, name:keep.get(p.id)!} : p)}, names) : proposed;
    const conflict = duplicatePartNames(doc, names)[0];
    if (conflict) { reject(new Error(`Another part already uses the name "${conflict.name}".`)); return; }
    commit(doc);
    resolve();
  }));
}

export interface RevisionComparison {
  from: string; to: string; state: string; moved: boolean;
  before: Schematic; after: Schematic; rows: ChangeRow[]; hiddenMoves: number;
  colors: ReadonlyMap<string, "added" | "changed" | "removed">;
  originalView: App["view"];
  originalSelection: App["selection"];
}
export function compareRevisions(app: App, from: string, to: string, moved = false, state = ""): void {
  const file = app.file(), before = revisionCopy(file, from), after = revisionCopy(file, to);
  if (!after.states.some(s => s.id === state) && !before.states.some(s => s.id === state)) state = "";
  const all = changeRows(before, after, {moved:moved || undefined, state});
  const rows = moved ? all : all.filter(r => !(r.difference.entity === "part" && r.difference.field === "at"));
  const hiddenMoves = all.length - rows.length, colors = new Map<string, "added" | "changed" | "removed">;
  for (const row of rows) {
    const {kind, entity, id} = row.difference;
    const color = kind === "added" || kind === "removed" ? kind : "changed";
    if (row.item) colors.set(row.item, color);
    for (const line of row.related ?? []) if (line.entity === "line") colors.set(line.id, line.kind === "removed" ? "removed" : "changed");
    if (entity === "type" || entity === "symbol") {
      const type = entity === "type" ? id : id.split("/")[0];
      if (entity === "symbol" && id !== type + "/" + after.style) continue;
      for (const part of after.doc.parts) if (part.type === type && !colors.has(part.id)) colors.set(part.id, "changed");
    }
  }
  const originalView = app.revisionCompare?.originalView ?? app.view;
  const originalSelection = app.revisionCompare?.originalSelection ?? app.selection;
  app.cancelPending();
  endCompare(app);
  app.copy = null;
  app.armed = null;
  app.hover = null;
  app.show(null);
  if (app.revisionCompare?.from !== from || app.revisionCompare?.to !== to) app.select([]);
  app.revisionPanel = true;
  app.revisionCompare = {from, to, state, moved, before, after, rows, hiddenMoves, colors, originalView, originalSelection};
  app.invalidate();
}

export function finishComparison(app: App): void {
  const review = app.revisionCompare;
  if (!review) return;
  app.revisionCompare = null;
  app.view = review.originalView;
  app.select(review.originalSelection);
}
export function focusChange(app: App, page: Page, row: ChangeRow, panelWidth: number): void {
  const view = app.revisionCompare;
  if (!view || !row.item) return;
  const doc = row.difference.kind === "removed" ? view.before.doc : view.after.doc;
  const at = middleOf(doc, row.item);
  if (!at) return;
  const room = page.room();
  app.view = centreView(app.view, at, page.size(), {...room, right: Math.max(room.right, panelWidth + 20)});
  app.selection = new Set([row.item]);
  app.invalidate();
}
