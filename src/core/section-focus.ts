// A sub-schematic uses the coordinates of the open drawing. Only the far
// ends of boundary pipes are substitutes. Edits keep the source on spread.
import type { Document, DrawingNote, End, Junction, Vec } from "./model";
import { sameEnd } from "./connect";
import { exitEnd, exitId } from "./section-end";
import { inRect, repairLine, resolveEnd, sameRoute } from "./geometry";
import { equalData } from "./json";
import { BUILT_IN_FLUIDS, NEW_DRAWING_NAMING, partNames, type Names } from "./names";
import { cleanSections, placedIn, sectionLayout, type SectionLayout } from "./section";
import { sectionExits, type Exit } from "./section-exits";
import { extendOffsets } from "./section-offsets";

const source = Symbol("focus view");
interface Focus {
  doc: Document;
  id: string;
  before: Document;
  exits: ReadonlyMap<string,Exit>;
}
type View = Document & {readonly [source]?: Focus};
export const focusSource = (view: Document) => (view as View)[source];
export function overExit(view: Document, point: Vec) {
  const focus = focusSource(view);
  if (focus) for (const exit of focus.exits.values()) if (inRect(point,exit.box)) return true;
  return false;
}

const cache = new WeakMap<Document,Map<string,{names:ReadonlyMap<string,string>; view:Document}>>();
const defaults = {fluids:BUILT_IN_FLUIDS,naming:NEW_DRAWING_NAMING};

function innerBends(exit: Exit, info: SectionLayout): readonly Vec[] {
  const bends = exit.line.bends, reverse = exit.which === "to";
  const outside = (reverse ? [...bends].reverse() : bends).findIndex(p => !inRect(p,info.footprint));
  if (outside < 0) return bends;
  return reverse ? bends.slice(bends.length-outside) : bends.slice(0,outside);
}

export function focusView(doc: Document, sectionId: string, names: Names = defaults): Document {
  if (focusSource(doc)) return doc;
  let views = cache.get(doc);
  if (!views) cache.set(doc,views=new Map());
  const labels = partNames(doc,names), known = views.get(sectionId);
  if (known?.names === labels) return known.view;
  const {owner,sections} = sectionLayout(doc), info = sections.get(sectionId);
  const exits = info ? sectionExits(doc,info,labels) : new Map<string,Exit>();
  const member = (item: {id:string}) => owner.get(item.id) === sectionId;
  const {sections:_sections,closeUp:_offsets,...fields} = doc;
  const before: Document = {...fields,parts:doc.parts.filter(member),junctions:doc.junctions.filter(member),
    ...(doc.notes && {notes:doc.notes.filter(member)}),
    lines:doc.lines.filter(l => member(l) || exits.has(l.id)).map(line => {
      const exit = exits.get(line.id);
      if (!exit) return line;
      const far = exitEnd(line.id,exit.at,exit.side);
      // Normalize once, so normalizing another pipe later cannot change this one.
      return repairLine(doc,{...line,[exit.which === "from" ? "to" : "from"]:far,bends:innerBends(exit,info!)});
    })};
  const view: View = {...before,[source]:{doc,id:sectionId,before,exits}};
  views.set(sectionId,{names:labels,view});
  return view;
}

// Keep outside items in file order. Insert a new half directly after a split
// pipe, and honor changes to the stacking order of notes.
function merge<T extends {id:string}>(all: readonly T[], before: readonly T[], after: readonly T[]): readonly T[] {
  if (before === after) return all;
  const shown = new Set(before.map(i => i.id)), kept = new Set(after.map(i => i.id));
  const result: T[] = [];
  let index = 0;
  for (const item of all) {
    if (!shown.has(item.id)) result.push(item);
    else if (kept.has(item.id)) {
      while (index < after.length && !shown.has(after[index]!.id)) result.push(after[index++]!);
      result.push(after[index++]!);
    }
  }
  return result.concat(after.slice(index));
}

function boxRoutes(doc: Document) {
  return new Set(doc.sections?.flatMap(s => s.collapsed ? Object.keys(s.bends ?? {}) : []));
}

// A split or join can change the ID of the pipe that reaches the box.
// The caption, collapsed route and its offsets follow the outside half.
function remapPorts(doc: Document, ids: Map<string,string>): Document {
  if (!ids.size) return doc;
  function remap<T>(map: Readonly<Record<string,T>>, only?: Set<string>) {
    const entries = Object.entries(map);
    const key = (id: string) => only && !only.has(id) ? id : ids.get(id) ?? id;
    return entries.some(([id]) => key(id) !== id) ? Object.fromEntries(entries.map(([id,v]) => [key(id),v])) : map;
  }
  const sections = doc.sections!.map(s => {
    const portNames = s.portNames && remap(s.portNames), bends = s.bends && remap(s.bends);
    if (portNames === s.portNames && bends === s.bends) return s;
    return {...s,...(portNames && {portNames}),...(bends && {bends})};
  });
  const offsets = doc.closeUp, bends = offsets?.bends && remap(offsets.bends,boxRoutes(doc));
  return {...doc,sections,...(bends && bends !== offsets?.bends && {closeUp:{...offsets,bends}})};
}

