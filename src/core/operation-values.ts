import type { Schematic } from "./file";
import type { Operation, PropertyInput } from "./operation-schema";
import type { Field } from "./values";
import { lineRef, partRef } from "./references";
import { setFluid, findFluid } from "./names";
import { atmospherePsia, PART_FIELDS, LINE_FIELDS, marksOf, partFields, setEntries, valueEntry, withEndUse } from "./values";

export function editValues(file: Schematic, op: Extract<Operation, {op: "set_line" | "set_part"}>) {
  let doc = file.doc;
  const selected = {parts: [] as string[], lines: [] as string[], junctions: []};
  if (op.op === "set_part") selected.parts.push(partRef(file, op.part).id);
  else if (op.line === "all") selected.lines = doc.lines.map((line) => line.id);
  else {
    const refs = Array.isArray(op.line) ? op.line : [op.line];
    if (!refs.length) throw new Error('Give a line identifier, a nonempty list of identifiers, or "all".');
    selected.lines = [...new Set(refs.map((id) => lineRef(file, id).id))];
  }
  let supplied = false;
  if (op.op === "set_line" && (op.fromUse !== undefined || op.toUse !== undefined)) {
    const targets = new Set(selected.lines);
    doc = {...doc, lines: doc.lines.map(line => {
      if (!targets.has(line.id)) return line;
      if (op.fromUse !== undefined) line = withEndUse(line, "from", op.fromUse);
      return op.toUse === undefined ? line : withEndUse(line, "to", op.toUse);
    })};
    supplied = true;
  }
  if (op.op === "set_line" && op.fluid !== undefined) {
    if (op.fluid !== null && !findFluid(file.fluids, op.fluid)) throw new Error(`Choose a fluid identifier from ${file.fluids.map((f) => f.id).join(", ")}.`);
    doc = setFluid(doc, selected.lines, op.fluid ?? undefined, file.states[0]!.set,file.states[0]!.id).doc;
    supplied = true;
  }
  const atm = atmospherePsia(doc.atmosphericPressure);
  if (!atm.ok) throw new Error(atm.reason);
  const part = op.op === "set_part" ? partRef(file,op.part) : undefined;
  const fields: readonly Field[] = part ? partFields(part.type,doc,part) : LINE_FIELDS;
  if (part && op.op === "set_part") for (const key of PART_FIELDS) {
    if (op[key] !== undefined && !fields.includes(key))
      throw new Error(`The ${part.type} does not offer the ${key} field.`);
  }
  const properties: Partial<Record<Field, PropertyInput>> = op;
  for (const key of fields) {
    const input = properties[key];
    if (input === undefined) continue;
    supplied = true;
    const entries = (input === null ? [] : Array.isArray(input) ? input : [input]).map((v) => {
      const entry = typeof v === "string" ? {value: v, marks: []} : v;
      const parsed = valueEntry(key, entry.value, entry.marks ?? [], marksOf(doc), atm.value);
      if (!parsed.ok) throw new Error(`The ${key} field is invalid. ${parsed.reason}`);
      return parsed.value;
    });
    doc = setEntries(doc, selected, key, entries, entries.map((_, i) => i));
  }
  if (!supplied) throw new Error("Supply at least one property to change, for example size.");
  return {...file, doc};
}
