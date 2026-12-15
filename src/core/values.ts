import type { JsonObject } from "./json";
import type { Document, EndUse, Line, Selection, TypeContext } from "./model";
import { builtInType } from "./model";
import type { PressureUnit, UnitId, UnitResult, ValueKind } from "./units";
import { convertPressure, DEFAULT_ATMOSPHERE_PSIA, numericValue, readValue, unitsFor, writeValue } from "./units";

export const LINE_FIELDS = ["size", "material", "pressure", "pressureRating", "length"] as const;
export const PART_FIELDS = ["size", "pressureRating", "makerModel"] as const;
export const HOSE_FIELDS = [...PART_FIELDS, "length"] as const;
export const partFields = (type: string, doc?: TypeContext) => builtInType(type,doc) === "flexible-hose" ? HOSE_FIELDS : PART_FIELDS;
export type Field = typeof LINE_FIELDS[number] | typeof PART_FIELDS[number];
export const LABELS: Record<Field, string> = {
  size: "Size", material: "Material", pressure: "Pressure", pressureRating: "Pressure rating", length: "Length", makerModel: "Maker, model",
};
export const EXAMPLES: Record<Field, string> = {
  size: "1 in", material: "Stainless steel", pressure: "150 psig", pressureRating: "16 bar g", length: "3 ft", makerModel: "Acme 42",
};
export interface ValueEntry extends JsonObject {
  readonly value: string;
  readonly marks: readonly string[];
}
export type Values = Readonly<Partial<Record<Field, readonly ValueEntry[]>>>;
export const unitField = (key: Field): key is Field & ValueKind => key !== "material" && key !== "makerModel";
export const BUILT_IN_MARKS = ["design", "measured", "approximate"] as const;
export const marksOf = (doc: Document): string[] => [...BUILT_IN_MARKS, ...(doc.extraMarks ?? [])];
const fail = (reason: string) => ({ ok: false, reason }) as const;

/** Atmospheric pressure must have an absolute reference in any supported unit. */
export function atmospherePsia(text?: string): UnitResult<number> {
  if (text === undefined) return { ok: true, value: DEFAULT_ATMOSPHERE_PSIA };
  const parsed = readValue(text, "pressure");
  if (!parsed.ok) return parsed;
  const { value, unit } = parsed.value;
  if (text.includes("[") || unitsFor("pressure").find((u) => u.id === unit)?.reference !== "absolute") {
    return fail("Enter an absolute pressure, for example 14.696 psia.");
  }
  const number = numericValue(value);
  return number.ok ? convertPressure(number.value, unit as PressureUnit, "psia") : number;
}

/** Keep the full typed spelling. Only supply a unit when the field contains a bare number. */
export function valueEntry(key: Field, input: string, marks: readonly string[], allowed: readonly string[],
  atmosphere: number, unit?: UnitId): UnitResult<ValueEntry> {
  const unknown = marks.find((mark) => !allowed.includes(mark));
  if (unknown !== undefined) return fail(`"${unknown}" is not one of the marks of this drawing.`);
  if (new Set(marks).size !== marks.length) return fail("Choose each mark only once.");
  let value = input;
  if (unitField(key)) {
    const parsed = readValue(input, key, unit, atmosphere);
    if (!parsed.ok) return parsed;
    if (input.includes("[")) return fail("Put the marks in the marks list.");
    if (unit && numericValue(input).ok && !input.includes('"')) value = writeValue(parsed.value);
  } else if (!input.trim()) return fail("Enter some text.");
  return { ok: true, value: { value, marks } };
}

const sameEntries = (a: readonly ValueEntry[] | undefined, b: readonly ValueEntry[] | undefined): boolean =>
  a === b || JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

function withEntries<T extends Values>(item: T, key: Field, entries?: readonly ValueEntry[]): T {
  if (sameEntries(item[key], entries)) return item;
  const { [key]: _old, ...rest } = item;
  return entries?.length ? { ...rest, [key]: entries } as T : rest as T;
}

