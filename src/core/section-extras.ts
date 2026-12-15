// Keep the extra members of a sub-schematic right after an edit that does not know them, such as an edit in the
// whole drawing. New halves of a split pipe stay with it, and pipes follow a part into another sub-schematic.
import type { Document, End, Section } from "./model";
import { linesAt } from "./connect";

const isLoose = (end: End) => "point" in end;

/** The junctions and pipes that hang together with an item, and the parts at their ends. */
function reach(doc: Document, id: string, through: (id: string) => boolean) {
  const lines = new Map(doc.lines.map(l => [l.id,l])), found = new Set<string>(), parts = new Set<string>(), stack = [id];
  while (stack.length) {
    const next = stack.pop()!;
    if (found.has(next)) continue;
    found.add(next);
    const line = lines.get(next);
    if (!line) { for (const l of linesAt(doc,{junction:next})) if (through(l.id)) stack.push(l.id); continue; }
    for (const end of [line.from,line.to]) {
      if ("part" in end) parts.add(end.part);
      else if ("junction" in end && through(end.junction)) stack.push(end.junction);
    }
  }
  return {found,parts};
}

export function followExtras(doc: Document, before: Document, owners: (doc: Document) => ReadonlyMap<string,string>): Document {
  if (doc === before || !doc.sections?.some(s => s.extraMembers)) return doc;
  const was = new Map(before.sections?.map(s => [s.id,s])), old = new Map(before.lines.map(l => [l.id,l]));
  const known = new Set([...before.junctions,...before.lines].map(i => i.id));
  const lines = new Map(doc.lines.map(l => [l.id,l])), junctions = new Set(doc.junctions.map(j => j.id)), parts = new Set(doc.parts.map(p => p.id));
  const extras = new Map(doc.sections.map(s => [s.id,new Set(s.extraMembers)]));
  let owner: ReadonlyMap<string,string> | undefined;
  for (const s of doc.sections) {
    const own = extras.get(s.id)!, previous = was.get(s.id);
    for (const id of s.extraMembers ?? []) {
      const line = lines.get(id);
      if (!line || line === old.get(id) || !old.has(id)) continue;
      for (const item of reach(doc,id,next => !known.has(next)).found) {
        const half = lines.get(item);
        if (own.has(item) || half && !isLoose(half.from) && !isLoose(half.to)) continue;
        owner ??= owners(doc);
        if (owner.get(item) !== s.id) own.add(item);
      }
    }
    // A part that left for another sub-schematic takes its pipes along.
    if (!previous?.members.some(id => parts.has(id) && !s.members.includes(id))) continue;
    for (const id of [...own]) {
      if (!lines.has(id) && !junctions.has(id)) continue;
      const ends = reach(doc,id,() => true).parts;
      if (!ends.size || s.members.some(m => ends.has(m))) continue;
      own.delete(id);
      const target = doc.sections.find(t => t.members.some(m => ends.has(m)));
      if (target) extras.get(target.id)!.add(id);
    }
  }
  let changed = false;
  const sections = doc.sections.map((s): Section => {
    const list = [...extras.get(s.id)!];
    if (list.length === (s.extraMembers?.length ?? 0) && list.every(id => s.extraMembers!.includes(id))) return s;
    changed = true;
    const {extraMembers:_old,...rest} = s;
    return {...rest,...(list.length && {extraMembers:list})};
  });
  return changed ? {...doc,sections} : doc;
}
