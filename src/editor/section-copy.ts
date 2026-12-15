import type { End, Section, Vec } from "../core/model";
import { permanentId } from "../core/model";
import { portKey } from "../core/connect";
import { add, snapToGrid } from "../core/geometry";
import { sectionLayout, withSections } from "../core/section";
import { MAX_NAME, partNames } from "../core/names";
import type { Drawing } from "../core/states";
import { levelEntry } from "../core/states";
import type { App } from "./app";
import { selectedSection } from "./section-actions";

interface Clip { drawing: Drawing; section: Section; load: number; count: number; contentsOnly: boolean }
const clipboard = new WeakMap<App,Clip>();

export function copySection(app: App) {
  const parts = app.selected().parts;
  if (app.focus && parts.length === app.selection.size) return false;
  const section = selectedSection(app) ?? app.doc.sections?.find(s => s.members.length === parts.length && s.members.every(id => app.selection.has(id)));
  if (!section) return false;
  clipboard.set(app,{drawing:app.drawing,section,load:app.loads,count:0,contentsOnly:!!app.focus});
  app.message("Copied " + section.name + ".");
  return true;
}

export const canPasteSection = (app: App) => clipboard.get(app)?.load === app.loads;

export function pasteSection(app: App) {
  const clip = clipboard.get(app);
  if (!clip || clip.load !== app.loads) return false;
  const {drawing,section} = clip, original = drawing.doc;
  const {owner,sections} = sectionLayout(original), info = sections.get(section.id)!;
  const belongs = (id: string) => owner.get(id) === section.id;
  const shift: Vec = [++clip.count * snapToGrid(info.footprint.x1-info.footprint.x0+60),0];
  const ids = new Map<string,string>();
  const taken = new Set([...partNames(app.doc,app.names).values()].map(n => n.toLowerCase()));
  const parts = original.parts.filter(p => belongs(p.id)).map(p => {
    const {number:_number,name,parentPort,...rest} = p, id = app.ids("part");
    ids.set(p.id,id);
    let copyName: string | undefined;
    if (name) {
      let n = 1;
      do { const suffix = n === 1 ? " copy" : " copy " + n; copyName = name.slice(0,MAX_NAME-suffix.length)+suffix; n++; }
      while (taken.has(copyName.toLowerCase()));
      taken.add(copyName.toLowerCase());
    }
    return {...rest,id,at:add(p.at,shift),...(copyName && {name:copyName}),...(parentPort && {parentPort:{...parentPort,id:permanentId()}})};
  });
  // In focus, omit exits and junctions that would have no pipes left.
  const boundary = new Map(clip.contentsOnly || app.focus ? [] : info.boundary.map(b => [b.line.id,b]));
  const pipes = original.lines.filter(l => belongs(l.id) || boundary.has(l.id));
  const connected = new Set<string>();
  for (const pipe of pipes) for (const end of [pipe.from,pipe.to]) if ("junction" in end) connected.add(end.junction);
  const junctions = original.junctions.filter(j => belongs(j.id) && connected.has(j.id)).map(j => {
    const id = app.ids("junction"); ids.set(j.id,id); return {...j,id,at:add(j.at,shift)};
  });
  const notes = original.notes?.filter(n => belongs(n.id)).map(n => {
    const id = "n-"+permanentId(); ids.set(n.id,id); return {...n,id,at:add(n.at,shift)};
  });
  const lines = pipes.map(l => {
    const id = app.ids("line"); ids.set(l.id,id);
    const end = (e: End): End => {
      if ("part" in e && ids.has(e.part)) return {...e,part:ids.get(e.part)!};
      if ("junction" in e && ids.has(e.junction)) return {...e,junction:ids.get(e.junction)!};
      if ("point" in e) return {...e,point:add(e.point,shift),...(e.parentPort && {parentPort:{...e.parentPort,id:permanentId()}})};
      const {side,order} = boundary.get(l.id)!, r = info.footprint;
      const at: Vec = side === "left" ? [r.x0-20,order] : side === "right" ? [r.x1+20,order] :
        side === "top" ? [order,r.y0-20] : [order,r.y1+20];
      return {point:add(at,shift)};
    };
    return {...l,id,from:end(l.from),to:end(l.to),bends:boundary.has(l.id) ? [] : l.bends.map(p => add(p,shift))};
  });
  const {outline,portNames,bends,box,extraMembers,...base} = section;
  // The name of a port without a pipe waits under the key of the port.
  const portId = (key: string) => {
    if (ids.has(key)) return ids.get(key);
    const part = section.members.find(id => key.startsWith(portKey(id,"")));
    return part && portKey(ids.get(part)!,key.slice(portKey(part,"").length));
  };
  const extras = extraMembers?.filter(id => ids.has(id)).map(id => ids.get(id)!);
  const copy = {...base,id:"group-"+permanentId(),name:section.name+" copy",members:section.members.map(id => ids.get(id)!),
    ...(extras?.length && {extraMembers:extras}),
    ...(outline && {outline:ids.get(outline)!}),...(box && {box:{...box,at:add(box.at,shift)}}),
    ...(portNames && {portNames:Object.fromEntries(Object.entries(portNames).filter(([id]) => portId(id)).map(([id,v]) => [portId(id),v]))}),
    ...(bends && {bends:Object.fromEntries(Object.entries(bends).filter(([id]) => ids.has(id)).map(([id,v]) => [ids.get(id),v.map(p => add(p,shift))]))})};
  // Sections cannot nest. In focus, paste their contents into the current one.
  const baseDoc = app.editDoc;
  const pasted = {...baseDoc,parts:[...baseDoc.parts,...parts],junctions:[...baseDoc.junctions,...junctions],
    lines:[...baseDoc.lines,...lines],...(notes?.length && {notes:[...baseDoc.notes ?? [],...notes]})};
  const doc = app.focus ? pasted : withSections(pasted,[...app.doc.sections ?? [],copy],app.names);
  const states = app.states.map(s => {
    const from = drawing.states.find(old => old.id === s.id);
    const set = {...s.set};
    for (const id of section.members) if (from?.set[id]) set[ids.get(id)!] = from.set[id]!;
    const levels = {...s.levels};
    for (const id of section.members) { const level = from && levelEntry(from.levels,id); if (level !== undefined) levels[ids.get(id)!] = level; }
    const flows = {...s.flows};
    for (const [id,rate] of Object.entries(from?.flows ?? {})) if (ids.has(id)) flows[ids.get(id)!] = rate;
    return {...s,set,...(Object.keys(levels).length && {levels}),...(Object.keys(flows).length && {flows})};
  });
  app.commitDrawing({doc,states},app.focus ? parts.map(p => p.id) : [copy.id]);
  return true;
}
