import type { Document, Line, Selection } from "../core/model";
import type { LineJoin } from "../core/edit";
import { findLine, isJunctionEnd, isPortEnd } from "../core/model";
import type { Drawing } from "../core/states";
import type { DisplayChoice, UnitId } from "../core/units";
import { DEFAULT_ATMOSPHERE_PSIA, displayValue, isFeetAndInches, readValue, unitsFor } from "../core/units";
import type { Field, ValueEntry, Values } from "../core/values";
import { addMark, atmospherePsia, copyLineData, LABELS, LINE_FIELDS, marksOf, PART_FIELDS, removeMark, setAtmosphere, setEntries, unitField, valueEntry } from "../core/values";
import type { App } from "./app";

const DISPLAY_KEY = "fluiddraw-units";
export const DISPLAY_CHOICES = [
  { id: "as typed", label: "As typed" }, { id: "metric", label: "Metric" }, { id: "US", label: "US" },
] as const;
export function savedDisplay(): DisplayChoice {
  try { return DISPLAY_CHOICES.find((c) => c.id === localStorage.getItem(DISPLAY_KEY))?.id ?? "as typed"; }
  catch { return "as typed"; }
}
export function chooseDisplay(app: App, id: string): void {
  const choice = DISPLAY_CHOICES.find((c) => c.id === id);
  if (!choice) return;
  app.displayUnits = choice.id;
  try { localStorage.setItem(DISPLAY_KEY, choice.id); } catch { /* The choice lasts until the page closes. */ }
  app.invalidate();
}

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

const pressureOf = (doc: Document): number => {
  const result = atmospherePsia(doc.atmosphericPressure);
  return result.ok ? result.value : DEFAULT_ATMOSPHERE_PSIA;
};

export interface ValueRow {
  readonly key: Field;
  /** Null for different values, an empty list for a shared empty field. */
  readonly entries: readonly ValueEntry[] | null;
  readonly shown: readonly { text: string; typed: string; note: string; marks: string }[];
}
const sameValue = (a: ValueEntry, b: ValueEntry): boolean =>
  a.value === b.value && a.marks.length === b.marks.length && a.marks.every((mark) => b.marks.includes(mark));

export function valueRows(app: App, selected = app.selected()): ValueRow[] {
  if (selected.junctions.length) return [];
  const items: Values[] = [...app.doc.parts.filter((p) => selected.parts.includes(p.id)), ...app.doc.lines.filter((l) => selected.lines.includes(l.id))];
  if (!items.length) return [];
  const fields = !selected.parts.length ? LINE_FIELDS : !selected.lines.length ? PART_FIELDS : ["size", "pressureRating"] as const;
  const atmosphere = pressureOf(app.doc);
  return fields.map((key) => {
    const first = items[0]![key] ?? [];
    const entries = items.every((item) => {
      const list = item[key] ?? [];
      return list.length === first.length && list.every((e, i) => sameValue(e, first[i]!));
    }) ? first : null;
    const shown = (entries ?? []).map((entry) => {
      let text = entry.value, note = "";
      if (unitField(key)) {
        const parsed = readValue(text, key, undefined, atmosphere);
        if (parsed.ok) {
          const display = displayValue(key, parsed.value, app.displayUnits);
          if (display.ok && display.value.converted) text = display.value.text;
          if (!display.ok) note = display.reason;
          if (unitsFor(key).find((u) => u.id === parsed.value.unit)?.reference === "not stated") {
            note = [note, "reference not stated"].filter(Boolean).join(" ");
          }
        }
      }
      return { text, typed: entry.value, note, marks: entry.marks.join(", ") };
    });
    return { key, entries, shown };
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
  const parsed = original && unitField(key) && readValue(original.value, key, undefined, pressureOf(doc));
  const unit = parsed && parsed.ok ? parsed.value.unit : key === "size" ? "in" : key === "length" ? "ft" : unitField(key) ? "psig" : undefined;
  const text = parsed && parsed.ok ? parsed.value.value : original?.value ?? "";
  return { text, initialText: text, unit, initialUnit: unit, marks: original?.marks ?? [], original, originalIndex: original ? index : undefined };
}
export function typeDraft(doc: Document, key: Field, draft: Draft, text: string): void {
  draft.text = text;
  if (!unitField(key)) return;
  const parsed = readValue(text, key, undefined, pressureOf(doc));
  if (parsed.ok) draft.unit = parsed.value.unit;
}
export function pickDraftUnit(doc: Document, key: Field, draft: Draft, unit: UnitId): void {
  if (!unitField(key) || (key === "length" && isFeetAndInches(draft.text))) return;
  const parsed = readValue(draft.text, key, draft.unit, pressureOf(doc));
  if (parsed.ok) draft.text = parsed.value.value;
  draft.unit = unit;
}
export function saveDrafts(app: App, selected: Selection, key: Field, drafts: readonly Draft[]): { index: number; reason: string } | undefined {
  const entries: ValueEntry[] = [];
  const indices: (number | undefined)[] = [];
  const allowed = marksOf(app.doc), pressure = pressureOf(app.doc);
  for (const [index, draft] of drafts.entries()) {
    if (!draft.original && !draft.text.trim()) continue;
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
  if (!run || run.source.id === id || !findLine(app.doc, id) || run.targets.has(id)) return;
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

export function joinMessage(joins: readonly LineJoin[]): string {
  const lost = new Set<string>();
  for (const { first, second, result } of joins) {
    for (const line of [first, second]) for (const key of LINE_FIELDS) {
      const kept = result?.[key];
      if (kept === line[key]) continue;
      for (const entry of line[key] ?? []) {
        if (kept?.some((other) => sameValue(entry, other))) continue;
        const marks = entry.marks.length ? ` (${entry.marks.join(", ")})` : "";
        lost.add(`${LABELS[key].toLowerCase()} ${entry.value}${marks}`);
      }
    }
  }
  return lost.size ? `Joining lines removed ${[...lost].join(", ")}.` : "";
}

/** Both split paths insert the new half directly after the surviving half. This also covers a reconnect that joins and then splits. */
export function splitMessage(before: Document, after: Document): string {
  if (before.lines === after.lines) return "";
  const old = new Map(before.lines.map((line) => [line.id, line]));
  if (!after.lines.some((l) => !old.has(l.id))) return "";
  const notes: string[] = [];
  for (const [index, first] of after.lines.entries()) {
    const was = old.get(first.id), second = after.lines[index + 1];
    if (!was || was.to === first.to || !second || old.has(second.id)) continue;
    const join = first.to;
    if (!(isJunctionEnd(join) && isJunctionEnd(second.from) && join.junction === second.from.junction
      || isPortEnd(join) && isPortEnd(second.from) && join.part === second.from.part)) continue;
    if (was.length) notes.push(`The line is now two lines, so FluidDraw removed its length (${was.length.map((e) => e.value).join(", ")}).`);
    const measured = LINE_FIELDS.filter((key) => key !== "length").flatMap((key) =>
      (first[key] ?? []).filter((e) => e.marks.includes("measured")).map((e) => `${LABELS[key].toLowerCase()} ${e.value}`));
    if (measured.length) notes.push(`Only the first half kept the measured ${measured.join(", ")}.`);
  }
  return notes.join(" ");
}
