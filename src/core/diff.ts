import { childLink } from "./model";
import { isUse } from "./child";
import type { Schematic } from "./file";
import type { DrawingNote, PointEnd } from "./model";
import { builtInType } from "./model";
import { legacyTank } from "./part-geometry";
import { partNames } from "./names";
import { equalData } from "./json";
import { levelText } from "./levels";
import type { Level } from "./levels";
import { revisions } from "./revision";

export interface Difference {
  kind: "added" | "removed" | "moved" | "changed";
  entity: "section" | "note" | "drawing" | "part" | "junction" | "line" | "state" | "fluid" | "type" | "symbol";
  id: string;
  name: string;
  field?: string;
  before?: unknown;
  after?: unknown;
}

/** Notes that changed layer already get a layer row. Within each layer, keep
 * the longest sequence of surviving notes that stayed in the same order. */
function reorderedNotes(before: readonly DrawingNote[], after: readonly DrawingNote[]): Set<string> {
  const moved = new Set<string>();
  for (const layer of ["front","back"] as const) {
    const ranks = new Map(before.filter(n => n.layer === layer).map((n,i) => [n.id,i]));
    const notes = after.filter(n => n.layer === layer && ranks.has(n.id));
    // tails[length-1] ends the increasing sequence with the smallest last rank.
    const tails: number[] = [], previous: number[] = [];
    for (const [i,note] of notes.entries()) {
      const rank = ranks.get(note.id)!;
      let lo = 0, hi = tails.length;
      while (lo < hi) {
        const mid = Math.floor((lo+hi)/2);
        if (ranks.get(notes[tails[mid]!]!.id)! < rank) lo = mid+1; else hi = mid;
      }
      previous[i] = tails[lo-1] ?? -1;
      tails[lo] = i;
      moved.add(note.id);
    }
    for (let i = tails.at(-1) ?? -1; i >= 0; i = previous[i]!) moved.delete(notes[i]!.id);
  }
  return moved;
}

export function diff(before: Schematic, after: Schematic): Difference[] {
  const list: Difference[] = [];
  const oldNames = partNames(before.doc, before), newNames = partNames(after.doc, after);
  function fields(item: Pick<Difference, "entity" | "id" | "name">, a: object, b: object, prefix = "") {
    const first = a as Record<string, unknown>, last = b as Record<string, unknown>;
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const old = first[key], next = last[key], field = prefix + key;
      if (equalData(old, next)) continue;
      if ((item.entity === "note" && key === "noOutline" || prefix === "tank." && (key === "doubleWall" || key === "showCapacity"))
        && !!old === !!next) continue;
      if (item.entity === "part" && key === "name" && oldNames.get(item.id) !== newNames.get(item.id)) continue;
      if (!prefix && key === "set" && item.entity === "state" && old && next) {
        fields(item, old, next, "position of ");
        continue;
      }
      if (!prefix && (key === "levels" || key === "flows") && item.entity === "state") {
        fields(item,old ?? {},next ?? {},key === "levels" ? "level of " : "flow rate of ");
        continue;
      }
      if (item.entity === "part" && key === "tank" && builtInType(String(first.type),before.doc) === "tank" && builtInType(String(last.type),after.doc) === "tank") {
        fields(item,old ?? legacyTank,next ?? legacyTank,"tank.");
        continue;
      }
      const free = (end: unknown): end is PointEnd => !!end && typeof end === "object" && "point" in end;
      if (item.entity === "line" && (key === "from" || key === "to")) {
        const before=free(old) ? old.use : undefined, after=free(next) ? next.use : undefined;
        if (before!==after) {
          list.push({...item, field:key+".use", kind:"changed", before, after});
          if (free(old) && free(next) && equalData({...old,use:after},{...next,use:after})) continue;
        }
      }
      const moved = !prefix && (key === "at" || key === "bends" || ((key === "from" || key === "to") && free(old) && free(next)));
      list.push({...item, field, kind: moved ? "moved" : "changed", before: old, after: next});
    }
  }
  function compare<T extends {id: string}>(entity: Difference["entity"], a: readonly T[], b: readonly T[],
    name: (row: T, added: boolean) => string, moved?: ReadonlySet<string>) {
    const prior = new Map(a.map((v) => [v.id, v])), current = new Set(b.map((v) => v.id));
    // Insertions and deletions do not reorder the records that survived.
    const shared = a.filter(row => current.has(row.id));
    const order = new Map(a.map((row, i) => [row.id, i + 1]));
    let i = 0;
    b.forEach((row, at) => {
      if (moved ? moved.has(row.id) : prior.has(row.id) && shared[i++]!.id !== row.id) list.push({entity, id:row.id, name:name(row, true),
        kind:"moved", field:"order", before:order.get(row.id), after:at + 1});
    });
    for (const row of a) if (!current.has(row.id)) list.push({entity, id: row.id, name: name(row, false), kind: "removed", before: row});
    for (const row of b) {
      const item = {entity, id: row.id, name: name(row, true)}, old = prior.get(row.id);
      if (!old) list.push({...item, kind: "added", after: row});
      else fields(item, old, row);
    }
  }
  compare("section", before.doc.sections ?? [], after.doc.sections ?? [], s => s.name);
  compare("part", before.doc.parts, after.doc.parts, (p, added) => (added ? newNames : oldNames).get(p.id)!);
  for (const use of after.doc.parts.filter(isUse)) {
    const prior = before.doc.parts.find(p=>p.id===use.id)?.[childLink];
    if (!prior) continue;
    const link=use[childLink], item={entity:"part" as const,id:use.id,name:use.name!,kind:"changed" as const};
    if (prior.revision!==link.revision) list.push({...item,field:"revision",before:prior.revision,after:link.revision});
    else if (prior.check!==link.check) list.push({...item,field:"child content",before:prior.check,after:link.check});
    for (const field of ["display","states","drawingId"] as const) if (!equalData(prior[field],link[field]))
      list.push({...item,field,before:prior[field],after:link[field]});
  }
  for (const [id, name] of newNames) {
    const was = oldNames.get(id);
    if (was !== undefined && was !== name) list.push({kind: "changed", entity: "part", id, name, field: "name", before: was, after: name});
  }
  const oldNotes = before.doc.notes ?? [], newNotes = after.doc.notes ?? [];
  compare("note", oldNotes, newNotes, n => n.kind === "text" ? 'text note "' + n.text + '"' : n.kind + " note",
    reorderedNotes(oldNotes,newNotes));
  compare("junction", before.doc.junctions, after.doc.junctions, () => "Junction");
  compare("line", before.doc.lines, after.doc.lines, () => "Line");
  compare("type", before.doc.library?.types ?? [], after.doc.library?.types ?? [], (t) => t.name);
  const symbols = (file: Schematic) => (file.doc.library?.symbols ?? []).map((s) => ({ ...s, id: s.type + "/" + s.style }));
  compare("symbol", symbols(before), symbols(after), (s) => s.type + " symbol in " + s.style);
  compare("state", before.states, after.states, (s) => s.name);
  compare("fluid", before.fluids, after.fluids, (f) => f.name);
  function settings(file: Schematic) {
    return {...file.more, title: file.title, style: file.style, library: {types: [], symbols: [], ...file.library, naming: file.naming},
      extraMarks: file.doc.extraMarks, atmosphericPressure: file.doc.atmosphericPressure, children: file.children};
  }
  fields({entity: "drawing", id: "", name: "Drawing"}, settings(before), settings(after));
  if (!equalData(before.revisions, after.revisions))
    list.push({entity:"drawing", id:"", name:"Drawing", kind:"changed", field:"revisions",
      before:revisions(before).length, after:revisions(after).length});
  return list;
}

