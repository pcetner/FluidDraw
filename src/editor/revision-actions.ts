import { changeRows } from "../core/change-text";
import type { ChangeRow } from "../core/change-text";
import type { Schematic } from "../core/file";
import type { Document } from "../core/model";
import type { Names } from "../core/names";
import { partNames, setPartName, settle } from "../core/names";
import { nextLabel, revisionDraft, revisions, revisionCopy, saveRevision } from "../core/revision";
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
  const file = app.file(), last = revisions(file).at(-1)?.label, auto = revisionDraft(file);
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

export function saveDraftRevision(app: App, draft: RevisionDraft, author: string): void {
  const next = saveRevision(app.file(), {label:draft.label, changes:draft.text.split("\n"), author});
  app.commitRevision(next.revisions);
}

export interface RenameQuestion { label: string; before: string; after: string }
export type AskRename = (question: RenameQuestion, answer: (rename: boolean) => void) => void;

/** Resolve automatic name changes before publishing the edit. Keeping a name reserves it during renumbering. */
export function confirmNames(file: Schematic, proposed: Document, names: Names, ask: AskRename, commit: (doc: Document) => void): void | Promise<void> {
  const last = revisions(file).at(-1);
  if (!last) { commit(proposed); return; }
  const label = last.label;
  const saved = new Set(revisionCopy(file, label).doc.parts.map(p => p.id));
  const old = partNames(file.doc, file), automatic = new Set(file.doc.parts.filter(p => !p.name && saved.has(p.id)).map(p => p.id));
  const accepted = new Map<string, string>();
  let pending: Promise<void> | undefined, finish: (() => void) | undefined;
  function review(doc: Document) {
    const next = partNames(doc, names);
    for (const part of doc.parts) {
      if (!automatic.has(part.id) || part.name !== undefined) continue;
      const before = old.get(part.id)!, after = next.get(part.id)!;
      if (before === after || accepted.get(part.id) === after) continue;
      pending ??= new Promise<void>(resolve => { finish = resolve; });
      ask({label, before, after}, rename => {
        if (rename) { accepted.set(part.id, after); review(doc); }
        else review(settle(setPartName(doc, part.id, before), names));
      });
      return;
    }
    commit(doc);
    finish?.();
  }
  review(proposed);
  return pending;
}

export interface RevisionComparison {
  from: string; to: string; state: string; moved: boolean;
  before: Schematic; after: Schematic; rows: ChangeRow[];
  colors: ReadonlyMap<string, string>;
  originalView: App["view"];
  originalSelection: App["selection"];
}
export function compareRevisions(app: App, from: string, to: string, moved = false, state = ""): void {
  const file = app.file(), before = revisionCopy(file, from), after = revisionCopy(file, to);
  if (!after.states.some(s => s.id === state) && !before.states.some(s => s.id === state)) state = "";
  const rows = changeRows(before, after, {moved, state}), colors = new Map<string, string>();
  for (const row of rows) {
    const {kind, entity, id} = row.difference;
    const color = kind === "added" || kind === "removed" ? kind : "changed";
    if (row.item) colors.set(row.item, color);
    for (const line of row.related ?? []) colors.set(line.id, line.kind === "removed" ? "removed" : "changed");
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
  app.revisionCompare = {from, to, state, moved, before, after, rows, colors, originalView, originalSelection};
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