function restore(view: View, focus: Focus): Document {
  const {doc,before,exits} = focus;
  const {[source]:_source,...fields} = view;
  const next = {...doc,...fields,
    parts:merge(doc.parts,before.parts,view.parts),
    junctions:merge(doc.junctions,before.junctions,view.junctions),
    ...((view.notes || doc.notes) && {notes:merge(doc.notes ?? [],before.notes ?? [],view.notes ?? [])})};
  const prior = new Map(before.lines.map(l => [l.id,l]));
  const changed = new Map<string,string>();
  const marker = (end: End) => exits.get(exitId(end)!);
  const far = (exit: Exit) => exit.which === "from" ? exit.line.to : exit.line.from;
  // Loose ends drawn here must remain available to reconnect or join.
  // An existing outside point, like an outside port, stays behind its marker.
  const inside = (end: End) => "point" in end ? placedIn(end,focus.id) : end;
  const lines = view.lines.flatMap(line => {
    if (line === prior.get(line.id) && !exits.has(line.id)) return [line];
    const a = marker(line.from), b = marker(line.to), exit = a ?? b;
    const from = a ? far(a) : inside(line.from), to = b ? far(b) : inside(line.to);
    if (!exit) return [{...line,from,to}];
    // Joining two branches can close a loop on the same outside junction.
    if (sameEnd(from,to)) return [];
    for (const end of [a,b]) if (end && end.line.id !== line.id) changed.set(end.line.id,line.id);
    const original = exit.line, inner = original[exit.which], current = a ? to : from;
    const shown = prior.get(original.id)!;
    const samePipe = original.id === line.id && equalData(current,inner);
    const moved = !samePipe || !equalData(resolveEnd(doc,inner),resolveEnd(next,current));
    const edited = !sameRoute(shown.bends,line.bends);
    if (!moved && !edited && equalData(line,shown)) return [original];
    // Keep the remote route. A move repairs the real pipe, never a route
    // computed to the marker. A deliberate reroute replaces its inner bends.
    let bends = original.bends;
    if (!samePipe || edited && !moved) {
      const outer = (e: Exit) => {
        const count = innerBends(e,sectionLayout(doc).sections.get(focus.id)!).length;
        return e.which === "from" ? e.line.bends.slice(count) : e.line.bends.slice(0,e.line.bends.length-count);
      };
      const head = a ? outer(a) : [], tail = b ? outer(b) : [];
      bends = [...(a?.which === "from" ? [...head].reverse() : head),...line.bends,
        ...(b?.which === "to" ? [...tail].reverse() : tail)];
    }
    const restored = {...line,from,to,bends};
    return [moved || edited ? repairLine(next,restored) : restored];
  });
  const merged = merge(doc.lines,before.lines,lines);
  // Deleting a boundary pipe can leave an outside junction without a line.
  // Leave all other outside branches intact, even a tee with two lines left.
  const orphans = new Set<string>();
  for (const exit of exits.values()) {
    const end = far(exit);
    if ("junction" in end) orphans.add(end.junction);
  }
  for (const line of merged) for (const end of [line.from,line.to]) if ("junction" in end) orphans.delete(end.junction);
  const result = {...next,lines:merged,junctions:orphans.size ? next.junctions.filter(j => !orphans.has(j.id)) : next.junctions};
  return remapPorts(result,changed);
}

/** Merge the view, or apply focus membership to a direct full-document edit. */
export function unfocus(view: Document, doc: Document, sectionId = focusSource(view)?.id): Document {
  const focus = focusSource(view);
  if (view === doc || focus && equalData(view,focus.before)) return doc;
  const next = focus ? restore(view,focus) : view;
  const section = next.sections?.find(s => s.id === sectionId);
  if (!section) return cleanSections(next,doc);
  const id = section.id, old = new Set(doc.parts.map(p => p.id));
  const added = next.parts.filter(p => !old.has(p.id) && !section.members.includes(p.id)).map(p => p.id);
  const sections = added.length ? next.sections!.map(s => s === section ? {...s,members:[...s.members,...added]} : s) : next.sections;
  const {owner} = sectionLayout(doc);
  function placements<T extends Junction | DrawingNote>(items: readonly T[], was: readonly T[]) {
    if (items === was) return items;
    const previous = new Map(was.map(item => [item.id,item]));
    return items.map(item => {
      const prior = previous.get(item.id);
      return !prior || prior !== item && owner.get(item.id) === id ? placedIn(item,id) : item;
    });
  }
  const junctions = placements(next.junctions,doc.junctions);
  const notes = next.notes && placements(next.notes,doc.notes ?? []);
  const cleaned = cleanSections({...next,sections,junctions,...(notes && {notes})},doc);
  if (!cleaned.closeUp) return cleaned;
  const closeUp = extendOffsets(cleaned,doc,cleaned.closeUp,boxRoutes(cleaned));
  return closeUp === cleaned.closeUp ? cleaned : {...cleaned,closeUp};
}