/** When editing existing entries, keep each owner's extra file fields, even if the user removed an earlier entry. */
export function setEntries(doc: Document, selected: Selection, key: Field, entries: readonly ValueEntry[],
  originalIndices?: readonly (number | undefined)[]): Document {
  const update = <T extends Values & { readonly id: string }>(items: readonly T[], ids: readonly string[], fields: readonly Field[]) => {
    if (!ids.length || !fields.includes(key)) return items;
    const next = items.map((item) => {
      if (!ids.includes(item.id)) return item;
      const values = originalIndices ? entries.map((entry, index) => {
        const original = originalIndices[index];
        return original === undefined ? entry : { ...item[key]?.[original], ...entry };
      }) : entries;
      return withEntries(item, key, values);
    });
    return next.some((item, i) => item !== items[i]) ? next : items;
  };
  const lines = update(doc.lines, selected.lines, LINE_FIELDS), parts = update(doc.parts, selected.parts, key === "length" && doc.parts.every(p => !selected.parts.includes(p.id) || partFields(p.type,doc) === HOSE_FIELDS) ? HOSE_FIELDS : PART_FIELDS);
  return lines === doc.lines && parts === doc.parts ? doc : { ...doc, lines, parts };
}

export function setAtmosphere(doc: Document, text: string): UnitResult<Document> {
  const pressure = atmospherePsia(text);
  if (!pressure.ok) return pressure;
  // A lower atmosphere can put an existing gauge reading below a perfect vacuum.
  for (const [items, keys] of [[doc.parts, ["pressureRating"]], [doc.lines, ["pressure", "pressureRating"]]] as const) {
    for (const item of items) for (const key of keys) {
      for (const entry of (item as Values)[key] ?? []) {
        const check = readValue(entry.value, key, undefined, pressure.value);
        if (!check.ok) return fail(`${LABELS[key]} on ${item.id} (${entry.value}): ${check.reason}`);
      }
    }
  }
  const saved = pressure.value === DEFAULT_ATMOSPHERE_PSIA ? undefined : text;
  const { atmosphericPressure: old, ...rest } = doc;
  return { ok: true, value: old === saved ? doc : saved === undefined ? rest : { ...doc, atmosphericPressure: saved } };
}

export function addMark(doc: Document, text: string): UnitResult<Document> {
  const mark = text.trim();
  if (!mark || /[\u0000-\u001f\u007f]/.test(mark)) return fail("Enter a name for the mark.");
  if (marksOf(doc).some((m) => m.toLowerCase() === mark.toLowerCase())) return fail("The drawing already has a mark with this name.");
  return { ok: true, value: { ...doc, extraMarks: [...(doc.extraMarks ?? []), mark] } };
}

export function markInUse(doc: Document, mark: string): boolean {
  const uses = (items: readonly Values[], fields: readonly Field[]) => items.some((item) =>
    fields.some((key) => item[key]?.some((entry) => entry.marks.includes(mark))));
  return uses(doc.parts, HOSE_FIELDS) || uses(doc.lines, LINE_FIELDS);
}
export function removeMark(doc: Document, mark: string): Document {
  if (!doc.extraMarks?.includes(mark) || markInUse(doc, mark)) return doc;
  const { extraMarks, ...rest } = doc;
  const keep = extraMarks.filter((m) => m !== mark);
  return keep.length ? { ...rest, extraMarks: keep } : rest;
}

export function splitValues(line: Line): readonly [Line, Line] {
  const { length: _length, ...first } = line;
  let second = first;
  for (const key of LINE_FIELDS) {
    const entries = line[key];
    if (key !== "length" && entries?.some((e) => e.marks.includes("measured"))) {
      second = withEntries(second, key, entries.filter((e) => !e.marks.includes("measured")));
    }
  }
  return [first, second];
}

export function joinValues(first: Line, second: Line): Line {
  const { length: _length, ...rest } = first;
  let next: Line = rest;
  for (const key of LINE_FIELDS) if (key !== "length" && !next[key]?.length) next = withEntries(next, key, second[key]);
  return next;
}

export function withEndUse(line: Line, which: "from" | "to", use: EndUse | null): Line {
  const end = line[which];
  if (!("point" in end)) throw new Error(`The ${which} end of line ${line.id} is connected. Choose a loose end.`);
  if (end.use === (use ?? undefined)) return line;
  const {use: _old, ...rest} = end;
  return {...line,[which]:use ? {...rest,use} : rest};
}

export function copyLineData(doc: Document, source: Line, target: string): Document {
  let next = doc;
  for (const key of ["size", "material", "pressureRating"] as const) {
    next = setEntries(next, { lines: [target], parts: [], junctions: [] }, key, source[key] ?? []);
  }
  return next;
}