function show(value: unknown): string {
  if (value === undefined) return "unspecified";
  if (Array.isArray(value) && value.every((v) => v && typeof v.value === "string" && Array.isArray(v.marks))) {
    return value.map((v) => v.value + (v.marks.length ? " (" + v.marks.join(", ") + ")" : "")).join(", ");
  }
  return JSON.stringify(value);
}
export function diffText(list: readonly Difference[]): string {
  return list.map((d) => {
    if (d.entity === "drawing" && d.field === "revisions") {
      const delta = Number(d.after) - Number(d.before), count = Math.abs(delta);
      return count ? `The second file has ${count} ${delta > 0 ? "more" : "fewer"} ${count === 1 ? "revision" : "revisions"}.`
        : "The files have different revision histories.";
    }
    if (d.entity==="part" && d.field==="revision") return `Changed ${d.name} from revision ${d.before} to revision ${d.after}.`;
    const subject = d.name + (d.id ? ` (${d.id})` : "");
    if (!d.field) return `${subject} was ${d.kind}.`;
    if (d.entity === "state" && d.field.startsWith("flow rate of ")) {
      if (d.after === undefined) return `Cleared the ${d.field} in ${d.name}.`;
      if (d.before === undefined) return `Set the ${d.field} in ${d.name} to ${d.after}.`;
      return `Changed the ${d.field} in ${d.name} from ${d.before} to ${d.after}.`;
    }
    if (d.entity === "state" && d.field.startsWith("level of ")) {
      if (d.after === undefined) return `Cleared the ${d.field} in ${d.name}.`;
      if (d.before === undefined) return `Set the ${d.field} in ${d.name} to ${levelText(d.after as Level)}.`;
      return `Changed the ${d.field} in ${d.name} from ${levelText(d.before as Level)} to ${levelText(d.after as Level)}.`;
    }
    if (d.kind === "moved" && d.field === "at") return `${subject} moved from ${show(d.before)} to ${show(d.after)}.`;
    return `${subject} ${d.kind} ${d.field} from ${show(d.before)} to ${show(d.after)}.`;
  }).join("\n") || "No changes.";
}
