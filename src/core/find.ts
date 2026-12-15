import { childState, uses } from "./child";
import type { Schematic } from "./file";
import { childLink } from "./model";
import { lineName, partNames } from "./names";
import { findPosition, libraryWords, partType } from "./parts";
import { positionOf } from "./states";
import { LINE_FIELDS, partFields } from "./values";
import type { Field, Values } from "./values";

export const RESULT_LIMIT = 50;
const order = new Intl.Collator("en",{numeric:true});
/** Case and separators do not matter. */
const key = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");
/** "wp001" as "wp1", so that "wp1" finds WP-001. */
const short = (s: string) => s.replace(/\d+/g, n => n.replace(/^0+(?=\d)/, ""));

interface Entry {
  id: string;
  name: string;
  detail: string;
  kind: "part" | "line" | "note" | "state";
  nameKey: string;
  typeKey: string;
  other: string;
}
export interface FindResult { entry: Entry; path: string[]; parent: string }
const indexes = new WeakMap<Schematic, Map<string, Entry[]>>();

function values(owner: Values, fields: readonly Field[]) {
  return fields.flatMap(field => owner[field]?.map(v => v.value) ?? []);
}

function index(file: Schematic, state: string): Entry[] {
  let states = indexes.get(file);
  if (!states) indexes.set(file, states = new Map());
  const saved = states.get(state);
  if (saved) return saved;
  const entries: Entry[] = [];
  const searchable = (fields: (string | undefined)[]) => fields.flatMap(s => typeof s === "string" ? [key(s)] : []).join("\n");
  function add(kind: Entry["kind"], id: string, name: string, types: (string | undefined)[], detail: string, other: (string | undefined)[]) {
    entries.push({kind, id, name, detail, nameKey:key(name), typeKey:searchable(types), other:searchable(other)});
  }
  const names = partNames(file.doc, file);
  for (const part of file.doc.parts) {
    const type = partType(part, file.doc);
    const pos = positionOf(file.states, state, part, file.doc);
    const position = pos && findPosition(part.type, pos.position, file.doc)?.name.toLowerCase();
    add("part", part.id, names.get(part.id)!, [type.name,type.type,type.letters,libraryWords(part.type)], [type.name,position].filter(Boolean).join(", "),
      [part.connectorName, part.parentPort?.name, part.tank?.capacity, ...values(part,partFields(part.type,file.doc,part))]);
  }
  for (const line of file.doc.lines) {
    const ports = [line.from,line.to].map(e => "point" in e ? e.parentPort?.name : undefined);
    add("line", line.id, lineName(file.fluids,line), ["Line","Pipe"], "Line", [...ports, ...values(line,LINE_FIELDS)]);
  }
  for (const note of file.doc.notes ?? []) if (note.kind === "text")
    add("note", note.id, note.text || note.id, ["Text note"], "Text note", []);
  for (const s of file.states) add("state", s.id, s.name, ["State"], "State", []);
  states.set(state, entries);
  return entries;
}

function match(entry: Entry, q: string, parent: string, idPrefix: string) {
  const exact = matchKey(entry, entry.nameKey, q, parent, idPrefix), brief = short(q);
  const loose = matchKey(entry, short(entry.nameKey), brief, short(parent), idPrefix);
  return exact < 0 || loose >= 0 && loose < exact ? loose : exact;
}

function matchKey(entry: Entry, name: string, q: string, parent: string, idPrefix: string) {
  if (name === q || parent && parent + name === q) return 0;
  if (name.startsWith(q)) return 1;
  if (name.includes(q)) return 2;
  if (entry.typeKey.includes(q)) return 3;
  if (entry.other.includes(q) || parent && (parent + name).includes(q) ||
      idPrefix && q.includes("/") && (idPrefix + key(entry.id)).includes(q)) return 4;
  return -1;
}

export function findResults(file: Schematic, state: string, query: string, parentPath = "", limit = RESULT_LIMIT) {
  const ranks: FindResult[][] = [[], [], [], [], []], q = key(query);
  let count = 0;
  function visit(local: Schematic, chosen: string, path: string[], parent: string) {
    const prefix = parent && key(parent + " / ");
    const idPrefix = path.length ? key(path.join("/") + "/") : "";
    for (const entry of index(local, chosen)) {
      const rank = match(entry,q,prefix,idPrefix);
      if (rank < 0) continue;
      count++;
      ranks[rank]!.push({entry, path, parent});
    }
    for (const use of uses(local)) visit(use[childLink].copy, childState(use, chosen), [...path,use.id],
      parent ? parent + " / " + use.name : use.name!);
  }
  visit(file, state, [], parentPath);
  if (q) for (const rank of ranks) rank.sort((a,b) => a.path.length-b.path.length || order.compare(a.entry.name,b.entry.name));
  return {rows:ranks.flat().slice(0,limit), count};
}
