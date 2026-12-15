import { defaultUnit } from "./options";
import type { Document, Line, Selection } from "../core/model";
import { findLine } from "../core/model";
import type { Drawing } from "../core/states";
import type { UnitId } from "../core/units";
import { DEFAULT_ATMOSPHERE_PSIA, isFeetAndInches, readValue, unitsFor } from "../core/units";
import type { Field, ValueEntry, Values } from "../core/values";
import { addMark, atmospherePsia, copyLineData, LINE_FIELDS, marksOf, fields, fieldLabel, partFields, removeMark, setAtmosphere, setEntries, valueEntry } from "../core/values";
import { sameValue } from "../core/value-notes";
import type { App } from "./app";

export function changeAtmosphere(app: App, text: string): string | null {
  const result = setAtmosphere(app.doc, text);
  if (!result.ok) return result.reason;
  app.commit(result.value);
  return null;
}
export function createMark(app: App, text: string): string | null {
  const result = addMark(app.doc, text);
  if (!result.ok) return result.reason;
  app.commit(result.value);
  return null;
}
export function deleteMark(app: App, mark: string): void {
  app.commit(removeMark(app.doc, mark));
}

export const pressureOf = (doc: Document): number => {
  const result = atmospherePsia(doc.atmosphericPressure);
  return result.ok ? result.value : DEFAULT_ATMOSPHERE_PSIA;
};

export interface ValueRow {
  readonly key: Field;
  readonly label: string;
  /** Null for different values, an empty list for a shared empty field. */
  readonly entries: readonly ValueEntry[] | null;
  readonly shown: readonly { text: string; note: string; marks: string }[];
}
export function valueRows(app: App, selected = app.selected()): ValueRow[] {
  if (selected.junctions.length) return [];
  const parts = app.doc.parts.filter(p => selected.parts.includes(p.id));
  const items: Values[] = [...parts,...app.doc.lines.filter(l => selected.lines.includes(l.id))];
  if (!items.length) return [];
  const offered: (readonly Field[])[] = parts.map(p => partFields(p.type,app.doc,p));
  if (selected.lines.length) offered.push(LINE_FIELDS);
  const shared = offered[0]!.filter(key => offered.every(keys => keys.includes(key)));
  const atmosphere = pressureOf(app.doc);
  return shared.map((key) => {
    const first = items[0]![key] ?? [];
    const entries = items.every((item) => {
      const list = item[key] ?? [];
      return list.length === first.length && list.every((e, i) => sameValue(e, first[i]!));
    }) ? first : null;
    const shown = (entries ?? []).map((entry) => {
      let note = "";
      const kind = fields[key].kind;
      if (kind) {
        const parsed = readValue(entry.value, kind, undefined, atmosphere);
        if (parsed.ok && unitsFor(kind).find((u) => u.id === parsed.value.unit)?.reference === "not stated") note = "reference not stated";
      }
      return { text: entry.value, note, marks: entry.marks.join(", ") };
    });
    return { key, label:fieldLabel(key,!selected.lines.length), entries, shown };
  });
}

export interface Draft {
  text: string;
  unit?: UnitId;
  marks: readonly string[];
  readonly original?: ValueEntry;
  readonly originalIndex?: number;
  /** Text and unit when the field opened, to preserve aliases and spacing on a marks-only edit. */
  readonly initialText: string;
  readonly initialUnit?: UnitId;
}
export function draftFor(doc: Document, key: Field, original?: ValueEntry, index = 0): Draft {
  const kind = fields[key].kind;
  const parsed = original && kind && readValue(original.value, kind, undefined, pressureOf(doc));
  const unit = parsed && parsed.ok ? parsed.value.unit : kind ? defaultUnit(kind) : undefined;
  const text = parsed && parsed.ok ? parsed.value.value : original?.value ?? "";
  return { text, initialText: text, unit, initialUnit: unit, marks: original?.marks ?? [], original, originalIndex: original ? index : undefined };
}
export function typeDraft(doc: Document, key: Field, draft: Draft, text: string): void {
  draft.text = text;
  const kind = fields[key].kind;
  if (!kind) return;
  const parsed = readValue(text, kind, undefined, pressureOf(doc));
  if (parsed.ok) draft.unit = parsed.value.unit;
}
export function pickDraftUnit(doc: Document, key: Field, draft: Draft, unit: UnitId): void {
  const kind = fields[key].kind;
  if (!kind || (isFeetAndInches(draft.text) && (kind === "length" || kind === "head" || kind === "bore"))) return;
  const parsed = readValue(draft.text, kind, draft.unit, pressureOf(doc));
  if (parsed.ok) draft.text = parsed.value.value;
  draft.unit = unit;
}
export function saveDrafts(app: App, selected: Selection, key: Field, drafts: readonly Draft[]): { index: number; reason: string } | undefined {
  const entries: ValueEntry[] = [];
  const indices: (number | undefined)[] = [];
  const allowed = marksOf(app.doc), pressure = pressureOf(app.doc);
  for (const [index, draft] of drafts.entries()) {
    if (!draft.text.trim() && (!draft.original || fields[key].kind)) continue;
    const kept = draft.original && draft.text === draft.initialText && draft.unit === draft.initialUnit;
    const result = valueEntry(key, kept ? draft.original!.value : draft.text, draft.marks, allowed, pressure, kept ? undefined : draft.unit);
    if (!result.ok) return { index, reason: result.reason };
    entries.push(result.value);
    indices.push(draft.originalIndex);
  }
  if (!entries.length || entries.length < drafts.length) {
    // Dropping a blank draft must also preserve each owner's original mark order.
    const shared = valueRows(app, selected).find((row) => row.key === key)?.entries ?? [];
    if (shared.length === entries.length && entries.every((e, i) => indices[i] === i && sameValue(e, shared[i]!))) return;
  }
  const doc = setEntries(app.doc, selected, key, entries, indices);
  if (doc !== app.doc) app.commit(doc);
  return undefined;
}

export interface CopyRun {
  readonly source: Line;
  readonly targets: ReadonlySet<string>;
  readonly amend?: Drawing;
}
export function startCopy(app: App): boolean {
  if (app.copy) return true;
  const line = app.selection.size === 1 && findLine(app.doc, app.selected().lines[0] ?? "");
  if (!line || app.busy || app.compare) return false;
  app.cancelPending();
  app.armed = null;
  app.copy = { source: line, targets: new Set() };
  app.show(null);
  return true;
}
export function copyTo(app: App, id: string): void {
  const run = app.copy;
  if (!run || run.source.id === id || !findLine(app.editDoc, id) || run.targets.has(id)) return;
  const doc = copyLineData(app.doc, run.source, id);
  let amend = run.amend;
  if (doc !== app.doc) {
    app.commitDrawing({ doc, states: app.states }, undefined, amend);
    amend = app.drawing;
  }
  app.copy = { ...run, targets: new Set([...run.targets, id]), amend };
  app.invalidate();
}
export function endCopy(app: App): void {
  app.copy = null;
  app.invalidate();
}
